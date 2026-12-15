package locations

import (
	"database/sql"
	"encoding/json/v2"
	"errors"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
)

type handler struct {
	db *sql.DB
}

func Register(mux *http.ServeMux, db *sql.DB) error {
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS favorites (
			path TEXT PRIMARY KEY NOT NULL,
			name TEXT NOT NULL,
			color TEXT NOT NULL,
			position INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS recent_directories (
			path TEXT PRIMARY KEY NOT NULL,
			opened_at INTEGER NOT NULL
		)`)
	if err != nil {
		return err
	}
	h := handler{db: db}
	mux.HandleFunc("GET /api/favorites", h.favorites)
	mux.HandleFunc("POST /api/favorites", h.favorites)
	mux.HandleFunc("GET /api/recent-directories", h.recentDirectories)
	mux.HandleFunc("POST /api/recent-directories", h.changeRecentDirectories)
	return nil
}

func readChange(w http.ResponseWriter, r *http.Request, change interface{ valid() bool }) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return false
	}
	if err := json.UnmarshalRead(r.Body, change, json.RejectUnknownMembers(true)); err != nil || !change.valid() {
		w.WriteHeader(http.StatusBadRequest)
		return false
	}
	return true
}

func validPath(path string) bool {
	return filepath.IsAbs(path) && !strings.ContainsRune(path, 0)
}

func (h handler) favorites(w http.ResponseWriter, r *http.Request) {
	var change *favoriteChange
	if r.Method == http.MethodPost {
		change = &favoriteChange{}
		if !readChange(w, r, change) {
			return
		}
	}

	list, err := favorites(r.Context(), h.db, change)
	if errors.Is(err, errFavoriteRemoved) {
		w.WriteHeader(http.StatusConflict)
		return
	}
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.MarshalWrite(w, list)
}

func (h handler) recentDirectories(w http.ResponseWriter, r *http.Request) {
	list, err := readRecentDirectories(r.Context(), h.db)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.MarshalWrite(w, list)
}

func (h handler) changeRecentDirectories(w http.ResponseWriter, r *http.Request) {
	var change recentChange
	if !readChange(w, r, &change) {
		return
	}
	opened, err := change.apply(r.Context(), h.db)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if opened != nil {
		w.Header().Set("Content-Type", "application/json")
		json.MarshalWrite(w, opened)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
