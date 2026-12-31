package reading

import (
	"context"
	"errors"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

var (
	errInvalidRequest    = errors.New("invalid segment request")
	errOutOfRange        = errors.New("position outside file")
	errScanLimitExceeded = errors.New("character boundary scan limit exceeded")
)

type segmentRequest struct {
	Root          string       `json:"root"`
	Path          string       `json:"path"`
	Mode          string       `json:"mode"`
	Offset        *int64       `json:"offset,omitzero"`
	Encoding      textEncoding `json:"encoding"`
	AllowLongScan bool         `json:"allowLongScan,omitzero"`
}

// Start and End describe the original bytes [start, end), before decoding.
type segment struct {
	fileMetadata
	Start         int64        `json:"start"`
	End           int64        `json:"end"`
	Signature     textEncoding `json:"signature,omitzero"`
	StartsMidLine bool         `json:"startsMidLine"`
	data          []byte
}

func (req segmentRequest) valid() bool {
	if !req.Encoding.valid() {
		return false
	}
	switch req.Mode {
	case "at", "before", "after":
		return req.Offset != nil && *req.Offset >= 0
	case "end":
		return req.Offset == nil
	}
	return false
}

// Offsets from an existing text boundary must still fit in this read.
// Random access ("at") instead aligns an arbitrary byte offset.
func (e textEncoding) checkBoundary(offset, size int64) error {
	if offset > size {
		return errOutOfRange
	}
	if (e == utf16LE || e == utf16BE) && offset%2 != 0 && offset != size {
		return errInvalidRequest
	}
	return nil
}

func (w byteWindow) segment(file *files.RegularFile, signature textEncoding) *segment {
	return &segment{
		fileMetadata: fileMetadata{file.Size(), file.ModifiedMillis()},
		Start:        w.start, End: w.start + int64(len(w.data)),
		Signature:     signature,
		StartsMidLine: w.startsMidLine,
		data:          w.data,
	}
}

// A reader starting in the middle still displays the file's signature.
func (w byteWindow) signature(file *files.RegularFile) (textEncoding, error) {
	head := w.data
	if w.start != 0 {
		head = make([]byte, min(file.Size(), 3))
		if _, err := file.ReadAt(head, 0); err != nil {
			return "", err
		}
	}
	return byteOrderMark(head), nil
}

func (req segmentRequest) read(ctx context.Context) (*segment, error) {
	file, err := files.OpenRegularFile(ctx, req.Root, req.Path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return req.readFile(ctx, file)
}

func (req segmentRequest) readFile(ctx context.Context, file *files.RegularFile) (*segment, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// Read up to the size observed at open, even if a writer keeps appending.
	size := file.Size()
	var start, end int64
	switch req.Mode {
	case "at":
		if *req.Offset > size {
			return nil, errOutOfRange
		}
		start = max(0, min(*req.Offset-segmentSize/2, size-segmentSize))
		end = start + min(segmentSize, size-start)
	case "end":
		start, end = max(0, size-segmentSize), size
	case "before", "after":
		if err := req.Encoding.checkBoundary(*req.Offset, size); err != nil {
			return nil, err
		}
		if req.Mode == "before" {
			end = *req.Offset
			start = max(0, end-segmentSize)
		} else {
			start = *req.Offset
			end = start + min(segmentSize, size-start)
		}
		if start == end {
			return nil, errOutOfRange
		}
	}
	window, err := req.Encoding.readWindow(ctx, file, start, end, req.Mode, req.AllowLongScan)
	if err != nil {
		return nil, err
	}
	signature, err := window.signature(file)
	if err != nil {
		return nil, err
	}
	return window.segment(file, signature), nil
}
