package locations

import (
	"context"
	"database/sql"
	"time"
)

type recentDirectory struct {
	Path     string `json:"path"`
	OpenedAt int64  `json:"openedAt"`
}

type recentList struct {
	Directories []recentDirectory `json:"directories"`
}

type recentChange struct {
	Action string `json:"action"`
	Path   string `json:"path"`
}

func readRecentDirectories(ctx context.Context, db *sql.DB) (recentList, error) {
	var list recentList
	rows, err := db.QueryContext(ctx, "SELECT path, opened_at FROM recent_directories ORDER BY opened_at DESC, rowid DESC")
	if err != nil {
		return list, err
	}
	defer rows.Close()
	for rows.Next() {
		var d recentDirectory
		if err := rows.Scan(&d.Path, &d.OpenedAt); err != nil {
			return list, err
		}
		list.Directories = append(list.Directories, d)
	}
	return list, rows.Err()
}

func (change recentChange) valid() bool {
	switch change.Action {
	case "open", "remove":
		return validPath(change.Path)
	case "clear":
		return change.Path == ""
	default:
		return false
	}
}

func (change recentChange) apply(ctx context.Context, db *sql.DB) (*recentDirectory, error) {
	var err error
	switch change.Action {
	case "open":
		opened := &recentDirectory{Path: change.Path, OpenedAt: time.Now().UnixMilli()}
		// A new rowid also puts the last open first within the same millisecond.
		_, err = db.ExecContext(ctx, "INSERT OR REPLACE INTO recent_directories (path, opened_at) VALUES (?, ?)",
			opened.Path, opened.OpenedAt)
		return opened, err
	case "remove":
		_, err = db.ExecContext(ctx, "DELETE FROM recent_directories WHERE path = ?", change.Path)
	case "clear":
		_, err = db.ExecContext(ctx, "DELETE FROM recent_directories")
	}
	return nil, err
}
