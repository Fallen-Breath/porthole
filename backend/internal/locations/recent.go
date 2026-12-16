package locations

import (
	"context"
	"database/sql"
	"io/fs"
	"strings"
	"time"
)

const (
	recentDirectoryLimit = 50
	recentFileLimit      = 100 // Per root.
)

type recentItem struct {
	Path     string `json:"path"`
	OpenedAt int64  `json:"openedAt"`
}

type recentDirectories struct {
	Directories []recentItem `json:"directories"`
	HasFiles    bool         `json:"hasFiles"`
}

type recentFiles struct {
	Files []recentItem `json:"files"`
}

type recentChange struct {
	Action string `json:"action"`
	Path   string `json:"path"`

	root string // Empty for directory history.
}

func readRecentDirectories(ctx context.Context, db *sql.DB) (recentDirectories, error) {
	var list recentDirectories
	err := db.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM recent_files)").Scan(&list.HasFiles)
	if err != nil {
		return list, err
	}
	list.Directories, err = readRecent(db.QueryContext(ctx,
		"SELECT path, opened_at FROM recent_directories ORDER BY opened_at DESC, rowid DESC"))
	return list, err
}

func readRecentFiles(ctx context.Context, db *sql.DB, root string) (recentFiles, error) {
	items, err := readRecent(db.QueryContext(ctx,
		"SELECT path, opened_at FROM recent_files WHERE root = ? ORDER BY opened_at DESC, rowid DESC", root))
	return recentFiles{Files: items}, err
}

func readRecent(rows *sql.Rows, err error) ([]recentItem, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var items []recentItem
	for rows.Next() {
		var item recentItem
		if err := rows.Scan(&item.Path, &item.OpenedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (change recentChange) valid() bool {
	switch change.Action {
	case "open", "remove":
		if change.root != "" {
			return fs.ValidPath(change.Path) && change.Path != "." && !strings.ContainsRune(change.Path, 0)
		}
		return validPath(change.Path)
	case "clear":
		return change.Path == ""
	default:
		return false
	}
}

func (change recentChange) apply(ctx context.Context, db *sql.DB) (*recentItem, error) {
	var err error
	switch change.Action {
	case "open":
		return change.recordOpen(ctx, db)
	case "remove":
		if change.root == "" {
			_, err = db.ExecContext(ctx, "DELETE FROM recent_directories WHERE path = ?", change.Path)
		} else {
			_, err = db.ExecContext(ctx, "DELETE FROM recent_files WHERE root = ? AND path = ?", change.root, change.Path)
		}
	case "clear":
		if change.root == "" {
			return nil, clearHistory(ctx, db)
		}
		_, err = db.ExecContext(ctx, "DELETE FROM recent_files WHERE root = ?", change.root)
	}
	return nil, err
}

func (change recentChange) recordOpen(ctx context.Context, db *sql.DB) (*recentItem, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// A new rowid also puts the last open first within the same millisecond.
	opened := &recentItem{Path: change.Path, OpenedAt: time.Now().UnixMilli()}
	if change.root == "" {
		_, err = tx.ExecContext(ctx, "INSERT OR REPLACE INTO recent_directories (path, opened_at) VALUES (?, ?)",
			opened.Path, opened.OpenedAt)
		if err == nil {
			_, err = tx.ExecContext(ctx, `DELETE FROM recent_directories WHERE rowid IN (
				SELECT rowid FROM recent_directories ORDER BY opened_at DESC, rowid DESC LIMIT -1 OFFSET ?
			)`, recentDirectoryLimit)
		}
	} else {
		_, err = tx.ExecContext(ctx, "INSERT OR REPLACE INTO recent_files (root, path, opened_at) VALUES (?, ?, ?)",
			change.root, opened.Path, opened.OpenedAt)
		if err == nil {
			_, err = tx.ExecContext(ctx, `DELETE FROM recent_files WHERE rowid IN (
				SELECT rowid FROM recent_files WHERE root = ? ORDER BY opened_at DESC, rowid DESC LIMIT -1 OFFSET ?
			)`, change.root, recentFileLimit)
		}
	}
	if err != nil {
		return nil, err
	}
	return opened, tx.Commit()
}

func clearHistory(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "DELETE FROM recent_directories; DELETE FROM recent_files"); err != nil {
		return err
	}
	return tx.Commit()
}
