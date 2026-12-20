package files

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

// Git tracks links themselves. A directory replaced by a link also removes
// the tracked files below it, even if the link target has matching names.
func ReadWorktreeEntry(ctx context.Context, root, path string, maxBytes int64) (fs.FileMode, []byte, error) {
	if !fs.ValidPath(path) || path == "." {
		return 0, nil, errInvalidPath
	}
	const directory = unix.O_PATH | unix.O_CLOEXEC | unix.O_NOFOLLOW | unix.O_DIRECTORY
	dir, err := unix.Open(root, directory, 0)
	if err != nil {
		return 0, nil, err
	}
	name := path
	for {
		part, rest, more := strings.Cut(name, "/")
		if !more {
			break
		}
		next, err := unix.Openat(dir, part, directory, 0)
		unix.Close(dir)
		if err != nil {
			return 0, nil, err
		}
		dir, name = next, rest
	}
	defer unix.Close(dir)

	var st unix.Stat_t
	if err := unix.Fstatat(dir, name, &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return 0, nil, err
	}
	full := filepath.Join(root, path)
	before := metadataOf(&st)
	if st.Mode&unix.S_IFMT == unix.S_IFLNK {
		target, err := readLink(dir, name)
		if err != nil {
			return 0, nil, err
		}
		if err := unix.Lstat(full, &st); err != nil || metadataOf(&st) != before {
			return 0, nil, errChanged
		}
		return fs.ModeSymlink, []byte(target), nil
	}
	if st.Mode&unix.S_IFMT == unix.S_IFDIR {
		return fs.ModeDir, nil, nil
	}
	if st.Mode&unix.S_IFMT != unix.S_IFREG {
		return 0, nil, errInvalidPath
	}
	mode := fs.FileMode(st.Mode & 0777)
	if st.Size > maxBytes {
		return mode, nil, ErrTooLarge
	}
	fd, err := unix.Openat(dir, name, unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_NOCTTY, 0)
	if err != nil {
		return 0, nil, err
	}
	f := regularFile{os.NewFile(uintptr(fd), full), before}
	defer f.Close()
	if err := unix.Fstat(fd, &st); err != nil || metadataOf(&st) != before {
		return 0, nil, errChanged
	}
	data, err := f.readBytes(ctx)
	return mode, data, err
}
