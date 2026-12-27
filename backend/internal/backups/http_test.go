package backups

import (
	"database/sql"
	"encoding/json/v2"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
)

func openBackups(t *testing.T) http.Handler {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	mux := http.NewServeMux()
	if err := Register(mux, db); err != nil {
		t.Fatal(err)
	}
	return mux
}

func post(h http.Handler, body string) int {
	r := httptest.NewRequest("POST", "/api/backups", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code
}

func save(t *testing.T, h http.Handler, body string) {
	t.Helper()
	if code := post(h, body); code/100 != 2 {
		t.Fatalf("saving %.100s returned HTTP %d", body, code)
	}
}

func read(t *testing.T, h http.Handler, query string, result any) {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/backups"+query, nil))
	if err := json.Unmarshal(w.Body.Bytes(), result); err != nil || w.Code/100 != 2 {
		t.Fatalf("GET /api/backups%s returned HTTP %d, err=%v", query, w.Code, err)
	}
}

func readBackup(t *testing.T, h http.Handler, name string) map[string]string {
	t.Helper()
	var result struct {
		Data map[string]string `json:"data"`
	}
	read(t, h, "?name="+url.QueryEscape(name), &result)
	return result.Data
}

func TestSaveReplacesOnlyTheNamedBackup(t *testing.T) {
	h := openBackups(t)
	save(t, h, `{"action":"save","name":"desktop","data":{"theme":"light","language":"en"}}`)
	save(t, h, `{"action":"save","name":"phone","data":{"density":"compact"}}`)
	if got := readBackup(t, h, "desktop"); !maps.Equal(got, map[string]string{"theme": "light", "language": "en"}) {
		t.Fatalf("desktop before overwrite = %v, want light theme and English", got)
	}
	save(t, h, `{"action":"save","name":" desktop ","data":{"theme":"dark"}}`)

	var list backupList
	read(t, h, "", &list)
	var names []string
	for _, b := range list.Backups {
		names = append(names, b.Name)
	}
	slices.Sort(names)
	if !slices.Equal(names, []string{"desktop", "phone"}) {
		t.Fatalf("backup names after overwrite = %q, want desktop and phone", names)
	}
	checkBoth := func() {
		t.Helper()
		if got := readBackup(t, h, "desktop"); !maps.Equal(got, map[string]string{"theme": "dark"}) {
			t.Fatalf("desktop = %v, want only the new theme", got)
		}
		if got := readBackup(t, h, "phone"); !maps.Equal(got, map[string]string{"density": "compact"}) {
			t.Fatalf("phone = %v, want the original density", got)
		}
	}
	checkBoth()
	if code := post(h, `{"action":"rename","name":"desktop","newName":"phone"}`); code != http.StatusConflict {
		t.Fatalf("renaming to an existing name returned HTTP %d, want a conflict", code)
	}
	checkBoth()
	if code := post(h, `{"action":"save","name":"desktop","data":[]}`); code/100 != 4 {
		t.Fatalf("saving an array returned HTTP %d, want rejection", code)
	}
	checkBoth()
}

func TestBackupName(t *testing.T) {
	h := openBackups(t)
	name := strings.Repeat("名", 63) + "😀"
	save(t, h, `{"action":"save","name":" `+name+` ","data":{"theme":"dark"}}`)
	if got := readBackup(t, h, name); got["theme"] != "dark" {
		t.Fatalf("64-code-point backup = %v, want dark theme", got)
	}
	for _, invalid := range []string{"  ", name + "x", `a\tb`, "a\xffb"} {
		if code := post(h, `{"action":"save","name":"`+invalid+`","data":{"theme":"dark"}}`); code/100 != 4 {
			t.Errorf("saving name %q returned HTTP %d, want rejection", invalid, code)
		}
	}
}

func TestBackupRequestSize(t *testing.T) {
	h := openBackups(t)
	// Only the browser validates individual preferences. The limit covers the entire request.
	const prefix = `{"action":"save","name":"家","data":{"custom":"`
	const suffix = `"}}`
	value := strings.Repeat("x", (128<<10)-len(prefix)-len(suffix))
	save(t, h, prefix+value+suffix)
	if code := post(h, prefix+value+"y"+suffix); code != http.StatusRequestEntityTooLarge {
		t.Fatalf("saving 128 KiB + 1 byte returned HTTP %d, want 413", code)
	}
	if got := readBackup(t, h, "家"); !maps.Equal(got, map[string]string{"custom": value}) {
		t.Fatalf("expected the original 128 KiB request to survive, got %d bytes of custom data", len(got["custom"]))
	}
}
