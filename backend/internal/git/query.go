package git

import (
	"context"
	"errors"
	"time"
)

const (
	maxQueries    = 64 // Includes queued work across all browser tabs.
	readTimeout   = 2 * time.Minute
	configTimeout = 10 * time.Second
)

var (
	errUntrusted = errors.New("repository is not trusted")
	errBusy      = errors.New("too many Git queries")
)

type query struct {
	program gitBinary
	path    string
	tree    worktree
	ctx     context.Context
	cancel  context.CancelCauseFunc
}

func (s *service) begin(ctx context.Context, path, root string) (*query, error) {
	tree, err := resolveWorktree(path)
	if err != nil || tree.root != root {
		return nil, errChanged
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.trusted.missing(tree)) != 0 {
		return nil, errUntrusted
	}
	if len(s.active) >= maxQueries {
		return nil, errBusy
	}
	ctx, cancel := context.WithCancelCause(ctx)
	q := &query{path: path, tree: tree, ctx: ctx, cancel: cancel}
	s.active[q] = struct{}{}
	return q, nil
}

func (s *service) run(ctx context.Context, path, root string, timeout time.Duration, execute func(*query) error, slots ...chan struct{}) error {
	// Queueing and all subprocesses share the same deadline.
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	q, err := s.begin(ctx, path, root)
	if err != nil {
		return err
	}
	defer func() {
		s.mu.Lock()
		delete(s.active, q)
		s.mu.Unlock()
		q.cancel(nil)
	}()

	// Reserve a comparison slot before competing with ordinary reads.
	for _, slot := range slots {
		select {
		case slot <- struct{}{}:
			defer func() { <-slot }()
		case <-q.ctx.Done():
			return context.Cause(q.ctx)
		}
	}
	q.program, err = s.findGit(q.ctx)
	if err == nil {
		err = execute(q)
	}
	if cause := context.Cause(q.ctx); cause != nil {
		return cause
	}
	return err
}
