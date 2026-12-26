package git

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

var errGone = errors.New("change no longer in requested scope")

// A present, fully read entry has a mode and version even if zero bytes long.
type diffSide struct {
	Source string `json:"source"`
	Path   string `json:"path"`
	// A matching index entry can also be opened at this commit.
	Commit string `json:"commit,omitzero"`
	Mode   string `json:"mode,omitzero"`
	ID     string `json:"id,omitzero"`
	Lines  int    `json:"lines"`
}

type comparison struct {
	Old              diffSide `json:"old"`
	New              diffSide `json:"new"`
	Kind             string   `json:"kind"`
	Version          string   `json:"version,omitzero"`
	Context          string   `json:"context,omitzero"`
	IgnoreWhitespace bool     `json:"ignoreWhitespace,omitzero"`
	WhitespaceOnly   bool     `json:"whitespaceOnly,omitzero"`
	patch
}

func objectSide(source, path string, o object) diffSide {
	v := diffSide{Source: source, Path: path}
	if o.mode != "000000" {
		v.Mode, v.ID = o.mode, o.id
	}
	return v
}

type comparisonRequest struct {
	scope, path, contextBase string
	knownVersion             string
	checkOnly                bool
	ignoreWhitespace         bool
	worktreeContext          bool
}

func (q *query) compare(req comparisonRequest, dir string) (comparison, error) {
	var commit string
	if req.scope != "untracked" {
		head, err := q.readHead()
		if err != nil {
			return comparison{}, err
		}
		commit = head.Commit
	}
	s, err := q.openIndex()
	if err != nil {
		return comparison{}, err
	}
	result, err := s.resolveComparison(commit, req.scope, req.path)
	if s.index != nil {
		s.index.Close()
	}
	if err != nil {
		return comparison{}, err
	}

	// Git objects already have their IDs. Read a disk entry just once, for
	// both its version and the patch. An oversized entry has no reliable ID.
	result.IgnoreWhitespace = req.ignoreWhitespace
	var next []byte
	if result.New.Source == "worktree" {
		next, err = s.readWorktree(&result)
		if err == nil && result.Old.Source == "empty" && result.New.Mode == "" {
			return comparison{}, errGone
		}
	}
	if err == nil {
		result.Version = result.version(q.tree.root, req.scope)
		// Only a matching comparison can supply missing worktree lines.
		if req.worktreeContext && req.knownVersion == result.Version {
			if !sourceText(next) || lineCount(next) > maxSourceLines {
				return comparison{}, errUnsupported
			}
			result.Context = string(next)
		}
		if req.checkOnly || req.knownVersion == result.Version {
			return result, nil
		}
		err = q.compareContents(&result, req, dir, next)
	}
	if errors.Is(err, files.ErrTooLarge) {
		result.Kind = "tooLarge"
		result.Old.Lines, result.New.Lines = 0, 0
		return result, nil
	}
	return result, err
}

// An index entry can acquire a commit without changing its bytes. That
// changes which original the reader can open, even with the same patch.
func (c *comparison) version(root, scope string) string {
	fields := []string{root, scope}
	if c.IgnoreWhitespace {
		fields = append(fields, "-w")
	}
	for _, v := range []diffSide{c.Old, c.New} {
		fields = append(fields, v.Source, v.Path, v.Commit, v.Mode, v.ID)
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(fields, "\x00"))))
}

