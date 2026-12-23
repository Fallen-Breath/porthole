package search

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

var (
	errMissing = errors.New("ripgrep is unavailable")
	errVersion = errors.New("ripgrep 14 or later is required")
)

func command(ctx context.Context, program, dir string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.Dir = dir
	cmd.Env = []string{"LC_ALL=C"}
	cmd.WaitDelay = time.Second
	return cmd
}

type ripgrep struct {
	checkedPath atomic.Pointer[string]
}

func (rg *ripgrep) find(ctx context.Context) (string, error) {
	program, err := exec.LookPath("rg")
	if err != nil || !filepath.IsAbs(program) {
		return "", errMissing
	}
	if checked := rg.checkedPath.Load(); checked != nil && *checked == program {
		return program, nil
	}

	// Only reuse a successful check so installation or upgrade after a
	// failed probe can take effect on the next query.
	out, err := command(ctx, program, "/", "--version").Output()
	if err != nil {
		return "", errMissing
	}
	var major uint
	if _, err := fmt.Sscanf(string(out), "ripgrep %d.", &major); err != nil {
		return "", errMissing
	}
	// Before 14, --no-ignore-dot still applied .rgignore files.
	if major < 14 {
		return "", errVersion
	}
	rg.checkedPath.Store(&program)
	return program, nil
}

func (req fileSearchRequest) arguments() []string {
	args := []string{"--no-config", "--files", "--null", "--threads=1", "--hidden"}
	if req.UseGitignore {
		args = append(args, "--no-require-git", "--no-ignore-parent", "--no-ignore-global",
			"--no-ignore-exclude", "--no-ignore-dot")
	} else {
		args = append(args, "--no-ignore")
	}
	// A negated rule in .gitignore can override --no-hidden. Exclusion
	// globs take precedence even for paths explicitly included there.
	if req.IncludeHidden {
		args = append(args, "-g", "!.git")
	} else {
		args = append(args, "-g", "!.*")
	}
	return append(args, "--", ".")
}

// Ignore-file diagnostics can accompany a successful exit. Drain stderr
// without retaining paths or arbitrary amounts of diagnostic text.
type warnings bool

func (w *warnings) Write(p []byte) (int, error) {
	*w = true
	return len(p), nil
}

func (rg *ripgrep) searchFiles(ctx context.Context, req fileSearchRequest) (fileSearchResult, error) {
	var result fileSearchResult
	program, err := rg.find(ctx)
	if err != nil {
		return result, err
	}
	// Distinguish a missing or unreadable root from a skipped subtree.
	root, err := os.OpenFile(req.Root, os.O_RDONLY|unix.O_DIRECTORY, 0)
	if err != nil {
		return result, err
	}
	root.Close()

	cmd := command(ctx, program, req.Root, req.arguments()...)
	var warned warnings
	cmd.Stderr = &warned
	out, err := cmd.StdoutPipe()
	if err != nil {
		return result, err
	}
	cmd.Cancel = func() error {
		out.Close()
		return cmd.Process.Kill()
	}
	if err := cmd.Start(); err != nil {
		return result, err
	}

	pattern := newFilePattern(req.Query)
	var best fileHeap
	result.End = "complete"
	reader := bufio.NewReader(out)
	for ctx.Err() == nil {
		record, err := reader.ReadString(0)
		if err != nil {
			if err != io.EOF || record != "" {
				result.End = "incomplete"
			}
			break
		}
		path := strings.TrimPrefix(record[:len(record)-1], "./")
		if !utf8.ValidString(path) {
			result.End = "incomplete"
			continue
		}
		if m, ok := pattern.match(path); ok {
			best.consider(m)
			result.Matched++
		}
	}
	out.Close()
	err = cmd.Wait()
	switch {
	case ctx.Err() != nil:
		if result.Matched == 0 || ctx.Err() != context.DeadlineExceeded {
			return result, ctx.Err()
		}
		result.End = "timeout"
	case err != nil && cmd.ProcessState.ExitCode() != 1:
		// Exit 1 means an empty enumeration. Exit 2 can still yield files.
		if cmd.ProcessState.ExitCode() != 2 {
			return result, err
		}
		result.End = "incomplete"
	case bool(warned):
		result.End = "incomplete"
	}
	result.Paths = best.paths()
	return result, nil
}
