package git

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

// Bound the cost of comparing two versions independently of how much
// source text the reader displays or transfers at once.
const (
	maxSourceBytes = 4 << 20
	maxSourceLines = 150_000
	maxPatchBytes  = 8 << 20
)

type limitedOutput struct {
	data     []byte
	limit    int
	overflow bool
}

func (out *limitedOutput) Write(p []byte) (int, error) {
	if len(out.data)+len(p) > out.limit {
		out.overflow = true
		return 0, files.ErrTooLarge
	}
	out.data = append(out.data, p...)
	return len(p), nil
}

// Only old Git needs a real path. Clean up interrupted comparisons at
// startup, without requiring a writable scratch directory for other reads.
func cleanDiffInputs(dir string) {
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return
	}
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		if entry.Type().IsRegular() && strings.HasPrefix(entry.Name(), "input-") {
			os.Remove(filepath.Join(dir, entry.Name()))
		}
	}
}

func (q *query) diffText(old, next []byte, dir string, ignoreWhitespace bool) (patch, error) {
	args := []string{"--no-pager", "diff", "--no-index", "--no-ext-diff",
		"--no-textconv", "--no-color", "--text", "--unified=3"}
	if ignoreWhitespace {
		args = append(args, "-w")
	}
	cmd, err := q.command("/", append(args, "--", "-")...)
	if err != nil {
		return patch{}, err
	}
	// These bytes have already been read. Even a global autocrlf setting
	// could otherwise convert just the side supplied as a regular file.
	cmd.Env = []string{"LC_ALL=C", "GIT_CONFIG_NOSYSTEM=1", "GIT_ATTR_NOSYSTEM=1"}
	cmd.Stdin = bytes.NewReader(old)
	out := limitedOutput{limit: maxPatchBytes}
	var warnings gitWarnings
	cmd.Stdout, cmd.Stderr = &out, &warnings
	start := time.Now()
	if q.program.diffPipes {
		err = diffWithPipe(cmd, next)
	} else {
		err = diffWithFile(cmd, next, dir)
	}
	err = commandResult(cmd, "diff", start, err)
	if out.overflow {
		return patch{}, files.ErrTooLarge
	}
	if ignoreWhitespace && err == nil && len(warnings) == 0 && len(out.data) == 0 {
		return patch{}, nil
	}
	// Git can also exit 1 when it cannot open one of the inputs.
	if !exited(err, 1) || len(warnings) > 0 {
		if err == nil {
			err = errMetadata
		}
		return patch{}, err
	}
	return parsePatch(string(out.data))
}

func diffWithPipe(cmd *exec.Cmd, data []byte) error {
	r, w, err := os.Pipe()
	if err != nil {
		return err
	}
	cmd.ExtraFiles = []*os.File{r}
	cmd.Args = append(cmd.Args, "/proc/self/fd/3")
	err = cmd.Start()
	r.Close()
	if err != nil {
		w.Close()
		return err
	}
	// os/exec feeds stdin and drains stdout while we supply the other side.
	_, err = w.Write(data)
	w.Close()
	if err != nil {
		cmd.Cancel()
		cmd.Wait()
		return err
	}
	return cmd.Wait()
}

func diffWithFile(cmd *exec.Cmd, data []byte, dir string) error {
	if err := os.Mkdir(dir, 0700); err != nil {
		if !errors.Is(err, fs.ErrExist) {
			return err
		}
		if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
			return errMetadata
		}
	}
	f, err := os.CreateTemp(dir, "input-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	cmd.Args = append(cmd.Args, f.Name())
	return cmd.Run()
}
