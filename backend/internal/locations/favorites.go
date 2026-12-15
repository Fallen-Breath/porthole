package locations

import (
	"context"
	"database/sql"
	"errors"
	"slices"
)

var errFavoriteRemoved = errors.New("favorite no longer exists")

var colors = []string{"teal", "blue", "amber", "violet", "slate"}

type favorite struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Color string `json:"color"`

	position int
}

type favoriteList struct {
	Favorites []favorite `json:"favorites"`
}

type favoriteChange struct {
	Action string   `json:"action"`
	Path   string   `json:"path"`
	Name   *string  `json:"name"`
	Color  string   `json:"color"`
	Paths  []string `json:"paths"`
}

func (change favoriteChange) valid() bool {
	switch change.Action {
	case "add", "remove":
		return validPath(change.Path)
	case "edit":
		return validPath(change.Path) && change.Name != nil && slices.Contains(colors, change.Color)
	case "order":
		seen := make(map[string]bool)
		for _, path := range change.Paths {
			if seen[path] || !validPath(path) {
				return false
			}
			seen[path] = true
		}
		return change.Paths != nil
	default:
		return false
	}
}

func favorites(ctx context.Context, db *sql.DB, change *favoriteChange) (favoriteList, error) {
	var list favoriteList
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return list, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, "SELECT path, name, color, position FROM favorites ORDER BY position")
	if err != nil {
		return list, err
	}
	defer rows.Close()
	for rows.Next() {
		var f favorite
		if err := rows.Scan(&f.Path, &f.Name, &f.Color, &f.position); err != nil {
			return list, err
		}
		list.Favorites = append(list.Favorites, f)
	}
	if err := rows.Err(); err != nil {
		return list, err
	}
	if change != nil {
		if err := list.apply(ctx, tx, *change); err != nil {
			return list, err
		}
	}
	return list, tx.Commit()
}

func (list *favoriteList) apply(ctx context.Context, tx *sql.Tx, change favoriteChange) error {
	items := list.Favorites
	if change.Action == "order" {
		return reorder(ctx, tx, items, change.Paths)
	}

	i := slices.IndexFunc(items, func(f favorite) bool { return f.Path == change.Path })
	switch change.Action {
	case "add":
		if i >= 0 {
			return nil
		}
		f := favorite{Path: change.Path, Color: colors[len(items)%len(colors)]}
		if len(items) > 0 {
			f.position = items[len(items)-1].position + 1
		}
		list.Favorites = append(items, f)
		_, err := tx.ExecContext(ctx, "INSERT INTO favorites (path, name, color, position) VALUES (?, ?, ?, ?)",
			f.Path, f.Name, f.Color, f.position)
		return err
	case "remove":
		if i < 0 {
			return nil
		}
		list.Favorites = slices.Delete(items, i, i+1)
		_, err := tx.ExecContext(ctx, "DELETE FROM favorites WHERE path = ?", change.Path)
		return err
	case "edit":
		if i < 0 {
			return errFavoriteRemoved
		}
		items[i].Name, items[i].Color = *change.Name, change.Color
		_, err := tx.ExecContext(ctx, "UPDATE favorites SET name = ?, color = ? WHERE path = ?",
			items[i].Name, items[i].Color, change.Path)
		return err
	}
	return nil
}

func reorder(ctx context.Context, tx *sql.Tx, items []favorite, paths []string) error {
	// Another device may have added or removed favorites since the list was loaded.
	// Only reuse positions belonging to paths present in both lists.
	index := make(map[string]int, len(items))
	for i, item := range items {
		index[item.Path] = i
	}
	var slots []int
	var ordered []favorite
	for _, path := range paths {
		if i, ok := index[path]; ok {
			slots = append(slots, i)
			ordered = append(ordered, items[i])
		}
	}
	slices.Sort(slots)
	for i, slot := range slots {
		f := ordered[i]
		if items[slot].Path == f.Path {
			continue
		}
		f.position = items[slot].position
		items[slot] = f
		if _, err := tx.ExecContext(ctx, "UPDATE favorites SET position = ? WHERE path = ?", f.position, f.Path); err != nil {
			return err
		}
	}
	return nil
}
