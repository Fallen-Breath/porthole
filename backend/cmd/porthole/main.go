package main

import (
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
	"github.com/Fallen-Breath/porthole/backend/internal/backups"
	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/git"
	"github.com/Fallen-Breath/porthole/backend/internal/locations"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/reading"
	"github.com/Fallen-Breath/porthole/backend/internal/request"
	"github.com/Fallen-Breath/porthole/backend/internal/search"
	"github.com/Fallen-Breath/porthole/backend/internal/updates"
	"github.com/Fallen-Breath/porthole/backend/internal/web"
)

func main() {
	// Configuration errors are reported before we have the instance settings.
	slog.SetDefault(logging.New(slog.LevelInfo, true))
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
	slog.SetDefault(logging.New(cfg.LogLevel, cfg.LogColor))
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

	var webRoot *os.Root
	if paths.webDir != "" {
		webRoot, err = openWebRoot(paths.webDir, paths.configFile, dataDir)
		if err != nil {
			return err
		}
		defer webRoot.Close()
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
			// This is the only delivery of the password, even at warn or error.
			logging.New(slog.LevelInfo, cfg.LogColor).Info("Generated initial password: " + generated)
		} else if cfg.Password != "" && utf8.RuneCountInString(cfg.Password) < 8 {
			slog.Warn("The configured password is short. Consider using a longer password.")
		}
	}
	protected := http.NewServeMux()
	protected.HandleFunc("GET /api/directory", files.ListDirectory(cfg.DefaultDirectory))
	protected.HandleFunc("GET /api/file", files.ReadFile)
	protected.HandleFunc("POST /api/file/segment", reading.ReadSegment)
	protected.HandleFunc("GET /api/download", files.Download)
	search.Register(protected, cfg.RgBinary)
	notifications := new(updates.Handler)
	protected.Handle("GET /api/updates", notifications)
	if err := locations.Register(protected, db); err != nil {
		return fmt.Errorf("initialize favorites and recent locations: %w", err)
	}
	if err := backups.Register(protected, db); err != nil {
		return fmt.Errorf("initialize preference backups: %w", err)
	}
	if err := git.Register(protected, db, dataDir, cfg.GitBinary, notifications.TrustChanged); err != nil {
		return fmt.Errorf("initialize Git review: %w", err)
	}
	api := auth.NewHandler(db, cfg.Auth, protected)
	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	if webRoot != nil {
		mux.Handle("/", web.NewHandler(webRoot, api, cfg.InstanceName))
	}

	slog.Info("Starting Porthole", "addr", listener.Addr(), "dataDir", dataDir, "authEnabled", cfg.Auth.Enabled)
	server := http.Server{
		Handler:  request.WithClientIP(logging.Requests(mux), cfg.TrustedProxyIPs, cfg.TrustedProxyIPHeader),
		ErrorLog: slog.NewLogLogger(slog.Default().Handler(), slog.LevelError),
	}
	return server.Serve(listener)
}
