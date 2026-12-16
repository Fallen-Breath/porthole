package locations

import (
	"database/sql"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	_ "modernc.org/sqlite"
)

const (
	favoritesURL   = "/api/favorites"
	directoriesURL = "/api/recent-directories"
	filesA         = "/api/recent-files?root=/a"
	filesB         = "/api/recent-files?root=/b"
)

func openLocations(t *testing.T, path string) (*sql.DB, http.Handler) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	mux := http.NewServeMux()
	if err := Register(mux, db); err != nil {
		t.Fatal(err)
	}
	return db, mux
}

func post(h http.Handler, url, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", url, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func save(t *testing.T, h http.Handler, url, body string) []byte {
	t.Helper()
	w := post(h, url, body)
	if w.Code/100 != 2 {
		t.Fatalf("POST %s %s returned %d", url, body, w.Code)
	}
	return w.Body.Bytes()
}

func read(t *testing.T, h http.Handler, url string, result any) {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
	if err := json.Unmarshal(w.Body.Bytes(), result); err != nil || w.Code/100 != 2 {
		t.Fatalf("GET %s returned %d, err=%v", url, w.Code, err)
	}
}

func readFavorites(t *testing.T, h http.Handler) ([]string, map[string]favorite) {
	t.Helper()
	var list favoriteList
	read(t, h, favoritesURL, &list)
	if list.Favorites == nil {
		t.Fatal("missing or null favorites array")
	}
	var paths []string
	byPath := make(map[string]favorite)
	for _, f := range list.Favorites {
		paths = append(paths, f.Path)
		byPath[f.Path] = f
	}
	return paths, byPath
}

func checkFavorites(t *testing.T, h http.Handler, want ...string) map[string]favorite {
	t.Helper()
	paths, byPath := readFavorites(t, h)
	if !slices.Equal(paths, want) {
		t.Fatalf("favorites = %q, want %q", paths, want)
	}
	return byPath
}

func TestFavoriteChangesFromStaleList(t *testing.T) {
	path := filepath.Join(t.TempDir(), "porthole.db")
	db, h := openLocations(t, path)
	for _, root := range []string{"/a", "/b", "/c"} {
		save(t, h, favoritesURL, fmt.Sprintf(`{"action":"add","path":%q}`, root))
	}
	save(t, h, favoritesURL, `{"action":"order","paths":["/a","/b","/c"]}`)
	checkFavorites(t, h, "/a", "/b", "/c")

	save(t, h, favoritesURL, `{"action":"edit","path":"/b","name":"项目","color":"violet"}`)
	save(t, h, favoritesURL, `{"action":"add","path":"/b"}`)
	checkEdit := func(item favorite) {
		t.Helper()
		if item.Name != "项目" || item.Color != "violet" {
			t.Fatalf("%s: got name %q and color %q, want 项目 and violet", item.Path, item.Name, item.Color)
		}
	}
	checkEdit(checkFavorites(t, h, "/a", "/b", "/c")["/b"])
	for range 2 {
		save(t, h, favoritesURL, `{"action":"remove","path":"/c"}`)
	}
	checkFavorites(t, h, "/a", "/b")
	save(t, h, favoritesURL, `{"action":"add","path":"/d"}`)
	save(t, h, favoritesURL, `{"action":"order","paths":["/a","/d","/b"]}`)
	checkFavorites(t, h, "/a", "/d", "/b")

	// The first device still has /c and hasn't seen /d.
	save(t, h, favoritesURL, `{"action":"order","paths":["/b","/a","/c"]}`)
	saved, items := readFavorites(t, h)
	b, a := slices.Index(saved, "/b"), slices.Index(saved, "/a")
	if len(saved) != 3 || !slices.Contains(saved, "/d") || b < 0 || b >= a {
		t.Fatalf("favorites = %q, want /b before /a and /d retained", saved)
	}
	checkEdit(items["/b"])
	code := post(h, favoritesURL, `{"action":"edit","path":"/c","name":"旧","color":"blue"}`).Code
	if code/100 != 2 && code/100 != 4 {
		t.Fatalf("editing removed favorite returned %d", code)
	}
	checkFavorites(t, h, saved...)

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	_, h = openLocations(t, path)
	checkEdit(checkFavorites(t, h, saved...)["/b"])
}

