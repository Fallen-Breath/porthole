package files

import (
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

type fileFailure struct {
	Root  string `json:"root,omitzero"`
	Size  int64  `json:"size,omitzero"`
	Error string `json:"error"`
}

func ListDirectory(defaultDirectory string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		listDirectory(w, r, defaultDirectory)
	}
}

func listDirectory(w http.ResponseWriter, r *http.Request, defaultDirectory string) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	var initialRoot string
	if r.URL.RawQuery == "" {
		// Return the initial path even if the directory can no longer be opened.
		initialRoot = defaultDirectory
		query.Set("root", initialRoot)
	} else if err != nil || len(query["root"]) != 1 || len(query["path"]) > 1 {
		writeFileError(w, r, errInvalidPath, fileFailure{})
		return
	}

	listing, err := readDirectory(r.Context(), fileRequest{
		root: query.Get("root"),
		path: query.Get("path"),
	})
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		writeFileError(w, r, err, fileFailure{Root: initialRoot})
		return
	}
	if listing.Root == "" {
		listing.Root = initialRoot
	}
	path := query.Get("root")
	if subdir := query.Get("path"); subdir != "" {
		path = strings.TrimSuffix(path, "/") + "/" + subdir
	}
	slog.Debug("Directory read", "path", path, "entries", len(listing.Entries), "incomplete", listing.Incomplete)
	response.WriteJSON(w, r, http.StatusOK, listing)
}

func openRequestedFile(r *http.Request) (*RegularFile, error) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["root"]) != 1 || len(query["path"]) != 1 {
		return nil, errInvalidPath
	}
	return OpenRegularFile(r.Context(), query.Get("root"), query.Get("path"))
}

func ReadFile(w http.ResponseWriter, r *http.Request) {
	file, err := openRequestedFile(r)
	if err != nil {
		writeFileError(w, r, err, fileFailure{})
		return
	}
	defer file.Close()

	tag := file.WeakETag()
	unchanged := r.Header.Get("If-None-Match") == tag
	logging.Trace("File version checked", "path", file.Name(), "size", file.metadata.size, "unchanged", unchanged)
	if unchanged {
		w.Header().Set("ETag", tag)
		w.Header().Add("Vary", "Accept-Encoding")
		w.WriteHeader(http.StatusNotModified)
		return
	}
	data, err := file.readSource(r.Context())
	w.Header().Set("X-File-Modified", strconv.FormatInt(file.ModifiedMillis(), 10))
	if err != nil {
		writeFileError(w, r, err, fileFailure{Size: file.metadata.size})
		return
	}
	w.Header().Set("ETag", tag)
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	response.WriteBytes(w, r, data)
}

func Download(w http.ResponseWriter, r *http.Request) {
	file, err := openRequestedFile(r)
	if err != nil {
		writeFileError(w, r, err, fileFailure{})
		return
	}
	defer file.Close()

	// RFC 8187 requires percent-encoded spaces in filename*.
	name := strings.ReplaceAll(url.QueryEscape(filepath.Base(file.Name())), "+", "%20")
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+name)
	w.Header().Set("Content-Length", strconv.FormatInt(file.metadata.size, 10))
	w.Header().Set("ETag", file.WeakETag())
	if r.Method == http.MethodHead {
		return
	}

	// A growing file must still finish downloading at its initial length.
	if _, err := io.CopyN(w, file.File, file.metadata.size); err != nil {
		if _, ok := errors.AsType[*fs.PathError](err); ok {
			slog.Error("Failed to read file for download", "path", file.Name(), "error", err)
		} else {
			slog.Debug("Download interrupted", "path", file.Name(), "error", err)
		}
		panic(http.ErrAbortHandler)
	}
}

func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	writeFileError(w, r, err, fileFailure{})
}

func writeFileError(w http.ResponseWriter, r *http.Request, err error, failure fileFailure) {
	var status int
	failure.Error = fileError(err)
	switch failure.Error {
	case "invalidPath":
		status = http.StatusBadRequest
	case "permissionDenied":
		status = http.StatusForbidden
	case "notFound":
		status = http.StatusNotFound
	case "notDirectory", "cycle", "tooManyLinks":
		status = http.StatusConflict
	case "changed":
		status = http.StatusPreconditionFailed
	case "tooLarge", "binary", "encoding":
		status = http.StatusUnprocessableEntity
	default:
		if r.Context().Err() == nil {
			slog.Error("File access failed", "endpoint", r.URL.Path, "error", err)
		}
		status = http.StatusInternalServerError
	}
	response.WriteJSON(w, r, status, failure)
}
