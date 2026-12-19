package gitreview

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

var (
	errGitMissing = errors.New("git is unavailable")
	errOwnership  = errors.New("git rejected repository ownership")
	errWildcard   = errors.New("git would trust every repository under the parent directory")
)

func (q *query) command(dir string, args ...string) (*exec.Cmd, error) {
	// Check again after waiting for a slot and between commands. Any grant
	// withdrawn from this exact set of directories also cancels q.ctx.
	tree, err := resolveWorktree(q.path)
	if err != nil || tree != q.tree {
		return nil, errChanged
	}
	cmd := exec.CommandContext(q.ctx, "git", args...)
	cmd.Dir = dir
	for _, env := range cmd.Environ() {
		if !strings.HasPrefix(env, "GIT_") {
			cmd.Env = append(cmd.Env, env)
		}
	}
	cmd.Env = append(cmd.Env, "LC_ALL=C", "GIT_OPTIONAL_LOCKS=0", "GIT_NO_LAZY_FETCH=1", "GIT_TERMINAL_PROMPT=0")
	cmd.WaitDelay = time.Second
	return cmd, nil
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
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		}
		return err
	}
	return cmd, nil
}

func (q *query) git(args ...string) (string, error) {
	cmd, err := q.gitCommand(args...)
	if err != nil {
		return "", err
	}
	out, err := cmd.Output()
	if errors.Is(err, exec.ErrNotFound) {
		return "", errGitMissing
	}
	if exit, ok := errors.AsType[*exec.ExitError](err); ok &&
		bytes.Contains(exit.Stderr, []byte("fatal: detected dubious ownership in repository at ")) {
		return "", errOwnership
	}
	if !utf8.Valid(out) {
		return "", errMetadata
	}
	return strings.TrimSuffix(string(out), "\n"), err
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
	return cmd.Run()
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
		// A missing object is not the same as a branch with no commits.
		if _, lookup := q.git("show-ref", "--exists", "--", ref); exited(lookup, 2) {
			return head{Branch: result.Branch}, nil
		}
	}
	return head{}, err
}
