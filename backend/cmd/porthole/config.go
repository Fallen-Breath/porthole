package main

import (
	"cmp"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"go.yaml.in/yaml/v4"
	"golang.org/x/net/http/httpguts"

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
	Listen               string
	TrustedProxyIPs      []string
	TrustedProxyIPHeader string
	InstanceName         string
	DefaultDirectory     string
	GitBinary            string
	RgBinary             string
	LogLevel             slog.Level
	LogColor             bool
	Password             string
	Auth                 auth.Config
}

func loadConfig(path string) (config, error) {
	var file struct {
		Listen               *string  `yaml:"listen"`
		TrustedProxyIPs      []string `yaml:"trusted_proxy_ips"`
		TrustedProxyIPHeader *string  `yaml:"trusted_proxy_ip_header"`
		InstanceName         *string  `yaml:"instance_name"`
		DefaultDirectory     *string  `yaml:"default_directory"`
		GitBinary            *string  `yaml:"git_binary"`
		RgBinary             *string  `yaml:"rg_binary"`
		LogLevel             *string  `yaml:"log_level"`
		LogColor             *string  `yaml:"log_color"`
		AuthEnabled          *string  `yaml:"auth_enabled"`
		Password             string   `yaml:"password"`
		SessionDuration      *string  `yaml:"session_duration"`
		CookieSecure         *string  `yaml:"cookie_secure"`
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
	cfg.TrustedProxyIPs, err = trustedProxyIPs(file.TrustedProxyIPs)
	if err != nil {
		return config{}, err
	}
	cfg.TrustedProxyIPHeader, err = setting("trusted_proxy_ip_header", file.TrustedProxyIPHeader, "", func(value string) (string, bool) {
		return http.CanonicalHeaderKey(value), value == "" || httpguts.ValidHeaderFieldName(value)
	})
	if err != nil {
		return config{}, err
	}
	if (len(cfg.TrustedProxyIPs) == 0) != (cfg.TrustedProxyIPHeader == "") {
		return config{}, errors.New("trusted_proxy_ips and trusted_proxy_ip_header must be set together")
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
	cfg.GitBinary, err = binarySetting("git_binary", file.GitBinary, "git")
	if err != nil {
		return config{}, err
	}
	cfg.RgBinary, err = binarySetting("rg_binary", file.RgBinary, "rg")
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

func binarySetting(name string, file *string, fallback string) (string, error) {
	value, err := setting(name, file, fallback, func(value string) (string, bool) {
		return value, value != "" && utf8.ValidString(value) && !strings.ContainsRune(value, 0)
	})
	if err != nil || !strings.Contains(value, "/") || filepath.IsAbs(value) {
		return value, err
	}
	// Commands run in different directories. Keep "link/.." intact for filesystem resolution.
	cwd, err := os.Getwd()
	if err != nil {
		return "", fmt.Errorf("get working directory for %s: %w", name, err)
	}
	return cwd + "/" + value, nil
}

func trustedProxyIPs(file []string) ([]string, error) {
	prefixes, err := parseProxyIPs(file)
	if err != nil {
		return nil, fmt.Errorf("invalid trusted_proxy_ips in the configuration file: %w", err)
	}
	raw, exists := os.LookupEnv("PORTHOLE_TRUSTED_PROXY_IPS")
	if !exists {
		return prefixes, nil
	}
	var values []string
	if raw != "" {
		values = strings.Split(raw, ",")
	}
	override, err := parseProxyIPs(values)
	if err != nil {
		return nil, fmt.Errorf("invalid PORTHOLE_TRUSTED_PROXY_IPS: %w", err)
	}
	if file != nil && !slices.Equal(prefixes, override) {
		return nil, errors.New("PORTHOLE_TRUSTED_PROXY_IPS conflicts with trusted_proxy_ips in the configuration file")
	}
	return override, nil
}

func parseProxyIPs(values []string) ([]string, error) {
	var prefixes []string
	for i, value := range values {
		value = strings.TrimSpace(value)
		prefix, err := netip.ParsePrefix(value)
		if err != nil {
			addr, err := netip.ParseAddr(value)
			if err != nil || addr.Zone() != "" {
				return nil, fmt.Errorf("expected an IP address or CIDR at position %d", i+1)
			}
			prefix = netip.PrefixFrom(addr, addr.BitLen())
		}
		prefix = prefix.Masked()
		// chi normalizes IPv4-mapped IPv6 addresses to IPv4 before matching.
		if prefix.Addr().Is4In6() {
			prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
		}
		prefixes = append(prefixes, prefix.String())
	}
	slices.Sort(prefixes)
	return slices.Compact(prefixes), nil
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
