package main

import (
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

func clearConfigEnv(t *testing.T) {
	t.Helper()
	for _, name := range []string{"LISTEN", "DEFAULT_DIRECTORY", "AUTH_ENABLED", "PASSWORD", "SESSION_DURATION", "COOKIE_SECURE"} {
		key := "PORTHOLE_" + name
		t.Setenv(key, "") // Restore the original environment at cleanup.
		if err := os.Unsetenv(key); err != nil {
			t.Fatal(err)
		}
	}
}

func configFile(t *testing.T, contents string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "porthole.yml")
	if err := os.WriteFile(path, []byte(contents), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestDefaultDirectoryThroughSymlink(t *testing.T) {
	clearConfigEnv(t)
	t.Chdir(t.TempDir())
	if err := os.MkdirAll("target/child", 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("target/child", "link"); err != nil {
		t.Fatal(err)
	}
	cfg, err := loadConfig(configFile(t, "default_directory: link/..\n"))
	if err != nil {
		t.Fatal(err)
	}

	w := httptest.NewRecorder()
	files.ListDirectory(cfg.DefaultDirectory)(w, httptest.NewRequest("GET", "/api/directory", nil))
	var listing struct {
		Root string `json:"root"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &listing); err != nil || w.Code != http.StatusOK {
		t.Fatalf("initial listing returned HTTP %d, body=%s, err=%v", w.Code, w.Body, err)
	}
	got, err := os.Stat(listing.Root)
	if err != nil {
		t.Fatal(err)
	}
	want, err := os.Stat("target")
	if err != nil || !os.SameFile(got, want) {
		t.Fatalf("initial root %q does not refer to target, err=%v", listing.Root, err)
	}
}

func TestAuthSettings(t *testing.T) {
	clearConfigEnv(t)
	cfg, err := loadConfig("")
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Auth.Enabled || cfg.Auth.SessionDuration != 7*24*time.Hour || cfg.Auth.CookieSecure {
		t.Fatalf("unexpected authentication defaults: %+v", cfg.Auth)
	}

	cfg, err = loadConfig(configFile(t, "cookie_secure: true\n"))
	if err != nil || !cfg.Auth.CookieSecure {
		t.Fatalf("expected cookie_secure=true, got %+v, err=%v", cfg.Auth, err)
	}

	path := configFile(t, "auth_enabled: false\n")
	t.Setenv("PORTHOLE_AUTH_ENABLED", "false")
	cfg, err = loadConfig(path)
	if err != nil || cfg.Auth.Enabled {
		t.Fatalf("expected authentication disabled, got enabled=%t, err=%v", cfg.Auth.Enabled, err)
	}
	t.Setenv("PORTHOLE_AUTH_ENABLED", "true")
	if _, err := loadConfig(path); err == nil {
		t.Fatal("accepted conflicting auth_enabled settings")
	}
}

func TestSessionDuration(t *testing.T) {
	clearConfigEnv(t)
	for _, tc := range []struct {
		value string
		want  time.Duration
	}{
		{"1m", time.Minute},
		{"8760h", 365 * 24 * time.Hour},
		{"59.999s", 0},
		{"8760h1s", 0},
	} {
		t.Run(tc.value, func(t *testing.T) {
			t.Setenv("PORTHOLE_SESSION_DURATION", tc.value)
			cfg, err := loadConfig("")
			if tc.want == 0 {
				if err == nil {
					t.Fatal("accepted out-of-range duration")
				}
			} else if err != nil || cfg.Auth.SessionDuration != tc.want {
				t.Fatalf("got %v, err=%v, want %v", cfg.Auth.SessionDuration, err, tc.want)
			}
		})
	}
}

func TestPasswordSources(t *testing.T) {
	clearConfigEnv(t)
	const secret = "file-secret"
	path := configFile(t, "password: "+secret+"\n")
	for _, value := range []string{"", secret} {
		t.Setenv("PORTHOLE_PASSWORD", value)
		cfg, err := loadConfig(path)
		if err != nil || cfg.Password != secret {
			t.Fatalf("expected password from configuration file (empty environment value=%t), err=%v", value == "", err)
		}
	}

	const other = "env-secret"
	t.Setenv("PORTHOLE_PASSWORD", other)
	cfg, err := loadConfig(configFile(t, "password: ''\n"))
	if err != nil || cfg.Password != other {
		t.Fatalf("expected password from environment, err=%v", err)
	}
	_, err = loadConfig(path)
	if err == nil {
		t.Fatal("accepted conflicting passwords")
	}
	message := err.Error()
	if strings.Contains(message, secret) || strings.Contains(message, other) {
		t.Fatal("password exposed in conflict error")
	}
	if !strings.Contains(message, "PORTHOLE_PASSWORD") || !strings.Contains(message, "password") {
		t.Fatal("conflict error must identify both password settings")
	}
}
