package reading

import (
	"encoding/json/v2"
	"errors"
	"log/slog"
	"mime"
	"net/http"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

type segmentFailure struct {
	Error string `json:"error"`
}

func ReadSegment(w http.ResponseWriter, r *http.Request) {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return
	}
	var req segmentRequest
	body := http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.UnmarshalRead(body, &req, json.RejectUnknownMembers(true)); err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			response.WriteJSON(w, r, http.StatusRequestEntityTooLarge, segmentFailure{"requestTooLarge"})
		} else {
			response.WriteJSON(w, r, http.StatusBadRequest, segmentFailure{"invalidRequest"})
		}
		return
	}
	if !req.valid() {
		response.WriteJSON(w, r, http.StatusBadRequest, segmentFailure{"invalidRequest"})
		return
	}
	part, err := readSegment(r.Context(), req)
	if r.Context().Err() != nil {
		return
	}
	switch err {
	case nil:
		slog.Debug("File segment read", "root", req.Root, "path", req.Path, "mode", req.Mode,
			"encoding", part.Ref.Encoding, "start", part.Ref.Start, "end", part.Ref.End, "replacement", part.HadReplacement)
		response.WriteJSON(w, r, http.StatusOK, part)
	case errInvalidRequest:
		response.WriteJSON(w, r, http.StatusBadRequest, segmentFailure{"invalidRequest"})
	case errOutOfRange:
		response.WriteJSON(w, r, http.StatusBadRequest, segmentFailure{"outOfRange"})
	case errScanLimitExceeded:
		slog.Debug("File segment scan limit reached", "root", req.Root, "path", req.Path, "mode", req.Mode)
		response.WriteJSON(w, r, http.StatusUnprocessableEntity, segmentFailure{"scanLimitExceeded"})
	default:
		if errors.Is(err, files.ErrChanged) {
			slog.Debug("File changed during segment read", "root", req.Root, "path", req.Path, "mode", req.Mode)
		}
		files.WriteError(w, r, err)
	}
}
