package reading

import (
	"bytes"
	"context"
	"io"
	"sort"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

const indexStep = 1 << 20

// Each checkpoint describes the prefix ending at (i+1)*indexStep.
// The checkpoint itself need not fall on a character boundary.
type lineMark struct {
	line  int64
	start int64
}

type lineIndex struct {
	head  string
	marks []lineMark
}

// LF cannot be part of another character in UTF-8, GBK or GB18030.
// In UTF-16, only a complete, aligned U+000A code unit ends a line.
// Callers start at an even byte offset for both UTF-16 encodings.
func (e textEncoding) nextLine(data []byte) int {
	for pos := 0; pos < len(data); {
		i := bytes.IndexByte(data[pos:], '\n')
		if i < 0 {
			break
		}
		pos += i + 1
		switch e {
		case utf16LE:
			if pos%2 != 0 && pos < len(data) && data[pos] == 0 {
				return pos + 1
			}
		case utf16BE:
			if pos%2 == 0 && data[pos-2] == 0 {
				return pos
			}
		default:
			return pos
		}
	}
	return 0
}

// Stop after the requested number of line breaks, or count the whole
// block for a byte lookup. Return the start of the last line reached.
func (e textEncoding) lineBreaks(data []byte, want int64) (int64, int) {
	if e != utf16LE && e != utf16BE {
		n := int64(bytes.Count(data, []byte{'\n'}))
		if want == 0 || n <= want {
			return n, bytes.LastIndexByte(data, '\n') + 1
		}
	}
	var count int64
	start := 0
	for want == 0 || count < want {
		n := e.nextLine(data[start:])
		if n == 0 {
			break
		}
		start += n
		count++
	}
	return count, start
}

// Find a line start, or the line containing the position at limit when
// target is zero. Extend only the part of the index reached by this scan.
func (idx *lineIndex) scan(ctx context.Context, src io.ReaderAt, enc textEncoding, limit, target int64) (lineMark, error) {
	blocks := min(len(idx.marks), int(limit/indexStep))
	if target != 0 {
		i := sort.Search(blocks, func(i int) bool { return idx.marks[i].line >= target })
		if i < blocks && idx.marks[i].line == target {
			return idx.marks[i], nil
		}
		blocks = i
	}
	mark := lineMark{line: 1}
	if blocks > 0 {
		mark = idx.marks[blocks-1]
	}
	if mark.line == target {
		return mark, nil
	}
	offset := int64(blocks) * indexStep
	buf := make([]byte, min(indexStep, limit-offset))
	for offset < limit {
		if err := ctx.Err(); err != nil {
			return lineMark{}, err
		}
		data := buf[:min(indexStep, limit-offset)]
		if _, err := src.ReadAt(data, offset); err != nil {
			return lineMark{}, err
		}
		n, last := enc.lineBreaks(data, max(0, target-mark.line))
		if n > 0 {
			mark.line += n
			mark.start = offset + int64(last)
		}
		if mark.line == target {
			return mark, nil
		}
		if len(data) == indexStep && offset == int64(len(idx.marks))*indexStep && len(idx.marks) < maxMarks {
			if offset == 0 {
				idx.head = files.ContentDigest(data[:segmentSize])
			}
			idx.marks = append(idx.marks, mark)
		}
		offset += int64(len(data))
	}
	if target != 0 {
		return lineMark{}, errOutOfRange
	}
	return mark, nil
}
