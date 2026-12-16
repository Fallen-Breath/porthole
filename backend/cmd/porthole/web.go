package main

import (
	"bytes"
	"net/http"
	"os"
	"slices"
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
