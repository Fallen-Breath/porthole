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
		text, used := enc.decodePrefix(data, off, int64(len(data)) == end-off)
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

func (idx *lineIndex) jump(ctx context.Context, file *files.RegularFile, enc textEncoding, target textPosition) (byteWindow, textPosition, error) {
	size := file.Size()
	mark, err := idx.scan(ctx, file, enc, size, target.Line)
	if err != nil {
		return byteWindow{}, textPosition{}, err
	}
	// The empty line after a final LF is a valid caret position. Keep the
	// preceding line break in the result so the segment is nonempty.
	if mark.start == size && size > 0 {
		mark, err = idx.scan(ctx, file, enc, size-1, 0)
		if err != nil {
			return byteWindow{}, textPosition{}, err
		}
	}
	mark, err = mark.withContext(file, enc)
	if err != nil {
		return byteWindow{}, textPosition{}, err
	}
	start := textPosition{mark.line, 1}
	buf := make([]byte, min(segmentSize+2, size-mark.start))
	for off := mark.start; ; {
		if err := ctx.Err(); err != nil {
			return byteWindow{}, textPosition{}, err
		}
		data := buf[:min(segmentSize+2, size-off)]
		if _, err := file.ReadAt(data, off); err != nil {
			return byteWindow{}, textPosition{}, err
		}
		// The scan starts on a character boundary, so a full block
		// also ends on a code unit boundary in UTF-16.
		n := min(segmentSize, len(data))
		n -= enc.splitCRLF(data, n)
		text, used := enc.decodePrefix(data[:n], off, size-off <= segmentSize)
		next, found, err := start.find(target, text, off+int64(used) == size)
		if err != nil {
			return byteWindow{}, textPosition{}, err
		}
		if found {
			return byteWindow{start: off, data: data[:used], startsMidLine: start.Column != 1}, start, nil
		}
		off += int64(used)
		start = next
	}
}

// A window edge already identifies the line to leave or return to.
// Search only the missing side, without counting lines from the file head.
func (req locateRequest) relativeLine(ctx context.Context, file *files.RegularFile, tag string) (locateResult, error) {
	enc := req.Encoding
	size := file.Size()
	buf := make([]byte, segmentSize+2)
	next := req.Mode == "nextLine"
	pos := req.Base.Start
	if next {
		pos = req.Base.End
	}
	for {
		if err := ctx.Err(); err != nil {
			return locateResult{}, err
		}
		from, to := max(0, pos-segmentSize), pos
		if next {
			if pos == size {
				return locateResult{LastLine: true}, nil
			}
			from, to = pos, pos+min(segmentSize, size-pos)
		} else if pos == 0 {
			break
		}
		data := buf[:to-from]
		if _, err := file.ReadAt(data, from); err != nil {
			return locateResult{}, err
		}
		var after int
		if next {
			after = enc.nextLine(data)
			pos = to
		} else {
			_, after = enc.lineBreaks(data, 0)
			pos = from
		}
		if after != 0 {
			pos = from + int64(after)
			break
		}
	}
	// The empty line at EOF has no bytes of its own. Keep its LF or
	// CRLF without decoding the preceding long line to find a boundary.
	atEnd := pos == size && size > 0
	if atEnd {
		width := int64(1)
		if enc == utf16LE || enc == utf16BE {
			width = 2
		}
		tail := buf[:min(size, 2*width)]
		if _, err := file.ReadAt(tail, size-int64(len(tail))); err != nil {
			return locateResult{}, err
		}
		pos -= width + int64(enc.splitCRLF(tail, len(tail)-int(width)))
	}
	window, err := enc.readWindow(ctx, file, pos, pos+min(segmentSize, size-pos), "after", false)
	if err != nil {
		return locateResult{}, err
	}
	window.startsMidLine = atEnd
	signature, err := window.signature(file)
	if err != nil {
		return locateResult{}, err
	}
	result := locateResult{Segment: window.segment(file, tag, signature), AtEnd: atEnd}
	if next && pos > 0 {
		// Show the skipped line's tail and the target in the same frame.
		// A long scan for context must not block access to the target.
		previous, err := enc.readWindow(ctx, file, max(0, pos-segmentSize), pos, "before", false)
		if err == nil {
			result.Previous = previous.segment(file, tag, signature)
		} else if err != errScanLimitExceeded {
			return locateResult{}, err
		}
	}
	return result, nil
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
