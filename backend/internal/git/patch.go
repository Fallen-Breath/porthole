package git

import (
	"regexp"
	"strconv"
	"strings"
)

type patch struct {
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
	Hunks   []hunk `json:"hunks"`
}

type hunk struct {
	OldStart int `json:"oldStart"`
	OldLines int `json:"oldLines"`
	NewStart int `json:"newStart"`
	NewLines int `json:"newLines"`
	// One prefix byte (' ', '-' or '+') followed by the original line,
	// including its exact ending. No-newline markers aren't source lines.
	Lines []string `json:"lines"`
}

func oneSided(data []byte, count int, added bool) patch {
	h := hunk{Lines: make([]string, 0, count)}
	prefix := "-"
	if added {
		h.NewStart, h.NewLines = 1, count
		prefix = "+"
	} else {
		h.OldStart, h.OldLines = 1, count
	}
	for line := range strings.SplitAfterSeq(string(data), "\n") {
		if line != "" {
			h.Lines = append(h.Lines, prefix+line)
		}
	}
	return patch{Added: h.NewLines, Deleted: h.OldLines, Hunks: []hunk{h}}
}

var hunkHeader = regexp.MustCompile(`^@@ -([0-9]+)(?:,([0-9]+))? \+([0-9]+)(?:,([0-9]+))? @@`)

func parsePatch(data string) (patch, error) {
	var result patch
	var current *hunk
	var oldLeft, newLeft int
	for line := range strings.SplitAfterSeq(data, "\n") {
		if line == "" {
			continue
		}
		if !strings.HasSuffix(line, "\n") {
			return patch{}, errMetadata
		}
		if strings.HasPrefix(line, "@@ ") {
			fields := hunkHeader.FindStringSubmatch(line)
			if fields == nil || oldLeft != 0 || newLeft != 0 {
				return patch{}, errMetadata
			}
			oldStart, _ := strconv.Atoi(fields[1])
			newStart, _ := strconv.Atoi(fields[3])
			oldLeft, newLeft = 1, 1
			if fields[2] != "" {
				oldLeft, _ = strconv.Atoi(fields[2])
			}
			if fields[4] != "" {
				newLeft, _ = strconv.Atoi(fields[4])
			}
			result.Hunks = append(result.Hunks, hunk{
				OldStart: oldStart, OldLines: oldLeft, NewStart: newStart, NewLines: newLeft,
			})
			current = &result.Hunks[len(result.Hunks)-1]
			continue
		}
		if current == nil {
			continue // Discard the synthetic paths and modes from --no-index.
		}
		switch line[0] {
		case ' ':
			oldLeft--
			newLeft--
		case '-':
			oldLeft--
			result.Deleted++
		case '+':
			newLeft--
			result.Added++
		case '\\':
			last := len(current.Lines) - 1
			if last < 0 || line != "\\ No newline at end of file\n" {
				return patch{}, errMetadata
			}
			current.Lines[last] = strings.TrimSuffix(current.Lines[last], "\n")
			continue
		default:
			return patch{}, errMetadata
		}
		current.Lines = append(current.Lines, line)
	}
	if result.Added+result.Deleted == 0 || oldLeft != 0 || newLeft != 0 {
		return patch{}, errMetadata
	}
	return result, nil
}
