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
	Start   *textPosition `json:"start,omitzero"`
	Segment *segment      `json:"segment,omitzero"`
	Lines   int64         `json:"lines,omitzero"`
}

func (req locateRequest) valid() bool {
	if req.Base != nil && !req.Base.valid() {
		return false
	}
	switch req.Mode {
	case "line":
		return (req.Encoding == "" || req.Encoding.valid()) && req.Line > 0 && req.Column > 0
	case "start", "count":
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
	if req.Mode == "line" {
		enc, bom, err = fileEncoding(file, req.Encoding, req.Base)
		if err != nil {
			return locateResult{}, err
		}
	} else {
		enc = req.Base.Encoding
	}
	key := indexKey{tag, enc}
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
		part.setMetadata(file, tag, bom)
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
