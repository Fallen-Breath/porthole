package main

import (
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
	_ "modernc.org/sqlite"
)

func openDatabase(dataDir string) (*sql.DB, func(), error) {
	path := filepath.Join(dataDir, "porthole.db")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|unix.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, nil, err
	}
	// Another process must not change the password while this instance is serving.
	if err := unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		file.Close()
		if errors.Is(err, unix.EWOULDBLOCK) {
			return nil, nil, errors.New("instance is already running")
		}
		return nil, nil, err
	}

	uri := url.URL{Scheme: "file", Path: path}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		file.Close()
		return nil, nil, err
	}
	db.SetMaxOpenConns(1)
	return db, func() {
		db.Close()
		file.Close()
	}, nil
}

func resolvePath(path string) (string, error) {
	if !filepath.IsAbs(path) {
		cwd, err := os.Getwd()
		if err != nil {
			return "", err
		}
		// Resolve symlinks in both $PWD and path before collapsing any "..".
		path = cwd + string(os.PathSeparator) + path
	}
	return filepath.EvalSymlinks(path)
}

func openWebRoot(webDir, configFile, dataDir string) (*os.Root, error) {
	root, err := resolvePath(webDir)
	if err != nil {
		return nil, err
	}
	if configFile != "" {
		configFile, err = resolvePath(configFile)
		if err != nil {
			return nil, err
		}
	}
	for _, path := range []string{configFile, dataDir} {
		if path == "" {
			continue
		}
		relative, err := filepath.Rel(root, path)
		if err != nil {
			return nil, err
		}
		if filepath.IsLocal(relative) {
			return nil, errors.New("the web directory must not contain the configuration file or instance data")
		}
	}
	return os.OpenRoot(root)
}