func checkRecent(t *testing.T, url string, items []recentItem, want []string) {
	t.Helper()
	if items == nil {
		t.Fatalf("%s: missing or null history array", url)
	}
	var paths []string
	for _, item := range items {
		paths = append(paths, item.Path)
	}
	slices.Sort(paths)
	want = slices.Clone(want)
	slices.Sort(want)
	if !slices.Equal(paths, want) {
		t.Fatalf("%s = %q, want %q", url, paths, want)
	}
}

func checkDirectories(t *testing.T, h http.Handler, hasFiles bool, want ...string) []recentItem {
	t.Helper()
	var list recentDirectories
	read(t, h, directoriesURL, &list)
	checkRecent(t, directoriesURL, list.Directories, want)
	if list.HasFiles != hasFiles {
		t.Fatalf("hasFiles = %t, want %t", list.HasFiles, hasFiles)
	}
	return list.Directories
}

func checkFiles(t *testing.T, h http.Handler, url string, want ...string) []recentItem {
	t.Helper()
	var list recentFiles
	read(t, h, url, &list)
	checkRecent(t, url, list.Files, want)
	return list.Files
}

func TestReopenUpdatesOnlyTargetTime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, h := openLocations(t, ":memory:")
		open := func(url, path string) recentItem {
			t.Helper()
			body := save(t, h, url, fmt.Sprintf(`{"action":"open","path":%q}`, path))
			var got recentItem
			if err := json.Unmarshal(body, &got); err != nil || got.Path != path || got.OpenedAt == 0 {
				t.Fatalf("POST %s returned %s, err=%v, want %q with openedAt", url, body, err, path)
			}
			return got
		}

		oldDir := open(directoriesURL, "/a")
		oldFile := open(filesA, "README")
		time.Sleep(time.Minute)
		otherFile := open(filesA, "main.go")
		otherDir := open(directoriesURL, "/b")
		time.Sleep(time.Minute)
		dir := open(directoriesURL, "/a")
		file := open(filesA, "README")
		if dir.OpenedAt <= oldDir.OpenedAt || file.OpenedAt <= oldFile.OpenedAt {
			t.Fatalf("expected later openedAt on reopen: /a %d -> %d, README %d -> %d",
				oldDir.OpenedAt, dir.OpenedAt, oldFile.OpenedAt, file.OpenedAt)
		}

		var dirs recentDirectories
		read(t, h, directoriesURL, &dirs)
		if want := []recentItem{dir, otherDir}; !slices.Equal(dirs.Directories, want) {
			t.Fatalf("directories = %+v, want %+v", dirs.Directories, want)
		}
		var files recentFiles
		read(t, h, filesA, &files)
		if want := []recentItem{file, otherFile}; !slices.Equal(files.Files, want) {
			t.Fatalf("files = %+v, want %+v", files.Files, want)
		}
	})
}

