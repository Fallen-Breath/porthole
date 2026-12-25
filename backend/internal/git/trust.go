package git

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

type trustedDirectory struct {
	Path  string `json:"path"`
	Scope string `json:"scope"`
}

type directories []trustedDirectory

func containsPath(dir, path string) bool {
	return dir == "/" || dir == path || strings.HasPrefix(path, dir+"/")
}

func (dirs directories) covers(path, scope string) bool {
	return slices.ContainsFunc(dirs, func(dir trustedDirectory) bool {
		if dir.Scope == "subtree" {
			return containsPath(dir.Path, path)
		}
		if dir.Path == path {
			return scope == "self" || scope == dir.Scope
		}
		return scope == "self" && dir.Scope == "children" && filepath.Dir(path) == dir.Path
	})
}

// Roles describe why this worktree needs a path, not what other repositories a rule covers.
type trustPath struct {
	Path string `json:"path"`
	Role string `json:"role"`
}

func (dirs directories) missing(tree worktree) []trustPath {
	return dirs.required(tree, trustedDirectory{Path: tree.root, Scope: "self"})
}

func (dirs directories) required(tree worktree, target trustedDirectory) []trustPath {
	var paths []trustPath
	if !dirs.covers(target.Path, target.Scope) {
		// Keep the actual worktree in the confirmation even when granting its parent.
		paths = append(paths, trustPath{Path: tree.root, Role: "worktree"})
	}
	// Internal Git data belongs to this worktree even with a self-only grant.
	if !containsPath(tree.root, tree.commonDir) && !dirs.covers(tree.commonDir, "self") {
		role := "git"
		if tree.commonDir != tree.gitDir {
			role = "sharedGit"
		}
		paths = append(paths, trustPath{Path: tree.commonDir, Role: role})
	}
	// A linked worktree's own Git directory normally lives under the shared one.
	if !containsPath(tree.root, tree.gitDir) && !containsPath(tree.commonDir, tree.gitDir) && !dirs.covers(tree.gitDir, "self") {
		paths = append(paths, trustPath{Path: tree.gitDir, Role: "worktreeGit"})
	}
	return paths
}

type service struct {
	db         *sql.DB
	binary     string
	slots      chan struct{}
	diffSlots  chan struct{}
	diffDir    string
	configSlot chan struct{}

	// Publish an immutable list after each commit. Never hold mu during a scan or query.
	mu           sync.Mutex
	checkedGit   gitBinary
	trusted      directories
	active       map[*query]struct{}
	trustChanged []func()
}

func newService(db *sql.DB, dataDir string) (*service, error) {
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS trusted_directories (
		path TEXT PRIMARY KEY NOT NULL,
		scope TEXT NOT NULL
	)`); err != nil {
		return nil, err
	}
	rows, err := db.Query("SELECT path, scope FROM trusted_directories ORDER BY path")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	s := &service{
		db: db, slots: make(chan struct{}, 4), configSlot: make(chan struct{}, 1),
		diffSlots: make(chan struct{}, 2), diffDir: filepath.Join(dataDir, "git-diff-tmp"),
		active: make(map[*query]struct{}),
	}
	for rows.Next() {
		var dir trustedDirectory
		if err := rows.Scan(&dir.Path, &dir.Scope); err != nil {
			return nil, err
		}
		s.trusted = append(s.trusted, dir)
	}
	return s, rows.Err()
}

func (s *service) directories() directories {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.trusted
}

type trustRequest struct {
	Action    string      `json:"action"`
	Path      string      `json:"path"`
	Scope     string      `json:"scope,omitzero"`
	Parent    bool        `json:"parent,omitzero"`
	Confirmed []trustPath `json:"confirmed,omitzero"`
}

func (req trustRequest) valid() bool {
	if !absolute(req.Path) {
		return false
	}
	if req.Parent && (req.Action != "addRepository" || req.Scope == "self") {
		return false
	}
	switch req.Action {
	case "remove", "preview":
		return req.Scope == "" && req.Confirmed == nil
	case "addDirectory", "addRepository":
		return len(req.Confirmed) > 0 && (req.Scope == "self" || req.Scope == "children" || req.Scope == "subtree")
	default:
		return false
	}
}

var errChanged = errors.New("trust targets changed")

func (s *service) grant(ctx context.Context, req trustRequest) ([]trustPath, error) {
	var tree worktree
	var paths []trustPath
	target := trustedDirectory{Scope: req.Scope}
	if req.Action == "addRepository" {
		var err error
		tree, err = resolveWorktree(req.Path)
		if err != nil {
			return nil, errMetadata
		}
		target.Path = tree.root
		if req.Parent {
			target.Path = filepath.Dir(tree.root)
		}
	} else {
		path, err := actualDirectory(req.Path)
		if err != nil {
			return nil, errMetadata
		}
		target.Path = path
		paths = []trustPath{{Path: path, Role: "directory"}}
		if req.Action == "preview" {
			return paths, nil
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if req.Action == "addRepository" {
		// A concurrent grant may cover this repository but not the requested scope.
		paths = s.trusted.required(tree, target)
		if len(paths) == 0 {
			return nil, nil // Already granted on another device.
		}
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
		rule := trustedDirectory{Path: p.Path, Scope: "self"}
		if p.Role == "directory" || p.Role == "worktree" {
			rule = target
		} else if next.covers(p.Path, "self") {
			// The parent grant already includes this Git directory.
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO trusted_directories(path, scope) VALUES (?, ?)
			ON CONFLICT(path) DO UPDATE SET scope = excluded.scope`, rule.Path, rule.Scope); err != nil {
			return nil, err
		}
		next = slices.DeleteFunc(next, func(dir trustedDirectory) bool { return dir.Path == rule.Path })
		next = append(next, rule)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	slices.SortFunc(next, func(a, b trustedDirectory) int { return strings.Compare(a.Path, b.Path) })
	if s.publish(next) {
		slog.Info("User updated Git trust rule", logging.Client(ctx), "path", target.Path, "scope", target.Scope)
	}
	return nil, nil
}

func (s *service) revoke(ctx context.Context, path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec("DELETE FROM trusted_directories WHERE path = ?", path); err != nil {
		return err
	}
	next := slices.DeleteFunc(slices.Clone(s.trusted), func(dir trustedDirectory) bool { return dir.Path == path })
	if s.publish(next) {
		slog.Info("User removed Git trust rule", logging.Client(ctx), "path", path)
	}
	return nil
}

// Called with mu held. Replacing a rule can narrow its scope just like a removal.
func (s *service) publish(next directories) bool {
	if slices.Equal(next, s.trusted) {
		return false
	}
	s.trusted = next
	for q := range s.active {
		if len(next.missing(q.tree)) != 0 {
			q.cancel(errUntrusted)
		}
	}
	for _, notify := range s.trustChanged {
		notify()
	}
	return true
}
