package search

import (
	"bufio"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

func (req contentSearchRequest) readContent(ctx context.Context, program string, args []string, yield func(contentHit) error) (string, error) {
	end := "complete"
	summary := false
	warned, err := run(ctx, command(ctx, program, req.Root, args...), func(out io.Reader) error {
		reader := bufio.NewReaderSize(out, 64<<10)
		for ctx.Err() == nil {
			record, err := readRecord(reader)
			switch err {
			case io.EOF:
				return nil
			case errLargeRecord:
				end = "recordLimit"
				continue
			case nil:
			default:
				return err
			}
			var msg rgMessage
			if err := json.Unmarshal(record, &msg); err != nil {
				// Decoder errors may quote the matching line or search term.
				return fmt.Errorf("invalid ripgrep JSON (%T)", err)
			}
			switch msg.Type {
			case "summary":
				summary = true
			case "match":
				hit, ok := msg.hit()
				if !ok {
					if end == "complete" {
						end = "incomplete"
					}
					continue
				}
				if err := yield(hit); err != nil {
					return err
				}
			}
		}
		return ctx.Err()
	})
	if err != nil {
		return "", err
	}
	if !summary {
		if !warned {
			return "", io.ErrUnexpectedEOF
		}
		// Bad expressions and globs both fail before the summary. Only
		// recheck the expression on this ambiguous error path.
		if len(req.Include)+len(req.Exclude) != 0 {
			if req.Regex {
				probe := command(ctx, program, req.Root, append(req.matchOptions(), "--", "-")...)
				var exit *exec.ExitError
				if errors.As(probe.Run(), &exit) && exit.ExitCode() == 2 {
					return "", errInvalidPattern
				}
			}
			return "", errInvalidGlob
		}
		return "", errInvalidPattern
	}
	if warned && end == "complete" {
		end = "incomplete"
	}
	return end, nil
}

type contentResults struct {
	send     func(contentSearchBatch) error
	batch    contentSearchBatch
	total    int
	buffered int
	flushAt  <-chan time.Time
}

var errResultLimit = errors.New("content result limit reached")

func (results *contentResults) add(hit contentHit) error {
	if results.total == maxResultLines {
		return errResultLimit
	}
	group := results.batch.Files
	if len(group) == 0 || group[len(group)-1].Path != hit.path {
		group = append(group, contentFile{Path: hit.path})
		results.batch.Files = group
	}
	last := &group[len(group)-1]
	last.Lines = append(last.Lines, hit.line)
	results.total++
	results.buffered++
	if results.total == 1 || results.buffered == 64 {
		return results.flush()
	}
	if results.buffered == 1 {
		results.flushAt = time.After(40 * time.Millisecond)
	}
	return nil
}

func (results *contentResults) flush() error {
	if results.buffered == 0 {
		return nil
	}
	logging.Trace("Content search result batch", "lines", results.buffered)
	err := results.send(results.batch)
	results.batch = contentSearchBatch{}
	results.buffered = 0
	results.flushAt = nil
	return err
}

// Only positive globs with .gitignore enabled require the second walk.
// The coordinator owns both maps. A path can be seen before or after its
// matches, and a missing path is only known to be excluded at EOF.
type pathFilter struct {
	allowed      map[string]struct{}
	pending      map[string][]contentLine
	pathBytes    int
	pendingBytes int
	ahead        int
}

func (hit contentHit) pendingSize() int {
	return len(hit.path) + len(hit.line.Preview) + 16*len(hit.line.Highlights) + 128
}

func (filter *pathFilter) confirm(path string, results *contentResults) error {
	filter.allowed[path] = struct{}{}
	for _, line := range filter.pending[path] {
		hit := contentHit{path, line}
		filter.pendingBytes -= hit.pendingSize()
		if err := results.add(hit); err != nil {
			return err
		}
	}
	delete(filter.pending, path)
	return nil
}

func (req contentSearchRequest) scan(parent context.Context, program string, results *contentResults) (string, error) {
	args, checkPaths, err := req.arguments()
	if err != nil {
		return "", err
	}
	logging.Trace("Content search started", "root", req.Root, "subdir", req.Subdir, "regex", req.Regex, "checkPaths", checkPaths)
	ctx, cancel := context.WithCancel(parent)
	var workers sync.WaitGroup
	defer func() {
		cancel()
		workers.Wait()
	}()

	hits := make(chan contentHit)
	resume := make(chan struct{})
	if !checkPaths {
		close(resume)
	}
	var bodyEnd string
	var bodyErr error
	workers.Go(func() {
		defer close(hits)
		bodyEnd, bodyErr = req.readContent(ctx, program, args, func(hit contentHit) error {
			select {
			case hits <- hit:
			case <-ctx.Done():
				return ctx.Err()
			}
			// Wait before decoding another (possibly very large) record.
			select {
			case <-resume:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	})

	var filter pathFilter
	var paths <-chan string
	var partial bool
	var pathErr error
	startEnumeration := func() {
		allowed := make(chan string, 256)
		paths = allowed
		filter.allowed = make(map[string]struct{})
		filter.pending = make(map[string][]contentLine)
		workers.Go(func() {
			defer close(allowed)
			partial, pathErr = enumerate(ctx, program, req.searchScope, func(path string) error {
				if req.Subdir != "" && !strings.HasPrefix(path, req.Subdir+"/") {
					return nil
				}
				select {
				case allowed <- path:
					return nil
				case <-ctx.Done():
					return ctx.Err()
				}
			})
		})
	}

	for hits != nil || paths != nil {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-results.flushAt:
			if err := results.flush(); err != nil {
				return "", err
			}
		case path, ok := <-paths:
			if !ok {
				paths = nil
				filter.pending = nil
				close(resume)
				if pathErr != nil {
					return "", pathErr
				}
				continue
			}
			filter.pathBytes += len(path) + 64
			if filter.pathBytes > maxPathSetSize {
				return "pathLimit", nil
			}
			if err := filter.confirm(path, results); err != nil {
				return "", err
			}
		case hit, ok := <-hits:
			if !ok {
				hits = nil
				if bodyErr != nil {
					return "", bodyErr
				}
				continue
			}
			if checkPaths && filter.allowed == nil {
				startEnumeration()
			}
			_, allowed := filter.allowed[hit.path]
			if !checkPaths || allowed {
				if err := results.add(hit); err != nil {
					return "", err
				}
			} else if paths != nil {
				filter.pending[hit.path] = append(filter.pending[hit.path], hit.line)
				filter.pendingBytes += hit.pendingSize()
			}
			if paths == nil {
				continue
			}
			filter.ahead++
			if filter.ahead < maxAheadLines && filter.pendingBytes < maxPendingSize {
				select {
				case resume <- struct{}{}:
				case <-ctx.Done():
					return "", ctx.Err()
				}
			}
		}
	}
	if partial && bodyEnd == "complete" {
		bodyEnd = "incomplete"
	}
	return bodyEnd, nil
}
