package auth_test

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
)

const sessionLifetime = time.Hour

var transferBody = strings.Repeat("x", 64<<10)

func transferAPI(t *testing.T, enabled bool) http.Handler {
	db := openDB(t, ":memory:")
	if enabled {
		configure(t, db, "access")
	}
	cfg := auth.Config{Enabled: enabled, SessionDuration: sessionLifetime}
	return auth.NewHandler(db, cfg, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, transferBody)
	}))
}

// Serve a single HTTP/1 connection over a synchronous pipe so pausing the
// client blocks a real HTTP response write without relying on socket buffers.
type pipeListener struct {
	conn     net.Conn
	accepted bool
}

var _ net.Listener = &pipeListener{}

func (l *pipeListener) Addr() net.Addr { return l.conn.LocalAddr() }
func (l *pipeListener) Close() error   { return nil }

func (l *pipeListener) Accept() (net.Conn, error) {
	if l.accepted {
		return nil, net.ErrClosed
	}
	l.accepted = true
	return l.conn, nil
}

type transfer struct {
	client net.Conn
	body   io.ReadCloser
	cancel context.CancelFunc
	done   chan struct{}
}

func readResponse(t *testing.T, client net.Conn, cookie *http.Cookie) io.ReadCloser {
	t.Helper()
	r := httptest.NewRequest("GET", "/api/private", nil)
	if cookie != nil {
		r.AddCookie(cookie)
	}
	if err := r.Write(client); err != nil {
		t.Fatal(err)
	}
	resp, err := http.ReadResponse(bufio.NewReader(client), r)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatal(resp.Status)
	}
	return resp.Body
}

func pauseTransfer(t *testing.T, h http.Handler, cookie *http.Cookie) *transfer {
	t.Helper()
	server, client := net.Pipe()
	t.Cleanup(func() { client.Close() })
	tr := &transfer{client: client}
	go http.Serve(&pipeListener{conn: server}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Cancel the request without closing the pipe, which would unblock the write itself.
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		tr.cancel = cancel
		tr.done = make(chan struct{})
		defer close(tr.done)
		h.ServeHTTP(w, r.WithContext(ctx))
	}))
	tr.body = readResponse(t, client, cookie)
	if _, err := io.CopyN(io.Discard, tr.body, 1); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	select {
	case <-tr.done:
		t.Fatal("handler finished before the client resumed reading")
	default:
	}
	return tr
}

func (tr *transfer) checkStopped(t *testing.T) {
	t.Helper()
	// Even two consecutive waits must end before any live session expires.
	select {
	case <-tr.done:
	case <-time.After(sessionLifetime / 8):
		t.Fatal("handler still blocked while the client is paused")
	}
}

func (tr *transfer) resumeAndRepeat(t *testing.T, cookie *http.Cookie) {
	t.Helper()
	checkBody := func(body io.ReadCloser, want string) {
		t.Helper()
		defer body.Close()
		got, err := io.ReadAll(body)
		if err != nil || string(got) != want {
			t.Fatalf("received %d bytes, err=%v, want %d bytes", len(got), err, len(want))
		}
	}
	checkBody(tr.body, transferBody[1:])
	synctest.Wait()
	checkBody(readResponse(t, tr.client, cookie), transferBody)
}

func TestSessionEndsDuringTransfers(t *testing.T) {
	for _, event := range []string{"logout", "expiry"} {
		t.Run(event, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := transferAPI(t, true)
				first := login(t, h, "access")
				synctest.Sleep(sessionLifetime / 2)
				second := login(t, h, "access")
				a := pauseTransfer(t, h, first)
				b := pauseTransfer(t, h, first)
				other := pauseTransfer(t, h, second)

				if event == "expiry" {
					synctest.Sleep(sessionLifetime / 2)
				} else if w := request(h, "POST", "/api/auth/logout", "", first); w.Code != http.StatusNoContent {
					t.Fatalf("logout returned %d", w.Code)
				}
				a.checkStopped(t)
				b.checkStopped(t)
				other.resumeAndRepeat(t, second)
			})
		})
	}
}

func TestCancelTransfer(t *testing.T) {
	for name, enabled := range map[string]bool{"authenticated": true, "disabled": false} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := transferAPI(t, enabled)
				var cookie *http.Cookie
				if enabled {
					cookie = login(t, h, "access")
				}
				canceled := pauseTransfer(t, h, cookie)
				other := pauseTransfer(t, h, cookie)
				canceled.cancel()
				canceled.checkStopped(t)
				other.resumeAndRepeat(t, cookie)
			})
		})
	}
}
