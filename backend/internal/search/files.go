package search

import "container/heap"

const maxPaths = 200

type fileSearchRequest struct {
	Root          string `json:"root"`
	Query         string `json:"query"`
	UseGitignore  bool   `json:"useGitignore"`
	IncludeHidden bool   `json:"includeHidden"`
}

type fileSearchResult struct {
	Paths   []string `json:"paths"`
	Matched int      `json:"matched"`
	End     string   `json:"end"`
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

func (h *fileHeap) paths() []string {
	paths := make([]string, len(*h))
	for i := len(paths) - 1; i >= 0; i-- {
		paths[i] = heap.Pop(h).(fileMatch).path
	}
	return paths
}
