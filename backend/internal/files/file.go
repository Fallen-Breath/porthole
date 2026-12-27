package files

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

var (
	ErrChanged  = errors.New("file changed")
	errBinary   = errors.New("binary file")
	errEncoding = errors.New("invalid UTF-8")
	ErrTooLarge = errors.New("file too large")
)

type RegularFile struct {
	*os.File
	metadata fileMetadata
}

type fileMetadata struct {
	id       fileID
	size     int64
	modified unix.Timespec
	changed  unix.Timespec
}

func metadataOf(stat *unix.Stat_t) fileMetadata {
	return fileMetadata{identity(stat), stat.Size, stat.Mtim, stat.Ctim}
}

func OpenRegularFile(ctx context.Context, root, relative string) (*RegularFile, error) {
	if relative == "" {
		return nil, errInvalidPath
	}
	var stat unix.Stat_t
	ancestors := make(map[fileID]bool)
	path, err := resolvePath(ctx, fileRequest{root, relative}, ancestors)
	if err != nil {
		return nil, err
	}
	if err := unix.Stat(path, &stat); err != nil {
		return nil, err
	}
	if ancestors[identity(&stat)] {
		return nil, errCycle
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFREG {
		return nil, errInvalidPath
	}

	// A FIFO can replace the file between Stat and Open.
	file, err := os.OpenFile(path, os.O_RDONLY|unix.O_NONBLOCK|unix.O_NOCTTY, 0)
	if err != nil {
		return nil, err
	}
	if err := unix.Fstat(int(file.Fd()), &stat); err != nil {
		file.Close()
		return nil, err
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFREG {
		file.Close()
		return nil, errInvalidPath
	}
	return &RegularFile{file, metadataOf(&stat)}, nil
}

func (f *RegularFile) Size() int64 {
	return f.metadata.size
}

func (f *RegularFile) ModifiedMillis() int64 {
	return time.Unix(f.metadata.modified.Unix()).UnixMilli()
}

// Equal-length edits within one filesystem timestamp tick can share this tag.
func (f *RegularFile) WeakETag() string {
	hash := sha256.New()
	fmt.Fprint(hash, f.Name(), "\x00", f.metadata)
	return fmt.Sprintf(`W/"%x"`, hash.Sum(nil))
}

func (f *RegularFile) CheckMetadata() error {
	var stat unix.Stat_t
	if err := unix.Fstat(int(f.Fd()), &stat); err != nil {
		return err
	}
	if metadataOf(&stat) != f.metadata {
		return ErrChanged
	}
	if err := unix.Stat(f.Name(), &stat); err != nil {
		return err
	}
	if metadataOf(&stat) != f.metadata {
		return ErrChanged
	}
	return nil
}

// Readers only request ranges within the size observed at open. Check each
// block so a long search for a character boundary can stop on a change.
func (f *RegularFile) ReadAt(p []byte, off int64) (int, error) {
	n, err := f.File.ReadAt(p, off)
	if err == io.EOF || err == io.ErrUnexpectedEOF {
		return n, ErrChanged
	}
	if err != nil {
		return n, err
	}
	return n, f.CheckMetadata()
}

func ContentDigest(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func (f *RegularFile) CheckRange(start, end int64, digest string) error {
	data := make([]byte, end-start)
	if _, err := f.ReadAt(data, start); err != nil {
		return err
	}
	if ContentDigest(data) != digest {
		return ErrChanged
	}
	return nil
}

func (f *RegularFile) readSource(ctx context.Context) ([]byte, error) {
	const maxSourceSize = 1 << 20
	if f.metadata.size > maxSourceSize {
		return nil, ErrTooLarge
	}
	data, err := f.readBytes(ctx)
	if err != nil {
		return nil, err
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return nil, errBinary
	}
	if !utf8.Valid(data) {
		return nil, errEncoding
	}
	return data, nil
}

func (f *RegularFile) readBytes(ctx context.Context) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	data := make([]byte, f.metadata.size)
	if _, err := io.ReadFull(f, data); err != nil {
		if err == io.EOF || err == io.ErrUnexpectedEOF {
			err = ErrChanged
		}
		return nil, err
	}
	if err := f.CheckMetadata(); err != nil {
		return nil, err
	}
	return data, nil
}
