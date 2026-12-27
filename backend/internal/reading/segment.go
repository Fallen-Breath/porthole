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
	Encoding      textEncoding `json:"encoding,omitzero"`
	Base          *segmentRef  `json:"base,omitzero"`
	AllowLongScan bool         `json:"allowLongScan,omitzero"`
}

// Start and End describe the original bytes [start, end), before decoding.
type segmentRef struct {
	Start    int64        `json:"start"`
	End      int64        `json:"end"`
	Encoding textEncoding `json:"encoding"`
	Tag      string       `json:"tag"`
	Digest   string       `json:"digest"`
}

type segment struct {
	Size           int64      `json:"size"`
	Modified       int64      `json:"modified"`
	Ref            segmentRef `json:"ref"`
	Text           string     `json:"text"`
	BOM            bool       `json:"bom"`
	StartsMidLine  bool       `json:"startsMidLine"`
	HadReplacement bool       `json:"hadReplacement"`
}

func (req segmentRequest) valid() bool {
	if b := req.Base; b != nil {
		if !b.Encoding.valid() || b.Start < 0 || b.End < b.Start || b.End-b.Start > segmentSize ||
			b.Tag == "" || b.Digest == "" {
			return false
		}
	}
	switch req.Mode {
	case "at":
		return req.Encoding.valid() && req.Offset != nil && *req.Offset >= 0
	case "end":
		return req.Encoding.valid() && req.Offset == nil
	case "before", "after":
		return req.Base != nil && req.Offset == nil && req.Encoding == ""
	}
	return false
}

func (req segmentRequest) window(size int64) (int64, int64, textEncoding, error) {
	switch req.Mode {
	case "at":
		if *req.Offset > size {
			return 0, 0, "", errOutOfRange
		}
		start := max(0, min(*req.Offset-segmentSize/2, size-segmentSize))
		return start, start + min(segmentSize, size-start), req.Encoding, nil
	case "end":
		return max(0, size-segmentSize), size, req.Encoding, nil
	case "before":
		end := req.Base.Start
		if end > 0 {
			return max(0, end-segmentSize), end, req.Base.Encoding, nil
		}
	case "after":
		start := req.Base.End
		if start < size {
			return start, start + min(segmentSize, size-start), req.Base.Encoding, nil
		}
	}
	return 0, 0, "", errOutOfRange
}

func readSegment(ctx context.Context, req segmentRequest) (segment, error) {
	file, err := files.OpenRegularFile(ctx, req.Root, req.Path)
	if err != nil {
		return segment{}, err
	}
	defer file.Close()

	size, tag := file.Size(), file.WeakETag()
	if b := req.Base; b != nil {
		// Truncation can make a previously valid range exceed the new size.
		if b.Tag != tag {
			return segment{}, files.ErrChanged
		}
		if b.End > size || (size != 0 && b.Start == b.End) {
			return segment{}, errInvalidRequest
		}
		if (b.Encoding == utf16LE || b.Encoding == utf16BE) &&
			(b.Start%2 != 0 || (b.End < size && b.End%2 != 0)) {
			return segment{}, errInvalidRequest
		}
		if err := file.CheckRange(b.Start, b.End, b.Digest); err != nil {
			return segment{}, err
		}
	}
	if err := ctx.Err(); err != nil {
		return segment{}, err
	}
	part, err := req.readWindow(ctx, file, size)
	if err != nil {
		return segment{}, err
	}
	if err := file.CheckMetadata(); err != nil {
		return segment{}, err
	}
	part.Size = size
	part.Modified = file.ModifiedMillis()
	part.Ref.Tag = tag
	return part, nil
}
