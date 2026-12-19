package response

import (
	"compress/gzip"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"
)

const gzipThreshold = 1 << 10

var gzipWriters = sync.Pool{New: func() any {
	w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return w
}}

// Stop watching before normal context cleanup or reuse of the connection.
func InterruptWritesOnCancel(w http.ResponseWriter, ctx context.Context) func() {
	done := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		http.NewResponseController(w).SetWriteDeadline(time.Now())
		close(done)
	})
	return func() {
		if !stop() {
			<-done
		}
	}
}

func WriteBytes(w http.ResponseWriter, r *http.Request, data []byte) {
	writer := gzipThresholdWriter{w: w, r: r, status: http.StatusOK, pending: data}
	writer.finish()
}

func WriteJSON(w http.ResponseWriter, r *http.Request, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	writer := gzipThresholdWriter{w: w, r: r, status: status}
	if err := json.MarshalWrite(&writer, value); err != nil {
		panic(http.ErrAbortHandler)
	}
	writer.finish()
}

type JSONStream struct {
	writer  gzipThresholdWriter
	encoder *jsontext.Encoder
}

func NewJSONStream(w http.ResponseWriter, r *http.Request) *JSONStream {
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.Header().Set("X-Accel-Buffering", "no")
	stream := &JSONStream{writer: gzipThresholdWriter{w: w, r: r, status: http.StatusOK}}
	// Send the first batch immediately, even if it is smaller than the threshold.
	stream.writer.start(-1)
	stream.encoder = jsontext.NewEncoder(stream.writer.out)
	return stream
}

func (s *JSONStream) Send(value any) error {
	if err := json.MarshalEncode(s.encoder, value); err != nil {
		return err
	}
	if writer, ok := s.writer.out.(*gzip.Writer); ok {
		if err := writer.Flush(); err != nil {
			return err
		}
	}
	return http.NewResponseController(s.writer.w).Flush()
}

func (s *JSONStream) Close() {
	s.writer.finish()
}

type gzipThresholdWriter struct {
	w       http.ResponseWriter
	r       *http.Request
	status  int
	pending []byte
	out     io.Writer
}

var _ io.Writer = &gzipThresholdWriter{}

func (g *gzipThresholdWriter) Write(p []byte) (int, error) {
	if g.out == nil {
		if len(g.pending)+len(p) < gzipThreshold {
			g.pending = append(g.pending, p...)
			return len(p), nil
		}
		g.start(-1)
	}
	return g.out.Write(p)
}

// A negative length starts streaming without a Content-Length.
func (g *gzipThresholdWriter) start(length int) {
	// Keep the operation's status even if the client rejects both encodings.
	// A POST may have already committed its changes.
	g.w.Header().Add("Vary", "Accept-Encoding")
	preferGzip, _ := Encodings(g.r.Header)
	compress := preferGzip && (length < 0 || length >= gzipThreshold)
	if compress {
		g.w.Header().Set("Content-Encoding", "gzip")
	} else if length >= 0 {
		g.w.Header().Set("Content-Length", strconv.Itoa(length))
	}
	g.w.WriteHeader(g.status)
	switch {
	case g.r.Method == http.MethodHead:
		g.out = io.Discard
	case compress:
		writer := gzipWriters.Get().(*gzip.Writer)
		writer.Reset(g.w)
		g.out = writer
	default:
		g.out = g.w
	}
	if len(g.pending) != 0 {
		if _, err := g.out.Write(g.pending); err != nil {
			panic(http.ErrAbortHandler)
		}
		g.pending = nil
	}
}

func (g *gzipThresholdWriter) finish() {
	if g.out == nil {
		g.start(len(g.pending))
	}
	if writer, ok := g.out.(*gzip.Writer); ok {
		if err := writer.Close(); err != nil {
			panic(http.ErrAbortHandler)
		}
		writer.Reset(io.Discard)
		gzipWriters.Put(writer)
	}
}
