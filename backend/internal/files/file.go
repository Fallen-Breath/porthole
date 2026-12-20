package files

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

var (
	errChanged  = errors.New("file changed")
	errBinary   = errors.New("binary file")
	errEncoding = errors.New("invalid UTF-8")
	ErrTooLarge = errors.New("file too large")
)

type regularFile struct {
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

func openRegularFile(ctx context.Context, req fileRequest) (*regularFile, error) {
	var stat unix.Stat_t
	ancestors := make(map[fileID]bool)
	path, err := resolvePath(ctx, req, ancestors)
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
	return &regularFile{file, metadataOf(&stat)}, nil
}

// Equal-length edits within one filesystem timestamp tick can share this tag.
func (f *regularFile) weakETag() string {
	hash := sha256.New()
	fmt.Fprint(hash, f.Name(), "\x00", f.metadata)
	return fmt.Sprintf(`W/"%x"`, hash.Sum(nil))
}

func (f *regularFile) checkMetadata() error {
	var stat unix.Stat_t
	if err := unix.Fstat(int(f.Fd()), &stat); err != nil {
		return err
	}
	if metadataOf(&stat) != f.metadata {
		return errChanged
	}
	if err := unix.Stat(f.Name(), &stat); err != nil {
		return err
	}
	if metadataOf(&stat) != f.metadata {
		return errChanged
	}
	return nil
}

func (f *regularFile) readSource(ctx context.Context) ([]byte, error) {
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

func (f *regularFile) readBytes(ctx context.Context) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	data := make([]byte, f.metadata.size)
	if _, err := io.ReadFull(f, data); err != nil {
		if err == io.EOF || err == io.ErrUnexpectedEOF {
			err = errChanged
		}
		return nil, err
	}
	if err := f.checkMetadata(); err != nil {
		return nil, err
	}
	return data, nil
}
