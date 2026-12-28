package reading

import (
	"context"
	"errors"
	"strings"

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
	Suspect        bool       `json:"suspect,omitzero"`
}

func (b *segmentRef) valid() bool {
	return b.Encoding.valid() && b.Start >= 0 && b.End >= b.Start && b.End-b.Start <= segmentSize &&
		b.Tag != "" && b.Digest != ""
}

func (req segmentRequest) valid() bool {
	if req.Base != nil && !req.Base.valid() {
		return false
	}
	switch req.Mode {
	case "at":
		return (req.Encoding == "" || req.Encoding.valid()) && req.Offset != nil && *req.Offset >= 0
	case "end":
		return (req.Encoding == "" || req.Encoding.valid()) && req.Offset == nil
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

func (b *segmentRef) check(file *files.RegularFile, tag string) error {
	// Truncation can make a previously valid range exceed the new size.
	if b.Tag != tag {
		return files.ErrChanged
	}
	size := file.Size()
	if b.End > size || (size != 0 && b.Start == b.End) {
		return errInvalidRequest
	}
	if (b.Encoding == utf16LE || b.Encoding == utf16BE) &&
		(b.Start%2 != 0 || (b.End < size && b.End%2 != 0)) {
		return errInvalidRequest
	}
	return file.CheckRange(b.Start, b.End, b.Digest)
}

func (part *segment) setMetadata(file *files.RegularFile, tag string, bom textEncoding) {
	part.Size = file.Size()
	part.Modified = file.ModifiedMillis()
	part.Ref.Tag = tag
	part.BOM = bom == part.Ref.Encoding
	part.Suspect = (bom != "" && !part.BOM) || strings.IndexByte(part.Text, 0) >= 0
}

func (rd *reader) open(ctx context.Context, root, path string, base *segmentRef) (*files.RegularFile, string, error) {
	file, err := files.OpenRegularFile(ctx, root, path)
	if err != nil {
		return nil, "", err
	}
	tag := file.WeakETag()
	if base != nil {
		if err := base.check(file, tag); err != nil {
			file.Close()
			// Even an ordinary page read can disprove the cached version.
			if err == files.ErrChanged && base.Tag == tag {
				rd.indexes.discard(tag)
			}
			return nil, "", err
		}
	}
	return file, tag, nil
}

func (req segmentRequest) read(ctx context.Context, rd *reader) (segment, error) {
	file, tag, err := rd.open(ctx, req.Root, req.Path, req.Base)
	if err != nil {
		return segment{}, err
	}
	defer file.Close()
	if err := ctx.Err(); err != nil {
		return segment{}, err
	}
	enc, bom, err := fileEncoding(file, req.Encoding, req.Base)
	if err != nil {
		return segment{}, err
	}
	req.Encoding = enc
	part, err := req.readWindow(ctx, file, file.Size())
	if err != nil {
		return segment{}, err
	}
	if err := file.CheckMetadata(); err != nil {
		return segment{}, err
	}
	part.setMetadata(file, tag, bom)
	return part, nil
}
