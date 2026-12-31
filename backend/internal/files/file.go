package files

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"golang.org/x/sys/unix"
)

var (
	ErrChanged  = errors.New("file changed")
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

func (f *RegularFile) ID() string {
	id := f.metadata.id
	return fmt.Sprintf("%x-%x", id.device, id.inode)
}

// State describes the file at open. Equal-length edits within one
// filesystem timestamp tick can have the same state.
func (f *RegularFile) State() string {
	hash := sha256.New()
	fmt.Fprint(hash, f.Name(), "\x00", f.metadata)
	return fmt.Sprintf("%x", hash.Sum(nil))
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

func ContentDigest(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func (f *RegularFile) ReadBytes(ctx context.Context) ([]byte, error) {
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
