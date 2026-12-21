package git

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

var errGone = errors.New("change no longer in requested scope")

// A present, fully read entry has a mode and version even if zero bytes long.
type side struct {
	Source string `json:"source"`
	Path   string `json:"path"`
	// A matching index entry can also be opened at this commit.
	Commit string `json:"commit,omitzero"`
	Mode   string `json:"mode,omitzero"`
	ID     string `json:"id,omitzero"`
	Lines  int    `json:"lines"`
}

type comparison struct {
	Old     side   `json:"old"`
	New     side   `json:"new"`
	Kind    string `json:"kind"`
	Context string `json:"context,omitzero"`
	patch
}

func objectSide(source, path string, o object) side {
	v := side{Source: source, Path: path}
	if o.mode != "000000" {
		v.Mode, v.ID = o.mode, o.id
	}
	return v
}

func (q *query) compare(scope, path, dir, contextBase string) (comparison, error) {
	head, err := q.readHead()
	if err != nil {
		return comparison{}, err
	}
	s, err := q.openIndex()
	if err != nil {
		return comparison{}, err
	}
	result, err := s.resolveComparison(head.Commit, scope, path)
	if s.index != nil {
		s.index.Close()
	}
	if err != nil {
		return comparison{}, err
	}
	err = q.compareContents(&result, scope, dir, contextBase)
	if errors.Is(err, files.ErrTooLarge) {
		result.Kind = "tooLarge"
		result.Old.Lines, result.New.Lines = 0, 0
		return result, nil
	}
	return result, err
}

func (q *query) compareContents(result *comparison, scope, dir, contextBase string) error {
	// The new side can be a disk entry. Resolve its mode even when HEAD
	// is too large to read. Git objects already have their modes.
	next, err := q.readSide(&result.New)
	if err != nil {
		return err
	}
	if result.Old.Source == "empty" && result.New.Mode == "" {
		return errGone // The untracked file disappeared after the status pass.
	}
	if result.Old.Mode == "160000" || result.New.Mode == "160000" {
		result.Kind = "submodule"
		return nil
	}
	old, err := q.readSide(&result.Old)
	if err != nil {
		return err
	}
	same := bytes.Equal(old, next)
	if bytes.IndexByte(old, 0) >= 0 || bytes.IndexByte(next, 0) >= 0 {
		result.Kind = "binary"
	} else if !utf8.Valid(old) || !utf8.Valid(next) {
		result.Kind = "encoding"
	} else {
		result.Old.Lines, result.New.Lines = lineCount(old), lineCount(next)
		if result.Old.Lines > maxSourceLines || result.New.Lines > maxSourceLines {
			return files.ErrTooLarge
		}
		result.Kind = "text"
	}
	if same && scope == "all" && result.Old.Mode == result.New.Mode && result.Old.Path == result.New.Path {
		result.Kind = "unchanged"
	}
	if same || result.Kind != "text" {
		return nil
	}
	switch {
	case len(old) == 0:
		result.patch = oneSided(next, result.New.Lines, true)
	case len(next) == 0:
		result.patch = oneSided(old, result.Old.Lines, false)
	default:
		result.patch, err = q.diffText(old, next, dir)
		// Refreshing expanded context can reuse the bytes we just compared.
		// Only send them if the reader has a different base and there are gaps.
		if err == nil && contextBase != "" && contextBase != result.Old.ID {
			hidden := result.Old.Lines
			for _, h := range result.Hunks {
				hidden -= h.OldLines
			}
			if hidden > 0 {
				result.Context = string(old)
			}
		}
	}
	return err
}

func sourceText(data []byte) bool {
	return bytes.IndexByte(data, 0) < 0 && utf8.Valid(data)
}

func lineCount(data []byte) int {
	lines := bytes.Count(data, []byte{'\n'})
	if len(data) > 0 && data[len(data)-1] != '\n' {
		lines++
	}
	return lines
}

func (q *query) readSide(v *side) ([]byte, error) {
	if v.Source != "worktree" {
		if v.Mode == "" || v.Mode == "160000" {
			return nil, nil
		}
		return q.readBlob(v.ID)
	}
	// A new file at the path of a staged deletion still participates in
	// the combined comparison.
	mode, data, err := files.ReadWorktreeEntry(q.ctx, q.tree.root, v.Path, maxSourceBytes)
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) || mode.IsDir() {
		return nil, nil
	}
	switch {
	case mode&fs.ModeSymlink != 0:
		v.Mode = "120000"
	case mode&0100 != 0:
		v.Mode = "100755"
	default:
		v.Mode = "100644"
	}
	if err != nil {
		return nil, err
	}
	v.ID = fmt.Sprintf("%x", sha256.Sum256(data))
	return data, nil
}

