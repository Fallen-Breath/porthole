package logging

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/request"
)

func Client(ctx context.Context) slog.Attr {
	if ip := request.ClientIP(ctx); ip != "" {
		return slog.String("client", ip)
	}
	return slog.Attr{}
}

func Requests(next http.Handler) http.Handler {
	if !slog.Default().Enabled(context.Background(), slog.LevelDebug) {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		out := &statusWriter{ResponseWriter: w}
		message := "HTTP request aborted"
		defer func() {
			// An abort before the first write has no HTTP status.
			var status slog.Attr
			if out.status != 0 {
				status = slog.Int("status", out.status)
			}
			slog.Debug(message, Client(r.Context()), "method", r.Method, "path", r.URL.EscapedPath(), status, "duration", time.Since(start))
		}()
		next.ServeHTTP(out, r)
		message = "HTTP request"
		if out.status == 0 {
			out.status = http.StatusOK
		}
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

// ResponseController and WebSocket upgrades need the underlying writer.
func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *statusWriter) WriteHeader(status int) {
	if w.status == 0 && (status >= 200 || status == http.StatusSwitchingProtocols) {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(p)
}
