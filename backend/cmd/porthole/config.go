package main

import (
	"cmp"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"go.yaml.in/yaml/v4"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

type paths struct {
	configFile string
	dataDir    string
	webDir     string
}

func parsePaths() (paths, error) {
	executable, err := os.Executable()
	if err != nil {
		return paths{}, err
	}
	dir := filepath.Dir(executable)
	dataDir := cmp.Or(os.Getenv("PORTHOLE_DATA_DIR"), filepath.Join(dir, "data"))
	var p paths
	flag.StringVar(&p.configFile, "config", filepath.Join(dir, "porthole.yml"), "YAML configuration file")
	flag.StringVar(&p.dataDir, "data-dir", dataDir, "instance data directory")
	flag.StringVar(&p.webDir, "web-dir", filepath.Join(dir, "web"), "static files directory")
	flag.Parse()
	if flag.NArg() != 0 {
		return paths{}, errors.New("unexpected argument, use --help for usage")
	}
	if p.configFile == "" || p.dataDir == "" || p.webDir == "" {
		return paths{}, errors.New("paths must not be empty")
	}

	// Only the default locations may be missing. Vite can serve the UI separately.
	optional := map[string]*string{"config": &p.configFile, "web-dir": &p.webDir}
	flag.Visit(func(f *flag.Flag) { delete(optional, f.Name) })
	for _, path := range optional {
		if _, err := os.Lstat(*path); errors.Is(err, os.ErrNotExist) {
			*path = ""
		}
	}
	return p, nil
}

type config struct {
	Listen           string
	InstanceName     string
	DefaultDirectory string
	LogLevel         slog.Level
	LogColor         bool
	Password         string
	Auth             auth.Config
}

func loadConfig(path string) (config, error) {
	var file struct {
		Listen           *string `yaml:"listen"`
		InstanceName     *string `yaml:"instance_name"`
		DefaultDirectory *string `yaml:"default_directory"`
		LogLevel         *string `yaml:"log_level"`
		LogColor         *string `yaml:"log_color"`
		AuthEnabled      *string `yaml:"auth_enabled"`
		Password         string  `yaml:"password"`
		SessionDuration  *string `yaml:"session_duration"`
		CookieSecure     *string `yaml:"cookie_secure"`
	}
	if path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return config{}, err
		}
		if err := yaml.Load(data, &file, yaml.WithKnownFields()); err != nil {
			// YAML diagnostics can include the line containing the password.
			if cause, ok := errors.AsType[*yaml.LoadError](err); ok && cause.Mark.Line > 0 {
				return config{}, fmt.Errorf("invalid YAML configuration in %s at %s", path, cause.Mark)
			}
			return config{}, fmt.Errorf("invalid YAML configuration in %s", path)
		}
	}

	var cfg config
	var err error
	cfg.LogLevel, err = setting("log_level", file.LogLevel, slog.LevelInfo, logging.ParseLevel)
	if err != nil {
		return config{}, err
	}
	cfg.LogColor, err = setting("log_color", file.LogColor, true, parseBool)
	if err != nil {
		return config{}, err
	}
	cfg.Listen, err = setting("listen", file.Listen, "127.0.0.1:8080", func(value string) (string, bool) {
		return value, value != ""
	})
	if err != nil {
		return config{}, err
	}
	cfg.InstanceName, err = setting("instance_name", file.InstanceName, "", func(value string) (string, bool) {
		return strings.TrimSpace(value), utf8.ValidString(value)
	})
	if err != nil {
		return config{}, err
	}
	cfg.DefaultDirectory, err = setting("default_directory", file.DefaultDirectory, "", func(value string) (string, bool) {
		return value, utf8.ValidString(value) && !strings.ContainsRune(value, 0)
	})
	if err != nil {
		return config{}, err
	}
	cfg.DefaultDirectory, err = defaultDirectoryPath(cfg.DefaultDirectory)
	if err != nil {
		return config{}, err
	}
	cfg.Auth.Enabled, err = setting("auth_enabled", file.AuthEnabled, true, parseBool)
	if err != nil {
		return config{}, err
	}
	cfg.Auth.CookieSecure, err = setting("cookie_secure", file.CookieSecure, false, parseBool)
	if err != nil {
		return config{}, err
	}
	cfg.Auth.SessionDuration, err = setting("session_duration", file.SessionDuration, 7*24*time.Hour, parseDuration)
	if err != nil {
		return config{}, err
	}
	cfg.Password = file.Password
	if password := os.Getenv("PORTHOLE_PASSWORD"); password != "" {
		if cfg.Password != "" && cfg.Password != password {
			return config{}, errors.New("PORTHOLE_PASSWORD conflicts with password in the configuration file")
		}
		cfg.Password = password
	}
	return cfg, nil
}

func setting[T comparable](name string, file *string, fallback T, parse func(string) (T, bool)) (T, error) {
	env := "PORTHOLE_" + strings.ToUpper(name)
	value := fallback
	if file != nil {
		var ok bool
		if value, ok = parse(*file); !ok {
			return fallback, fmt.Errorf("invalid %s in the configuration file", name)
		}
	}
	if raw, exists := os.LookupEnv(env); exists {
		override, ok := parse(raw)
		if !ok {
			return fallback, fmt.Errorf("invalid %s", env)
		}
		if file != nil && value != override {
			return fallback, fmt.Errorf("%s conflicts with %s in the configuration file", env, name)
		}
		value = override
	}
	return value, nil
}

func defaultDirectoryPath(directory string) (string, error) {
	if !filepath.IsAbs(directory) {
		cwd, err := os.Getwd()
		if err != nil {
			return "", fmt.Errorf("get working directory: %w", err)
		}
		if !utf8.ValidString(cwd) {
			return "", errors.New("working directory is not UTF-8, set an absolute default_directory")
		}
		// Do not collapse "link/.." before the filesystem resolves the link.
		directory = cwd + "/" + directory
	}
	var parts []string
	for part := range strings.SplitSeq(directory, "/") {
		if part != "" && part != "." {
			parts = append(parts, part)
		}
	}
	return "/" + strings.Join(parts, "/"), nil
}

func parseBool(value string) (bool, bool) {
	return value == "true", value == "true" || value == "false"
}

func parseDuration(value string) (time.Duration, bool) {
	d, err := time.ParseDuration(value)
	return d, err == nil && d >= time.Minute && d <= 365*24*time.Hour
}
