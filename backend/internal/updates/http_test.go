package updates_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/coder/websocket"

	"github.com/Fallen-Breath/porthole/backend/internal/updates"
)

func TestWebSocketOrigin(t *testing.T) {
	server := httptest.NewServer(new(updates.Handler))
	defer server.Close()
	endpoint := server.URL + "/api/updates"

	// A TLS-terminating proxy can forward an HTTPS origin to the HTTP server.
	for _, origin := range []string{server.URL, "https://" + server.Listener.Addr().String()} {
		conn, _, err := websocket.Dial(t.Context(), endpoint, &websocket.DialOptions{
			HTTPHeader: http.Header{"Origin": {origin}},
		})
		if err != nil {
			t.Fatalf("handshake from %s: %v", origin, err)
		}
		conn.CloseNow()
	}

	conn, resp, err := websocket.Dial(t.Context(), endpoint, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {"https://other.example"}},
	})
	if err == nil {
		conn.CloseNow()
		t.Fatal("accepted a cross-site WebSocket handshake")
	}
	if resp == nil || resp.StatusCode/100 != 4 {
		t.Fatalf("expected HTTP rejection of cross-site origin, got %v", err)
	}
}
