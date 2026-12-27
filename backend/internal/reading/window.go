package reading

import (
	"context"
	"io"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

const segmentSize = 64 << 10

// The two bytes beyond the window distinguish a trailing CR from half
// of a CRLF. The prefix covers a UTF-8 character or a UTF-16 pair.
func (req segmentRequest) readWindow(ctx context.Context, src io.ReaderAt, size int64) (segment, error) {
	start, end, enc, err := req.window(size)
	if err != nil {
		return segment{}, err
	}
	offset := max(0, start-4)
	data := make([]byte, end-offset+min(2, size-end))
	if _, err := src.ReadAt(data, offset); err != nil {
		return segment{}, err
	}
	left, right := int(start-offset), int(end-offset)
	if start > 0 && req.Mode != "after" {
		left, err = enc.alignStart(ctx, src, offset, data, left, req.AllowLongScan)
		if err != nil {
			return segment{}, err
		}
		if n := enc.splitCRLF(data, left); n != 0 {
			left += n
		}
	}
	return enc.decodeSegment(data, offset, left, right, end == size || req.Mode == "before"), nil
}

func (e textEncoding) decodeSegment(data []byte, offset int64, left, right int, final bool) segment {
	bom := 0
	if offset == 0 {
		bom = e.bomSize(data[:right])
	}
	first := max(left, bom)
	text, used, replaced := e.decode(data[first:right], final)
	right = first + used
	if n := e.splitCRLF(data, right); n != 0 {
		right -= n
		text = text[:len(text)-1]
	}
	return segment{
		Ref: segmentRef{
			Start:    offset + int64(left),
			End:      offset + int64(right),
			Encoding: e,
			Digest:   files.ContentDigest(data[left:right]),
		},
		Text:           text,
		BOM:            left < bom,
		StartsMidLine:  left > bom && !e.afterLF(data[:left]),
		HadReplacement: replaced,
	}
}

func (e textEncoding) afterLF(prefix []byte) bool {
	if e == utf16LE || e == utf16BE {
		return e.byteOrder().Uint16(prefix[len(prefix)-2:]) == '\n'
	}
	return prefix[len(prefix)-1] == '\n'
}

func (e textEncoding) splitCRLF(data []byte, pos int) int {
	if e == utf16LE || e == utf16BE {
		if pos >= 2 && pos+2 <= len(data) {
			order := e.byteOrder()
			if order.Uint16(data[pos-2:]) == '\r' && order.Uint16(data[pos:]) == '\n' {
				return 2
			}
		}
	} else if pos > 0 && pos < len(data) && data[pos-1] == '\r' && data[pos] == '\n' {
		return 1
	}
	return 0
}

func (e textEncoding) alignStart(ctx context.Context, src io.ReaderAt, offset int64, data []byte, cut int, allowLongScan bool) (int, error) {
	switch e {
	case utf8Text:
		i := 0
		for i < cut {
			_, n := utf8.DecodeRune(data[i:])
			i += n
		}
		return i, nil
	case utf16LE, utf16BE:
		pos := cut + int((offset+int64(cut))%2)
		order := e.byteOrder()
		first := rune(order.Uint16(data[pos-2:]))
		second := rune(order.Uint16(data[pos:]))
		if utf16.DecodeRune(first, second) != utf8.RuneError {
			pos += 2
		}
		return pos, nil
	default:
		skip, err := e.gbBoundary(ctx, src, offset, data, cut, allowLongScan)
		return cut + skip, err
	}
}
