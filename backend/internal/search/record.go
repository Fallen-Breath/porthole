package search

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"io"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	maxRecordSize = 24 << 20
	previewLength = 120
)

var errLargeRecord = errors.New("ripgrep record too large")

// ReadSlice handles ordinary lines without a copy. Drain an oversized
// record through its newline so the next match is still usable.
func readRecord(reader *bufio.Reader) ([]byte, error) {
	var record []byte
	for {
		part, err := reader.ReadSlice('\n')
		if err != nil && err != bufio.ErrBufferFull {
			if err == io.EOF && len(record)+len(part) > 0 {
				return nil, io.ErrUnexpectedEOF
			}
			return nil, err
		}
		if err == nil {
			part = part[:len(part)-1]
		}
		if len(record)+len(part) > maxRecordSize {
			for err == bufio.ErrBufferFull {
				_, err = reader.ReadSlice('\n')
			}
			if err != nil {
				return nil, io.ErrUnexpectedEOF
			}
			return nil, errLargeRecord
		}
		if record == nil && err == nil {
			return part, nil
		}
		record = append(record, part...)
		if err == nil {
			return record, nil
		}
	}
}

type rgString struct {
	Text  string `json:"text"`
	Bytes []byte `json:"bytes"`
}

type rgMessage struct {
	Type string `json:"type"`
	Data struct {
		Path       rgString  `json:"path"`
		Lines      rgString  `json:"lines"`
		Line       int       `json:"line_number"`
		Submatches rgMatches `json:"submatches"`
	} `json:"data"`
}

type rgRange struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type rgMatches struct {
	count int
	spans []rgRange
}

// A single line can match hundreds of thousands of times. Count all
// occurrences but only retain offsets that could fit into the preview.
func (m *rgMatches) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if _, err := dec.ReadToken(); err != nil {
		return err
	}
	for dec.PeekKind() != ']' {
		if m.count <= utf8.UTFMax*previewLength {
			var span rgRange
			if err := json.UnmarshalDecode(dec, &span); err != nil {
				return err
			}
			m.spans = append(m.spans, span)
		} else if err := dec.SkipValue(); err != nil {
			return err
		}
		m.count++
	}
	_, err := dec.ReadToken()
	return err
}

type contentHit struct {
	path string
	line contentLine
}

func (msg *rgMessage) hit() (contentHit, bool) {
	data := &msg.Data
	if data.Path.Text == "" || data.Line < 1 {
		return contentHit{}, false
	}
	text := data.Lines.Text
	if data.Lines.Bytes != nil {
		text = string(data.Lines.Bytes)
	}
	if strings.HasSuffix(text, "\n") {
		text = strings.TrimSuffix(text[:len(text)-1], "\r")
	}
	line := contentLine{Line: data.Line, Matches: data.Submatches.count}
	spans := data.Submatches.spans
	var first rgRange
	if len(spans) != 0 {
		first = spans[0]
		if first.Start < 0 || first.Start > first.End || first.End > len(text) {
			return contentHit{}, false
		}
	}
	// An empty submatches array can mean a line-end anchor at EOF or a
	// different assertion entirely. Keep the line without guessing a column.
	anchor := characterStart(text, first.Start)
	anchorColumn := 1 + utf8.RuneCountInString(text[:anchor])
	if len(spans) != 0 && anchor == first.Start && characterStart(text, first.End) == first.End {
		line.FirstMatch = &contentMatch{
			Column:        anchorColumn,
			Length:        utf8.RuneCountInString(text[first.Start:first.End]),
			FirstNonASCII: firstNonASCII(text, first),
		}
	}
	line.setPreview(text, anchor, anchorColumn, spans)
	return contentHit{path: strings.TrimPrefix(data.Path.Text, "./"), line: line}, true
}

// The reader may decode the file differently. Check the original result,
// including bytes before the clipped preview and invalid UTF-8 bytes.
func firstNonASCII(text string, match rgRange) string {
	for i := 0; i < match.End; i++ {
		if text[i] >= utf8.RuneSelf {
			if i < match.Start {
				return "before"
			}
			return "inside"
		}
	}
	return ""
}

func characterStart(text string, pos int) int {
	if pos < len(text) && !utf8.RuneStart(text[pos]) {
		// In lines.bytes an isolated continuation byte is a replacement
		// character of its own. Only move back over a valid encoding.
		for i := max(0, pos-utf8.UTFMax+1); i < pos; i++ {
			if _, size := utf8.DecodeRuneInString(text[i:]); i+size > pos {
				return i
			}
		}
	}
	return pos
}

func (line *contentLine) setPreview(text string, anchor, column int, spans []rgRange) {
	// Never retain a slice of the original line or the original spans
	// in a pending batch.
	start := anchor
	line.PreviewColumn = column
	for i := 0; start > 0 && i < previewLength/3; i++ {
		_, size := utf8.DecodeLastRuneInString(text[:start])
		start -= size
		line.PreviewColumn--
	}

	// Map preview byte boundaries to UTF-16 offsets for browser strings.
	// Empty regex matches can occur even inside a UTF-8 code point.
	var positions [previewLength*utf8.UTFMax + 1]int
	end, units := start, 0
	for i := 0; i < previewLength && end < len(text); i++ {
		r, size := utf8.DecodeRuneInString(text[end:])
		units += utf16.RuneLen(r)
		end += size
		positions[end-start] = units
	}
	line.ClippedEnd = end < len(text)
	line.Preview = strings.Clone(text[start:end])
	if !utf8.ValidString(line.Preview) {
		line.Preview = string([]rune(line.Preview))
	}
	for _, span := range spans {
		if span.Start > end || span.Start == end && line.ClippedEnd {
			break
		}
		stop := min(end, span.End)
		if characterStart(text, span.Start) != span.Start || characterStart(text, stop) != stop {
			continue
		}
		line.Highlights = append(line.Highlights, highlight{
			Start: positions[span.Start-start],
			End:   positions[stop-start],
		})
	}
}