func (q *query) compareContents(result *comparison, req comparisonRequest, dir string, next []byte) error {
	if result.New.Source == "index" {
		var err error
		next, err = q.readObject(result.New)
		if err != nil {
			return err
		}
	}
	if result.Old.Mode == "160000" || result.New.Mode == "160000" {
		result.Kind = "submodule"
		return nil
	}
	old, err := q.readObject(result.Old)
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
	if same && req.scope == "all" && result.Old.Mode == result.New.Mode && result.Old.Path == result.New.Path {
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
		result.patch, err = q.diffText(old, next, dir, req.ignoreWhitespace)
		if err != nil {
			return err
		}
		result.WhitespaceOnly = len(result.Hunks) == 0
		// Only -w can match lines with different bytes. Git emits the new
		// side for those context lines, so use it for expanded gaps too.
		base, data := result.Old, old
		if req.ignoreWhitespace {
			base, data = result.New, next
		}
		if req.contextBase != "" && req.contextBase != base.ID {
			hidden := result.Old.Lines
			for _, h := range result.Hunks {
				hidden -= h.OldLines
			}
			if hidden > 0 {
				result.Context = string(data)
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

func (q *query) readObject(v diffSide) ([]byte, error) {
	if v.Mode == "" || v.Mode == "160000" {
		return nil, nil
	}
	return q.readBlob(v.ID)
}

func (s *statusQuery) inSubmodule(path string) bool {
	for _, root := range s.excluded {
		if strings.HasPrefix(path, root+"/") {
			return true
		}
	}
	return false
}

func (s *statusQuery) readWorktree(c *comparison) ([]byte, error) {
	v := &c.New
	if s.inSubmodule(v.Path) {
		// A new gitlink replaces the parent's old files. Conversely, a
		// checkout left behind at an old gitlink hides the new files.
		if c.Old.Path == v.Path && c.Old.Mode != "" {
			return nil, nil
		}
		return nil, errMetadata
	}
	// A new file at the path of a staged deletion still participates in
	// the combined comparison.
	mode, data, err := files.ReadWorktreeEntry(s.ctx, s.tree.root, v.Path, maxSourceBytes)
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
	if err := runCommand(cmd, "cat-file"); err != nil {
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
	return q.commitEntry(commit, c.Path)
}

func (q *query) commitEntry(commit, path string) (object, error) {
	entry, err := q.git("--literal-pathspecs", "ls-tree", "-z", commit, "--", path)
	if err != nil || entry == "" {
		return object{}, err
	}
	meta, found, _ := strings.Cut(entry, "\t")
	fields := strings.Fields(meta)
	if len(fields) != 3 || found != path+"\x00" {
		return object{}, errMetadata
	}
	if fields[1] != "blob" {
		return object{}, nil
	}
	return object{fields[0], fields[2]}, nil
}

type worktreePath uint8

const (
	notFile worktreePath = iota
	singleFile
	nestedPath
)

// A literal Git pathspec still matches descendants if the target has
// become a directory. Stop at a nested checkout until the parent index
// and commit have established which submodules must be excluded.
func (q *query) checkPath(path string, checkRepositories bool) (worktreePath, error) {
	dir := q.tree.root
	for {
		name, rest, more := strings.Cut(path, "/")
		if name == ".git" {
			return notFile, errGone
		}
		dir = filepath.Join(dir, name)
		info, err := os.Lstat(dir)
		if errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) {
			return notFile, nil
		}
		if err != nil {
			return notFile, err
		}
		if !more {
			if info.IsDir() {
				return notFile, nil
			}
			return singleFile, nil
		}
		if !info.IsDir() {
			return notFile, nil
		}
		if checkRepositories {
			if _, err := os.Lstat(filepath.Join(dir, ".git")); err == nil {
				return nestedPath, nil
			} else if !errors.Is(err, fs.ErrNotExist) {
				return notFile, err
			}
		}
		path = rest
	}
}

// Path filtering precedes rename detection. Only an ordinary modification
// or an unchanged entry can stand alone. Additions and deletions may pair
// with another path, so let the full tracked passes resolve them.
func (s *statusQuery) singleModification(path string) (change, bool, error) {
	var indexed, regular bool
	err := s.indexEntries(path, func(entry indexEntry) error {
		indexed = true
		regular = string(entry.name) == path && entry.tag == 'H' && entry.stage == 0 &&
			(string(entry.mode) == "100644" || string(entry.mode) == "100755")
		return nil
	})
	if err != nil || s.incomplete {
		return change{}, false, err
	}
	if !indexed {
		// Without an index entry there is no tracked worktree change.
		return change{}, true, nil
	}
	if !regular {
		return change{}, false, nil
	}
	var result change
	err = s.unstaged(path, func(c change) error {
		result = c
		return nil
	})
	ok := result.Unstaged == "" || result.Path == path && result.Unstaged == "M"
	if !ok || s.incomplete {
		return change{}, false, err
	}
	return result, true, err
}

func (s *statusQuery) resolveComparison(commit, scope, path string) (comparison, error) {
	var staged, unstaged change
	var file worktreePath
	var err error
	if scope != "staged" {
		file, err = s.checkPath(path, true)
		if err != nil {
			return comparison{}, err
		}
	}
	if scope == "untracked" {
		if file == nestedPath {
			head, err := s.readHead()
			if err != nil {
				return comparison{}, err
			}
			if err := s.staged(head.Commit, func(change) error { return nil }); err != nil {
				return comparison{}, err
			}
		}
		return s.untrackedComparison(path, file)
	}
	single := scope == "staged"
	if file == singleFile {
		unstaged, single, err = s.singleModification(path)
		if err != nil {
			return comparison{}, err
		}
	}

	// The index already supplies the old side. Offering the HEAD original
	// only requires a match at this path, even after a staged rename.
	if single && scope == "unstaged" && unstaged.Unstaged == "M" {
		old := objectSide("index", path, unstaged.before)
		if commit != "" {
			entry, err := s.commitEntry(commit, path)
			if err != nil {
				return comparison{}, err
			}
			if entry == unstaged.before {
				old.Commit = commit
			}
		}
		return comparison{Old: old, New: diffSide{Source: "worktree", Path: path}}, nil
	}

	// For a second rename the index path is known only after the full pass.
	origins := make(map[string]change)
	remember := func(c change) error {
		if c.Path == path {
			if c.Conflict != nil || c.Staged == "U" {
				return errGone
			}
			staged = c
		}
		if c.Staged != "" && (!single || c.Path == path) {
			origins[c.Path] = c
		}
		return nil
	}
	if single {
		if err := s.indexDiff(commit, "", nil, remember); err != nil {
			return comparison{}, err
		}
	} else {
		if err := s.staged(commit, remember); err != nil {
			return comparison{}, err
		}
		err = s.unstaged("", func(c change) error {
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
		result.New = diffSide{Source: "worktree", Path: path}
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
		result.New = diffSide{Source: "worktree", Path: path}
		if staged.after.mode == "160000" && unstaged.Unstaged == "" {
			// Only the parent index can supply the new gitlink. A former
			// gitlink may already have a regular file at its old path.
			result.New = objectSide("index", path, staged.after)
		}
	case scope == "all":
		return s.untrackedComparison(path, file)
	default:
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

func (s *statusQuery) untrackedComparison(path string, file worktreePath) (comparison, error) {
	if file == nestedPath {
		if s.inSubmodule(path) {
			return comparison{}, errGone
		}
		var err error
		file, err = s.checkPath(path, false)
		if err != nil {
			return comparison{}, err
		}
	}
	found := false
	if file == singleFile {
		err := s.untracked(path, func(c change) error {
			if c.Path == path {
				found = true
			}
			return nil
		})
		if err != nil {
			return comparison{}, err
		}
	}
	if !found {
		if s.incomplete {
			return comparison{}, errMetadata
		}
		return comparison{}, errGone
	}
	// A staged rename may already have consumed HEAD's entry here.
	return comparison{
		Old: diffSide{Source: "empty", Path: path},
		New: diffSide{Source: "worktree", Path: path},
	}, nil
}
