package files

import (
	"context"
	"encoding/json/v2"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type fileFailure struct {
	Root  string `json:"root,omitzero"`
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
		writeFileError(w, errInvalidPath, "")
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
		writeFileError(w, err, initialRoot)
		return
	}
	listing.Root = initialRoot
	w.Header().Set("Content-Type", "application/json")
	json.MarshalWrite(w, listing)
}

func Download(w http.ResponseWriter, r *http.Request) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["root"]) != 1 || len(query["path"]) != 1 || query.Get("path") == "" {
		writeFileError(w, errInvalidPath, "")
		return
	}
	file, stat, err := openDownload(r.Context(), fileRequest{
		root: query.Get("root"),
		path: query.Get("path"),
	})
	if err != nil {
		writeFileError(w, err, "")
		return
	}
	defer file.Close()

	// RFC 8187 requires percent-encoded spaces in filename*.
	name := strings.ReplaceAll(url.QueryEscape(filepath.Base(file.Name())), "+", "%20")
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+name)
	w.Header().Set("Content-Length", strconv.FormatInt(stat.Size, 10))
	if r.Method == http.MethodHead {
		return
	}

	// Session revocation must also interrupt a write blocked on a slow client.
	done := make(chan struct{})
	stop := context.AfterFunc(r.Context(), func() {
		http.NewResponseController(w).SetWriteDeadline(time.Now())
		close(done)
	})
	defer func() {
		if !stop() {
			<-done
		}
	}()
	if err := streamDownload(r.Context(), w, file, stat); err != nil {
		panic(http.ErrAbortHandler)
	}
}

func writeFileError(w http.ResponseWriter, err error, initialRoot string) {
	w.Header().Set("Content-Type", "application/json")
	code := fileError(err)
	switch code {
	case "invalidPath":
		w.WriteHeader(http.StatusBadRequest)
	case "permissionDenied":
		w.WriteHeader(http.StatusForbidden)
	case "notFound":
		w.WriteHeader(http.StatusNotFound)
	case "notDirectory", "cycle", "tooManyLinks":
		w.WriteHeader(http.StatusConflict)
	default:
		w.WriteHeader(http.StatusInternalServerError)
	}
	json.MarshalWrite(w, fileFailure{Root: initialRoot, Error: code})
}
