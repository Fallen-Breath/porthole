package updates

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"path/filepath"
	"time"

	"github.com/fsnotify/fsnotify"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

const (
	maxWatches        = 64
	directoryBudget   = 10_000
	fileInterval      = time.Second
	directoryInterval = 10 * time.Second
)

type updateTarget struct {
	Kind string `json:"kind"`
	Root string `json:"root"`
	Path string `json:"path"`
}

func (t updateTarget) valid() bool {
	if t.Kind == "trust" {
		return t.Root == "" && t.Path == ""
	}
	return (t.Kind == "directory" || (t.Kind == "file" && t.Path != "")) && files.ValidPath(t.Root, t.Path)
}

type subscription struct {
	updateTarget
	index    int
	seen     files.Observation
	next     time.Time
	notified time.Time
	event    bool
}

func (s *subscription) sample(ctx context.Context) int {
	var count int
	if s.Kind == "file" {
		s.seen = files.ObserveFile(ctx, s.Root, s.Path)
		s.next = time.Now().Add(fileInterval)
	} else {
		s.seen, count = files.ObserveDirectory(ctx, s.Root, s.Path)
		s.next = time.Now().Add(directoryInterval)
	}
	s.event = false
	return count
}

// Schedule from the first event. Further writes must not postpone the read.
func (s *subscription) schedule(now time.Time) {
	if s.event {
		return
	}
	s.event = true
	if s.Kind == "file" {
		s.next = now.Add(500 * time.Millisecond)
	} else {
		s.next = now.Add(200 * time.Millisecond)
		if earliest := s.notified.Add(time.Second); earliest.After(s.next) {
			s.next = earliest
		}
	}
}

type subscriptions struct {
	items    []*subscription
	byName   map[string][]*subscription
	watcher  *fsnotify.Watcher
	events   <-chan fsnotify.Event
	failed   <-chan error
	degraded bool

	cursor int
	budget int
	refill time.Time
}

func (s *subscriptions) replace(ctx context.Context, targets []updateTarget) []rejection {
	previous := make(map[updateTarget]*subscription, len(s.items))
	for _, item := range s.items {
		previous[item.updateTarget] = item
	}

	var rejected []rejection
	seen := make(map[updateTarget]bool, len(targets))
	s.items = nil
	for i, t := range targets {
		if ctx.Err() != nil {
			return nil
		}
		if !t.valid() || seen[t] {
			rejected = append(rejected, rejection{Index: i, Error: "invalidTarget"})
			continue
		}
		seen[t] = true
		item := previous[t]
		if item == nil {
			item = &subscription{updateTarget: t}
			if t.Kind != "trust" {
				item.sample(ctx)
			}
		}
		item.index = i
		s.items = append(s.items, item)
	}
	s.syncWatches()
	return rejected
}

func (s *subscriptions) close() {
	if s.watcher != nil {
		s.watcher.Close()
		s.watcher, s.events, s.failed = nil, nil, nil
	}
}

// Directory events survive replacement of the file. Follow the resolved
// parent for speed, but always sample through the original access path.
func (s *subscriptions) syncWatches() {
	want := make(map[string]bool)
	s.byName = make(map[string][]*subscription)
	for _, kind := range []string{"file", "directory"} {
		for _, item := range s.items {
			name := item.seen.Resolved
			if item.Kind != kind || name == "" {
				continue
			}
			dir := name
			if kind == "file" {
				dir = filepath.Dir(name)
			}
			if len(want) == maxWatches && !want[dir] {
				continue
			}
			want[dir] = true
			s.byName[name] = append(s.byName[name], item)
		}
	}
	if len(want) == 0 {
		s.close()
		s.degraded = false
		return
	}
	err := s.updateWatches(want)
	// Reconciliation retries unavailable watches on every periodic check.
	if err != nil && !s.degraded {
		slog.Warn("File watching degraded", "fallback", "polling", "error", err)
	} else if err == nil && s.degraded {
		slog.Debug("File watching restored")
	}
	s.degraded = err != nil
}

func (s *subscriptions) updateWatches(want map[string]bool) error {
	if s.watcher == nil {
		watcher, err := fsnotify.NewWatcher()
		if err != nil {
			return err
		}
		s.watcher = watcher
		s.events, s.failed = watcher.Events, watchFailures(watcher)
	}
	for _, dir := range s.watcher.WatchList() {
		if want[dir] {
			delete(want, dir)
		} else if err := s.watcher.Remove(dir); err == nil {
			logging.Trace("Removed directory watch", "path", dir)
		} else {
			logging.Trace("Failed to remove directory watch", "path", dir, "error", err)
		}
	}
	var firstErr error
	for dir := range want {
		// An unavailable watch is retried the next time we reconcile the list.
		if err := s.watcher.Add(dir); err != nil {
			if firstErr == nil && !errors.Is(err, fs.ErrNotExist) {
				firstErr = err
			}
			continue
		}
		logging.Trace("Added directory watch", "path", dir)
	}
	return firstErr
}

// On Linux, fsnotify can send a removal error while holding the lock
// needed by WatchList and Close. Drain errors independently of both.
func watchFailures(watcher *fsnotify.Watcher) <-chan error {
	failed := make(chan error, 1)
	go func() {
		for err := range watcher.Errors {
			select {
			case failed <- err:
			default:
			}
		}
	}()
	return failed
}

func (s *subscriptions) change(event fsnotify.Event) {
	now := time.Now()
	name := filepath.Clean(event.Name)
	for _, item := range s.byName[name] {
		item.schedule(now)
	}
	if event.Has(fsnotify.Create | fsnotify.Remove | fsnotify.Rename) {
		for _, item := range s.byName[filepath.Dir(name)] {
			if item.Kind == "directory" {
				item.schedule(now)
			}
		}
	}
}

func (s *subscriptions) check(ctx context.Context, now time.Time, trustChanged bool) []int {
	if !now.Before(s.refill) {
		// Always finish the current directory, charging any excess to later rounds.
		s.budget = min(directoryBudget, s.budget+directoryBudget)
		s.refill = now.Add(time.Second)
	}
	var changed []int
	reconcile := false
	// Rotate after each directory so a busy or very large one cannot starve its peers.
	start := s.cursor
	for n := range s.items {
		if ctx.Err() != nil {
			return nil
		}
		i := (start + n) % len(s.items)
		item := s.items[i]
		if item.Kind == "trust" {
			if trustChanged {
				changed = append(changed, item.index)
			}
			continue
		}
		if now.Before(item.next) {
			continue
		}
		if item.Kind == "directory" {
			if s.budget <= 0 {
				continue
			}
			s.cursor = i + 1
		}
		before, event := item.seen, item.event
		s.budget -= item.sample(ctx)
		reconcile = true
		// The client may have read an intermediate state, even if both
		// samples match (e.g. a temporary entry appeared and disappeared).
		if before != item.seen || event {
			item.notified = time.Now()
			changed = append(changed, item.index)
		}
	}
	if reconcile {
		s.syncWatches()
	}
	return changed
}
