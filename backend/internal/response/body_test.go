package response_test

import (
	"bytes"
	"compress/gzip"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

var encodings = []struct {
	accept   string
	wantGzip bool
}{
	{"gzip", true},
	{"gzip;q=0, identity", false},
}

func decodedBody(t *testing.T, w *httptest.ResponseRecorder, wantGzip bool) []byte {
	t.Helper()
	encoding := w.Result().Header.Get("Content-Encoding")
	if !wantGzip {
		if encoding != "" && !strings.EqualFold(encoding, "identity") {
			t.Fatalf("client requested identity, got Content-Encoding %q", encoding)
		}
		return w.Body.Bytes()
	}
	if !strings.EqualFold(encoding, "gzip") {
		t.Fatalf("Content-Encoding = %q, want gzip", encoding)
	}
	reader, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	data, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestWriteBytes(t *testing.T) {
	data := bytes.Repeat([]byte("一行源码\r\n"), 1000)
	for _, tc := range encodings {
		t.Run(tc.accept, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.Header.Set("Accept-Encoding", tc.accept)
			w := httptest.NewRecorder()
			response.WriteBytes(w, r, data)
			if got := decodedBody(t, w, tc.wantGzip); !bytes.Equal(got, data) {
				t.Fatalf("decoded body differs from original (%d bytes, want %d)", len(got), len(data))
			}
		})
	}
}

func TestWriteJSON(t *testing.T) {
	paths := make([]string, 1000)
	for i := range paths {
		paths[i] = fmt.Sprintf("src/file-%d.go", i)
	}
	for _, tc := range encodings {
		t.Run(tc.accept, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/", nil)
			r.Header.Set("Accept-Encoding", tc.accept)
			w := httptest.NewRecorder()
			response.WriteJSON(w, r, http.StatusCreated, paths)
			if w.Code != http.StatusCreated {
				t.Fatalf("got HTTP %d, want %d", w.Code, http.StatusCreated)
			}
			var got []string
			if err := json.Unmarshal(decodedBody(t, w, tc.wantGzip), &got); err != nil {
				t.Fatal(err)
			}
			if len(got) != len(paths) {
				t.Fatalf("got %d paths, want %d", len(got), len(paths))
			}
			for i, path := range paths {
				if got[i] != path {
					t.Fatalf("path %d = %q, want %q", i, got[i], path)
				}
			}
		})
	}
}
