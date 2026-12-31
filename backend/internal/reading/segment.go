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
	Base          *segmentRef  `json:"base,omitzero"`
	AllowLongScan bool         `json:"allowLongScan,omitzero"`
}

// Start and End describe the original bytes [start, end), before decoding.
type segmentRef struct {
	Start  int64  `json:"start"`
	End    int64  `json:"end"`
	Tag    string `json:"tag"`
	Digest string `json:"digest"`
}

type segment struct {
	fileMetadata
	Ref           segmentRef   `json:"ref"`
	Signature     textEncoding `json:"signature,omitzero"`
	StartsMidLine bool         `json:"startsMidLine"`
	data          []byte
}

func (b *segmentRef) valid() bool {
	return b.Start >= 0 && b.End >= b.Start && b.End-b.Start <= segmentSize &&
		b.Tag != "" && b.Digest != ""
}

func (req segmentRequest) valid() bool {
	if !req.Encoding.valid() || (req.Base != nil && !req.Base.valid()) {
		return false
	}
	switch req.Mode {
	case "at":
		return req.Offset != nil && *req.Offset >= 0
	case "end":
		return req.Offset == nil
	case "before", "after":
		return req.Base != nil && req.Offset == nil
	}
	return false
}

func (b *segmentRef) check(file *files.RegularFile, tag string) error {
	// Truncation can make a previously valid range exceed the new size.
	if b.Tag != tag {
		return files.ErrChanged
	}
	if b.End > file.Size() || (file.Size() != 0 && b.Start == b.End) {
		return errInvalidRequest
	}
	return file.CheckRange(b.Start, b.End, b.Digest)
}

// Only operations continuing at a known text boundary need alignment.
// An independent jump can use the same bytes to check a different encoding.
func (b *segmentRef) aligned(enc textEncoding, size int64) bool {
	if enc != utf16LE && enc != utf16BE {
		return true
	}
	return b.Start%2 == 0 && (b.End%2 == 0 || b.End == size)
}

// Only windows returned to the reader need an identity for subsequent reads.
func (w byteWindow) segment(file *files.RegularFile, tag string, signature textEncoding) *segment {
	return &segment{
		fileMetadata: fileMetadata{file.Size(), file.ModifiedMillis()},
		Ref: segmentRef{
			Start: w.start, End: w.start + int64(len(w.data)),
			Tag: tag, Digest: files.ContentDigest(w.data),
		},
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

func (req segmentRequest) read(ctx context.Context, rd *reader) (*segment, error) {
	file, tag, err := rd.open(ctx, req.Root, req.Path, req.Base)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return req.readFile(ctx, file, tag)
}

func (req segmentRequest) readFile(ctx context.Context, file *files.RegularFile, tag string) (*segment, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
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
		if !req.Base.aligned(req.Encoding, size) {
			return nil, errInvalidRequest
		}
		if req.Mode == "before" {
			end = req.Base.Start
			start = max(0, end-segmentSize)
		} else {
			start = req.Base.End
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
	if err := file.CheckMetadata(); err != nil {
		return nil, err
	}
	return window.segment(file, tag, signature), nil
}
