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

type fileContent struct {
	Size           int64        `json:"size"`
	Modified       int64        `json:"modified"`
	Encoding       textEncoding `json:"encoding"`
	Text           string       `json:"text"`
	BOM            bool         `json:"bom"`
	HadReplacement bool         `json:"hadReplacement"`
	Suspect        bool         `json:"suspect,omitzero"`
}

type unsupportedFile struct {
	Error    string `json:"error"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

func ReadFile(w http.ResponseWriter, r *http.Request) {
	file, query, err := files.OpenRequestedFile(r)
	if err != nil {
		files.WriteError(w, r, err)
		return
	}
	defer file.Close()

	enc := textEncoding(query.Get("encoding"))
	if values, ok := query["encoding"]; ok && (len(values) != 1 || !enc.valid()) {
		response.WriteJSON(w, r, http.StatusBadRequest, readFailure{"invalidRequest"})
		return
	}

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

	content := decodeFile(data.Bytes(), enc)
	if content.Encoding == "" {
		response.WriteJSON(w, r, http.StatusUnprocessableEntity, unsupportedFile{"binary", size, file.ModifiedMillis()})
		return
	}
	content.Size = size
	content.Modified = file.ModifiedMillis()
	slog.Debug("File read", "path", file.Name(), "encoding", content.Encoding, "replacement", content.HadReplacement)
	// A later tag could make the client reuse text that missed a write.
	if size == file.Size() {
		w.Header().Set("ETag", tag)
	}
	response.WriteJSON(w, r, http.StatusOK, content)
}
