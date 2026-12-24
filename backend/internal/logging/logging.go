package logging

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"runtime"
	"strings"
	"time"

	"github.com/lmittmann/tint"
)

const LevelTrace = slog.LevelDebug - 4

func ParseLevel(value string) (slog.Level, bool) {
	switch value {
	case "trace":
		return LevelTrace, true
	case "debug":
		return slog.LevelDebug, true
	case "info":
		return slog.LevelInfo, true
	case "warn":
		return slog.LevelWarn, true
	case "error":
		return slog.LevelError, true
	default:
		return 0, false
	}
}

func New(level slog.Level, color bool) *slog.Logger {
	return slog.New(tint.NewTextHandler(os.Stderr, &tint.Options{
		Level:       level,
		NoColor:     !color,
		TimeFormat:  "2006-01-02 15:04:05.000",
		ReplaceAttr: format,
	}))
}

func format(_ []string, a slog.Attr) slog.Attr {
	switch a.Key {
	case slog.LevelKey:
		switch a.Value.Any() {
		case LevelTrace:
			return tint.Attr(8, slog.String(a.Key, "TRC"))
		case slog.LevelDebug:
			return tint.Attr(12, a)
		}
	case slog.MessageKey:
		return slog.String(a.Key, fmt.Sprintf("%-24s", a.Value.String()))
	}
	switch a.Value.Kind() {
	case slog.KindDuration:
		return slog.Duration(a.Key, a.Value.Duration().Round(time.Microsecond))
	case slog.KindAny:
		if err, ok := a.Value.Any().(error); ok {
			a.Value = slog.StringValue(err.Error())
		}
	}
	// Only the formatter should supply ANSI escapes, never a filename.
	if a.Value.Kind() == slog.KindString && strings.ContainsRune(a.Value.String(), '\x1b') {
		return slog.String(a.Key, strings.ReplaceAll(a.Value.String(), "\x1b", "␛"))
	}
	return a
}

func Trace(msg string, args ...any) {
	logger := slog.Default()
	ctx := context.Background()
	if !logger.Enabled(ctx, LevelTrace) {
		return
	}

	// Preserve the caller of Trace, as in https://pkg.go.dev/log/slog#example-package-Wrapping.
	var pcs [1]uintptr
	runtime.Callers(2, pcs[:])
	record := slog.NewRecord(time.Now(), LevelTrace, msg, pcs[0])
	record.Add(args...)
	_ = logger.Handler().Handle(ctx, record)
}
