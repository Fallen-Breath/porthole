package reading

import (
	"context"
	"io"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

const segmentSize = 64 << 10

type byteWindow struct {
	start         int64
	data          []byte
	startsMidLine bool
}

// The two bytes beyond the window distinguish a trailing CR from half
// of a CRLF. The prefix covers a UTF-8 character or a UTF-16 pair.
func (e textEncoding) readWindow(ctx context.Context, file *files.RegularFile, start, end int64, mode string, allowLongScan bool) (byteWindow, error) {
	offset := max(0, start-4)
	data := make([]byte, end-offset+min(2, file.Size()-end))
	if _, err := file.ReadAt(data, offset); err != nil {
		return byteWindow{}, err
	}
	left, right := int(start-offset), int(end-offset)
	if start > 0 && mode != "after" {
		aligned, err := e.alignStart(ctx, file, offset, data, left, allowLongScan)
		if err != nil {
			return byteWindow{}, err
		}
		left = aligned + e.splitCRLF(data, aligned)
	}
	if mode != "before" && end != file.Size() {
		right = left + e.cut(data[left:], right-left)
	}
	bom := 0
	if offset == 0 {
		bom = e.bomSize(data[:right])
	}
	return byteWindow{
		start:         offset + int64(left),
		data:          data[left:right],
		startsMidLine: left > bom && !e.afterLF(data[:left]),
	}, nil
}

// data starts at a character boundary and includes lookahead beyond limit.
func (e textEncoding) cut(data []byte, limit int) int {
	n := e.prefixLength(data[:limit])
	// If the writer supplied only one byte after a UTF-16 CR, keep
	// them together in the next piece in case it becomes a CRLF.
	if (e == utf16LE || e == utf16BE) && n >= 2 && n+1 == len(data) && e.byteOrder().Uint16(data[n-2:]) == '\r' {
		return n - 2
	}
	return n - e.splitCRLF(data, n)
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
		skip, err := gbBoundary(ctx, src, offset, data, cut, allowLongScan)
		return cut + skip, err
	}
}
