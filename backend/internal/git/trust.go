package git

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

type directories []string

func covers(dir, path string) bool {
	return dir == "/" || dir == path || strings.HasPrefix(path, dir+"/")
}

func (dirs directories) covers(path string) bool {
	return slices.ContainsFunc(dirs, func(dir string) bool { return covers(dir, path) })
}

func (dirs directories) allows(tree worktree) bool {
	return dirs.covers(tree.root) && dirs.covers(tree.gitDir) && dirs.covers(tree.commonDir)
}

type service struct {
	db         *sql.DB
	slots      chan struct{}
	configSlot chan struct{}

	// Publish an immutable list after each commit. Never hold mu during a scan or query.
	mu         sync.Mutex
	checkedGit string
	trusted    directories
	active     map[*query]struct{}
}

func newService(db *sql.DB) (*service, error) {
	if _, err := db.Exec("CREATE TABLE IF NOT EXISTS trusted_directories (path TEXT PRIMARY KEY NOT NULL)"); err != nil {
		return nil, err
	}
	rows, err := db.Query("SELECT path FROM trusted_directories ORDER BY path")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	s := &service{
		db: db, slots: make(chan struct{}, 4), configSlot: make(chan struct{}, 1),
		active: make(map[*query]struct{}),
	}
	for rows.Next() {
		var path string
		if err := rows.Scan(&path); err != nil {
			return nil, err
		}
		s.trusted = append(s.trusted, path)
	}
	return s, rows.Err()
}

func (s *service) directories() directories {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.trusted
}

// Roles describe why the current request needs each path. Trust itself is per directory.
type trustPath struct {
	Path string `json:"path"`
	Role string `json:"role"`
}

type trustRequest struct {
	Action    string      `json:"action"`
	Path      string      `json:"path"`
	Scope     string      `json:"scope,omitzero"`
	Confirmed []trustPath `json:"confirmed,omitzero"`
}

func (req trustRequest) valid() bool {
	if !absolute(req.Path) {
		return false
	}
	if req.Action == "remove" {
		return req.Scope == "" && req.Confirmed == nil
	}
	if req.Scope != "directory" && req.Scope != "worktree" && req.Scope != "parent" {
		return false
	}
	return req.Action == "preview" && req.Confirmed == nil || req.Action == "add" && len(req.Confirmed) > 0
}

func (req trustRequest) targets() ([]trustPath, error) {
	if req.Scope == "directory" {
		path, err := actualDirectory(req.Path)
		return []trustPath{{Path: path, Role: req.Scope}}, err
	}
	tree, err := resolveWorktree(req.Path)
	if err != nil {
		return nil, err
	}
	root := tree.root
	if req.Scope == "parent" {
		root = filepath.Dir(root)
	}
	paths := []trustPath{{Path: root, Role: req.Scope}}
	if !covers(root, tree.commonDir) {
		role := "git"
		if tree.commonDir != tree.gitDir {
			role = "sharedGit"
		}
		paths = append(paths, trustPath{Path: tree.commonDir, Role: role})
	}
	// A linked worktree's own Git directory normally lives under the shared one.
	if !covers(root, tree.gitDir) && !covers(tree.commonDir, tree.gitDir) {
		paths = append(paths, trustPath{Path: tree.gitDir, Role: "worktreeGit"})
	}
	return paths, nil
}

var errChanged = errors.New("trust targets changed")

func (s *service) grant(ctx context.Context, req trustRequest) ([]trustPath, error) {
	paths, err := req.targets()
	if err != nil {
		return nil, errMetadata
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if req.Scope != "directory" {
		paths = slices.DeleteFunc(paths, func(p trustPath) bool { return s.trusted.covers(p.Path) })
	}
	if req.Action == "preview" {
		return paths, nil
	}
	if !slices.Equal(paths, req.Confirmed) {
		return paths, errChanged
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	next := slices.Clone(s.trusted)
	for _, p := range paths {
		if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO trusted_directories(path) VALUES (?)", p.Path); err != nil {
			return nil, err
		}
		next = append(next, p.Path)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	slices.Sort(next)
	s.trusted = slices.Compact(next)
	return nil, nil
}

func (s *service) revoke(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec("DELETE FROM trusted_directories WHERE path = ?", path); err != nil {
		return err
	}
	s.trusted = slices.DeleteFunc(slices.Clone(s.trusted), func(dir string) bool { return dir == path })
	for q := range s.active {
		if !s.trusted.allows(q.tree) {
			q.cancel(errUntrusted)
		}
	}
	return nil
}
