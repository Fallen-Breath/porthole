package files

import (
	"context"
	"errors"
	"io"
	"os"

	"golang.org/x/sys/unix"
)

func openDownload(ctx context.Context, req fileRequest) (*os.File, unix.Stat_t, error) {
	var stat unix.Stat_t
	ancestors := make(map[fileID]bool)
	path, err := resolvePath(ctx, req, ancestors)
	if err != nil {
		return nil, stat, err
	}
	if err := unix.Stat(path, &stat); err != nil {
		return nil, stat, err
	}
	if ancestors[identity(&stat)] {
		return nil, stat, errCycle
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFREG {
		return nil, stat, errInvalidPath
	}

	// A FIFO can replace the file between Stat and Open.
	file, err := os.OpenFile(path, os.O_RDONLY|unix.O_NONBLOCK|unix.O_NOCTTY, 0)
	if err != nil {
		return nil, stat, err
	}
	if err := unix.Fstat(int(file.Fd()), &stat); err != nil {
		file.Close()
		return nil, stat, err
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFREG {
		file.Close()
		return nil, stat, errInvalidPath
	}
	return file, stat, nil
}

func streamDownload(ctx context.Context, dst io.Writer, file *os.File, before unix.Stat_t) error {
	buf := make([]byte, 64*1024)
	for remaining := before.Size; remaining > 0; {
		if err := ctx.Err(); err != nil {
			return err
		}
		chunk := buf[:min(remaining, int64(len(buf)))]
		if _, err := io.ReadFull(file, chunk); err != nil {
			return err
		}
		remaining -= int64(len(chunk))
		if remaining == 0 {
			// Withhold the last bytes until the path still identifies the version we read.
			var after unix.Stat_t
			if err := unix.Stat(file.Name(), &after); err != nil {
				return err
			}
			if identity(&before) != identity(&after) || before.Size != after.Size ||
				before.Mtim != after.Mtim || before.Ctim != after.Ctim {
				return errors.New("file changed during download")
			}
		}
		if _, err := dst.Write(chunk); err != nil {
			return err
		}
	}
	return nil
}
