package backups

import (
	"database/sql"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

type handler struct {
	db *sql.DB
}

func Register(mux *http.ServeMux, db *sql.DB) error {
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS preference_backups (
			name TEXT PRIMARY KEY NOT NULL,
			saved_at INTEGER NOT NULL,
			data TEXT NOT NULL
		)`)
	if err != nil {
		return err
	}
	h := handler{db: db}
	mux.HandleFunc("GET /api/backups", h.read)
	mux.HandleFunc("POST /api/backups", h.change)
	return nil
}

func validName(name string) bool {
	return name != "" && utf8.ValidString(name) && utf8.RuneCountInString(name) <= 64 &&
		!strings.ContainsFunc(name, unicode.IsControl)
}

func writeError(w http.ResponseWriter, r *http.Request, action string, err error) {
	switch {
	case errors.Is(err, errInvalidChange):
		w.WriteHeader(http.StatusBadRequest)
	case errors.Is(err, sql.ErrNoRows):
		w.WriteHeader(http.StatusNotFound)
	case errors.Is(err, errDuplicate):
		w.WriteHeader(http.StatusConflict)
	default:
		if r.Context().Err() == nil {
			slog.Error("Preference backup operation failed", "action", action, "error", err)
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}
}

func (h handler) list(w http.ResponseWriter, r *http.Request) {
	list, err := listBackups(r.Context(), h.db)
	if err != nil {
		writeError(w, r, "list", err)
		return
	}
	response.WriteJSON(w, r, http.StatusOK, list)
}

func (h handler) read(w http.ResponseWriter, r *http.Request) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["name"]) > 1 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if !query.Has("name") {
		h.list(w, r)
		return
	}
	name := strings.TrimSpace(query.Get("name"))
	if !validName(name) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		return
	}
	var data []byte
	err = h.db.QueryRowContext(r.Context(), "SELECT data FROM preference_backups WHERE name = ?", name).Scan(&data)
	if err != nil {
		writeError(w, r, "read", err)
		return
	}
	response.WriteJSON(w, r, http.StatusOK, backupContent{Data: data})
}

func (h handler) change(w http.ResponseWriter, r *http.Request) {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return
	}
	var change backupChange
	body := http.MaxBytesReader(w, r.Body, 128<<10)
	if err := json.UnmarshalRead(body, &change, json.RejectUnknownMembers(true)); err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
		} else {
			w.WriteHeader(http.StatusBadRequest)
		}
		return
	}
	change.Name = strings.TrimSpace(change.Name)
	change.NewName = strings.TrimSpace(change.NewName)
	if !validName(change.Name) || change.Action == "rename" && !validName(change.NewName) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		return
	}
	if err := change.apply(r.Context(), h.db); err != nil {
		writeError(w, r, change.Action, err)
		return
	}
	h.list(w, r)
}
