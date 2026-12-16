package files_test

import (
	"mime"
	"net/http"
	"os"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

func TestReopenSource(t *testing.T) {
	root := t.TempDir()
	path := root + "/source"
	read := func(version, want string) string {
		t.Helper()
		w := request(files.ReadFile, root, "source", version)
		tag := w.Header().Get("ETag")
		if w.Code != http.StatusOK || w.Body.String() != want || tag == "" || tag == version {
			t.Fatalf("got HTTP %d, body=%q, ETag=%q, want %q with a new version", w.Code, w.Body, tag, want)
		}
		return tag
	}

	writeFile(t, path, "one")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	version := read("", "one")
	w := request(files.ReadFile, root, "source", version)
	if w.Code != http.StatusNotModified || w.Body.Len() != 0 {
		t.Fatalf("unchanged source returned HTTP %d, body=%q", w.Code, w.Body)
	}

	writeFile(t, path, "two")
	if err := os.Chtimes(path, time.Time{}, info.ModTime()); err != nil {
		t.Fatal(err)
	}
	version = read(version, "two")
	writeFile(t, root+"/new", "six")
	if err := os.Rename(root+"/new", path); err != nil {
		t.Fatal(err)
	}
	version = read(version, "six")
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	checkFailure(t, request(files.ReadFile, root, "source", version), "notFound")
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if w := request(files.ReadFile, root, "source", version); w.Code < 400 {
		t.Fatalf("source replaced with a directory returned HTTP %d", w.Code)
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

	w := request(files.ReadFile, root, name, "")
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
	for name, handler := range map[string]http.HandlerFunc{"read": files.ReadFile, "download": files.Download} {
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
