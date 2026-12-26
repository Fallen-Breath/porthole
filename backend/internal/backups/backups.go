package backups

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"errors"
	"time"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

var (
	errDuplicate     = errors.New("backup name already in use")
	errInvalidChange = errors.New("invalid backup change")
)

type backup struct {
	Name    string `json:"name"`
	SavedAt int64  `json:"savedAt"`
}

type backupList struct {
	Backups []backup `json:"backups"`
}

type backupContent struct {
	Data jsontext.Value `json:"data"`
}

type backupChange struct {
	Action  string         `json:"action"`
	Name    string         `json:"name"`
	NewName string         `json:"newName"`
	Data    jsontext.Value `json:"data"`
}

func (change backupChange) apply(ctx context.Context, db *sql.DB) error {
	var result sql.Result
	var err error
	switch change.Action {
	case "save":
		if change.Data.Kind() != '{' || change.Data.Compact() != nil {
			return errInvalidChange
		}
		_, err = db.ExecContext(ctx, "INSERT OR REPLACE INTO preference_backups (name, saved_at, data) VALUES (?, ?, ?)",
			change.Name, time.Now().UnixMilli(), string(change.Data))
		return err
	case "rename":
		result, err = db.ExecContext(ctx, "UPDATE preference_backups SET name = ? WHERE name = ?", change.NewName, change.Name)
		if cause, ok := errors.AsType[*sqlite.Error](err); ok && cause.Code() == sqlite3.SQLITE_CONSTRAINT_PRIMARYKEY {
			return errDuplicate
		}
	case "delete":
		result, err = db.ExecContext(ctx, "DELETE FROM preference_backups WHERE name = ?", change.Name)
	default:
		return errInvalidChange
	}
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return sql.ErrNoRows
	}
	return err
}

func listBackups(ctx context.Context, db *sql.DB) (backupList, error) {
	var list backupList
	rows, err := db.QueryContext(ctx, "SELECT name, saved_at FROM preference_backups ORDER BY saved_at DESC, rowid DESC")
	if err != nil {
		return list, err
	}
	defer rows.Close()
	for rows.Next() {
		var item backup
		if err := rows.Scan(&item.Name, &item.SavedAt); err != nil {
			return list, err
		}
		list.Backups = append(list.Backups, item)
	}
	return list, rows.Err()
}
