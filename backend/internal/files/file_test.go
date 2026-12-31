package files_test

import (
	"encoding/json/v2"
	"mime"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/reading"
)

func TestReopenSource(t *testing.T) {
	root := t.TempDir()
	path := root + "/source"
	mux := http.NewServeMux()
	reading.Register(mux)
	type metadata struct {
		FileID    string `json:"fileId"`
		FileState string `json:"fileState"`
	}
	read := func(previousState, want string) string {
		t.Helper()
		w := request(reading.ReadFile, root, "source", previousState)
		var info metadata
		if err := json.Unmarshal([]byte(w.Header().Get("X-Porthole-Metadata")), &info); err != nil {
			t.Fatal(err)
		}
		if w.Code != http.StatusOK || w.Body.String() != want || info.FileID == "" || info.FileState == "" || info.FileState == previousState {
			t.Fatalf("got HTTP %d, body=%q, info=%+v, want %q with a state different from %q", w.Code, w.Body, info, want, previousState)
		}

		// Paused tabs check the same state without fetching the file contents.
		req := httptest.NewRequest(http.MethodGet, "/api/file/state?path=source&root="+url.QueryEscape(root), nil)
		probe := httptest.NewRecorder()
		mux.ServeHTTP(probe, req)
		var got metadata
		if err := json.Unmarshal(probe.Body.Bytes(), &got); err != nil || probe.Code != http.StatusOK || got != info {
			t.Fatalf("state check returned HTTP %d, body=%q, want %+v", probe.Code, probe.Body, info)
		}
		return info.FileState
	}

	writeFile(t, path, "first")
	state := read("", "first")
	w := request(reading.ReadFile, root, "source", state)
	var result struct {
		Unchanged bool `json:"unchanged"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != http.StatusOK || !result.Unchanged {
		t.Fatalf("unchanged source returned HTTP %d, body=%q", w.Code, w.Body)
	}

	writeFile(t, path, "one")
	read(state, "one")

	// An unconditional refresh must see an equal-length edit even if the file state matches.
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, "two")
	if err := os.Chtimes(path, time.Time{}, info.ModTime()); err != nil {
		t.Fatal(err)
	}
	state = read("", "two")

	writeFile(t, root+"/new", "six")
	if err := os.Rename(root+"/new", path); err != nil {
		t.Fatal(err)
	}
	state = read(state, "six")
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	checkFailure(t, request(reading.ReadFile, root, "source", state), "notFound")
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if w := request(reading.ReadFile, root, "source", state); w.Code < 400 {
		t.Fatalf("source replaced with a directory returned HTTP %d", w.Code)
	}
}

func TestObserveDirectoryDetectsChildEdit(t *testing.T) {
	root := t.TempDir()
	writeFile(t, root+"/source", "one")
	before, _ := files.ObserveDirectory(t.Context(), root, "")
	writeFile(t, root+"/source", "one more")
	after, _ := files.ObserveDirectory(t.Context(), root, "")
	if before == after {
		t.Fatal("directory observation missed a child file changing size in place")
	}
}

func TestObserveFileDetectsReplacement(t *testing.T) {
	root := t.TempDir()
	writeFile(t, root+"/source", "one")
	before := files.ObserveFile(t.Context(), root, "source")
	writeFile(t, root+"/new", "replacement")
	if err := os.Rename(root+"/new", root+"/source"); err != nil {
		t.Fatal(err)
	}
	if before == files.ObserveFile(t.Context(), root, "source") {
		t.Fatal("file observation missed a replacement at the same path")
	}
}

func TestDownloadOriginal(t *testing.T) {
	root := t.TempDir()
	download := func(path, want string) {
		t.Helper()
		w := request(files.Download, root, path, "")
		if w.Code != http.StatusOK || w.Body.String() != want {
			t.Fatalf("downloading %q returned HTTP %d, body=%q", path, w.Code, w.Body)
		}
		disposition, params, err := mime.ParseMediaType(w.Header().Get("Content-Disposition"))
		if err != nil || disposition != "attachment" || params["filename"] != path {
			t.Fatalf("%q: Content-Disposition=%q, err=%v", path, w.Header().Get("Content-Disposition"), err)
		}
		if media, _, err := mime.ParseMediaType(w.Header().Get("Content-Type")); err != nil || media != "application/octet-stream" {
			t.Fatalf("%q: Content-Type=%q, err=%v", path, w.Header().Get("Content-Type"), err)
		}
	}

	const name = "图 + 1.svg"
	symlink(t, "source", root+"/"+name)
	writeFile(t, root+"/source", "<svg/>")
	writeFile(t, root+"/index.html", "<html></html>")
	download(name, "<svg/>")
	download("index.html", "<html></html>")

	w := request(reading.ReadFile, root, name, "")
	if w.Code != http.StatusOK || w.Body.String() != "<svg/>" {
		t.Fatalf("reading %q returned HTTP %d, body=%q", name, w.Code, w.Body)
	}
	const raw = "\x00\xff\r\n"
	writeFile(t, root+"/new", raw)
	if err := os.Rename(root+"/new", root+"/source"); err != nil {
		t.Fatal(err)
	}
	download(name, raw)
}

func TestRejectFIFOWithoutWriter(t *testing.T) {
	root := t.TempDir()
	if err := unix.Mkfifo(root+"/pipe", 0600); err != nil {
		t.Fatal(err)
	}
	for name, handler := range map[string]http.HandlerFunc{"read": reading.ReadFile, "download": files.Download} {
		t.Run(name, func(t *testing.T) {
			done := make(chan int, 1)
			go func() {
				done <- request(handler, root, "pipe", "").Code
			}()
			select {
			case status := <-done:
				if status < 400 {
					t.Fatalf("FIFO returned HTTP %d", status)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("request blocked on a FIFO with no writer")
			}
		})
	}
}
