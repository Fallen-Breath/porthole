package reading

import (
	"context"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

type locateRequest struct {
	Root     string       `json:"root"`
	Path     string       `json:"path"`
	Mode     string       `json:"mode"`
	Encoding textEncoding `json:"encoding"`
	Line     int64        `json:"line,omitzero"`
	Column   int64        `json:"column,omitzero"`
	Offset   *int64       `json:"offset,omitzero"`
}

type locateResult struct {
	File     *fileMetadata `json:"file,omitzero"` // Position-only results have no segment carrying the file size.
	Start    *textPosition `json:"start,omitzero"`
	Segment  *segment      `json:"segment,omitzero"`
	Previous *segment      `json:"previous,omitzero"`
	Lines    int64         `json:"lines,omitzero"`
	LastLine bool          `json:"lastLine,omitzero"`
	AtEnd    bool          `json:"atEnd,omitzero"`
}

func (req locateRequest) valid() bool {
	if !req.Encoding.valid() {
		return false
	}
	if req.Mode == "line" {
		return req.Offset == nil && req.Line > 0 && req.Column > 0
	}
	if req.Line != 0 || req.Column != 0 {
		return false
	}
	switch req.Mode {
	case "count":
		return req.Offset == nil
	case "start", "lineStart", "nextLine":
		return req.Offset != nil && *req.Offset >= 0
	}
	return false
}

func (req locateRequest) locate(ctx context.Context, rd *reader) (locateResult, error) {
	file, err := files.OpenRegularFile(ctx, req.Root, req.Path)
	if err != nil {
		return locateResult{}, err
	}
	defer file.Close()
	if req.Offset != nil {
		if err := req.Encoding.checkBoundary(*req.Offset, file.Size()); err != nil {
			return locateResult{}, err
		}
	}
	var result locateResult
	if req.Mode == "lineStart" || req.Mode == "nextLine" {
		result, err = req.relativeLine(ctx, file)
	} else {
		result, err = req.indexed(ctx, rd, file, indexKey{file.WeakETag(), req.Encoding})
	}
	if result.Segment == nil && err == nil {
		result.File = &fileMetadata{file.Size(), file.ModifiedMillis()}
	}
	return result, err
}

func (req locateRequest) indexed(ctx context.Context, rd *reader, file *files.RegularFile, key indexKey) (locateResult, error) {
	tag, enc := key.tag, key.encoding
	idx, generation := rd.indexes.get(key)
	if len(idx.marks) > 0 {
		// An index may have been built by another reader. A stale sample
		// rules out that index, even when the file attributes match.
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
		window, start, err := idx.jump(ctx, file, enc, textPosition{req.Line, req.Column})
		if err != nil {
			return locateResult{}, err
		}
		signature, err := window.signature(file)
		if err != nil {
			return locateResult{}, err
		}
		result.Start, result.Segment = &start, window.segment(file, signature)
	case "start":
		mark, err := idx.scan(ctx, file, enc, *req.Offset, 0)
		if err != nil {
			return locateResult{}, err
		}
		start, err := mark.position(ctx, file, enc, *req.Offset)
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
	if err := ctx.Err(); err != nil {
		return locateResult{}, err
	}
	// The scan result is usable even if the file grew. Only cache a stable index.
	if len(idx.marks) > previous && file.CheckMetadata() == nil {
		rd.indexes.put(key, idx, generation)
	}
	return result, nil
}
