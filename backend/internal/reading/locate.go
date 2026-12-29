package reading

import (
	"context"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

type locateRequest struct {
	Root     string       `json:"root"`
	Path     string       `json:"path"`
	Mode     string       `json:"mode"`
	Encoding textEncoding `json:"encoding,omitzero"`
	Line     int64        `json:"line,omitzero"`
	Column   int64        `json:"column,omitzero"`
	Base     *segmentRef  `json:"base,omitzero"`
}

type locateResult struct {
	Start    *textPosition `json:"start,omitzero"`
	Segment  *segment      `json:"segment,omitzero"`
	Previous *segment      `json:"previous,omitzero"`
	Lines    int64         `json:"lines,omitzero"`
	LastLine bool          `json:"lastLine,omitzero"`
	AtEnd    bool          `json:"atEnd,omitzero"`
}

func (req locateRequest) valid() bool {
	if req.Base != nil && !req.Base.valid() {
		return false
	}
	switch req.Mode {
	case "line":
		return (req.Encoding == "" || req.Encoding.valid()) && req.Line > 0 && req.Column > 0
	case "start", "count", "lineStart", "nextLine":
		return req.Base != nil && req.Encoding == "" && req.Line == 0 && req.Column == 0
	}
	return false
}

func (req locateRequest) locate(ctx context.Context, rd *reader) (locateResult, error) {
	file, tag, err := rd.open(ctx, req.Root, req.Path, req.Base)
	if err != nil {
		return locateResult{}, err
	}
	defer file.Close()
	var enc, bom textEncoding
	if req.Mode == "start" || req.Mode == "count" {
		enc = req.Base.Encoding
	} else {
		enc, bom, err = fileEncoding(file, req.Encoding, req.Base)
		if err != nil {
			return locateResult{}, err
		}
	}
	var result locateResult
	if req.Mode == "lineStart" || req.Mode == "nextLine" {
		result, err = req.relativeLine(ctx, file)
		if err == nil {
			err = file.CheckMetadata()
		}
	} else {
		result, err = req.indexed(ctx, rd, file, indexKey{tag, enc})
	}
	if err != nil {
		return locateResult{}, err
	}
	if result.Segment != nil {
		result.Segment.setMetadata(file, tag, bom)
	}
	if result.Previous != nil {
		result.Previous.setMetadata(file, tag, bom)
	}
	return result, nil
}

func (req locateRequest) indexed(ctx context.Context, rd *reader, file *files.RegularFile, key indexKey) (locateResult, error) {
	tag, enc := key.tag, key.encoding
	idx, generation := rd.indexes.get(key)
	if len(idx.marks) > 0 {
		// An index may have been built by another reader. A stale sample
		// rules out that index, independently of the caller's own base.
		head := make([]byte, segmentSize)
		if _, err := file.ReadAt(head, 0); err != nil {
			return locateResult{}, err
		}
		if files.ContentDigest(head) != idx.head {
			generation = rd.indexes.discard(tag)
			idx = lineIndex{}
		}
	}
	previous := len(idx.marks)
	var result locateResult
	switch req.Mode {
	case "line":
		part, start, err := idx.jump(ctx, file, enc, textPosition{req.Line, req.Column})
		if err != nil {
			return locateResult{}, err
		}
		result.Start, result.Segment = &start, &part
	case "start":
		mark, err := idx.scan(ctx, file, enc, req.Base.Start, 0)
		if err != nil {
			return locateResult{}, err
		}
		start, err := mark.position(ctx, file, enc, req.Base.Start)
		if err != nil {
			return locateResult{}, err
		}
		result.Start = &start
	case "count":
		last, err := idx.scan(ctx, file, enc, file.Size(), 0)
		if err != nil {
			return locateResult{}, err
		}
		result.Lines = last.line
	}
	if err := file.CheckMetadata(); err != nil {
		return locateResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return locateResult{}, err
	}
	if len(idx.marks) > previous {
		rd.indexes.put(key, idx, generation)
	}
	return result, nil
}
