package updates

import (
	"context"
	"encoding/json/v2"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/Fallen-Breath/porthole/backend/internal/logging"
)

type request struct {
	Type    string         `json:"type"`
	Targets []updateTarget `json:"targets"`
}

type rejection struct {
	Index int    `json:"index"`
	Error string `json:"error"`
}

type message struct {
	Type    string      `json:"type"`
	Errors  []rejection `json:"errors,omitempty"`
	Indices []int       `json:"indices,omitempty"`
}

type Handler struct {
	trustRevision atomic.Uint64
}

// Each connection only needs to know whether the rules changed since its last check.
func (h *Handler) TrustChanged() {
	h.trustRevision.Add(1)
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// A TLS-terminating proxy must preserve the browser-facing Host.
	origin := r.Header.Get("Origin")
	if !strings.EqualFold(origin, "https://"+r.Host) && !strings.EqualFold(origin, "http://"+r.Host) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	client := logging.Client(r.Context())
	slog.Debug("WebSocket client connected", client)
	defer slog.Debug("WebSocket client disconnected", client)
	defer conn.CloseNow()
	conn.SetReadLimit(4 << 20)

	// Keep the authenticated request registered until the socket is done.
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// The page keeps at most one unconfirmed list. Leave the reader free
	// to handle heartbeat and disconnect while a previous scan finishes.
	requests := make(chan []updateTarget, 1)
	go func() {
		defer cancel()
		readRequests(ctx, conn, requests)
	}()

	var subs subscriptions
	defer subs.close()
	revision := h.trustRevision.Load()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		var reply message
		select {
		case <-ctx.Done():
			return
		case targets := <-requests:
			// Confirm each list before sending changes indexed into it.
			reply.Type = "ready"
			reply.Errors = subs.replace(ctx, targets)
			slog.Debug("WebSocket subscriptions updated", "accepted", len(subs.items), "rejected", len(reply.Errors))
		case event, ok := <-subs.events:
			if !ok {
				subs.close()
				continue
			}
			logging.Trace("Filesystem event", "path", event.Name, "op", event.Op)
			subs.change(event)
			continue
		case err := <-subs.failed:
			// Overflow can lose both changes and the removal of a watch.
			slog.Warn("Restarting file watcher", "error", err)
			subs.close()
			now := time.Now()
			for _, item := range subs.items {
				item.schedule(now)
			}
			subs.syncWatches()
			continue
		case now := <-tick.C:
			current := h.trustRevision.Load()
			reply.Indices = subs.check(ctx, now, current != revision)
			revision = current
			if len(reply.Indices) == 0 {
				continue
			}
			reply.Type = "changed"
			logging.Trace("Changes detected in subscribed targets", "targets", len(reply.Indices))
		}
		if !send(ctx, conn, reply) {
			return
		}
	}
}

func readRequests(ctx context.Context, conn *websocket.Conn, requests chan<- []updateTarget) {
	for {
		read, stop := context.WithTimeout(ctx, 45*time.Second)
		kind, data, err := conn.Read(read)
		stop()
		if err != nil {
			logging.Trace("WebSocket read stopped", "closeCode", websocket.CloseStatus(err))
			return
		}
		if kind != websocket.MessageText {
			return
		}
		var req request
		if json.Unmarshal(data, &req, json.RejectUnknownMembers(true)) != nil {
			return
		}
		switch req.Type {
		case "ping":
			// Keep the connection responsive even during a slow directory read.
			if !send(ctx, conn, message{Type: "pong"}) {
				return
			}
		case "subscribe":
			select {
			case requests <- req.Targets:
			case <-ctx.Done():
				return
			}
		default:
			return
		}
	}
}

func send(ctx context.Context, conn *websocket.Conn, reply message) bool {
	data, err := json.Marshal(reply)
	if err != nil {
		slog.Error("Failed to encode WebSocket message", "type", reply.Type, "error", err)
		return false
	}
	if ctx.Err() != nil {
		return false
	}
	write, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	if err := conn.Write(write, websocket.MessageText, data); err != nil {
		slog.Debug("WebSocket write stopped", "closeCode", websocket.CloseStatus(err))
		return false
	}
	return true
}
