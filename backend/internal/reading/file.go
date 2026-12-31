package reading

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

const (
	maxSourceSize = 1 << 20
	maxFullSize   = 64 << 20
)

type fileMetadata struct {
	Size     int64 `json:"size"`
	Modified int64 `json:"modified"`
}

func ReadFile(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	full := query.Get("full")
	enc := textEncoding(query.Get("encoding"))
	if enc == "" {
		enc = utf8Text
	}
	if !enc.valid() || (full != "" && full != "1") {
		writeError(w, r, errInvalidRequest, "", "", "open")
		return
	}
	openFile(w, r, enc, full == "1", true)
}

func openFile(w http.ResponseWriter, r *http.Request, enc textEncoding, full, retry bool) {
	file, err := files.OpenRequestedFile(r)
	if err != nil {
		files.WriteError(w, r, err)
		return
	}
	defer file.Close()

	tag := file.WeakETag()
	unchanged := !full && r.Header.Get("If-None-Match") == tag
	logging.Trace("File version checked", "path", file.Name(), "size", file.Size(), "unchanged", unchanged)
	if unchanged {
		w.Header().Set("ETag", tag)
		w.Header().Add("Vary", "Accept-Encoding")
		w.WriteHeader(http.StatusNotModified)
		return
	}

	if r.Context().Err() != nil {
		return
	}
	limit := int64(maxSourceSize)
	if full {
		limit = maxFullSize
		if file.Size() > limit {
			files.WriteError(w, r, files.ErrTooLarge)
			return
		}
	} else if file.Size() > limit {
		part, err := (segmentRequest{Mode: "at", Offset: new(int64), Encoding: enc}).readFile(r.Context(), file)
		if err == io.EOF && retry {
			openFile(w, r, enc, full, false)
			return
		}
		if err != nil {
			writeError(w, r, err, "", file.Name(), "open")
			return
		}
		slog.Debug("File opened for segmented reading", "path", file.Name(), "encoding", enc, "size", file.Size())
		w.Header().Set("ETag", tag)
		writeContent(w, r, part, part.data)
		return
	}

	// The file may grow or shrink after open. Leave room for the EOF probe
	// without reallocating the buffer when the length stays the same.
	var data bytes.Buffer
	data.Grow(int(file.Size()) + bytes.MinRead)
	size, err := data.ReadFrom(io.LimitReader(sourceReader{r.Context(), file}, limit+1))
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		files.WriteError(w, r, err)
		return
	}

	if size > limit {
		if full {
			files.WriteError(w, r, files.ErrTooLarge)
			return
		}
		// The file crossed the limit during the read. Start over once
		// with fresh metadata instead of publishing a truncated file.
		if retry {
			openFile(w, r, enc, false, false)
		} else {
			files.WriteError(w, r, files.ErrChanged)
		}
		return
	}

	slog.Debug("File read", "path", file.Name(), "size", size, "full", full)
	// A later tag could make the client reuse text that missed a write.
	if size == file.Size() {
		w.Header().Set("ETag", tag)
	}
	writeContent(w, r, fileMetadata{size, file.ModifiedMillis()}, data.Bytes())
}

// Check cancellation between local reads, before a large response is ready.
type sourceReader struct {
	ctx  context.Context
	file *files.RegularFile
}

var _ io.Reader = sourceReader{}

func (r sourceReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.file.Read(p[:min(len(p), 1<<20)])
}