func TestHistoryRemovalScope(t *testing.T) {
	path := filepath.Join(t.TempDir(), "porthole.db")
	db, h := openLocations(t, path)
	save(t, h, favoritesURL, `{"action":"add","path":"/a"}`)
	save(t, h, directoriesURL, `{"action":"open","path":"/a"}`)
	save(t, h, filesA, `{"action":"open","path":"src/main.go"}`)
	save(t, h, filesA, `{"action":"open","path":"README"}`)
	save(t, h, directoriesURL, `{"action":"open","path":"/b"}`)
	save(t, h, filesB, `{"action":"open","path":"src/main.go"}`)
	removed := save(t, h, favoritesURL, `{"action":"remove","path":"/a"}`)
	var list favoriteList
	if err := json.Unmarshal(removed, &list); err != nil || list.Favorites == nil || len(list.Favorites) != 0 {
		t.Fatalf("removing last favorite returned %s, err=%v, want empty favorites array", removed, err)
	}
	checkFavorites(t, h)
	checkDirectories(t, h, true, "/b", "/a")
	checkFiles(t, h, filesA, "README", "src/main.go")
	checkFiles(t, h, filesB, "src/main.go")

	save(t, h, favoritesURL, `{"action":"add","path":"/a"}`)
	save(t, h, filesA, `{"action":"remove","path":"src/main.go"}`)
	checkDirectories(t, h, true, "/b", "/a")
	checkFiles(t, h, filesA, "README")
	checkFiles(t, h, filesB, "src/main.go")
	save(t, h, directoriesURL, `{"action":"remove","path":"/a"}`)
	checkDirectories(t, h, true, "/b")
	save(t, h, directoriesURL, `{"action":"remove","path":"/b"}`)
	checkDirectories(t, h, true)
	save(t, h, directoriesURL, `{"action":"open","path":"/a"}`)

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	_, h = openLocations(t, path)
	checkDirectories(t, h, true, "/a")
	checkFiles(t, h, filesA, "README")
	checkFiles(t, h, filesB, "src/main.go")

	save(t, h, filesA, `{"action":"clear"}`)
	checkFiles(t, h, filesA)
	checkFiles(t, h, filesB, "src/main.go")
	checkDirectories(t, h, true, "/a")
	save(t, h, filesA, `{"action":"open","path":"new.go"}`)
	save(t, h, directoriesURL, `{"action":"clear"}`)
	checkDirectories(t, h, false)
	checkFiles(t, h, filesA)
	checkFiles(t, h, filesB)
	checkFavorites(t, h, "/a")
}

func TestHistoryEviction(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, h := openLocations(t, ":memory:")
		fill := func(url, prefix string, count int) []string {
			t.Helper()
			paths := make([]string, count)
			for i := range paths {
				paths[i] = fmt.Sprintf("%s%d", prefix, i)
				save(t, h, url, fmt.Sprintf(`{"action":"open","path":%q}`, paths[i]))
			}
			return paths
		}
		checkFirst := func(items []recentItem, want string) {
			t.Helper()
			if items[0].Path != want {
				t.Fatalf("first recent item = %q, want %q", items[0].Path, want)
			}
		}

		save(t, h, favoritesURL, `{"action":"add","path":"/a"}`)
		save(t, h, directoriesURL, `{"action":"open","path":"/b"}`)
		save(t, h, filesB, `{"action":"open","path":"other.go"}`)
		time.Sleep(time.Minute)
		save(t, h, directoriesURL, `{"action":"open","path":"/a"}`)
		save(t, h, filesA, `{"action":"open","path":"README"}`)
		time.Sleep(time.Minute)
		save(t, h, filesA, `{"action":"open","path":"old.go"}`)
		time.Sleep(time.Minute)
		files := fill(filesA, "file", recentFileLimit-2)
		dirs := fill(directoriesURL, "/dir", recentDirectoryLimit-2)

		time.Sleep(time.Minute)
		save(t, h, filesA, `{"action":"open","path":"README"}`)
		save(t, h, directoriesURL, `{"action":"open","path":"/b"}`)
		checkFirst(checkFiles(t, h, filesA, append(files, "README", "old.go")...), "README")
		checkFirst(checkDirectories(t, h, true, append(dirs, "/a", "/b")...), "/b")

		time.Sleep(time.Minute)
		save(t, h, filesA, `{"action":"open","path":"new.go"}`)
		files = append(files, "README", "new.go")
		checkFirst(checkFiles(t, h, filesA, files...), "new.go")
		checkFiles(t, h, filesB, "other.go")

		save(t, h, directoriesURL, `{"action":"open","path":"/new"}`)
		checkFirst(checkDirectories(t, h, true, append(dirs, "/b", "/new")...), "/new")
		checkFiles(t, h, filesA, files...)
		checkFiles(t, h, filesB, "other.go")
		checkFavorites(t, h, "/a")
	})
}
