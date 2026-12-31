package reading

import (
	"container/list"
	"sync"
	"time"
)

const (
	indexLifetime = 10 * time.Minute
	indexBudget   = 8 << 20
	entryOverhead = 256
	maxMarks      = (indexBudget - entryOverhead) / 16
)

type indexKey struct {
	fileState string
	encoding  textEncoding
}

type cachedIndex struct {
	key  indexKey
	data lineIndex
	used time.Time
}

// The cache holds completed prefixes, never files or in-flight requests.
// Account for the per-file overhead too, especially for one-block files.
type indexCache struct {
	mu         sync.Mutex
	entries    map[indexKey]*list.Element
	recent     list.List
	weight     int
	timer      *time.Timer
	generation uint64
}

func (c *indexCache) get(key indexKey) (lineIndex, uint64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el := c.entries[key]
	if el == nil {
		return lineIndex{}, c.generation
	}
	entry := el.Value.(*cachedIndex)
	if time.Since(entry.used) >= indexLifetime {
		c.remove(el)
		return lineIndex{}, c.generation
	}
	entry.used = time.Now()
	c.recent.MoveToFront(el)
	return entry.data, c.generation
}

func (c *indexCache) put(key indexKey, data lineIndex, generation uint64) {
	if len(data.marks) == 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if generation != c.generation {
		return
	}
	if el := c.entries[key]; el != nil {
		old := el.Value.(*cachedIndex).data
		if old.head == data.head && len(old.marks) >= len(data.marks) {
			return
		}
		c.remove(el)
	}
	if c.entries == nil {
		c.entries = make(map[indexKey]*list.Element)
	}
	// Keep only the used capacity. Appending to this snapshot in another
	// request then always allocates separate storage.
	if cap(data.marks) != len(data.marks) {
		marks := make([]lineMark, len(data.marks))
		copy(marks, data.marks)
		data.marks = marks
	}
	entry := &cachedIndex{key, data, time.Now()}
	c.entries[key] = c.recent.PushFront(entry)
	c.weight += entry.weight()
	for c.weight > indexBudget {
		c.remove(c.recent.Back())
	}
	if c.timer == nil {
		c.timer = time.AfterFunc(indexLifetime, c.expire)
	}
}

func (entry *cachedIndex) weight() int {
	return len(entry.data.marks)*16 + entryOverhead
}

func (c *indexCache) remove(el *list.Element) {
	entry := c.recent.Remove(el).(*cachedIndex)
	delete(c.entries, entry.key)
	c.weight -= entry.weight()
}

func (c *indexCache) discard(fileState string) uint64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	// A concurrent scan may have read the stale bytes even on a cache
	// miss. Skip publishing overlapping scans without tracking each one.
	c.generation++
	for key, el := range c.entries {
		if key.fileState == fileState {
			c.remove(el)
		}
	}
	return c.generation
}

func (c *indexCache) expire() {
	c.mu.Lock()
	defer c.mu.Unlock()
	for el := c.recent.Back(); el != nil; el = c.recent.Back() {
		left := indexLifetime - time.Since(el.Value.(*cachedIndex).used)
		if left > 0 {
			c.timer = time.AfterFunc(left, c.expire)
			return
		}
		c.remove(el)
	}
	c.timer = nil
}
