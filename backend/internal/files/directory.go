package files

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

var (
	errInvalidPath = errors.New("invalid path")
	errCycle       = errors.New("directory refers to an ancestor")
)

type fileRequest struct {
	root string
	path string
}

type directoryListing struct {
	Root       string           `json:"root,omitzero"`
	Entries    []directoryEntry `json:"entries"`
	Incomplete bool             `json:"incomplete"`
	ReadError  string           `json:"readError,omitzero"`
	metadata   fileMetadata
}

type directoryEntry struct {
	Name  string    `json:"name"`
	Info  *fileInfo `json:"info"`
	Link  *symlink  `json:"link,omitzero"`
	Error string    `json:"error,omitzero"`
}

type fileInfo struct {
	Kind     string `json:"kind"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

type symlink struct {
	Target string `json:"target,omitzero"`
}

type fileID struct {
	device uint64
	inode  uint64
}

func identity(stat *unix.Stat_t) fileID {
	return fileID{stat.Dev, stat.Ino}
}

func readDirectory(ctx context.Context, req fileRequest) (directoryListing, error) {
	var listing directoryListing
	ancestors := make(map[fileID]bool)
	path, err := resolvePath(ctx, req, ancestors)
	if err != nil {
		return listing, err
	}
	if err := ctx.Err(); err != nil {
		return listing, err
	}
	dir, err := os.OpenFile(path, os.O_RDONLY|unix.O_DIRECTORY, 0)
	if err != nil {
		return listing, err
	}
	defer dir.Close()

	fd := int(dir.Fd())
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return listing, err
	}
	if ancestors[identity(&stat)] {
		return listing, errCycle
	}
	ancestors[identity(&stat)] = true
	listing.metadata = metadataOf(&stat)

	for {
		if err := ctx.Err(); err != nil {
			return directoryListing{}, err
		}
		names, err := dir.Readdirnames(256)
		for _, name := range names {
			if err := ctx.Err(); err != nil {
				return directoryListing{}, err
			}
			if !utf8.ValidString(name) {
				listing.Incomplete = true
				continue
			}
			listing.Entries = append(listing.Entries, inspectEntry(fd, name, ancestors))
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			if len(listing.Entries) == 0 {
				return listing, err
			}
			listing.Incomplete = true
			listing.ReadError = fileError(err)
			slog.Warn("Partial directory read", "path", path, "error", err)
			break
		}
	}
	if req.path == "" {
		listing.Root = simplifiedRoot(req.root, identity(&stat))
	}
	return listing, nil
}

// Return a replacement only if it still names the directory we just read.
func simplifiedRoot(root string, opened fileID) string {
	if filepath.Clean(root) == root {
		return ""
	}

	path := "/"
	for name := range strings.SplitSeq(root, "/") {
		// Keep an earlier link name when going up still reaches its directory.
		if name == ".." {
			actual, err := os.Stat(path + "/..")
			if err != nil {
				return ""
			}
			parent, err := os.Stat(filepath.Dir(path))
			if err != nil {
				return ""
			}
			if !os.SameFile(actual, parent) {
				path, err = filepath.EvalSymlinks(path)
				if err != nil {
					return ""
				}
			}
		}
		path = filepath.Join(path, name)
	}
	var stat unix.Stat_t
	if !utf8.ValidString(path) || unix.Stat(path, &stat) != nil || identity(&stat) != opened {
		return ""
	}
	return path
}

func ValidPath(root, path string) bool {
	return filepath.IsAbs(root) && utf8.ValidString(root) && strings.IndexByte(root, 0) < 0 &&
		(path == "" || (fs.ValidPath(path) && path != "." && strings.IndexByte(path, 0) < 0))
}

// Track only the ancestors between the chosen root and the requested entry.
func resolvePath(ctx context.Context, req fileRequest, ancestors map[fileID]bool) (string, error) {
	if !ValidPath(req.root, req.path) {
		return "", errInvalidPath
	}
	if req.path == "" {
		return req.root, nil
	}
	path := req.root
	for name := range strings.SplitSeq(req.path, "/") {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		var stat unix.Stat_t
		if err := unix.Stat(path, &stat); err != nil {
			return "", err
		}
		if ancestors[identity(&stat)] {
			return "", errCycle
		}
		ancestors[identity(&stat)] = true
		// filepath.Join would collapse "link/.." before the kernel resolves the link.
		path = strings.TrimSuffix(path, "/") + "/" + name
	}
	return path, nil
}

func inspectEntry(fd int, name string, ancestors map[fileID]bool) directoryEntry {
	item := directoryEntry{Name: name}
	var stat unix.Stat_t
	if err := unix.Fstatat(fd, name, &stat, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		item.Error = fileError(err)
		return item
	}
	if stat.Mode&unix.S_IFMT == unix.S_IFLNK {
		item.Link = &symlink{}
		target, err := readLink(fd, name)
		if utf8.ValidString(target) {
			item.Link.Target = target
		}
		var resolved unix.Stat_t
		if err == nil {
			err = unix.Fstatat(fd, name, &resolved, 0)
		}
		if err == nil {
			stat = resolved
			// Stat can succeed even if the link points to an unreadable file.
			err = unix.Faccessat(fd, name, unix.R_OK, unix.AT_EACCESS)
		}
		if err != nil {
			item.Error = fileError(err)
		}
	}

	item.Info = &fileInfo{
		Size:     stat.Size,
		Modified: time.Unix(stat.Mtim.Unix()).UnixMilli(),
	}
	switch stat.Mode & unix.S_IFMT {
	case unix.S_IFDIR:
		item.Info.Kind = "directory"
		if ancestors[identity(&stat)] {
			item.Error = fileError(errCycle)
		}
	case unix.S_IFREG:
		item.Info.Kind = "file"
	case unix.S_IFLNK:
		item.Info.Kind = "symlink"
	default:
		item.Info.Kind = "other"
	}
	return item
}

func readLink(fd int, name string) (string, error) {
	for size := 128; ; size *= 2 {
		buf := make([]byte, size)
		n, err := unix.Readlinkat(fd, name, buf)
		if err != nil {
			return "", err
		}
		if n < len(buf) {
			return string(buf[:n]), nil
		}
	}
}

func IsExpectedError(err error) bool {
	return fileError(err) != "readFailed"
}

func fileError(err error) string {
	switch {
	case errors.Is(err, errInvalidPath), errors.Is(err, unix.ENAMETOOLONG):
		return "invalidPath"
	case errors.Is(err, fs.ErrNotExist):
		return "notFound"
	case errors.Is(err, fs.ErrPermission):
		return "permissionDenied"
	case errors.Is(err, unix.ENOTDIR):
		return "notDirectory"
	case errors.Is(err, errCycle):
		return "cycle"
	case errors.Is(err, unix.ELOOP):
		return "tooManyLinks"
	case errors.Is(err, errChanged):
		return "changed"
	case errors.Is(err, ErrTooLarge):
		return "tooLarge"
	case errors.Is(err, errBinary):
		return "binary"
	case errors.Is(err, errEncoding):
		return "encoding"
	default:
		return "readFailed"
	}
}
