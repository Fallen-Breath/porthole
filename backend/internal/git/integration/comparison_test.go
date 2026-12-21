//go:build integration

package integration_test

import (
	"bytes"
	"database/sql"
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
	if err := git.Register(mux, db, t.TempDir()); err != nil {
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
	r.git(t, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "initial")
	r.trust(t, "addDirectory")
	return r
}

func (r repository) git(t *testing.T, args ...string) {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), "git", args...)
	cmd.Dir = r.root
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME"), "GIT_CONFIG_NOSYSTEM=1"}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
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
	ID     string `json:"id"`
	Lines  int    `json:"lines"`
}

type comparison struct {
	Kind    string `json:"kind"`
	Old     side   `json:"old"`
	New     side   `json:"new"`
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
	Hunks   []struct {
		Lines []string `json:"lines"`
	} `json:"hunks"`
}

func (r repository) diff(t *testing.T, scope string) comparison {
	t.Helper()
	data := r.get(t, "diff", url.Values{"scope": {scope}, "file": {file}}, http.StatusOK)
	var result comparison
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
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
	return d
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

func TestOriginalAfterRestaging(t *testing.T) {
	r := newRepository(t)
	r.write(t, index)
	r.git(t, "add", file)
	original := r.diff(t, "staged").New.ID
	const updated = "staged again\n"
	r.write(t, updated)
	r.git(t, "add", file)
	current := r.checkDiff(t, "staged", wantSide{"head", 1, head}, wantSide{"index", 1, updated})
	if data := r.get(t, "blob", url.Values{"id": {current.New.ID}}, http.StatusOK); string(data) != updated {
		t.Fatalf("current staged version = %q, want %q", data, updated)
	}
	if data := r.get(t, "blob", url.Values{"id": {original}}, http.StatusOK); string(data) != index {
		t.Fatalf("original staged version = %q, want %q", data, index)
	}
	r.trust(t, "remove")
	r.get(t, "blob", url.Values{"id": {original}}, http.StatusForbidden)
}