func (q *query) readBlob(id string) ([]byte, error) {
	// The patch and a later context read must refer to the same immutable
	// blob, even if a replacement ref changes between requests.
	raw, err := q.git("--no-replace-objects", "cat-file", "-s", id)
	if err != nil {
		return nil, err
	}
	size, err := strconv.ParseUint(raw, 10, 64)
	if err != nil {
		return nil, err
	}
	if size > maxSourceBytes {
		return nil, files.ErrTooLarge
	}
	cmd, err := q.gitCommand("--no-replace-objects", "cat-file", "blob", id)
	if err != nil {
		return nil, err
	}
	out := limitedOutput{data: make([]byte, 0, size), limit: int(size)}
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	if len(out.data) != int(size) {
		return nil, errMetadata
	}
	return out.data, nil
}

// Without a staged delta the index describes HEAD, except for deleted
// intent-to-add entries. These look exactly like tracked empty files.
func (q *query) beforeUnstaged(commit string, c change, staged map[string]change) (object, error) {
	if commit == "" {
		return object{}, nil
	}
	if c.Unstaged != "D" || c.before.mode == "160000" {
		return c.before, nil
	}
	for _, entry := range staged {
		if entry.Staged == "R" && entry.Original == c.Path {
			return object{}, nil // The renamed file already owns this HEAD entry.
		}
	}
	entry, err := q.git("--literal-pathspecs", "ls-tree", "-z", commit, "--", c.Path)
	if err != nil || entry == "" {
		return object{}, err
	}
	meta, _, _ := strings.Cut(entry, "\t")
	fields := strings.Fields(meta)
	if len(fields) != 3 {
		return object{}, errMetadata
	}
	if fields[1] != "blob" {
		return object{}, nil
	}
	return object{fields[0], fields[2]}, nil
}

// Keep rename detection repository-wide in both tracked passes. A pathspec
// for the destination alone can turn a rename into an unrelated addition.
func (s *statusQuery) resolveComparison(commit, scope, path string) (comparison, error) {
	var staged, unstaged change
	// For a second rename the index path is known only after the second pass.
	checkWorktree := scope == "all" || scope == "unstaged"
	origins := make(map[string]change)
	err := s.staged(commit, func(c change) error {
		if c.Path == path {
			if c.Conflict != nil {
				return errGone
			}
			staged = c
		}
		if checkWorktree && c.Staged != "" {
			origins[c.Path] = c
		}
		return nil
	})
	if err != nil {
		return comparison{}, err
	}
	if checkWorktree {
		err = s.unstaged(func(c change) error {
			if c.Path == path {
				unstaged = c
			}
			if scope != "all" || c.Unstaged != "R" {
				return nil
			}
			if c.Path == path && staged.Staged != "D" {
				staged = origins[c.Original]
			} else if c.Original == path {
				// Moving onto a staged deletion replaces the destination.
				// Keep the source deletion too if it was present in HEAD.
				if origins[c.Path].Staged == "D" && staged.Staged != "A" {
					unstaged = change{Path: path, Unstaged: "D", before: c.before}
				} else {
					staged = change{}
				}
			}
			return nil
		})
		if err != nil {
			return comparison{}, err
		}
	}

	var result comparison
	indexPath := cmp.Or(unstaged.Original, path)
	switch {
	case scope == "staged" && staged.Staged != "":
		result.Old = objectSide("head", cmp.Or(staged.Original, path), staged.before)
		result.New = objectSide("index", path, staged.after)
	case scope == "unstaged" && unstaged.Unstaged != "":
		result.Old = objectSide("index", indexPath, unstaged.before)
		result.New = side{Source: "worktree", Path: path}
		if result.Old.ID != "" && origins[indexPath].Staged == "" {
			before, err := s.beforeUnstaged(commit, unstaged, origins)
			if err != nil {
				return comparison{}, err
			}
			if before == unstaged.before {
				result.Old.Commit = commit
			}
		}
	case scope == "all" && (staged.Staged != "" || unstaged.Unstaged != ""):
		if staged.Staged != "" {
			result.Old = objectSide("head", cmp.Or(staged.Original, staged.Path), staged.before)
		} else {
			before, err := s.beforeUnstaged(commit, unstaged, origins)
			if err != nil {
				return comparison{}, err
			}
			result.Old = objectSide("head", indexPath, before)
		}
		result.New = side{Source: "worktree", Path: path}
		if staged.after.mode == "160000" && unstaged.Unstaged == "" {
			// Only the parent index can supply the new gitlink. A former
			// gitlink may already have a regular file at its old path.
			result.New = objectSide("index", path, staged.after)
		}
	case scope == "untracked" || scope == "all":
		found := false
		err := s.untracked(path, func(c change) error {
			if c.Path == path {
				found = true
			}
			return nil
		})
		if err != nil {
			return comparison{}, err
		}
		if found {
			// A staged rename may already have consumed HEAD's entry here.
			result.Old = side{Source: "empty", Path: path}
			result.New = side{Source: "worktree", Path: path}
		}
	}
	if result.Old.Source == "" {
		if s.incomplete {
			return comparison{}, errMetadata
		}
		return comparison{}, errGone
	}
	if !utf8.ValidString(result.Old.Path) {
		return comparison{}, errMetadata
	}
	if result.Old.Source == "head" {
		result.Old.Commit = commit
	}
	return result, nil
}
