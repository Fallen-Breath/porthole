package search

import (
	"errors"
	"strings"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

const (
	maxResultLines = 20_000
	maxAheadLines  = 200
	maxPendingSize = 1 << 20
	maxPathSetSize = 32 << 20
)

var (
	errInvalidPattern = errors.New("invalid search expression")
	errInvalidGlob    = errors.New("invalid path filter")
)

type contentSearchRequest struct {
	searchScope
	Query         string   `json:"query"`
	Subdir        string   `json:"subdir"`
	Include       []string `json:"include"`
	Exclude       []string `json:"exclude"`
	CaseSensitive bool     `json:"caseSensitive"`
	WholeWord     bool     `json:"wholeWord"`
	Regex         bool     `json:"regex"`
}

type contentSearchBatch struct {
	Files []contentFile `json:"files"`
}

type contentFile struct {
	Path  string        `json:"path"`
	Lines []contentLine `json:"lines"`
}

type contentLine struct {
	Line          int                `json:"line"`
	Column        int                `json:"column,omitzero"`
	Length        int                `json:"length"`
	Matches       int                `json:"matches,omitzero"`
	Preview       string             `json:"preview"`
	PreviewColumn int                `json:"previewColumn"`
	ClippedEnd    bool               `json:"clippedEnd,omitzero"`
	Highlights    []contentHighlight `json:"highlights"`
}

type contentHighlight struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type contentSearchEnd struct {
	End string `json:"end"`
}

func (req contentSearchRequest) validate() error {
	if !files.ValidPath(req.Root, req.Subdir) {
		return errInvalidPath
	}
	if req.Query == "" || strings.ContainsAny(req.Query, "\x00\n\r") {
		return errInvalidPattern
	}
	for _, patterns := range [][]string{req.Include, req.Exclude} {
		for _, pattern := range patterns {
			if pattern == "" || strings.ContainsRune(pattern, 0) {
				return errInvalidGlob
			}
		}
	}
	return nil
}
