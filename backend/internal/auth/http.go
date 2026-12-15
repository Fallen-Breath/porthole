package auth

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"mime"
	"net/http"
	"strings"
	"time"
)

type Config struct {
	Enabled         bool
	SessionDuration time.Duration
	CookieSecure    bool
}

type loginRequest struct {
	Password string `json:"password"`
}

const maxLoginBody = 1 << 20

func validateLoginPassword(password string) error {
	// HTML password inputs strip line breaks, including those in pasted text.
	if strings.ContainsAny(password, "\r\n") {
		return errors.New("password cannot contain line breaks")
	}
	body, err := json.Marshal(loginRequest{Password: password})
	if err != nil || len(body) > maxLoginBody {
		return errors.New("password must fit in a 1 MiB UTF-8 JSON login request")
	}
	return nil
}

type authStatus struct {
	State string `json:"state"`
}

type handler struct {
	config    Config
	sessions  *sessions
	loginSlot chan struct{}
}

func NewHandler(db *sql.DB, config Config, protected http.Handler) http.Handler {
	h := &handler{
		config:    config,
		sessions:  newSessions(db),
		loginSlot: make(chan struct{}, 1),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/auth/status", h.status)
	if config.Enabled {
		mux.HandleFunc("POST /api/auth/login", h.login)
		mux.HandleFunc("POST /api/auth/logout", h.logout)
		protected = h.requireSession(protected)
	}
	mux.Handle("/", protected)

	origins := http.NewCrossOriginProtection()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if origins.Check(r) != nil || r.Header.Get("X-Porthole-Request") != "1" {
				w.WriteHeader(http.StatusForbidden)
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func (h *handler) status(w http.ResponseWriter, r *http.Request) {
	status := authStatus{State: "disabled"}
	if h.config.Enabled {
		status.State = "unauthenticated"
		if cookie, err := r.Cookie(h.cookieName()); err == nil {
			err := h.sessions.check(r.Context(), cookie.Value)
			switch {
			case err == nil:
				status.State = "authenticated"
			case !errors.Is(err, errInvalidSession):
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
		}
	}
	w.Header().Set("Content-Type", "application/json")
	json.MarshalWrite(w, status)
}

func (h *handler) login(w http.ResponseWriter, r *http.Request) {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return
	}
	var req loginRequest
	body := http.MaxBytesReader(w, r.Body, maxLoginBody)
	if err := json.UnmarshalRead(body, &req, json.RejectUnknownMembers(true)); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	// Bound Argon2id memory use independently of the number of clients.
	select {
	case h.loginSlot <- struct{}{}:
		defer func() { <-h.loginSlot }()
	case <-r.Context().Done():
		return
	}

	token, err := h.sessions.create(r.Context(), req.Password, h.config.SessionDuration)
	if errors.Is(err, errInvalidPassword) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	h.setCookie(w, token)
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) logout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(h.cookieName()); err == nil {
		if err := h.sessions.revoke(cookie.Value); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
	}
	h.setCookie(w, "")
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) cookieName() string {
	if h.config.CookieSecure {
		return "__Host-porthole_session"
	}
	return "porthole_session"
}

func (h *handler) setCookie(w http.ResponseWriter, value string) {
	maxAge := -1
	if value != "" {
		maxAge = int((h.config.SessionDuration + time.Second - 1) / time.Second)
	}
	http.SetCookie(w, &http.Cookie{
		Name:     h.cookieName(),
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   h.config.CookieSecure,
		MaxAge:   maxAge,
	})
}

func (h *handler) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(h.cookieName())
		if err != nil {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		ctx, err := h.sessions.begin(r.Context(), cookie.Value)
		if errors.Is(err, errInvalidSession) {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		defer h.sessions.end(ctx)
		next.ServeHTTP(sessionWriter{w, ctx}, r.WithContext(ctx))
		if ctx.Err() != nil {
			// A cancelled handler returning without a response would otherwise send 200.
			panic(http.ErrAbortHandler)
		}
	})
}

type sessionWriter struct {
	http.ResponseWriter
	ctx context.Context
}

func (w sessionWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w sessionWriter) WriteHeader(code int) {
	if w.ctx.Err() != nil {
		panic(http.ErrAbortHandler)
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w sessionWriter) Write(p []byte) (int, error) {
	if w.ctx.Err() != nil {
		return 0, w.ctx.Err()
	}
	return w.ResponseWriter.Write(p)
}
