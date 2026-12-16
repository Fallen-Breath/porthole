package main

import (
	"bytes"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/html"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
)

func webHandler(web *os.Root, api *auth.Handler, instanceName string) http.Handler {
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
		preferGzip, allowIdentity := assetEncodings(r.Header)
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
		http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(index))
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

func assetEncodings(header http.Header) (preferGzip, allowIdentity bool) {
	gzip, identity, wildcard := -1.0, -1.0, -1.0
	for _, line := range header.Values("Accept-Encoding") {
		for item := range strings.SplitSeq(line, ",") {
			coding, params, err := mime.ParseMediaType(item)
			if err != nil {
				continue
			}
			q := 1.0
			if value, ok := params["q"]; ok {
				q, err = strconv.ParseFloat(value, 64)
				if err != nil || q < 0 || q > 1 {
					continue
				}
			}
			switch coding {
			case "gzip":
				gzip = q
			case "identity":
				identity = q
			case "*":
				wildcard = q
			}
		}
	}
	if gzip < 0 {
		gzip = wildcard
	}
	// An omitted identity is acceptable unless explicitly excluded by "*;q=0".
	return gzip > 0 && gzip >= identity, identity > 0 || (identity < 0 && wildcard != 0)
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
