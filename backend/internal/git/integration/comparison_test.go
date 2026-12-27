//go:build integration

package integration_test

import (
	"bytes"
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/Fallen-Breath/porthole/backend/internal/git"
	_ "modernc.org/sqlite"
)

const (
	file  = "notes.txt"
	head  = "original\n"
	index = "staged\nsecond\n"
)

type repository struct {
	root string
	api  http.Handler
}

func newRepository(t *testing.T) repository {
	t.Helper()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	mux := http.NewServeMux()
	if err := git.Register(mux, db, t.TempDir(), "git"); err != nil {
		t.Fatal(err)
	}
	r := repository{root, mux}
	r.git(t, "init")
	// Git normalizes text in the index. A worktree comparison must still show disk bytes.
	if err := os.WriteFile(root+"/.gitattributes", []byte("*.txt text eol=lf\n"), 0600); err != nil {
		t.Fatal(err)
	}
	r.write(t, head)
	r.git(t, "add", ".gitattributes", file)
	r.commit(t, "initial")
	r.trust(t, "addDirectory")
	return r
}

func (r repository) git(t *testing.T, args ...string) string {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), "git", args...)
	cmd.Dir = r.root
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME"), "GIT_CONFIG_NOSYSTEM=1"}
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func (r repository) commit(t *testing.T, message string) {
	t.Helper()
	r.git(t, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", message)
}

func (r repository) write(t *testing.T, text string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(r.root, file), []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func (r repository) trust(t *testing.T, action string) {
	t.Helper()
	data := map[string]any{"action": action, "path": r.root}
	if action == "addDirectory" {
		data["scope"] = "self"
		data["confirmed"] = []map[string]string{{"path": r.root, "role": "directory"}}
	}
	body, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/git/trust", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.api.ServeHTTP(w, req)
	if w.Code/100 != 2 {
		t.Fatalf("%s: HTTP %d: %s", action, w.Code, w.Body)
	}
}

func (r repository) get(t *testing.T, endpoint string, params url.Values, want int) []byte {
	t.Helper()
	params.Set("root", r.root)
	params.Set("path", r.root)
	req := httptest.NewRequest(http.MethodGet, "/api/git/"+endpoint+"?"+params.Encode(), nil)
	w := httptest.NewRecorder()
	r.api.ServeHTTP(w, req)
	if w.Code != want {
		t.Fatalf("GET %s: HTTP %d, want %d: %s", req.URL, w.Code, want, w.Body)
	}
	return w.Body.Bytes()
}

func (r repository) checkStatus(t *testing.T, want ...string) {
	t.Helper()
	data := r.get(t, "status", url.Values{}, http.StatusOK)
	var groups []string
	var started bool
	var end string
	for line := range bytes.Lines(data) {
		var batch struct {
			Head    *struct{} `json:"head"`
			Changes []struct {
				Path      string   `json:"path"`
				Staged    string   `json:"staged"`
				Unstaged  string   `json:"unstaged"`
				Untracked bool     `json:"untracked"`
				Conflict  []string `json:"conflict"`
			} `json:"changes"`
			End string `json:"end"`
		}
		if err := json.Unmarshal(line, &batch); err != nil {
			t.Fatal(err)
		}
		if !started {
			if batch.Head == nil {
				t.Fatalf("missing HEAD at start of status: %s", line)
			}
			started = true
			continue
		}
		for _, c := range batch.Changes {
			if c.Path != file {
				continue
			}
			// Each status entry supplies one group to the change list.
			switch {
			case c.Conflict != nil:
				t.Fatalf("unexpected conflict for %s", file)
			case c.Staged != "":
				groups = append(groups, "staged "+c.Staged)
			case c.Unstaged != "":
				groups = append(groups, "unstaged "+c.Unstaged)
			case c.Untracked:
				groups = append(groups, "untracked")
			}
		}
		end = batch.End
	}
	slices.Sort(groups)
	if end != "complete" || !slices.Equal(groups, want) {
		t.Fatalf("want complete status with %v for %s, got:\n%s", want, file, data)
	}
}

type side struct {
	Source string `json:"source"`
	Commit string `json:"commit"`
	ID     string `json:"id"`
	Lines  int    `json:"lines"`
}

type comparison struct {
	Same             jsontext.Value `json:"same"`
	Version          string         `json:"version"`
	Kind             string         `json:"kind"`
	Old              side           `json:"old"`
	New              side           `json:"new"`
	Added            int            `json:"added"`
	Deleted          int            `json:"deleted"`
	IgnoreWhitespace bool           `json:"ignoreWhitespace"`
	WhitespaceOnly   bool           `json:"whitespaceOnly"`
	Hunks            []struct {
		Lines []string `json:"lines"`
	} `json:"hunks"`
}

func (r repository) diff(t *testing.T, scope string) comparison {
	t.Helper()
	return r.readDiff(t, url.Values{"scope": {scope}, "file": {file}})
}

func (r repository) readDiff(t *testing.T, params url.Values) comparison {
	t.Helper()
	data := r.get(t, "diff", params, http.StatusOK)
	var result comparison
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	// The reader treats any response containing "same" as a version check.
	if result.Same != nil {
		t.Fatalf("expected a full diff, got same=%s", result.Same)
	}
	return result
}

type wantSide struct {
	source  string
	total   int
	changed string
}

func (r repository) checkDiff(t *testing.T, scope string, old, next wantSide) comparison {
	t.Helper()
	d := r.diff(t, scope)
	d.checkPatch(t, scope, old, next)
	return d
}

func (d comparison) checkPatch(t *testing.T, scope string, old, next wantSide) {
	t.Helper()
	if d.Kind != "text" || d.Old.Source != old.source || d.New.Source != next.source {
		t.Fatalf("%s: got %s %s -> %s, want text %s -> %s", scope, d.Kind, d.Old.Source, d.New.Source, old.source, next.source)
	}
	if d.Old.Lines != old.total || d.New.Lines != next.total {
		t.Fatalf("%s: source lines %d -> %d, want %d -> %d", scope, d.Old.Lines, d.New.Lines, old.total, next.total)
	}
	var deleted, added []string
	for _, h := range d.Hunks {
		for _, line := range h.Lines {
			switch {
			case strings.HasPrefix(line, "-"):
				deleted = append(deleted, line[1:])
			case strings.HasPrefix(line, "+"):
				added = append(added, line[1:])
			case strings.HasPrefix(line, " "):
				continue
			default:
				t.Fatalf("%s: unexpected line %q", scope, line)
			}
		}
	}
	if !slices.Equal(deleted, slices.Collect(strings.Lines(old.changed))) ||
		!slices.Equal(added, slices.Collect(strings.Lines(next.changed))) {
		t.Fatalf("%s: got -%q +%q, want -%q +%q", scope, deleted, added, old.changed, next.changed)
	}
	if d.Deleted != len(deleted) || d.Added != len(added) {
		t.Fatalf("%s: got -%d +%d, want -%d +%d", scope, d.Deleted, d.Added, len(deleted), len(added))
	}
}

func TestComparisonScopes(t *testing.T) {
	r := newRepository(t)
	r.write(t, index)
	r.git(t, "add", file)
	const disk = "staged\nworktree\r\nno final newline"
	r.write(t, disk)
	committed := wantSide{"head", 1, head}
	staged := wantSide{"index", 2, index}
	r.checkStatus(t, "staged M", "unstaged M")
	r.checkDiff(t, "staged", committed, staged)
	r.checkDiff(t, "unstaged",
		wantSide{"index", 2, "second\n"},
		wantSide{"worktree", 3, "worktree\r\nno final newline"},
	)
	r.checkDiff(t, "all", committed, wantSide{"worktree", 3, disk})

	r.write(t, head)
	d := r.diff(t, "all")
	if d.Kind != "unchanged" || d.Added != 0 || d.Deleted != 0 || d.Hunks == nil || len(d.Hunks) != 0 {
		t.Fatalf("expected no net change, got %+v", d)
	}
	r.checkStatus(t, "staged M", "unstaged M")
	r.checkDiff(t, "staged", committed, staged)
	r.checkDiff(t, "unstaged", staged, wantSide{"worktree", 1, head})
}

func TestStagedDeletionAndUntrackedReplacement(t *testing.T) {
	r := newRepository(t)
	r.git(t, "rm", file)
	const replacement = "replacement\n"
	r.write(t, replacement)
	committed := wantSide{"head", 1, head}
	disk := wantSide{"worktree", 1, replacement}
	r.checkStatus(t, "staged D", "untracked")
	r.checkDiff(t, "staged", committed, wantSide{"index", 0, ""})
	r.checkDiff(t, "untracked", wantSide{"empty", 0, ""}, disk)
	r.checkDiff(t, "all", committed, disk)

	r.git(t, "add", file)
	r.get(t, "diff", url.Values{"file": {file}, "scope": {"untracked"}}, http.StatusGone)
	r.checkDiff(t, "staged", committed, wantSide{"index", 1, replacement})
}

type versionCheck struct {
	Same      *bool  `json:"same"`
	OldCommit string `json:"oldCommit"`
	Context   string `json:"context"`
	Hunks     []any  `json:"hunks"`
}

func (r repository) checkVersion(t *testing.T, params url.Values, same bool) versionCheck {
	t.Helper()
	data := r.get(t, "diff", params, http.StatusOK)
	var result versionCheck
	if err := json.Unmarshal(data, &result); err != nil || result.Same == nil || *result.Same != same || len(result.Hunks) != 0 {
		t.Fatalf("want same=%t without a patch, got %s (err=%v)", same, data, err)
	}
	return result
}

func TestWhitespaceOnlyContext(t *testing.T) {
	r := newRepository(t)
	const staged = "print(\"a b\")\n"
	const disk = "\tprint(\"ab\")  \n"
	r.write(t, staged)
	r.git(t, "add", file)
	r.write(t, disk)
	full := r.checkDiff(t, "unstaged", wantSide{"index", 1, staged}, wantSide{"worktree", 1, disk})
	params := url.Values{
		"scope": {"unstaged"}, "file": {file}, "ignoreWhitespace": {"1"}, "knownVersion": {full.Version},
	}
	filtered := r.readDiff(t, params)
	filtered.checkPatch(t, "unstaged", wantSide{"index", 1, ""}, wantSide{"worktree", 1, ""})
	if !filtered.IgnoreWhitespace || !filtered.WhitespaceOnly || filtered.Hunks == nil || len(filtered.Hunks) != 0 {
		t.Fatalf("expected a whitespace-only comparison with no hunks, got %+v", filtered)
	}

	params.Set("knownVersion", filtered.Version)
	params.Set("checkOnly", "1")
	params.Set("worktreeContext", "1")
	if got := r.checkVersion(t, params, true).Context; got != disk {
		t.Fatalf("expanded context = %q, want worktree text %q", got, disk)
	}

	// Both patches are empty, but the paused reader must not splice in the new text.
	r.write(t, "  print(\"ab\")  \n")
	if got := r.checkVersion(t, params, false).Context; got != "" {
		t.Fatalf("received context for a different version: %q", got)
	}
}

func TestIgnoreWhitespaceKeepsChangedLinesAndBlankLines(t *testing.T) {
	r := newRepository(t)
	r.write(t, "a b\n  old value\n")
	r.git(t, "add", file)
	r.write(t, "ab\n\tnew value  \n\n")
	d := r.readDiff(t, url.Values{"scope": {"unstaged"}, "file": {file}, "ignoreWhitespace": {"1"}})
	if !d.IgnoreWhitespace || d.WhitespaceOnly {
		t.Fatalf("expected text changes with whitespace ignored, got %+v", d)
	}
	d.checkPatch(t, "unstaged", wantSide{"index", 2, "  old value\n"}, wantSide{"worktree", 3, "\tnew value  \n\n"})
}

func TestRefreshUnstagedDiff(t *testing.T) {
	r := newRepository(t)
	r.write(t, "first edit\n")
	version := r.diff(t, "unstaged").Version
	if version == "" {
		t.Fatal("missing version for the initial unstaged diff")
	}
	params := url.Values{"scope": {"unstaged"}, "file": {file}, "knownVersion": {version}}
	r.checkVersion(t, params, true)
	params.Set("checkOnly", "1")
	r.checkVersion(t, params, true)
	const updated = "second edit\n"
	r.write(t, updated)
	r.checkVersion(t, params, false)

	params.Del("checkOnly")
	d := r.readDiff(t, params)
	d.checkPatch(t, "unstaged", wantSide{"index", 1, head}, wantSide{"worktree", 1, updated})
	if d.Version == "" || d.Version == version {
		t.Fatalf("expected a new version after editing, got %q", d.Version)
	}
	params.Set("knownVersion", d.Version)
	r.checkVersion(t, params, true)

	r.git(t, "add", file)
	data := r.get(t, "diff", params, http.StatusGone)
	type goneResponse struct {
		ElapsedMS *float64 `json:"elapsedMs"`
	}
	var gone goneResponse
	if err := json.Unmarshal(data, &gone); err != nil || gone.ElapsedMS == nil || *gone.ElapsedMS < 0 {
		t.Fatalf("missing or invalid duration for the vanished comparison: %s (err=%v)", data, err)
	}
}

func TestCommitChangesOriginalWithoutChangingPatch(t *testing.T) {
	r := newRepository(t)
	r.write(t, index)
	r.git(t, "add", file)
	const disk = "worktree\n"
	r.write(t, disk)
	old, next := wantSide{"index", 2, index}, wantSide{"worktree", 1, disk}
	before := r.checkDiff(t, "unstaged", old, next)
	if before.Old.Commit != "" {
		t.Fatalf("staged original unexpectedly points at commit %s", before.Old.Commit)
	}
	params := url.Values{"scope": {"unstaged"}, "file": {file}, "knownVersion": {before.Version}}
	if check := r.checkVersion(t, params, true); check.OldCommit != "" {
		t.Fatalf("same-version refresh before commit unexpectedly points at commit %q", check.OldCommit)
	}

	r.commit(t, "commit staged version")
	after := r.checkDiff(t, "unstaged", old, next)
	want := r.git(t, "rev-parse", "HEAD")
	if after.Old.Commit != want {
		t.Fatalf("original points at commit %q, want %q", after.Old.Commit, want)
	}
	if after.Old.ID == "" || after.Old.ID != before.Old.ID {
		t.Fatalf("original object changed from %q to %q on commit", before.Old.ID, after.Old.ID)
	}
	if after.Version == "" || after.Version != before.Version {
		t.Fatalf("expected the same comparison version, got %q then %q", before.Version, after.Version)
	}

	if check := r.checkVersion(t, params, true); check.OldCommit != want {
		t.Fatalf("same-version refresh points at commit %q, want %q", check.OldCommit, want)
	}
}

func TestOriginalAfterRestaging(t *testing.T) {
	r := newRepository(t)
	type indexResponse struct {
		ID *string `json:"id"`
	}
	checkIndex := func(want string) {
		t.Helper()
		data := r.get(t, "index", url.Values{"file": {file}}, http.StatusOK)
		var result indexResponse
		if err := json.Unmarshal(data, &result); err != nil || result.ID == nil || *result.ID != want {
			t.Fatalf("want index object %q, got %s (err=%v)", want, data, err)
		}
	}
	r.write(t, index)
	r.git(t, "add", file)
	original := r.diff(t, "staged").New.ID
	checkIndex(original)
	const updated = "staged again\n"
	r.write(t, updated)
	r.git(t, "add", file)
	current := r.checkDiff(t, "staged", wantSide{"head", 1, head}, wantSide{"index", 1, updated})
	checkIndex(current.New.ID)
	if data := r.get(t, "blob", url.Values{"id": {current.New.ID}}, http.StatusOK); string(data) != updated {
		t.Fatalf("current staged version = %q, want %q", data, updated)
	}
	if data := r.get(t, "blob", url.Values{"id": {original}}, http.StatusOK); string(data) != index {
		t.Fatalf("original staged version = %q, want %q", data, index)
	}
	r.commit(t, "commit restaged version")
	checkIndex(current.New.ID)
	r.git(t, "rm", "--cached", file)
	checkIndex("")

	r.git(t, "add", file)
	checkIndex(current.New.ID)
	r.trust(t, "remove")
	r.get(t, "index", url.Values{"file": {file}}, http.StatusForbidden)
	r.get(t, "blob", url.Values{"id": {original}}, http.StatusForbidden)
}
