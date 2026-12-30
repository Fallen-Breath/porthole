package reading

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

const maxSourceSize = 1 << 20

type fileMetadata struct {
	Size     int64 `json:"size"`
	Modified int64 `json:"modified"`
}

type unsupportedFile struct {
	Error    string `json:"error"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

func ReadFile(w http.ResponseWriter, r *http.Request) {
	file, err := files.OpenRequestedFile(r)
	if err != nil {
		files.WriteError(w, r, err)
		return
	}
	defer file.Close()

	tag := file.WeakETag()
	unchanged := r.Header.Get("If-None-Match") == tag
	logging.Trace("File version checked", "path", file.Name(), "size", file.Size(), "unchanged", unchanged)
	if unchanged {
		w.Header().Set("ETag", tag)
		w.Header().Add("Vary", "Accept-Encoding")
		w.WriteHeader(http.StatusNotModified)
		return
	}

	if file.Size() > maxSourceSize {
		response.WriteJSON(w, r, http.StatusUnprocessableEntity, unsupportedFile{"tooLarge", file.Size(), file.ModifiedMillis()})
		return
	}
	if r.Context().Err() != nil {
		return
	}

	// The file may grow or shrink after open. Leave room for the EOF probe
	// without reallocating the buffer when the length stays the same.
	var data bytes.Buffer
	data.Grow(int(file.Size()) + bytes.MinRead)
	size, err := data.ReadFrom(io.LimitReader(file, maxSourceSize+1))
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		files.WriteError(w, r, err)
		return
	}

	if size > maxSourceSize {
		// The extra byte establishes overflow, not the size shown for download.
		info, err := file.Stat()
		if err != nil {
			files.WriteError(w, r, err)
			return
		}
		response.WriteJSON(w, r, http.StatusUnprocessableEntity, unsupportedFile{"tooLarge", info.Size(), info.ModTime().UnixMilli()})
		return
	}

	slog.Debug("File read", "path", file.Name(), "size", size)
	// A later tag could make the client reuse text that missed a write.
	if size == file.Size() {
		w.Header().Set("ETag", tag)
	}
	writeContent(w, r, fileMetadata{size, file.ModifiedMillis()}, data.Bytes())
}
