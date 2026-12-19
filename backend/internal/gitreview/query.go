package gitreview

import (
	"context"
	"errors"
)

var errUntrusted = errors.New("repository is not trusted")

type query struct {
	path   string
	tree   worktree
	ctx    context.Context
	cancel context.CancelCauseFunc
}

func (s *service) begin(ctx context.Context, path, root string) (*query, error) {
	tree, err := resolveWorktree(path)
	if err != nil || tree.root != root {
		return nil, errChanged
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.trusted.allows(tree) {
		return nil, errUntrusted
	}
	ctx, cancel := context.WithCancelCause(ctx)
	q := &query{path: path, tree: tree, ctx: ctx, cancel: cancel}
	s.active[q] = struct{}{}
	return q, nil
}

func (s *service) run(ctx context.Context, path, root string, slots chan struct{}, execute func(*query) error) error {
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

	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-q.ctx.Done():
		return context.Cause(q.ctx)
	}
	err = execute(q)
	if cause := context.Cause(q.ctx); cause != nil {
		return cause
	}
	return err
}
