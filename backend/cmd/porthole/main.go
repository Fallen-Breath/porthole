package main

import (
	"log/slog"
	"net/http"
	"os"
	"path/filepath"

	"github.com/Fallen-Breath/porthole/backend/internal/example"
)

func main() {
	executable, err := os.Executable()
	if err != nil {
		slog.Error("Failed to locate the Porthole executable", "error", err)
		os.Exit(1)
	}
	webDir := filepath.Join(filepath.Dir(executable), "web")

	mux := http.NewServeMux()
	example.RegisterHelloWorld(mux) // Remove with the demo page in frontend/src/App.vue.
	mux.Handle("GET /api/", http.NotFoundHandler())
	mux.Handle("GET /", http.FileServerFS(os.DirFS(webDir)))

	const addr = "127.0.0.1:8080"
	slog.Info("Starting Porthole", "addr", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		slog.Error("HTTP server failed", "error", err)
		os.Exit(1)
	}
}
