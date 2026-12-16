package files

import (
	"context"
	"encoding/json/v2"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"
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
		writeFileError(w, errInvalidPath, fileFailure{})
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
		writeFileError(w, err, fileFailure{Root: initialRoot})
		return
	}
	listing.Root = initialRoot
	w.Header().Set("Content-Type", "application/json")
	json.MarshalWrite(w, listing)
}

func openRequestedFile(r *http.Request) (*regularFile, error) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["root"]) != 1 || len(query["path"]) != 1 || query.Get("path") == "" {
		return nil, errInvalidPath
	}
	return openRegularFile(r.Context(), fileRequest{
		root: query.Get("root"),
		path: query.Get("path"),
	})
}

func ReadFile(w http.ResponseWriter, r *http.Request) {
	file, err := openRequestedFile(r)
	if err != nil {
		writeFileError(w, err, fileFailure{})
		return
	}
	defer file.Close()

	data, tag, err := file.readSource(r.Context())
	if err != nil {
		writeFileError(w, err, fileFailure{Size: file.version.size})
		return
	}
	w.Header().Set("ETag", tag)
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("X-File-Modified", strconv.FormatInt(time.Unix(file.version.modified.Unix()).UnixMilli(), 10))
	defer interruptOnCancel(w, r)()
	if _, err := w.Write(data); err != nil {
		panic(http.ErrAbortHandler)
	}
}

func Download(w http.ResponseWriter, r *http.Request) {
	file, err := openRequestedFile(r)
	if err != nil {
		writeFileError(w, err, fileFailure{})
		return
	}
	defer file.Close()

	// RFC 8187 requires percent-encoded spaces in filename*.
	name := strings.ReplaceAll(url.QueryEscape(filepath.Base(file.Name())), "+", "%20")
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+name)
	w.Header().Set("Content-Length", strconv.FormatInt(file.version.size, 10))
	if r.Method == http.MethodHead {
		return
	}

	defer interruptOnCancel(w, r)()
	// A growing file must still finish downloading at its initial length.
	if _, err := io.CopyN(w, file.File, file.version.size); err != nil {
		panic(http.ErrAbortHandler)
	}
}

// Session revocation must also interrupt a write blocked on a slow client.
func interruptOnCancel(w http.ResponseWriter, r *http.Request) func() {
	done := make(chan struct{})
	stop := context.AfterFunc(r.Context(), func() {
		http.NewResponseController(w).SetWriteDeadline(time.Now())
		close(done)
	})
	return func() {
		if !stop() {
			<-done
		}
	}
}

func writeFileError(w http.ResponseWriter, err error, failure fileFailure) {
	w.Header().Set("Content-Type", "application/json")
	failure.Error = fileError(err)
	switch failure.Error {
	case "invalidPath":
		w.WriteHeader(http.StatusBadRequest)
	case "permissionDenied":
		w.WriteHeader(http.StatusForbidden)
	case "notFound":
		w.WriteHeader(http.StatusNotFound)
	case "notDirectory", "cycle", "tooManyLinks":
		w.WriteHeader(http.StatusConflict)
	case "changed":
		w.WriteHeader(http.StatusPreconditionFailed)
	case "tooLarge", "binary", "encoding":
		w.WriteHeader(http.StatusUnprocessableEntity)
	default:
		w.WriteHeader(http.StatusInternalServerError)
	}
	json.MarshalWrite(w, failure)
}
