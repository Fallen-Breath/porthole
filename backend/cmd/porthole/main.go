package main

import (
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/locations"
)

func main() {
	if err := run(); err != nil {
		slog.Error("Porthole failed", "error", err)
		os.Exit(1)
	}
}

func run() error {
	paths, err := parsePaths()
	if err != nil {
		return err
	}
	cfg, err := loadConfig(paths.configFile)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", cfg.Listen)
	if err != nil {
		return err
	}
	defer listener.Close()

	if err := os.MkdirAll(paths.dataDir, 0700); err != nil {
		return err
	}
	dataDir, err := resolvePath(paths.dataDir)
	if err != nil {
		return err
	}

	mux := http.NewServeMux()
	if paths.webDir != "" {
		web, err := openWebRoot(paths.webDir, paths.configFile, dataDir)
		if err != nil {
			return err
		}
		defer web.Close()
		static := http.NewServeMux()
		static.Handle("GET /", http.FileServerFS(web.FS()))
		mux.Handle("/", static)
	}

	db, closeDB, err := openDatabase(dataDir)
	if err != nil {
		return fmt.Errorf("open instance database: %w", err)
	}
	defer closeDB()

	if cfg.Auth.Enabled {
		generated, err := auth.ConfigurePassword(db, cfg.Password)
		if err != nil {
			return fmt.Errorf("configure instance password: %w", err)
		}
		if generated != "" {
			slog.Info("Generated initial password", "password", generated)
		} else if cfg.Password != "" && utf8.RuneCountInString(cfg.Password) < 8 {
			slog.Warn("The configured password is short. Consider using a longer password.")
		}
	}
	protected := http.NewServeMux()
	protected.HandleFunc("GET /api/directory", files.ListDirectory(cfg.DefaultDirectory))
	protected.HandleFunc("GET /api/download", files.Download)
	if err := locations.Register(protected, db); err != nil {
		return fmt.Errorf("initialize favorites and recent directories: %w", err)
	}
	mux.Handle("/api/", auth.NewHandler(db, cfg.Auth, protected))

	slog.Info("Starting Porthole", "addr", listener.Addr(), "dataDir", dataDir, "authEnabled", cfg.Auth.Enabled)
	return http.Serve(listener, mux)
}
