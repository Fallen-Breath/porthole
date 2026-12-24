package git

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

func openService(t *testing.T, dir string) *service {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(dir, "porthole.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	s, err := newService(db, dir)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func worktreeDir(t *testing.T, path string) string {
	t.Helper()
	for _, dir := range []string{"objects", "refs"} {
		if err := os.MkdirAll(filepath.Join(path, ".git", dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(path, ".git", "HEAD"), []byte("ref: refs/heads/main\n"), 0600); err != nil {
		t.Fatal(err)
	}
	root, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatal(err)
	}
	return root
}

func trustDirectory(t *testing.T, s *service, path, scope string) {
	t.Helper()
	paths, err := s.grant(t.Context(), trustRequest{Action: "preview", Path: path})
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.grant(t.Context(), trustRequest{Action: "addDirectory", Path: path, Scope: scope, Confirmed: paths})
	if err != nil {
		t.Fatalf("trust %s (%s): %v", path, scope, err)
	}
}

func checkAccess(t *testing.T, s *service, path, want string) {
	t.Helper()
	if repo := inspect(path, s.directories()); repo.Access != want {
		t.Fatalf("access to %s = %s, want %s", path, repo.Access, want)
	}
}

func TestTrustDepth(t *testing.T) {
	dir := t.TempDir()
	root := worktreeDir(t, dir+"/app")
	child := worktreeDir(t, root+"/lib")
	grandchild := worktreeDir(t, child+"/tools")
	sibling := worktreeDir(t, dir+"/app-other")
	link := root + "/alias"
	if err := os.Symlink(sibling, link); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ scope, child, grandchild string }{
		{"self", "untrusted", "untrusted"},
		{"children", "trusted", "untrusted"},
		{"subtree", "trusted", "trusted"},
	} {
		t.Run(tc.scope, func(t *testing.T) {
			s := openService(t, t.TempDir())
			trustDirectory(t, s, root, tc.scope)
			checkAccess(t, s, root, "trusted")
			checkAccess(t, s, child, tc.child)
			checkAccess(t, s, grandchild, tc.grandchild)
			checkAccess(t, s, sibling, "untrusted")
			checkAccess(t, s, link, "untrusted")
		})
	}
}

func TestLinkedWorktreeTrust(t *testing.T) {
	dir := t.TempDir()
	main := worktreeDir(t, dir+"/main")
	linked := dir + "/review"
	shared := main + "/.git"
	data := shared + "/worktrees/review"
	if err := os.MkdirAll(data, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(linked, 0700); err != nil {
		t.Fatal(err)
	}
	for path, value := range map[string]string{
		linked + "/.git":    "gitdir: " + data,
		data + "/gitdir":    linked + "/.git",
		data + "/commondir": "../..",
		data + "/HEAD":      "ref: refs/heads/review",
	} {
		if err := os.WriteFile(path, []byte(value+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}

	s := openService(t, dir)
	trustDirectory(t, s, linked, "self")
	repo := inspect(linked, s.directories())
	if repo.Access != "untrusted" || len(repo.Required) != 1 || repo.Required[0].Path != shared {
		t.Fatalf("want confirmation for shared Git data at %s, got %+v", shared, repo)
	}
	if _, err := s.begin(t.Context(), linked, repo.Root); !errors.Is(err, errUntrusted) {
		t.Fatalf("query without trust for shared Git data: %v, want refusal", err)
	}
	_, err := s.grant(t.Context(), trustRequest{Action: "addRepository", Path: linked, Scope: "self", Confirmed: repo.Required})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s = openService(t, dir)
	checkAccess(t, s, linked, "trusted")
	checkAccess(t, s, main, "untrusted")
	if _, err := s.begin(t.Context(), linked, repo.Root); err != nil {
		t.Fatalf("query after trusting shared Git data: %v", err)
	}
}

func TestTrustConfirmationAfterLinkChange(t *testing.T) {
	dir := t.TempDir()
	first := worktreeDir(t, dir+"/first")
	second := worktreeDir(t, dir+"/second")
	link := dir + "/current"
	if err := os.Symlink(first, link); err != nil {
		t.Fatal(err)
	}
	s := openService(t, dir)
	preview, err := s.grant(t.Context(), trustRequest{Action: "preview", Path: link})
	if err != nil || len(preview) != 1 || preview[0].Path != first {
		t.Fatalf("preview = %v, %v, want %s", preview, err, first)
	}
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(second, link); err != nil {
		t.Fatal(err)
	}
	next, err := s.grant(t.Context(), trustRequest{Action: "addDirectory", Path: link, Scope: "self", Confirmed: preview})
	if !errors.Is(err, errChanged) || len(next) != 1 || next[0].Path != second {
		t.Fatalf("confirmation = %v, %v, want a new preview for %s", next, err, second)
	}
	checkAccess(t, s, second, "untrusted")
}

func TestRevokeOverlappingTrust(t *testing.T) {
	dir := t.TempDir()
	root := worktreeDir(t, dir+"/app")
	parent := filepath.Dir(root)
	s := openService(t, dir)
	trustDirectory(t, s, root, "self")
	trustDirectory(t, s, parent, "children")
	q, err := s.begin(t.Context(), root, root)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.revoke(t.Context(), parent); err != nil {
		t.Fatal(err)
	}
	checkAccess(t, s, root, "trusted")
	if q.ctx.Err() != nil {
		t.Fatal("query cancelled while the worktree itself was still trusted")
	}
	if err := s.revoke(t.Context(), root); err != nil {
		t.Fatal(err)
	}
	select {
	case <-q.ctx.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("query still active after losing its last grant")
	}
	if _, err := s.begin(t.Context(), root, root); !errors.Is(err, errUntrusted) {
		t.Fatalf("new query after revocation: %v, want refusal for missing trust", err)
	}
}
