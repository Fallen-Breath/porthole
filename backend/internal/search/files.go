package search

import "container/heap"

const maxPaths = 200

type fileSearchRequest struct {
	searchScope
	Query string `json:"query"`
}

type fileSearchResult struct {
	Files     []fileCandidate `json:"files"`
	Matched   int             `json:"matched"`
	End       string          `json:"end"`
	ElapsedMS int64           `json:"elapsedMs"`
}

type fileCandidate struct {
	Path       string      `json:"path"`
	Highlights []highlight `json:"highlights"`
}

// Keep the worst retained match at the root. A better path can appear
// anywhere in the enumeration, even after the heap is full.
type fileHeap []fileMatch

func (h fileHeap) Len() int           { return len(h) }
func (h fileHeap) Less(i, j int) bool { return compareFiles(h[i], h[j]) > 0 }
func (h fileHeap) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *fileHeap) Push(x any)        { *h = append(*h, x.(fileMatch)) }

func (h *fileHeap) Pop() any {
	last := len(*h) - 1
	m := (*h)[last]
	*h = (*h)[:last]
	return m
}

func (h *fileHeap) consider(m fileMatch) {
	if len(*h) < maxPaths {
		heap.Push(h, m)
	} else if compareFiles(m, (*h)[0]) < 0 {
		(*h)[0] = m
		heap.Fix(h, 0)
	}
}

func (h *fileHeap) candidates(pattern filePattern) []fileCandidate {
	files := make([]fileCandidate, len(*h))
	for i := len(files) - 1; i >= 0; i-- {
		m := heap.Pop(h).(fileMatch)
		files[i] = fileCandidate{Path: m.path, Highlights: pattern.highlights(m)}
	}
	return files
}
