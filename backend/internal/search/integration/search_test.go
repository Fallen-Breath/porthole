//go:build integration

package integration_test

import (
	"bytes"
	"encoding/json/v2"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/search"
)

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func post(t *testing.T, mode string, params map[string]any, statusClass int) []byte {
	t.Helper()
	body, err := json.Marshal(params)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	search.Register(mux, "rg")
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/search/"+mode, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	media := "application/json"
	if mode == "content" && statusClass == 2 {
		media = "application/x-ndjson"
	}
	got := w.Result().Header.Get("Content-Type")
	if w.Code/100 != statusClass || w.Code == http.StatusUnauthorized || !strings.HasPrefix(got, media) {
		t.Fatalf("%s %s: HTTP %d %q, want %dxx %s: %s", req.URL, body, w.Code, got, statusClass, media, w.Body)
	}
	return w.Body.Bytes()
}

type highlight struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type candidate struct {
	Path       string      `json:"path"`
	Highlights []highlight `json:"highlights"`
}

func files(t *testing.T, params map[string]any, matched int) []candidate {
	t.Helper()
	body := post(t, "files", params, 2)
	var result struct {
		Files   []candidate `json:"files"`
		Matched int         `json:"matched"`
		End     string      `json:"end"`
		Elapsed *int64      `json:"elapsedMs"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		t.Fatal(err)
	}
	if result.Elapsed == nil || *result.Elapsed < 0 {
		t.Fatal("file results need a non-negative elapsedMs for the client to accept them")
	}
	if result.End != "complete" || result.Matched != matched || len(result.Files) != min(matched, 200) {
		t.Fatalf("files %v: got %d of %d (%s), want complete results for %d matches",
			params, len(result.Files), result.Matched, result.End, matched)
	}
	return result.Files
}

type contentMatch struct {
	Column        int    `json:"column"`
	Length        int    `json:"length"`
	FirstNonASCII string `json:"firstNonAscii"`
}

type hit struct {
	Line          int           `json:"line"`
	FirstMatch    *contentMatch `json:"firstMatch"`
	Matches       int           `json:"matches"`
	Preview       string        `json:"preview"`
	PreviewColumn int           `json:"previewColumn"`
	Highlights    []highlight   `json:"highlights"`
}

func content(t *testing.T, params map[string]any) map[string][]hit {
	t.Helper()
	body := post(t, "content", params, 2)
	if !bytes.HasSuffix(body, []byte("\n")) {
		t.Fatal("unterminated search record")
	}
	hits := make(map[string][]hit)
	var end *string
	for line := range bytes.Lines(body) {
		var batch struct {
			Files []struct {
				Path  string `json:"path"`
				Lines []hit  `json:"lines"`
			} `json:"files"`
			End *string `json:"end"`
		}
		if err := json.Unmarshal(line, &batch); err != nil {
			t.Fatal(err)
		}
		if end != nil {
			t.Fatalf("data after %q: %s", *end, line)
		}
		// The browser treats a record with an end marker as a status only.
		if batch.End != nil {
			end = batch.End
			continue
		}
		if batch.Files == nil {
			t.Fatalf("missing files in search batch: %s", line)
		}
		for _, file := range batch.Files {
			hits[file.Path] = append(hits[file.Path], file.Lines...)
		}
	}
	if end == nil || *end != "complete" {
		t.Fatalf("content %v: expected complete results, got %s", params, body)
	}
	return hits
}

func checkContentPaths(t *testing.T, params map[string]any, want ...string) {
	t.Helper()
	got := content(t, params)
	if paths := slices.Sorted(maps.Keys(got)); !slices.Equal(paths, want) {
		t.Fatalf("content %v: paths = %q, want %q", params, paths, want)
	}
	for path, lines := range got {
		if len(lines) != 1 || lines[0].Line != 1 {
			t.Errorf("%s: want one hit on line 1, got %+v", path, lines)
		}
	}
}

func TestSearchScope(t *testing.T) {
	parent := t.TempDir()
	root := parent + "/project"
	write(t, parent+"/.gitignore", "probe.txt\n")
	write(t, root+"/.gitignore", "sub/probe-root.txt\n!.probe.txt\n")
	write(t, root+"/sub/.gitignore", "probe-local.txt\n")
	write(t, root+"/.rgignore", "probe.txt\n")
	for _, path := range []string{
		"probe.txt", ".probe.txt", ".hidden/probe.txt", "repo/.git/probe.txt",
		"sub/probe-root.txt", "sub/probe-local.txt", "sub/probe-ok.txt",
	} {
		write(t, root+"/"+path, "needle\n")
	}
	for link, target := range map[string]string{
		"project-link": "project", "project/probe-link": "probe.txt", "project/alias": "sub",
	} {
		if err := os.Symlink(target, parent+"/"+link); err != nil {
			t.Fatal(err)
		}
	}

	for _, tc := range []struct {
		name    string
		options map[string]any
		want    []string
	}{
		{"defaults", map[string]any{}, []string{".hidden/probe.txt", ".probe.txt", "probe.txt", "sub/probe-ok.txt"}},
		{"visible", map[string]any{"includeHidden": false}, []string{"probe.txt", "sub/probe-ok.txt"}},
		{"including ignored", map[string]any{"useGitignore": false}, []string{
			".hidden/probe.txt", ".probe.txt", "probe.txt", "sub/probe-local.txt", "sub/probe-ok.txt", "sub/probe-root.txt",
		}},
		{"visible including ignored", map[string]any{"useGitignore": false, "includeHidden": false}, []string{
			"probe.txt", "sub/probe-local.txt", "sub/probe-ok.txt", "sub/probe-root.txt",
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			params := tc.options
			params["root"] = parent + "/project-link"
			params["query"] = "probe"
			var paths []string
			for _, file := range files(t, params, len(tc.want)) {
				paths = append(paths, file.Path)
			}
			slices.Sort(paths)
			if !slices.Equal(paths, tc.want) {
				t.Errorf("file paths = %q, want %q", paths, tc.want)
			}
			params["query"] = "needle"
			checkContentPaths(t, params, tc.want...)
		})
	}
}

func TestContentFiltersNarrowSearchScope(t *testing.T) {
	root := t.TempDir()
	write(t, root+"/.gitignore", "src/generated.go\n")
	for _, path := range []string{"other.go", "src/generated.go", "src/readme.md", "src/lib/main.go", "src/lib/main_test.go"} {
		write(t, root+"/"+path, "needle\n")
	}
	params := map[string]any{"root": root, "query": "needle", "subdir": "src"}
	checkContentPaths(t, params, "src/lib/main.go", "src/lib/main_test.go", "src/readme.md")
	params["include"] = []string{"*.go"}
	params["exclude"] = []string{"lib/*_test.go"}
	checkContentPaths(t, params, "src/lib/main.go")
	params["useGitignore"] = false
	checkContentPaths(t, params, "src/generated.go", "src/lib/main.go")
}

func TestQuickOpen(t *testing.T) {
	root := t.TempDir()
	write(t, root+"/😀/Parser.go", "")
	fuzzy := files(t, map[string]any{"root": root, "query": "pg"}, 1)[0]
	if fuzzy.Path != "😀/Parser.go" || !slices.Equal(fuzzy.Highlights, []highlight{{3, 4}, {10, 11}}) {
		t.Fatalf("want P and g highlighted in 😀/Parser.go, got %+v", fuzzy)
	}

	// Both queries match all 205 paths, but need different files in the top 200.
	groups := []struct {
		dir, name string
		count     int
	}{
		{"handler.go", "handler", 199},
		{"src", "handler.go", 6},
	}
	paths := make(map[string]bool)
	for _, group := range groups {
		for i := range group.count {
			path := fmt.Sprintf("%s/%03d/%s", group.dir, i, group.name)
			write(t, root+"/"+path, "")
			paths[path] = true
		}
	}
	for _, group := range groups {
		top := files(t, map[string]any{"root": root, "query": group.name}, len(paths))
		remaining := maps.Clone(paths)
		for i, file := range top {
			if !remaining[file.Path] {
				t.Fatalf("%s: unexpected or duplicate path %q", group.name, file.Path)
			}
			delete(remaining, file.Path)
			if i < group.count && filepath.Base(file.Path) != group.name {
				t.Fatalf("want %d exact matches for %q first, got %q at %d", group.count, group.name, file.Path, i)
			}
		}
	}
	one := files(t, map[string]any{"root": root, "query": "123/hand"}, 1)[0]
	if one.Path != "handler.go/123/handler" {
		t.Fatalf("path fragment matched %q", one.Path)
	}
}

func TestContentMatches(t *testing.T) {
	root := t.TempDir()
	prefix := strings.Repeat("甲", 4096) + "😀 "
	text := prefix + "Foo𠮷1 Foo𠮷2"
	write(t, root+"/example.txt", "foo𠮷1\r\nFoo𠮷1suffix\r\n"+text+"\r\n")
	params := map[string]any{
		"root": root, "query": "Foo𠮷[0-9]", "regex": true, "wholeWord": true, "caseSensitive": true,
	}
	got := content(t, params)
	if len(got) != 1 || len(got["example.txt"]) != 1 {
		t.Fatalf("want only one matching line, got %v", got)
	}
	line := got["example.txt"][0]
	column := utf8.RuneCountInString(prefix) + 1
	want := contentMatch{Column: column, Length: 5, FirstNonASCII: "before"}
	if line.Line != 3 || line.Matches != 2 || line.FirstMatch == nil || *line.FirstMatch != want {
		t.Fatalf("want two matches on line 3 with first match %+v, got %+v", want, line.FirstMatch)
	}
	start := line.PreviewColumn - 1
	if start <= 0 || start >= line.FirstMatch.Column || !strings.HasPrefix(string([]rune(text)[start:]), line.Preview) {
		t.Fatalf("want a clipped preview aligned with the original, got column %d and %.80q", line.PreviewColumn, line.Preview)
	}
	units := utf16.Encode([]rune(line.Preview))
	if len(line.Highlights) != 2 {
		t.Fatalf("want both matches highlighted, got %+v", line)
	}
	for i, want := range []string{"Foo𠮷1", "Foo𠮷2"} {
		h := line.Highlights[i]
		if h.Start < 0 || h.End < h.Start || h.End > len(units) || string(utf16.Decode(units[h.Start:h.End])) != want {
			t.Errorf("want %q highlighted, got %+v", want, line)
		}
	}

	for option, extra := range map[string]int{"caseSensitive": 1, "wholeWord": 2} {
		query := maps.Clone(params)
		query[option] = false
		var numbers []int
		for _, hit := range content(t, query)["example.txt"] {
			numbers = append(numbers, hit.Line)
		}
		slices.Sort(numbers)
		if !slices.Equal(numbers, []int{extra, 3}) {
			t.Errorf("%s off: got lines %v, want %d and 3", option, numbers, extra)
		}
	}
	params["regex"] = false
	if hits := content(t, params); len(hits) != 0 {
		t.Fatalf("literal query should have no matches, got %v", hits)
	}
	params["regex"], params["query"] = true, "["
	body := post(t, "content", params, 4)
	var code string
	if err := json.Unmarshal(body, &code); err != nil || code != "invalidPattern" {
		t.Fatalf("want invalidPattern, got %s (%v)", body, err)
	}
}
