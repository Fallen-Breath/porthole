package git

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

var (
	errGitMissing = errors.New("git is unavailable")
	errGitVersion = errors.New("git 2.30 or later is required")
	errOwnership  = errors.New("git rejected repository ownership")
	errWildcard   = errors.New("git would trust every repository under the parent directory")
)

type gitBinary struct {
	path      string
	diffPipes bool
}

func (s *service) findGit(ctx context.Context) (gitBinary, error) {
	path, err := exec.LookPath(s.binary)
	if err != nil || !filepath.IsAbs(path) {
		return gitBinary{}, errGitMissing
	}
	s.mu.Lock()
	checked := s.checkedGit
	s.mu.Unlock()
	if checked.path == path {
		return checked, nil
	}

	// Probe outside the worktree. Only cache success so an installation
	// or upgrade can be retried without restarting the service.
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := newCommand(ctx, path, "/", "--version")
	var out metadataOutput
	cmd.Stdout = &out
	if err := runCommand(cmd, "--version"); err != nil {
		if ctx.Err() != nil {
			return gitBinary{}, ctx.Err()
		}
		return gitBinary{}, errGitMissing
	}
	var major, minor, patch uint
	if _, err := fmt.Sscanf(string(out), "git version %d.%d.%d", &major, &minor, &patch); err != nil {
		return gitBinary{}, errGitMissing
	}
	// rev-parse learned --end-of-options in Git 2.30.
	if major < 2 || major == 2 && minor < 30 {
		return gitBinary{}, errGitVersion
	}
	binary := gitBinary{path: path, diffPipes: major > 2 || minor >= 42}
	s.mu.Lock()
	s.checkedGit = binary
	s.mu.Unlock()
	return binary, nil
}

func gitEnvironment() []string {
	// Git can run helpers from the worktree. Never search relative to it
	// or pass the server's other environment variables to those helpers.
	var dirs []string
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.IsAbs(dir) {
			dirs = append(dirs, dir)
		}
	}
	env := []string{
		"PATH=" + strings.Join(dirs, ":"), "LC_ALL=C",
		"GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0",
	}
	for _, key := range []string{"HOME", "XDG_CONFIG_HOME"} {
		if dir := os.Getenv(key); filepath.IsAbs(dir) {
			env = append(env, key+"="+dir)
		}
	}
	return env
}

func newCommand(ctx context.Context, program, dir string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.Dir = dir
	cmd.Env = gitEnvironment()
	cmd.WaitDelay = time.Second
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		}
		return err
	}
	return cmd
}

func runCommand(cmd *exec.Cmd, name string) error {
	start := time.Now()
	return commandResult(cmd, name, start, cmd.Run())
}

// Record the subcommand only. Arguments and stderr can contain repository data.
func commandResult(cmd *exec.Cmd, name string, start time.Time, err error) error {
	logging.Trace("Git command", "command", name, "exitCode", cmd.ProcessState.ExitCode(), "duration", time.Since(start))
	if err != nil {
		return fmt.Errorf("git %s: %w", name, err)
	}
	return nil
}

func (q *query) command(dir string, args ...string) (*exec.Cmd, error) {
	// Recheck after waiting for a slot and between commands.
	tree, err := resolveWorktree(q.path)
	if err != nil || tree != q.tree {
		return nil, errChanged
	}
	return newCommand(q.ctx, q.program.path, dir, args...), nil
}

func (q *query) gitCommand(args ...string) (*exec.Cmd, error) {
	// An explicit --git-dir skips Git's own ownership check. Discover from the
	// verified worktree, without falling back to a repository above it.
	root := q.tree.root
	cmd, err := q.command(root, append([]string{"--no-pager", "--work-tree=" + root}, args...)...)
	if err != nil {
		return nil, err
	}
	parent := filepath.Dir(root)
	if strings.Contains(parent, ":") {
		// Git splits this variable on colons before resolving links.
		parent = "/proc/self/cwd/.."
	}
	cmd.Env = append(cmd.Env, "GIT_CEILING_DIRECTORIES="+parent)
	return cmd, nil
}

// Only version, reference and object names use this buffer. Status records
// are read from a pipe instead.
type metadataOutput []byte

func (b *metadataOutput) Write(data []byte) (int, error) {
	if len(*b)+len(data) > 64<<10 {
		return 0, errMetadata
	}
	*b = append(*b, data...)
	return len(data), nil
}

// Keep enough diagnostics to distinguish an ownership refusal, even when
// the first command streams records. Drain further warnings without storing them.
type gitWarnings []byte

func (w *gitWarnings) Write(p []byte) (int, error) {
	*w = append(*w, p[:min(len(p), (64<<10)-len(*w))]...)
	return len(p), nil
}

func (w gitWarnings) commandError(err error) error {
	if errors.Is(err, os.ErrNotExist) {
		return errGitMissing
	}
	if err != nil && bytes.Contains(w, []byte("fatal: detected dubious ownership in repository at ")) {
		return errOwnership
	}
	return err
}

func (q *query) git(args ...string) (string, error) {
	cmd, err := q.gitCommand(args...)
	if err != nil {
		return "", err
	}
	var out metadataOutput
	var diagnostics gitWarnings
	cmd.Stdout, cmd.Stderr = &out, &diagnostics
	name := args[0]
	if strings.HasPrefix(name, "--") {
		name = args[1] // --literal-pathspecs or --no-replace-objects
	}
	err = runCommand(cmd, name)
	if !utf8.Valid(out) {
		return "", errMetadata
	}
	return strings.TrimSuffix(string(out), "\n"), diagnostics.commandError(err)
}

func (q *query) addSafeDirectory() error {
	root := q.tree.root
	if strings.HasSuffix(root, "/*") {
		return errWildcard
	}
	// Recheck inside the single config slot. Another device may have already
	// added the exception, or the repository may no longer need it.
	_, err := q.git("symbolic-ref", "--quiet", "HEAD")
	if err == nil || exited(err, 1) {
		return nil
	}
	if !errors.Is(err, errOwnership) {
		return err
	}
	cmd, err := q.command("/", "config", "--global", "--add", "--", "safe.directory", root)
	if err != nil {
		return err
	}
	// Give Git a chance to remove its global config lock on cancellation.
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	if err := runCommand(cmd, "config"); err != nil {
		return err
	}
	slog.Info("Added safe.directory to global Git config", logging.Client(q.ctx), "path", root)
	return nil
}

func exited(err error, code int) bool {
	exit, ok := errors.AsType[*exec.ExitError](err)
	return ok && exit.ExitCode() == code
}

func (q *query) readHead() (head, error) {
	ref, err := q.git("symbolic-ref", "--quiet", "HEAD")
	var result head
	revision := "HEAD"
	if err == nil {
		result.Branch = strings.TrimPrefix(ref, "refs/heads/")
		// A checkout between commands must not pair the old branch with the new one's commit.
		revision = ref
	} else if !exited(err, 1) {
		return head{}, err
	}
	result.Commit, err = q.git("rev-parse", "--verify", "--quiet", "--end-of-options", revision+"^{commit}")
	if err == nil {
		return result, nil
	}
	if ref != "" && exited(err, 1) {
		// symbolic-ref already resolved HEAD. An unborn branch has no
		// matching ref (exit 1). A ref pointing to a missing object fails.
		if _, lookup := q.git("show-ref", "--verify", "--quiet", "--", ref); exited(lookup, 1) {
			return head{Branch: result.Branch}, nil
		}
	}
	return head{}, err
}
