package search

import (
	"context"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"strings"
	"syscall"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

var errInvalidPath = errors.New("invalid search path")

func Register(mux *http.ServeMux, binary string) {
	rg := ripgrep{binary: binary}
	// Content scans can take much longer. Keep a file query responsive
	// while another page is still receiving content results.
	scope := searchScope{UseGitignore: true, IncludeHidden: true}
	mux.HandleFunc("POST /api/search/files", handler(fileSearchRequest{searchScope: scope}, 30*time.Second, rg.findFiles))
	mux.HandleFunc("POST /api/search/content", handler(contentSearchRequest{searchScope: scope}, 2*time.Minute, rg.findContent))
}

type searchRequest interface {
	validate() error
}

func handler[T searchRequest](
	defaults T, timeout time.Duration,
	search func(context.Context, http.ResponseWriter, *http.Request, T),
) http.HandlerFunc {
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
		req := defaults
		body := http.MaxBytesReader(w, r.Body, 64<<10)
		if err := json.UnmarshalRead(body, &req, json.RejectUnknownMembers(true)); err != nil {
			if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
				response.WriteJSON(w, r, http.StatusRequestEntityTooLarge, "requestTooLarge")
			} else {
				w.WriteHeader(http.StatusBadRequest)
			}
			return
		}
		if err := req.validate(); err != nil {
			writeError(w, r, err)
			return
		}
		select {
		case admitted <- struct{}{}:
			defer func() { <-admitted }()
		default:
			slog.Debug("Search queue full", "endpoint", r.URL.Path)
			response.WriteJSON(w, r, http.StatusServiceUnavailable, "busy")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		select {
		case running <- struct{}{}:
			defer func() { <-running }()
		case <-ctx.Done():
			writeError(w, r, ctx.Err())
			return
		}
		search(ctx, w, r, req)
	}
}

func (req fileSearchRequest) validate() error {
	if !files.ValidPath(req.Root, "") || req.Query == "" || strings.ContainsRune(req.Query, 0) {
		return errInvalidPath
	}
	return nil
}

func (rg *ripgrep) findFiles(ctx context.Context, w http.ResponseWriter, r *http.Request, req fileSearchRequest) {
	start := time.Now()
	result, err := rg.searchFiles(ctx, req)
	if err != nil {
		writeError(w, r, err)
		return
	}
	elapsed := time.Since(start)
	result.ElapsedMS = elapsed.Milliseconds()
	if result.End == "timeout" {
		slog.Warn("File search timed out", "root", req.Root, "matched", result.Matched, "duration", elapsed)
	} else {
		slog.Debug("File search ended", "root", req.Root, "matched", result.Matched, "end", result.End, "duration", elapsed)
	}
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(15 * time.Second))
	response.WriteJSON(w, r, http.StatusOK, result)
}

func (rg *ripgrep) findContent(ctx context.Context, w http.ResponseWriter, r *http.Request, req contentSearchRequest) {
	start := time.Now()
	program, err := rg.prepare(ctx, req.Root)
	if err != nil {
		writeError(w, r, err)
		return
	}
	var stream *response.JSONStream
	results := contentResults{send: func(batch contentSearchBatch) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		defer response.InterruptWritesOnCancel(w, ctx)()
		if stream == nil {
			stream = response.NewJSONStream(w, r)
		}
		return stream.Send(batch)
	}}
	end, err := req.scan(ctx, program, &results)
	if r.Context().Err() != nil {
		return
	}
	logger := slog.With("root", req.Root, "subdir", req.Subdir)
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		end = "timeout"
		logger.Warn("Content search timed out", "lines", results.total, "duration", time.Since(start))
	case errors.Is(err, errResultLimit):
		end = "limit"
	case err != nil && stream == nil:
		writeError(w, r, err)
		return
	case err != nil:
		end = "readFailed"
		if _, ok := errors.AsType[*net.OpError](err); ok {
			logger.Debug("Content search stream interrupted", "error", err)
		} else {
			logger.Error("Content search failed", "lines", results.total, "error", err)
		}
	}
	logger.Debug("Content search ended", "lines", results.total, "end", end, "duration", time.Since(start))
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(15 * time.Second))
	if stream == nil {
		stream = response.NewJSONStream(w, r)
	}
	// Once the scan has stopped, the last confirmed rows and the end
	// marker share a write deadline independent of the scan deadline.
	if results.buffered != 0 {
		logging.Trace("Content search result batch", "lines", results.buffered)
		if err := stream.Send(results.batch); err != nil {
			panic(http.ErrAbortHandler)
		}
	}
	if err := stream.Send(contentSearchEnd{End: end}); err != nil {
		panic(http.ErrAbortHandler)
	}
	stream.Close()
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case r.Context().Err() != nil:
		return
	case errors.Is(err, errInvalidPattern):
		response.WriteJSON(w, r, http.StatusBadRequest, "invalidPattern")
	case errors.Is(err, errInvalidGlob), errors.Is(err, syscall.E2BIG):
		response.WriteJSON(w, r, http.StatusBadRequest, "invalidGlob")
	case errors.Is(err, context.DeadlineExceeded):
		slog.Warn("Search timed out", "endpoint", r.URL.Path)
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "timeout")
	case errors.Is(err, errMissing):
		slog.Warn("Search unavailable", "endpoint", r.URL.Path, "error", err)
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "rgMissing")
	case errors.Is(err, errVersion):
		slog.Warn("Search unavailable", "endpoint", r.URL.Path, "error", err)
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "rgVersion")
	case errors.Is(err, fs.ErrNotExist):
		response.WriteJSON(w, r, http.StatusNotFound, "notFound")
	case errors.Is(err, fs.ErrPermission):
		response.WriteJSON(w, r, http.StatusForbidden, "permissionDenied")
	case errors.Is(err, syscall.ENOTDIR):
		response.WriteJSON(w, r, http.StatusConflict, "notDirectory")
	case errors.Is(err, syscall.ELOOP):
		response.WriteJSON(w, r, http.StatusConflict, "tooManyLinks")
	case errors.Is(err, syscall.ENAMETOOLONG), errors.Is(err, errInvalidPath):
		response.WriteJSON(w, r, http.StatusBadRequest, "invalidPath")
	default:
		slog.Error("Search failed", "endpoint", r.URL.Path, "error", err)
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "readFailed")
	}
}
