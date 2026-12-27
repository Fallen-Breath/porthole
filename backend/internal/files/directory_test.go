package files_test

import (
	"cmp"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/reading"
)

func request(handler http.HandlerFunc, root, path, version string) *httptest.ResponseRecorder {
	query := url.Values{"root": {root}, "path": {path}}
	r := httptest.NewRequest("GET", "/?"+query.Encode(), nil)
	if version != "" {
		r.Header.Set("If-None-Match", version)
	}
	w := httptest.NewRecorder()
	handler(w, r)
	return w
}

func sourceText(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	var file struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &file); err != nil {
		t.Fatal(err)
	}
	return file.Text
}

func checkFailure(t *testing.T, w *httptest.ResponseRecorder, want string) {
	t.Helper()
	var failure struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &failure); err != nil || w.Code < 400 || failure.Error != want {
		t.Fatalf("got HTTP %d, body=%s, err=%v, want failure %q", w.Code, w.Body, err, want)
	}
}

func writeFile(t *testing.T, path, contents string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(contents), 0600); err != nil {
		t.Fatal(err)
	}
}

func symlink(t *testing.T, target, path string) {
	t.Helper()
	if err := os.Symlink(target, path); err != nil {
		t.Fatal(err)
	}
}

type listing struct {
	Root       string `json:"root"`
	Incomplete bool   `json:"incomplete"`
	Entries    []struct {
		Name string `json:"name"`
		Info struct {
			Kind string `json:"kind"`
		} `json:"info"`
		Link  *struct{} `json:"link"`
		Error string    `json:"error"`
	} `json:"entries"`
}

func list(t *testing.T, root, path string) listing {
	t.Helper()
	w := request(files.ListDirectory(""), root, path, "")
	var result listing
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != http.StatusOK || result.Entries == nil {
		t.Fatalf("listing %q under %q returned HTTP %d, body=%s, err=%v", path, root, w.Code, w.Body, err)
	}
	return result
}

func (l listing) checkEntry(t *testing.T, name, kind string, link bool, wantError string) {
	t.Helper()
	for _, entry := range l.Entries {
		if entry.Name == name {
			if entry.Error != wantError || (entry.Link != nil) != link || (kind != "" && entry.Info.Kind != kind) {
				t.Fatalf("got %+v, want kind=%q, link=%t, error=%q", entry, kind, link, wantError)
			}
			return
		}
	}
	t.Fatalf("missing %q in %+v", name, l.Entries)
}

func TestRootThroughSymlink(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(dir+"/target/child", 0700); err != nil {
		t.Fatal(err)
	}
	symlink(t, "target/child", dir+"/link")
	writeFile(t, dir+"/target/marker", "target")
	writeFile(t, dir+"/marker", "wrong")

	root := dir + "/link/.."
	first := list(t, root, "")
	first.checkEntry(t, "child", "directory", false, "")
	list(t, first.Root, "").checkEntry(t, "child", "directory", false, "")
	for _, path := range []string{root, first.Root} {
		w := request(reading.ReadFile, path, "marker", "")
		if w.Code != http.StatusOK || sourceText(t, w) != "target" {
			t.Fatalf("reading under %q returned HTTP %d, body=%q", path, w.Code, w.Body)
		}
	}
	alias := dir + "/link/."
	got := cmp.Or(list(t, alias, "").Root, alias)
	if filepath.Clean(got) != dir+"/link" {
		t.Fatalf("root %q lost the access name", got)
	}
	list(t, got, "")
}

func TestDirectoryCycles(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(root+"/shared", 0700); err != nil {
		t.Fatal(err)
	}
	symlink(t, "shared", root+"/a")
	symlink(t, "shared", root+"/b")
	symlink(t, "..", root+"/shared/back")
	writeFile(t, root+"/source", "ok")

	top := list(t, root, "")
	for _, name := range []string{"a", "b"} {
		top.checkEntry(t, name, "directory", true, "")
		list(t, root, name).checkEntry(t, "back", "", true, "cycle")
	}
	checkFailure(t, request(files.ListDirectory(""), root, "a/back", ""), "cycle")
	checkFailure(t, request(reading.ReadFile, root, "a/back/source", ""), "cycle")
	list(t, root+"/a/back", "").checkEntry(t, "a", "directory", true, "")
}

func TestDirectoryEntries(t *testing.T) {
	root := t.TempDir()
	if got := list(t, root, ""); got.Incomplete || len(got.Entries) != 0 {
		t.Fatalf("empty directory: %+v", got)
	}
	const badName = "代码 + \xff"
	const name = "代码 + \ufffd"
	if err := os.Mkdir(root+"/"+badName, 0700); err != nil {
		t.Fatal(err)
	}
	if got := list(t, root, ""); !got.Incomplete || len(got.Entries) != 0 {
		t.Fatalf("all names skipped: %+v", got)
	}

	checkFailure(t, request(files.ListDirectory(""), root+"/"+badName, "", ""), "invalidPath")
	if err := os.Remove(root + "/" + badName); err != nil {
		t.Fatal(err)
	}
	writeFile(t, root+"/"+badName, "hidden")
	writeFile(t, root+"/"+name, "ok")
	symlink(t, "missing", root+"/broken")
	got := list(t, root, "")
	if !got.Incomplete || len(got.Entries) != 2 {
		t.Fatalf("partially readable directory: %+v", got)
	}
	got.checkEntry(t, "broken", "", true, "notFound")
	got.checkEntry(t, name, "file", false, "")
	if w := request(reading.ReadFile, root, name, ""); w.Code != http.StatusOK || sourceText(t, w) != "ok" {
		t.Fatalf("reading %q returned HTTP %d, body=%q", name, w.Code, w.Body)
	}
	checkFailure(t, request(reading.ReadFile, root, badName, ""), "invalidPath")
}

func TestInvalidPaths(t *testing.T) {
	root := t.TempDir()
	writeFile(t, root+"/source", "ok")
	for _, path := range []string{"/source", "./source", "../source"} {
		t.Run(path, func(t *testing.T) {
			checkFailure(t, request(reading.ReadFile, root, path, ""), "invalidPath")
		})
	}
	checkFailure(t, request(files.ListDirectory(""), root, ".", ""), "invalidPath")
}
