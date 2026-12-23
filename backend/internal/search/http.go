package search

import (
	"context"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"mime"
	"net/http"
	"strings"
	"syscall"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

func FindFiles() http.HandlerFunc {
	var rg ripgrep
	// A short queue lets a replacement query wait for cancellation of its
	// predecessor without accumulating unlimited work across browser tabs.
	admitted := make(chan struct{}, 16)
	running := make(chan struct{}, 2)
	return func(w http.ResponseWriter, r *http.Request) {
		contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || contentType != "application/json" {
			w.WriteHeader(http.StatusUnsupportedMediaType)
			return
		}
		req := fileSearchRequest{UseGitignore: true, IncludeHidden: true}
		body := http.MaxBytesReader(w, r.Body, 64<<10)
		if err := json.UnmarshalRead(body, &req, json.RejectUnknownMembers(true)); err != nil ||
			!files.ValidPath(req.Root, "") || req.Query == "" || strings.ContainsRune(req.Query, 0) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}

		select {
		case admitted <- struct{}{}:
			defer func() { <-admitted }()
		default:
			response.WriteJSON(w, r, http.StatusServiceUnavailable, "busy")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		select {
		case running <- struct{}{}:
		case <-ctx.Done():
			writeError(w, r, ctx.Err())
			return
		}
		result, err := rg.searchFiles(ctx, req)
		<-running
		if err != nil {
			if ctx.Err() != nil {
				err = ctx.Err()
			}
			writeError(w, r, err)
			return
		}
		response.WriteJSON(w, r, http.StatusOK, result)
	}
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case r.Context().Err() != nil:
		return
	case errors.Is(err, context.DeadlineExceeded):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "timeout")
	case errors.Is(err, errMissing):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "rgMissing")
	case errors.Is(err, errVersion):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "rgVersion")
	case errors.Is(err, fs.ErrNotExist):
		response.WriteJSON(w, r, http.StatusNotFound, "notFound")
	case errors.Is(err, fs.ErrPermission):
		response.WriteJSON(w, r, http.StatusForbidden, "permissionDenied")
	case errors.Is(err, syscall.ENOTDIR):
		response.WriteJSON(w, r, http.StatusConflict, "notDirectory")
	case errors.Is(err, syscall.ELOOP):
		response.WriteJSON(w, r, http.StatusConflict, "tooManyLinks")
	case errors.Is(err, syscall.ENAMETOOLONG):
		response.WriteJSON(w, r, http.StatusBadRequest, "invalidPath")
	default:
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "readFailed")
	}
}
