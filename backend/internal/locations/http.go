package locations

import (
	"database/sql"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/response"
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
		);
		CREATE TABLE IF NOT EXISTS recent_files (
			root TEXT NOT NULL,
			path TEXT NOT NULL,
			opened_at INTEGER NOT NULL,
			PRIMARY KEY (root, path)
		)`)
	if err != nil {
		return err
	}
	h := handler{db: db}
	mux.HandleFunc("GET /api/favorites", h.favorites)
	mux.HandleFunc("POST /api/favorites", h.favorites)
	mux.HandleFunc("GET /api/recent-directories", h.recentDirectories)
	mux.HandleFunc("POST /api/recent-directories", h.recentDirectories)
	mux.HandleFunc("GET /api/recent-files", h.recentFiles)
	mux.HandleFunc("POST /api/recent-files", h.recentFiles)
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
	return filepath.IsAbs(path) && utf8.ValidString(path) && !strings.ContainsRune(path, 0)
}

func storageError(w http.ResponseWriter, r *http.Request, message string, err error) {
	if r.Context().Err() == nil {
		slog.Error(message, "method", r.Method, "endpoint", r.URL.Path, "error", err)
	}
	w.WriteHeader(http.StatusServiceUnavailable)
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
		if change == nil {
			storageError(w, r, "Failed to read favorites", err)
		} else {
			storageError(w, r, "Failed to update favorites", err)
		}
		return
	}
	response.WriteJSON(w, r, http.StatusOK, list)
}

func (h handler) recentDirectories(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		h.changeRecent(w, r, "")
		return
	}
	list, err := readRecentDirectories(r.Context(), h.db)
	if err != nil {
		storageError(w, r, "Failed to read recent directories", err)
		return
	}
	response.WriteJSON(w, r, http.StatusOK, list)
}

func (h handler) recentFiles(w http.ResponseWriter, r *http.Request) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	root := query.Get("root")
	if err != nil || len(query["root"]) != 1 || !validPath(root) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if r.Method == http.MethodPost {
		h.changeRecent(w, r, root)
		return
	}
	list, err := readRecentFiles(r.Context(), h.db, root)
	if err != nil {
		storageError(w, r, "Failed to read recent files", err)
		return
	}
	response.WriteJSON(w, r, http.StatusOK, list)
}

func (h handler) changeRecent(w http.ResponseWriter, r *http.Request, root string) {
	change := recentChange{root: root}
	if !readChange(w, r, &change) {
		return
	}
	opened, err := change.apply(r.Context(), h.db)
	if err != nil {
		switch {
		case root != "":
			storageError(w, r, "Failed to update recent files", err)
		case change.Action == "clear":
			storageError(w, r, "Failed to clear recent directories and files", err)
		default:
			storageError(w, r, "Failed to update recent directories", err)
		}
		return
	}
	if opened != nil {
		response.WriteJSON(w, r, http.StatusOK, opened)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
