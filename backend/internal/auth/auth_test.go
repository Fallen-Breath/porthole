package auth_test

import (
	"database/sql"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	_ "modernc.org/sqlite"

	"github.com/Fallen-Breath/porthole/backend/internal/auth"
)

func openDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	return db
}

func configure(t *testing.T, db *sql.DB, password string) string {
	t.Helper()
	generated, err := auth.ConfigurePassword(db, password)
	if err != nil {
		t.Fatal(err)
	}
	return generated
}

func request(h http.Handler, method, path, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	if cookie != nil {
		r.AddCookie(cookie)
	}
	if method == http.MethodPost {
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Porthole-Request", "1")
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func submitPassword(t *testing.T, h http.Handler, password string) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]string{"password": password})
	if err != nil {
		t.Fatal(err)
	}
	return request(h, "POST", "/api/auth/login", string(body), nil)
}

func login(t *testing.T, h http.Handler, password string) *http.Cookie {
	t.Helper()
	w := submitPassword(t, h, password)
	if w.Code != http.StatusNoContent {
		t.Fatalf("login returned %d", w.Code)
	}
	for _, cookie := range w.Result().Cookies() {
		if cookie.Value != "" {
			return cookie
		}
	}
	t.Fatal("missing session cookie")
	return nil
}

func checkStatus(t *testing.T, h http.Handler, cookie *http.Cookie, want string) {
	t.Helper()
	w := request(h, "GET", "/api/auth/status", "", cookie)
	var status struct {
		State string `json:"state"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &status); err != nil || w.Code != http.StatusOK || status.State != want {
		t.Fatalf("status returned HTTP %d, state=%q, err=%v, want %q", w.Code, status.State, err, want)
	}
	for _, c := range w.Result().Cookies() {
		if cookie != nil && c.Name == cookie.Name {
			t.Fatal("status check rewrote the session cookie")
		}
	}
}

type testAPI struct {
	http.Handler
	called bool
}

func newAPI(db *sql.DB, cfg auth.Config) *testAPI {
	api := &testAPI{}
	api.Handler = auth.NewHandler(db, cfg, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		api.called = true
	}))
	return api
}

func (api *testAPI) checkAccess(t *testing.T, method string, cookie *http.Cookie, headers http.Header, want bool) {
	t.Helper()
	api.called = false
	r := httptest.NewRequest(method, "/api/private", nil)
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	for key, values := range headers {
		r.Header[key] = values
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	api.ServeHTTP(httptest.NewRecorder(), r)
	if api.called != want {
		t.Fatalf("%s %v: handler called=%t, want %t", method, headers, api.called, want)
	}
}

func TestPasswordAndSessionLifecycle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "porthole.db")
	cfg := auth.Config{Enabled: true, SessionDuration: time.Hour}
	db := openDB(t, path)
	initial := configure(t, db, "")
	if initial == "" {
		t.Fatal("no initial password")
	}
	h := newAPI(db, cfg)
	if w := submitPassword(t, h, initial+"-wrong"); w.Code != http.StatusUnauthorized {
		t.Fatalf("incorrect password returned %d", w.Code)
	}
	first := login(t, h, initial)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db = openDB(t, path)
	if configure(t, db, "") != "" {
		t.Fatal("password issued again after restart")
	}
	h = newAPI(db, cfg)
	checkStatus(t, h, first, "authenticated")
	second := login(t, h, initial)
	if second.Secure {
		t.Fatal("ordinary HTTP login requires a non-Secure cookie")
	}
	if w := request(h, "POST", "/api/auth/logout", "", first); w.Code != http.StatusNoContent {
		t.Fatalf("logout returned %d", w.Code)
	}
	h.checkAccess(t, "GET", first, nil, false)
	checkStatus(t, h, second, "authenticated")
	third := login(t, h, initial)
	h.checkAccess(t, "GET", second, nil, true)
	h.checkAccess(t, "GET", third, nil, true)

	configure(t, db, "replacement")
	h = newAPI(db, cfg)
	h.checkAccess(t, "GET", second, nil, false)
	h.checkAccess(t, "GET", third, nil, false)
	if w := submitPassword(t, h, initial); w.Code != http.StatusUnauthorized {
		t.Fatalf("old password returned %d", w.Code)
	}
	checkStatus(t, h, login(t, h, "replacement"), "authenticated")
}

func TestProtectedAPI(t *testing.T) {
	db := openDB(t, ":memory:")
	configure(t, db, "access")
	h := newAPI(db, auth.Config{Enabled: true, SessionDuration: time.Hour})
	write := http.Header{"X-Porthole-Request": {"1"}}
	crossSite := write.Clone()
	crossSite.Set("Sec-Fetch-Site", "cross-site")

	checkStatus(t, h, nil, "unauthenticated")
	h.checkAccess(t, "GET", nil, nil, false)
	h.checkAccess(t, "POST", nil, write, false)
	cookie := login(t, h, "access")
	h.checkAccess(t, "GET", cookie, nil, true)
	h.checkAccess(t, "POST", cookie, nil, false)
	h.checkAccess(t, "POST", cookie, write, true)
	h.checkAccess(t, "POST", cookie, crossSite, false)

	disabled := newAPI(db, auth.Config{Enabled: false})
	checkStatus(t, disabled, nil, "disabled")
	disabled.checkAccess(t, "GET", nil, nil, true)
	disabled.checkAccess(t, "POST", nil, nil, false)
	disabled.checkAccess(t, "POST", nil, write, true)
	disabled.checkAccess(t, "POST", nil, crossSite, false)

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	h.checkAccess(t, "GET", cookie, nil, false)
}

func TestFixedSessionExpiry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		db := openDB(t, ":memory:")
		configure(t, db, "access")
		cfg := auth.Config{Enabled: true, SessionDuration: time.Hour, CookieSecure: true}
		h := newAPI(db, cfg)
		cookie := login(t, h, "access")
		lifetime := cookie.Expires.Sub(time.Now())
		if cookie.MaxAge != 0 {
			lifetime = time.Duration(cookie.MaxAge) * time.Second
		}
		if !cookie.Secure || lifetime != cfg.SessionDuration {
			t.Fatalf("got Secure=%t, lifetime=%v, want secure cookie for %v", cookie.Secure, lifetime, cfg.SessionDuration)
		}

		time.Sleep(cfg.SessionDuration - time.Second)
		checkStatus(t, h, cookie, "authenticated")
		h.checkAccess(t, "GET", cookie, nil, true)
		time.Sleep(2 * time.Second)
		checkStatus(t, h, cookie, "unauthenticated")
		h.checkAccess(t, "GET", cookie, nil, false)
	})
}
