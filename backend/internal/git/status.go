package git

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unicode/utf8"
)

// The same path can appear in more than one pass. Each pass contributes
// only its own status to the file shown in the change list.
type change struct {
	Path      string     `json:"path"`
	Original  string     `json:"original,omitzero"`
	Staged    string     `json:"staged,omitzero"`
	Unstaged  string     `json:"unstaged,omitzero"`
	Untracked bool       `json:"untracked,omitzero"`
	Conflict  *[3]string `json:"conflict,omitzero"` // base, ours and theirs
	Submodule *submodule `json:"submodule,omitzero"`
}

type statusQuery struct {
	*query
	index      *os.File
	incomplete bool
}

func (q *query) readStatus(commit string, send func([]change) error) (bool, error) {
	// Git replaces the index on write. Keep the same file across passes so
	// the gitlinks we exclude match the index Git reads.
	index, err := os.OpenFile(filepath.Join(q.tree.gitDir, "index"), os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err == nil {
		defer index.Close()
	} else if !errors.Is(err, fs.ErrNotExist) {
		return false, err
	}
	s := statusQuery{query: q, index: index}

	const batchSize = 256
	batch := make([]change, 0, batchSize)
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		err := send(batch)
		batch = batch[:0]
		return err
	}
	add := func(c change) error {
		if !utf8.ValidString(c.Path) || !utf8.ValidString(c.Original) {
			s.incomplete = true
			return nil
		}
		batch = append(batch, c)
		if len(batch) == batchSize {
			return flush()
		}
		return nil
	}

	tracked := []string{"status", "--porcelain=v2", "-z", "-uno", "--renames", "--ignore-submodules=all", "--"}
	others := []string{"ls-files", "-z", "--others", "--exclude-standard"}
	// Even --ignore-submodules=all can resolve a submodule's HEAD during
	// index refresh. Exclude its path up front, and prune the directory
	// before traversing for untracked files.
	exclude := func(path string) {
		tracked = append(tracked, ":(top,literal,exclude)"+path)
		others = append(others, "--exclude=/"+escapeIgnore.Replace(path)+"/")
	}
	err = s.staged(commit, func(c change) error {
		if m := c.Submodule; m != nil {
			m.Checkout = s.checkout(c.Path)
			if m.Index != "" || c.Conflict != nil || m.Checkout != "absent" {
				exclude(c.Path)
			}
			if c.Original != "" && s.checkout(c.Original) != "absent" {
				exclude(c.Original)
			}
		}
		return add(c)
	})
	if err != nil {
		return false, err
	}
	if err := flush(); err != nil {
		return false, err
	}
	err = s.records(tracked, func(record *bufio.Scanner) error {
		c, err := unstagedChange(record)
		if err != nil || c.Unstaged == "" {
			return err
		}
		return add(c)
	})
	if err != nil {
		return false, err
	}
	if err := flush(); err != nil {
		return false, err
	}
	err = s.records(others, func(record *bufio.Scanner) error {
		return add(change{Path: record.Text(), Untracked: true})
	})
	if err != nil {
		return false, err
	}
	return s.incomplete, flush()
}

// Porcelain v2 has a fixed number of fields before each verbatim path.
// A rename or copy has a second NUL-terminated field for its original name.
func unstagedChange(record *bufio.Scanner) (change, error) {
	line := record.Text()
	if len(line) < 4 {
		return change{}, errMetadata
	}
	var c change
	count := 9
	switch line[0] {
	case '#', 'u':
		return change{}, nil // Optional headers and conflicts already read from the index.
	case '1':
	case '2':
		count++
		if !record.Scan() {
			return change{}, errMetadata
		}
		if line[3] == 'R' || line[3] == 'C' {
			c.Original = record.Text()
		}
	default:
		return change{}, errMetadata
	}
	if line[3] == '.' {
		return change{}, nil
	}
	fields := strings.SplitN(line, " ", count)
	if len(fields) != count {
		return change{}, errMetadata
	}
	c.Path = fields[count-1]
	c.Unstaged = line[3:4]
	return c, nil
}

func (s *statusQuery) records(args []string, visit func(*bufio.Scanner) error) error {
	cmd, err := s.gitCommand(args...)
	if err != nil {
		return err
	}
	if s.index == nil {
		// A non-existent path keeps a new repository's empty index empty.
		cmd.Env = append(cmd.Env, "GIT_INDEX_FILE=/proc/self/empty-index")
	} else {
		cmd.ExtraFiles = []*os.File{s.index}
		cmd.Env = append(cmd.Env, "GIT_INDEX_FILE=/proc/self/fd/3")
	}

	var warnings gitWarnings
	cmd.Stderr = &warnings
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	// Scan precedes Wait. Close our read end on cancellation even if a
	// helper outside the process group is still holding the write end.
	kill := cmd.Cancel
	cmd.Cancel = func() error {
		out.Close()
		return kill()
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	scanner := bufio.NewScanner(out)
	scanner.Split(splitNUL)
	for scanner.Scan() {
		if err = s.ctx.Err(); err != nil {
			break
		}
		if err = visit(scanner); err != nil {
			break
		}
	}
	if err == nil {
		err = scanner.Err()
	}
	if err != nil {
		cmd.Cancel()
		cmd.Wait()
		return err
	}
	if err := cmd.Wait(); err != nil {
		return err
	}
	// Git can skip unreadable directories with a warning and still exit 0.
	if warnings {
		s.incomplete = true
	}
	return nil
}

// Retain only the presence of diagnostics, even if Git warns for every file.
type gitWarnings bool

func (w *gitWarnings) Write(p []byte) (int, error) {
	*w = true
	return len(p), nil
}

var _ io.Writer = (*gitWarnings)(nil)

func splitNUL(data []byte, atEOF bool) (int, []byte, error) {
	if i := bytes.IndexByte(data, 0); i >= 0 {
		return i + 1, data[:i], nil
	}
	if atEOF && len(data) != 0 {
		return 0, nil, errMetadata
	}
	return 0, nil, nil
}
