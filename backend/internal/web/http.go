package web

import (
	"bytes"
	"io/fs"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"golang.org/x/net/html"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

func NewHandler(web *os.Root, api *auth.Handler, instanceName string) http.Handler {
	var nameAttr string
	if instanceName != "" {
		nameAttr = ` data-porthole-instance-name="` + html.EscapeString(instanceName) + `"`
	}

	files := http.FileServerFS(web.FS())
	mux := http.NewServeMux()
	mux.Handle("GET /", files)
	mux.HandleFunc("GET /assets/", func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if !strings.HasSuffix(name, ".js") && !strings.HasSuffix(name, ".css") {
			files.ServeHTTP(w, r)
			return
		}
		original, err := fs.Stat(web.FS(), name)
		if err != nil || !original.Mode().IsRegular() {
			files.ServeHTTP(w, r)
			return
		}
		w.Header().Add("Vary", "Accept-Encoding")
		preferGzip, allowIdentity := response.Encodings(r.Header)
		if preferGzip && (!allowIdentity || r.Header.Get("Range") == "") && serveGzip(w, r, web, name) {
			return
		}
		if !allowIdentity {
			w.WriteHeader(http.StatusNotAcceptable)
			return
		}
		files.ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		index, err := web.ReadFile("index.html")
		if err != nil {
			files.ServeHTTP(w, r)
			return
		}

		// Only wait for data that changes the first render. The static page can
		// still start and retry the status request if the lookup fails.
		attrs := nameAttr
		if state, err := api.SessionState(r); err == nil {
			attrs += ` data-porthole-auth="` + html.EscapeString(state) + `"`
		}
		index = withRootAttributes(index, attrs)
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if r.Header.Get("Range") != "" || r.Header.Get("If-Match") != "" || r.Header.Get("If-None-Match") != "" {
			w.Header().Add("Vary", "Accept-Encoding")
			http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(index))
			return
		}
		response.WriteBytes(w, r, index)
	})
	return mux
}

func serveGzip(w http.ResponseWriter, r *http.Request, web *os.Root, name string) bool {
	file, err := web.Open(name + ".gz")
	if err != nil {
		return false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	// If identity was refused, serve the whole compressed representation.
	if r.Header.Get("Range") != "" {
		r = r.Clone(r.Context())
		r.Header.Del("Range")
	}
	w.Header().Set("Content-Encoding", "gzip")
	http.ServeContent(w, r, name, info.ModTime(), file)
	return true
}

func withRootAttributes(index []byte, attrs string) []byte {
	tokens := html.NewTokenizer(bytes.NewReader(index))
	for offset := 0; ; offset += len(tokens.Raw()) {
		switch tokens.Next() {
		case html.ErrorToken:
			return index
		case html.StartTagToken:
			name, _ := tokens.TagName()
			if string(name) != "html" {
				return index
			}
			// Insert after the root tag name, keeping the rest of the build byte-for-byte intact.
			return slices.Insert(index, offset+1+len(name), []byte(attrs)...)
		}
	}
}
