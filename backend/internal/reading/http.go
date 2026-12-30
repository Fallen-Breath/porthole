package reading

import (
	"context"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"mime"
	"net/http"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

type readFailure struct {
	Error string `json:"error"`
}

type reader struct {
	indexes  indexCache
	admitted chan struct{}
	running  chan struct{}
}

func Register(mux *http.ServeMux) {
	rd := &reader{admitted: make(chan struct{}, 16), running: make(chan struct{}, 2)}
	mux.HandleFunc("GET /api/file", ReadFile)
	mux.HandleFunc("POST /api/file/segment", rd.readSegment)
	mux.HandleFunc("POST /api/file/locate", rd.locate)
}

// Only bounded, ASCII metadata goes in the header. The body is the
// original byte range, independent of the HTTP content encoding.
func writeContent(w http.ResponseWriter, r *http.Request, metadata any, data []byte) {
	header, err := json.Marshal(metadata)
	if err != nil {
		panic(http.ErrAbortHandler)
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Porthole-Metadata", string(header))
	response.WriteBytes(w, r, data)
}

func readRequest(w http.ResponseWriter, r *http.Request, req interface{ valid() bool }) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return false
	}
	body := http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.UnmarshalRead(body, req, json.RejectUnknownMembers(true)); err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			response.WriteJSON(w, r, http.StatusRequestEntityTooLarge, readFailure{"requestTooLarge"})
		} else {
			response.WriteJSON(w, r, http.StatusBadRequest, readFailure{"invalidRequest"})
		}
		return false
	}
	if !req.valid() {
		response.WriteJSON(w, r, http.StatusBadRequest, readFailure{"invalidRequest"})
		return false
	}
	return true
}

func (rd *reader) readSegment(w http.ResponseWriter, r *http.Request) {
	var req segmentRequest
	if !readRequest(w, r, &req) {
		return
	}
	part, err := req.read(r.Context(), rd)
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		writeError(w, r, err, req.Root, req.Path, req.Mode)
		return
	}
	slog.Debug("File segment read", "root", req.Root, "path", req.Path, "mode", req.Mode,
		"encoding", req.Encoding, "start", part.Ref.Start, "end", part.Ref.End)
	writeContent(w, r, part, part.data)
}

func (rd *reader) locate(w http.ResponseWriter, r *http.Request) {
	var req locateRequest
	if !readRequest(w, r, &req) {
		return
	}
	select {
	case rd.admitted <- struct{}{}:
	default:
		response.WriteJSON(w, r, http.StatusServiceUnavailable, readFailure{"busy"})
		return
	}
	result, err := rd.scan(r.Context(), req)
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		writeError(w, r, err, req.Root, req.Path, req.Mode)
		return
	}
	slog.Debug("File position resolved", "root", req.Root, "path", req.Path, "mode", req.Mode)
	if result.Segment == nil {
		response.WriteJSON(w, r, http.StatusOK, result)
		return
	}
	data := result.Segment.data
	if result.Previous != nil {
		// The two ranges are adjacent and sent in file order.
		data = append(result.Previous.data, data...)
	}
	writeContent(w, r, result, data)
}

// Long scans compete only with other position requests. A slow
// connection need not keep a scan slot while receiving its result.
func (rd *reader) scan(ctx context.Context, req locateRequest) (locateResult, error) {
	defer func() { <-rd.admitted }()
	select {
	case rd.running <- struct{}{}:
		defer func() { <-rd.running }()
	case <-ctx.Done():
		return locateResult{}, ctx.Err()
	}
	return req.locate(ctx, rd)
}

func writeError(w http.ResponseWriter, r *http.Request, err error, root, path, mode string) {
	switch err {
	case errInvalidRequest:
		response.WriteJSON(w, r, http.StatusBadRequest, readFailure{"invalidRequest"})
	case errOutOfRange:
		response.WriteJSON(w, r, http.StatusBadRequest, readFailure{"outOfRange"})
	case errScanLimitExceeded:
		slog.Debug("File segment scan limit reached", "root", root, "path", path, "mode", mode)
		response.WriteJSON(w, r, http.StatusUnprocessableEntity, readFailure{"scanLimitExceeded"})
	default:
		if errors.Is(err, files.ErrChanged) {
			slog.Debug("File changed during read", "root", root, "path", path, "mode", mode)
		}
		files.WriteError(w, r, err)
	}
}
