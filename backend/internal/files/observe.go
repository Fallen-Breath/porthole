package files

import (
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"path/filepath"
	"strings"
)

// Observations are change hints, not versions that can authorize a partial read.
type Observation struct {
	Resolved string
	file     fileMetadata
	listing  [sha256.Size]byte
	failure  string
}

func ObserveFile(ctx context.Context, root, path string) Observation {
	f, err := openRegularFile(ctx, fileRequest{root, path})
	if err != nil {
		return Observation{failure: fileError(err)}
	}
	defer f.Close()
	resolved, _ := filepath.EvalSymlinks(f.Name())
	return Observation{Resolved: resolved, file: f.metadata}
}

func ObserveDirectory(ctx context.Context, root, path string) (Observation, int) {
	listing, err := readDirectory(ctx, fileRequest{root, path})
	if err != nil {
		return Observation{failure: fileError(err)}, 0
	}

	// The directory's own mtime misses in-place edits and changes to link targets.
	// Retain just the digest of the same direct entries the browser would receive.
	// An HTTP read may have seen an intermediate entry that is already gone.
	result := Observation{file: listing.metadata}
	h := sha256.New()
	if err := json.MarshalWrite(h, listing); err != nil {
		return Observation{failure: fileError(err)}, len(listing.Entries)
	}
	h.Sum(result.listing[:0])
	if path != "" {
		root = strings.TrimSuffix(root, "/") + "/" + path
	}
	result.Resolved, _ = filepath.EvalSymlinks(root)
	return result, len(listing.Entries)
}
