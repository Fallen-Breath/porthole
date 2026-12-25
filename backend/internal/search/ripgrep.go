package search

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"

	"github.com/Fallen-Breath/porthole/backend/internal/logging"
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
	binary      string
	checkedPath atomic.Pointer[string]
}

func (rg *ripgrep) find(ctx context.Context) (string, error) {
	program, err := exec.LookPath(rg.binary)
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
	slog.Debug("Found ripgrep", "path", program, "majorVersion", major)
	return program, nil
}

// Ignore-file diagnostics can accompany a successful exit. Drain stderr
// without retaining paths or arbitrary amounts of diagnostic text.
type warnings bool

func (w *warnings) Write(p []byte) (int, error) {
	*w = true
	return len(p), nil
}

func (rg *ripgrep) prepare(ctx context.Context, root string) (string, error) {
	program, err := rg.find(ctx)
	if err != nil {
		return "", err
	}
	// Distinguish a missing or unreadable root from a skipped subtree.
	dir, err := os.OpenFile(root, os.O_RDONLY|unix.O_DIRECTORY, 0)
	if err != nil {
		return "", err
	}
	dir.Close()
	return program, nil
}

// Consume stdout before Wait. On cancellation close the pipe even if the
// consumer is waiting for more data or the child is blocked writing.
func run(ctx context.Context, cmd *exec.Cmd, consume func(io.Reader) error) (bool, error) {
	var warned warnings
	cmd.Stderr = &warned
	out, err := cmd.StdoutPipe()
	if err != nil {
		return false, err
	}
	cmd.Cancel = func() error {
		out.Close()
		return cmd.Process.Kill()
	}
	start := time.Now()
	if err := cmd.Start(); err != nil {
		return false, err
	}
	readErr := consume(out)
	out.Close()
	err = cmd.Wait()
	logging.Trace("ripgrep exited", "exitCode", cmd.ProcessState.ExitCode(), "duration", time.Since(start), "warnings", bool(warned))
	switch {
	case ctx.Err() != nil:
		return false, ctx.Err()
	case readErr != nil:
		return false, readErr
	case err == nil || cmd.ProcessState.ExitCode() == 1:
		return bool(warned), nil
	case cmd.ProcessState.ExitCode() == 2:
		// A skipped subtree or an unreadable file can accompany valid results.
		return true, nil
	default:
		return false, err
	}
}

func enumerate(ctx context.Context, program string, scope searchScope, visit func(string) error) (bool, error) {
	args := scope.appendArgs([]string{"--no-config", "--files", "--null", "--threads=1"})
	incomplete := false
	warned, err := run(ctx, command(ctx, program, scope.Root, args...), func(out io.Reader) error {
		reader := bufio.NewReader(out)
		for ctx.Err() == nil {
			record, err := reader.ReadString(0)
			if err != nil {
				incomplete = incomplete || err != io.EOF || record != ""
				break
			}
			path := strings.TrimPrefix(record[:len(record)-1], "./")
			if !utf8.ValidString(path) {
				incomplete = true
				continue
			}
			if err := visit(path); err != nil {
				return err
			}
		}
		return nil
	})
	return warned || incomplete, err
}

func (rg *ripgrep) searchFiles(ctx context.Context, req fileSearchRequest) (fileSearchResult, error) {
	var result fileSearchResult
	program, err := rg.prepare(ctx, req.Root)
	if err != nil {
		return result, err
	}
	pattern := newFilePattern(req.Query)
	var best fileHeap
	incomplete, err := enumerate(ctx, program, req.searchScope, func(path string) error {
		if m, ok := pattern.match(path); ok {
			best.consider(m)
			result.Matched++
		}
		return nil
	})
	switch {
	case errors.Is(err, context.DeadlineExceeded) && result.Matched != 0:
		result.End = "timeout"
	case err != nil:
		return result, err
	case incomplete:
		result.End = "incomplete"
	default:
		result.End = "complete"
	}
	result.Files = best.candidates(pattern)
	return result, nil
}
