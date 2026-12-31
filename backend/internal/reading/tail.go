package reading

import (
	"context"
	"io"
	"net/http"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

const tailCheckSize = 4 << 10

// Start and End belong to the last piece actually received, or [0, End)
// for a whole file. A separate line lookup can observe a different EOF.
type previousTail struct {
	FileID     string `json:"fileId"`
	Start      int64  `json:"start"`
	End        int64  `json:"end"`
	TailDigest string `json:"tailDigest"`
}

type tailRequest struct {
	Root           string        `json:"root"`
	Path           string        `json:"path"`
	Encoding       textEncoding  `json:"encoding"`
	KnownFileState string        `json:"knownFileState,omitzero"`
	Previous       *previousTail `json:"previous,omitzero"`
	AllowLongScan  bool          `json:"allowLongScan,omitzero"`
}

func (req tailRequest) valid() bool {
	if !req.Encoding.valid() {
		return false
	}
	p := req.Previous
	if p == nil {
		return true
	}
	if p.FileID == "" || p.TailDigest == "" || p.Start < 0 || p.End < p.Start {
		return false
	}
	if p.Start == 0 {
		return p.End <= maxSourceSize
	}
	return p.End > maxSourceSize && p.End > p.Start && p.End-p.Start <= segmentSize &&
		req.Encoding.checkBoundary(p.Start, p.End) == nil
}

type tailSegment struct {
	Start         int64        `json:"start"`
	StartsMidLine bool         `json:"startsMidLine"`
	Signature     textEncoding `json:"signature,omitzero"`
}

type tailAppend struct {
	From  int64 `json:"from"`
	Split int64 `json:"split,omitzero"` // Absolute byte offset of the new last piece.
}

// The body ends at Size. It contains the whole file, a fresh segment,
// or the suffix after the previous EOF (which can be inside a character).
type tailResult struct {
	fileMetadata
	TailDigest string       `json:"tailDigest"`
	Segment    *tailSegment `json:"segment,omitzero"`
	Append     *tailAppend  `json:"append,omitzero"`
	Unchanged  bool         `json:"unchanged,omitzero"`
	data       []byte
}

func readTail(w http.ResponseWriter, r *http.Request) {
	var req tailRequest
	if !readRequest(w, r, &req) {
		return
	}
	result, err := req.read(r.Context())
	if err == io.EOF && r.Context().Err() == nil {
		// A truncate raced the read. Open the path once more at its new size.
		result, err = req.read(r.Context())
	}
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		writeError(w, r, err, req.Root, req.Path, "tail")
		return
	}
	logging.Trace("File tail read", "root", req.Root, "path", req.Path, "size", result.Size,
		"unchanged", result.Unchanged, "append", result.Append != nil, "bytes", len(result.data))
	if result.Unchanged {
		response.WriteJSON(w, r, http.StatusOK, result)
		return
	}
	writeContent(w, r, result, result.data)
}

func tailDigest(data []byte) string {
	return files.ContentDigest(data[max(0, len(data)-tailCheckSize):])
}

func (req tailRequest) read(ctx context.Context) (tailResult, error) {
	file, err := files.OpenRegularFile(ctx, req.Root, req.Path)
	if err != nil {
		return tailResult{}, err
	}
	defer file.Close()
	result := tailResult{fileMetadata: metadataOf(file)}
	size := file.Size()
	p := req.Previous
	if req.KnownFileState == *result.FileState {
		// The reader can already have the last segment or a manually
		// loaded whole file before it has a digest for the next append.
		data := make([]byte, min(size, tailCheckSize))
		if _, err := file.ReadAt(data, size-int64(len(data))); err != nil {
			return tailResult{}, err
		}
		digest := tailDigest(data)
		// Never attach a different digest to bytes the browser has kept.
		if p == nil || p.FileID == result.FileID && p.End == size && p.TailDigest == digest {
			result.Unchanged = true
			result.TailDigest = digest
			return result, nil
		}
	}

	if p != nil && p.FileID == result.FileID && size > p.End &&
		(size <= maxSourceSize || p.Start > 0 && size-p.End < segmentSize) {
		if err := result.tryAppend(file, p, req.Encoding); err != nil || result.Append != nil {
			return result, err
		}
	}
	if size <= maxSourceSize {
		result.data = make([]byte, size)
		if _, err := file.ReadAt(result.data, 0); err != nil {
			return tailResult{}, err
		}
	} else {
		part, err := (segmentRequest{Mode: "end", Encoding: req.Encoding, AllowLongScan: req.AllowLongScan}).readFile(ctx, file)
		if err != nil {
			return tailResult{}, err
		}
		result.Segment = &tailSegment{part.Start, part.StartsMidLine, part.Signature}
		result.data = part.data
	}
	result.TailDigest = tailDigest(result.data)
	return result, nil
}

func (result *tailResult) tryAppend(file *files.RegularFile, p *previousTail, enc textEncoding) error {
	// Usually only the old digest range and the new bytes are needed. When
	// closing a piece, its start is a known decoding boundary even for GBK.
	start := max(0, p.End-tailCheckSize)
	split := p.Start > 0 && result.Size-p.Start > segmentSize
	if split {
		start = min(start, p.Start)
	}
	data := make([]byte, result.Size-start)
	if _, err := file.ReadAt(data, start); err != nil {
		return err
	}
	if tailDigest(data[:p.End-start]) != p.TailDigest {
		return nil
	}
	appendix := &tailAppend{From: p.End}
	if split {
		piece := data[p.Start-start:]
		cut := enc.cut(piece, segmentSize)
		if len(piece)-cut > segmentSize {
			// Alignment left less than a character of overlap. Return a fresh tail.
			return nil
		}
		appendix.Split = p.Start + int64(cut)
	}
	result.Append = appendix
	result.TailDigest = tailDigest(data)
	result.data = data[p.End-start:]
	return nil
}
