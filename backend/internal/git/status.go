package git

import (
	"bufio"
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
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

	// Only used when opening a comparison. The list doesn't pin these versions.
	before, after object
}

type object struct {
	mode, id string
}

type statusQuery struct {
	*query
	index       *os.File
	excluded    []string
	linkChanges []change
	incomplete  bool
}

func (q *query) openIndex() (*statusQuery, error) {
	// Git replaces the index on write. Keep the same file across passes so
	// the gitlinks we exclude match the index Git reads.
	index, err := os.OpenFile(filepath.Join(q.tree.gitDir, "index"), os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return &statusQuery{query: q, index: index}, nil
}

func (q *query) readStatus(commit string, send func([]change) error) (bool, error) {
	s, err := q.openIndex()
	if err != nil {
		return false, err
	}
	if s.index != nil {
		defer s.index.Close()
	}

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

	if err := s.staged(commit, add); err != nil {
		return false, err
	}
	if err := flush(); err != nil {
		return false, err
	}
	if err := s.unstaged("", add); err != nil {
		return false, err
	}
	if err := flush(); err != nil {
		return false, err
	}
	if err := s.untracked("", add); err != nil {
		return false, err
	}
	return s.incomplete, flush()
}

func (s *statusQuery) unstaged(path string, add func(change) error) error {
	for _, c := range s.linkChanges {
		if err := add(c); err != nil {
			return err
		}
	}
	args := []string{"status", "--porcelain=v2", "-z", "-uno", "--renames", "--ignore-submodules=all", "--"}
	if path != "" {
		args = append(args, ":(top,literal)"+path)
	}
	for _, excluded := range s.excluded {
		args = append(args, ":(top,literal,exclude)"+excluded)
	}
	return s.records(args, func(record *bufio.Scanner) error {
		c, err := unstagedChange(record)
		if err != nil || c.Unstaged == "" {
			return err
		}
		return add(c)
	})
}

func (s *statusQuery) untracked(path string, add func(change) error) error {
	args := []string{"ls-files", "-z", "--others", "--exclude-standard"}
	for _, excluded := range s.excluded {
		args = append(args, "--exclude=/"+escapeIgnore.Replace(excluded)+"/")
	}
	if path != "" {
		args = append(args, "--", ":(top,literal)"+path)
	}
	return s.records(args, func(record *bufio.Scanner) error {
		return add(change{Path: record.Text(), Untracked: true})
	})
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
	c.before = object{fields[4], fields[7]}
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
	start := time.Now()
	if err := cmd.Start(); err != nil {
		return warnings.commandError(commandResult(cmd, args[0], start, err))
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
		return commandResult(cmd, args[0], start, err)
	}
	if err := commandResult(cmd, args[0], start, cmd.Wait()); err != nil {
		return warnings.commandError(err)
	}
	// Git can skip unreadable directories with a warning and still exit 0.
	if len(warnings) > 0 {
		s.incomplete = true
	}
	return nil
}

func splitNUL(data []byte, atEOF bool) (int, []byte, error) {
	if i := bytes.IndexByte(data, 0); i >= 0 {
		return i + 1, data[:i], nil
	}
	if atEOF && len(data) != 0 {
		return 0, nil, errMetadata
	}
	return 0, nil, nil
}
