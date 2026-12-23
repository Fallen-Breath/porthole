package git

import (
	"bufio"
	"bytes"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

type submodule struct {
	Head     string `json:"head,omitzero"`
	Index    string `json:"index,omitzero"`
	Checkout string `json:"checkout"`
}

var escapeIgnore = strings.NewReplacer("\\", "\\\\", "*", "\\*", "?", "\\?", "[", "\\[", "]", "\\]", " ", "\\ ")

type indexEntry struct {
	tag, stage     byte
	mode, id, name []byte
}

func (s *statusQuery) indexEntries(path string, visit func(indexEntry) error) error {
	args := []string{"ls-files", "--stage", "-v", "-z"}
	if path != "" {
		args = append(args, "--", ":(top,literal)"+path)
	}
	return s.records(args, func(record *bufio.Scanner) error {
		entry, name, ok := bytes.Cut(record.Bytes(), []byte{'\t'})
		if !ok || len(entry) < 11 || entry[1] != ' ' {
			return errMetadata
		}
		stage := entry[len(entry)-1] - '0'
		if stage > 3 {
			return errMetadata
		}
		return visit(indexEntry{
			tag: entry[0], stage: stage,
			mode: entry[2:8], id: entry[9 : len(entry)-2], name: name,
		})
	})
}

// The staged diff doesn't list unchanged gitlinks or the individual stages of
// a conflict. Read those from the parent index without entering submodules.
func (s *statusQuery) readIndex() (map[string]change, error) {
	entries := make(map[string]change)
	err := s.indexEntries("", func(entry indexEntry) error {
		link := string(entry.mode) == "160000"
		if !link && entry.stage == 0 {
			return nil
		}
		path := string(entry.name)
		c := entries[path]
		c.Path = path
		id := string(entry.id)
		if entry.stage != 0 {
			if c.Conflict == nil {
				c.Conflict = &[3]string{}
			}
			c.Conflict[entry.stage-1] = id
		}
		if link {
			c.Submodule = &submodule{}
			if entry.stage == 0 {
				c.Submodule.Index = id
				c.Submodule.Head = id
				// -v marks ordinary tracked paths H, skip-worktree S and assume-unchanged in lowercase.
				if entry.tag == 'H' {
					c.Unstaged = s.gitlinkChange(path)
				}
			}
		}
		entries[path] = c
		return nil
	})
	return entries, err
}

// The full staged pass also records submodule paths to skip and gitlink changes for later worktree queries.
func (s *statusQuery) staged(commit string, visit func(change) error) error {
	entries, err := s.readIndex()
	if err != nil {
		return err
	}
	add := func(c change) error {
		// Even --ignore-submodules=all can resolve a submodule's HEAD
		// during index refresh. Exclude it before either disk pass.
		if m := c.Submodule; m != nil {
			if c.Unstaged != "" {
				m.Checkout = "absent"
			} else {
				m.Checkout = s.checkout(c.Path)
			}
			if m.Index != "" || c.Conflict != nil || m.Checkout != "absent" {
				s.excluded = append(s.excluded, c.Path)
			}
			if c.Original != "" && s.checkout(c.Original) != "absent" {
				s.excluded = append(s.excluded, c.Original)
			}
			if c.Unstaged != "" {
				s.linkChanges = append(s.linkChanges, change{
					Path: c.Path, Submodule: m, Unstaged: c.Unstaged, before: object{"160000", m.Index},
				})
				if c.Staged == "" {
					return nil
				}
				c.Unstaged = ""
			}
		}
		return visit(c)
	}
	if err := s.indexDiff(commit, "", entries, add); err != nil {
		return err
	}
	for _, path := range slices.Sorted(maps.Keys(entries)) {
		if err := s.ctx.Err(); err != nil {
			return err
		}
		if err := add(entries[path]); err != nil {
			return err
		}
	}
	return nil
}

// Compare to the empty tree, not HEAD. A committed file is still in the
// index, while an intent-to-add isn't a staged copy of the empty blob.
func (q *query) indexBlob(file string) (string, error) {
	s, err := q.openIndex()
	if err != nil {
		return "", err
	}
	if s.index != nil {
		defer s.index.Close()
	}
	var id string
	err = s.indexDiff("", file, nil, func(c change) error {
		if c.Path == file && c.Staged == "A" && c.Submodule == nil {
			id = c.after.id
		}
		return nil
	})
	return id, err
}

// Only a worktree scan needs to merge in the extra index entries.
func (s *statusQuery) indexDiff(commit, file string, entries map[string]change, visit func(change) error) error {
	if commit == "" {
		// Compare an unborn branch to the empty tree even if someone commits
		// before the diff starts. hash-object without -w doesn't store it.
		var err error
		commit, err = s.git("hash-object", "-t", "tree", "--stdin")
		if err != nil {
			return err
		}
	}

	args := []string{"diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-ext-diff", "--no-textconv",
		"--ignore-submodules=dirty", "--ita-invisible-in-index"}
	if file == "" {
		// Comparisons need all rename candidates, even for one destination.
		args = append(args, "--find-renames", commit, "--")
	} else {
		// Even a literal path matches descendants if the file became a directory.
		args = append(args, "--no-renames", commit, "--", ":(top,literal)"+file, ":(top,literal,exclude)"+file+"/")
	}
	return s.records(args, func(record *bufio.Scanner) error {
		fields := strings.Fields(record.Text())
		if len(fields) != 5 || !record.Scan() {
			return errMetadata
		}
		code := fields[4][:1]
		path, original := record.Text(), ""
		if code == "R" || code == "C" {
			if !record.Scan() {
				return errMetadata
			}
			path, original = record.Text(), path
		}
		c := entries[path]
		delete(entries, path)
		c.Path = path
		c.Original = original
		c.before = object{strings.TrimPrefix(fields[0], ":"), fields[2]}
		c.after = object{fields[1], fields[3]}
		if c.Conflict == nil {
			c.Staged = code
		}
		if fields[0] == ":160000" || fields[1] == "160000" {
			c.Submodule = &submodule{}
			if fields[0] == ":160000" {
				c.Submodule.Head = fields[2]
			}
			if fields[1] == "160000" {
				c.Submodule.Index = fields[3]
			}
		}
		return visit(c)
	})
}

// Git's submodule exclusion also hides changes to the parent entry itself.
// An empty directory is an uninitialized checkout, not a deletion.
func (s *statusQuery) gitlinkChange(path string) string {
	info, err := os.Lstat(filepath.Join(s.tree.root, path))
	switch {
	case errors.Is(err, fs.ErrNotExist), errors.Is(err, syscall.ENOTDIR):
		return "D"
	case err == nil && !info.IsDir():
		return "T"
	}
	return ""
}

func (s *statusQuery) checkout(path string) string {
	_, err := os.Lstat(filepath.Join(s.tree.root, path, ".git"))
	switch {
	case err == nil:
		return "unchecked"
	case errors.Is(err, fs.ErrNotExist), errors.Is(err, syscall.ENOTDIR):
		return "absent"
	default:
		return "unavailable"
	}
}
