package search

import (
	"cmp"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// Half-open UTF-16 offsets in the displayed path or preview.
type highlight struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type filePattern struct {
	text  string
	runes []rune
}

func newFilePattern(query string) filePattern {
	text := strings.ToLower(query)
	return filePattern{text, []rune(text)}
}

type matchKind int

const (
	exactName matchKind = iota
	namePrefix
	nameFragment
	fuzzyName
	pathFragment
	fuzzyPath
)

type fileMatch struct {
	path string
	kind matchKind
	gaps int
}

func compareFiles(a, b fileMatch) int {
	return cmp.Or(
		cmp.Compare(a.kind, b.kind),
		cmp.Compare(a.gaps, b.gaps),
		cmp.Compare(len(a.path), len(b.path)),
		strings.Compare(a.path, b.path),
	)
}

func (p filePattern) match(path string) (fileMatch, bool) {
	lower := strings.ToLower(path)
	if p.text == "" || len(p.text) > len(lower) {
		return fileMatch{}, false
	}
	if !strings.Contains(p.text, "/") {
		name := lower[strings.LastIndexByte(lower, '/')+1:]
		switch {
		case name == p.text:
			return fileMatch{path, exactName, 0}, true
		case strings.HasPrefix(name, p.text):
			return fileMatch{path, namePrefix, 0}, true
		case strings.Contains(name, p.text):
			return fileMatch{path, nameFragment, 0}, true
		}
		if gaps, ok := p.fuzzyGaps(name, nil); ok {
			return fileMatch{path, fuzzyName, gaps}, true
		}
		if name == lower {
			return fileMatch{}, false
		}
	}
	if strings.Contains(lower, p.text) {
		return fileMatch{path, pathFragment, 0}, true
	}
	gaps, ok := p.fuzzyGaps(lower, nil)
	return fileMatch{path, fuzzyPath, gaps}, ok
}

// Like fzf's FuzzyMatchV1, find the first possible end, then walk back to
// the latest start for that end. Count skipped characters, not UTF-8 bytes.
func (p filePattern) fuzzyGaps(text string, matched []bool) (int, bool) {
	end := 0
	for _, r := range p.runes {
		offset := strings.IndexRune(text[end:], r)
		if offset < 0 {
			return 0, false
		}
		end += offset + utf8.RuneLen(r)
	}

	gaps := 0
	for i := len(p.runes) - 1; i >= 0; {
		r, size := utf8.DecodeLastRuneInString(text[:end])
		end -= size
		if r == p.runes[i] {
			if matched != nil {
				matched[end] = true
			}
			i--
		} else {
			gaps++
		}
	}
	return gaps, true
}

func (p filePattern) highlights(m fileMatch) []highlight {
	lower := strings.ToLower(m.path)
	matched := make([]bool, len(lower))
	start := 0
	if m.kind <= fuzzyName {
		start = strings.LastIndexByte(lower, '/') + 1
	}
	if m.kind == fuzzyName || m.kind == fuzzyPath {
		p.fuzzyGaps(lower[start:], matched[start:])
	} else {
		start += strings.Index(lower[start:], p.text)
		for i := range p.text {
			matched[start+i] = true
		}
	}

	// Lowercasing can change the UTF-8 byte length. Walk the original
	// path in lockstep with the marks and merge adjacent characters.
	var ranges []highlight
	offset, units := 0, 0
	for _, r := range m.path {
		next := units + utf16.RuneLen(r)
		if matched[offset] {
			if n := len(ranges); n > 0 && ranges[n-1].End == units {
				ranges[n-1].End = next
			} else {
				ranges = append(ranges, highlight{Start: units, End: next})
			}
		}
		offset += utf8.RuneLen(unicode.ToLower(r))
		units = next
	}
	return ranges
}
