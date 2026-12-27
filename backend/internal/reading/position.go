package reading

import (
	"context"
	"io"
	"strings"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

type textPosition struct {
	Line   int64 `json:"line"`
	Column int64 `json:"column"`
}

// Only the part of this line preceding the segment needs decoding.
func (m lineMark) position(ctx context.Context, src io.ReaderAt, enc textEncoding, end int64) (textPosition, error) {
	pos := textPosition{m.line, 1}
	buf := make([]byte, min(segmentSize, end-m.start))
	for off := m.start; off < end; {
		if err := ctx.Err(); err != nil {
			return textPosition{}, err
		}
		data := buf[:min(segmentSize, end-off)]
		if _, err := src.ReadAt(data, off); err != nil {
			return textPosition{}, err
		}
		if off == 0 {
			bom := enc.bomSize(data)
			off += int64(bom)
			data = data[bom:]
		}
		text, used, _ := enc.decode(data, int64(len(data)) == end-off)
		pos.Column += int64(utf8.RuneCountInString(text))
		off += int64(used)
	}
	return pos, nil
}

// Include complete preceding lines where possible. Starting at a known
// line boundary avoids decoding a long preceding line just for its tail.
func (m lineMark) withContext(src io.ReaderAt, enc textEncoding) (lineMark, error) {
	const before = segmentSize / 2
	if m.start <= before {
		return lineMark{line: 1}, nil
	}
	data := make([]byte, before)
	if _, err := src.ReadAt(data, m.start-before); err != nil {
		return lineMark{}, err
	}
	first := enc.nextLine(data)
	lines, _ := enc.lineBreaks(data[first:], 0)
	return lineMark{m.line - lines, m.start - before + int64(first)}, nil
}

func (idx *lineIndex) jump(ctx context.Context, file *files.RegularFile, enc textEncoding, target textPosition) (segment, textPosition, error) {
	size := file.Size()
	mark, err := idx.scan(ctx, file, enc, size, target.Line)
	if err != nil {
		return segment{}, textPosition{}, err
	}
	// The empty line after a final LF is a valid caret position. Keep the
	// preceding line break in the result so the segment is nonempty.
	if mark.start == size && size > 0 {
		mark, err = idx.scan(ctx, file, enc, size-1, 0)
		if err != nil {
			return segment{}, textPosition{}, err
		}
	}
	mark, err = mark.withContext(file, enc)
	if err != nil {
		return segment{}, textPosition{}, err
	}
	start := textPosition{mark.line, 1}
	buf := make([]byte, min(segmentSize+2, size-mark.start))
	for off := mark.start; ; {
		if err := ctx.Err(); err != nil {
			return segment{}, textPosition{}, err
		}
		data := buf[:min(segmentSize+2, size-off)]
		if _, err := file.ReadAt(data, off); err != nil {
			return segment{}, textPosition{}, err
		}
		part := enc.decodeSegment(data, off, 0, min(segmentSize, len(data)), size-off <= segmentSize)
		part.StartsMidLine = start.Column != 1
		next, found, err := start.find(target, part.Text, part.Ref.End == size)
		if err != nil {
			return segment{}, textPosition{}, err
		}
		if found {
			return part, start, nil
		}
		off, start = part.Ref.End, next
	}
}

// Columns count Unicode code points. At a segment cut prefer the next
// segment so the character under the caret is visible.
func (p textPosition) find(target textPosition, text string, eof bool) (next textPosition, found bool, err error) {
	for {
		row, rest, newline := strings.Cut(text, "\n")
		if newline {
			row = strings.TrimSuffix(row, "\r")
		}
		if p.Line == target.Line || !newline {
			p.Column += int64(utf8.RuneCountInString(row))
			if !newline && !eof && (p.Line < target.Line || p.Column <= target.Column) {
				return p, false, nil
			}
			if p.Line == target.Line && target.Column <= p.Column {
				return textPosition{}, true, nil
			}
			return textPosition{}, false, errOutOfRange
		}
		p.Line++
		p.Column = 1
		text = rest
	}
}
