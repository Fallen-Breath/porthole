package reading

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

const (
	maxSourceSize = 1 << 20
	maxFullSize   = 64 << 20
)

type fileMetadata struct {
	FileID    string  `json:"fileId"`
	FileState *string `json:"fileState"`
	Size      int64   `json:"size"`
	Modified  int64   `json:"modified"`
}

type unchangedFile struct {
	Unchanged bool `json:"unchanged"`
}

func metadataOf(file *files.RegularFile) fileMetadata {
	state := file.State()
	return fileMetadata{file.ID(), &state, file.Size(), file.ModifiedMillis()}
}

func readFileState(w http.ResponseWriter, r *http.Request) {
	file, err := files.OpenRequestedFile(r)
	if err != nil {
		files.WriteError(w, r, err)
		return
	}
	defer file.Close()
	response.WriteJSON(w, r, http.StatusOK, metadataOf(file))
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
	openFile(w, r, enc, query.Get("knownFileState"), full == "1", true)
}

func openFile(w http.ResponseWriter, r *http.Request, enc textEncoding, knownState string, full, retry bool) {
	file, err := files.OpenRequestedFile(r)
	if err != nil {
		files.WriteError(w, r, err)
		return
	}
	defer file.Close()

	unchanged := !full && knownState != "" && knownState == file.State()
	logging.Trace("File state checked", "path", file.Name(), "size", file.Size(), "unchanged", unchanged)
	if unchanged {
		response.WriteJSON(w, r, http.StatusOK, unchangedFile{Unchanged: true})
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
			openFile(w, r, enc, knownState, full, false)
			return
		}
		if err != nil {
			writeError(w, r, err, "", file.Name(), "open")
			return
		}
		slog.Debug("File opened for segmented reading", "path", file.Name(), "encoding", enc, "size", file.Size())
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
			openFile(w, r, enc, knownState, false, false)
		} else {
			files.WriteError(w, r, files.ErrChanged)
		}
		return
	}

	slog.Debug("File read", "path", file.Name(), "size", size, "full", full)
	info := metadataOf(file)
	// A later observation could include a write that the reader missed.
	if size != info.Size {
		info.Size = size
		info.FileState = nil
	}
	writeContent(w, r, info, data.Bytes())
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
