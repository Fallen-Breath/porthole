package git

import (
	"context"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

type worktree struct {
	root, gitDir, commonDir string
}

type head struct {
	Branch string `json:"branch,omitzero"`
	Commit string `json:"commit,omitzero"`
}

type repository struct {
	Path     string      `json:"path"`
	Root     string      `json:"root"`
	Access   string      `json:"access"`
	Required []trustPath `json:"required,omitzero"`
	head
}

type discovery struct {
	Root         string       `json:"root"`
	Directories  directories  `json:"directories"`
	Repositories []repository `json:"repositories"`
	Parent       *repository  `json:"parent,omitzero"`
	Incomplete   bool         `json:"incomplete"`
}

var errMetadata = errors.New("invalid repository metadata")

func absolute(path string) bool {
	return filepath.IsAbs(path) && utf8.ValidString(path) && !strings.ContainsRune(path, 0)
}

func actualDirectory(path string) (string, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(resolved)
	if err != nil {
		return "", err
	}
	if !info.IsDir() || !absolute(resolved) {
		return "", errMetadata
	}
	return resolved, nil
}

// Don't open devices or block on a FIFO placed in an untrusted repository.
func metadata(path string) (string, error) {
	const limit = 8192
	info, err := os.Lstat(path)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return "", errMetadata
	}
	file, err := os.OpenFile(path, os.O_RDONLY|unix.O_NONBLOCK|unix.O_NOFOLLOW, 0)
	if err != nil {
		return "", err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || len(data) > limit || !utf8.Valid(data) {
		return "", errMetadata
	}
	return strings.TrimRight(string(data), "\r\n"), nil
}

func resolveDirectory(base, path string) (string, error) {
	if path == "" {
		return "", errMetadata
	}
	if !filepath.IsAbs(path) {
		// A link followed by ".." must be resolved in filesystem order.
		path = base + "/" + path
	}
	return actualDirectory(path)
}

func resolveWorktree(path string) (worktree, error) {
	root, err := actualDirectory(path)
	if err != nil {
		return worktree{}, err
	}
	marker := filepath.Join(root, ".git")
	info, err := os.Stat(marker)
	if err != nil {
		return worktree{}, err
	}
	gitDir := marker
	if !info.IsDir() {
		line, err := metadata(marker)
		target, ok := strings.CutPrefix(line, "gitdir: ")
		if err != nil || !ok {
			return worktree{}, errMetadata
		}
		gitDir = target
	}
	gitDir, err = resolveDirectory(root, gitDir)
	if err != nil {
		return worktree{}, err
	}
	common := gitDir
	line, err := metadata(filepath.Join(gitDir, "commondir"))
	if err == nil {
		common, err = resolveDirectory(gitDir, line)
		if err != nil {
			return worktree{}, err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return worktree{}, err
	}
	return worktree{root, gitDir, common}, nil
}

func previewHead(gitDir string) head {
	line, err := metadata(filepath.Join(gitDir, "HEAD"))
	if err != nil {
		return head{}
	}
	if name, ok := strings.CutPrefix(line, "ref: refs/heads/"); ok {
		// Reftable repositories can have a placeholder refs/heads/.invalid.
		if strings.ContainsAny(name, " ~^:?*[\\\x7f") || strings.Contains(name, "..") ||
			strings.Contains(name, "@{") || strings.HasSuffix(name, ".") {
			return head{}
		}
		for _, c := range name {
			if c < ' ' {
				return head{}
			}
		}
		for part := range strings.SplitSeq(name, "/") {
			if part == "" || part[0] == '.' || strings.HasSuffix(part, ".lock") {
				return head{}
			}
		}
		return head{Branch: name}
	}
	if validObjectID(line) {
		return head{Commit: line}
	}
	return head{}
}

func validObjectID(id string) bool {
	if len(id) != 40 && len(id) != 64 {
		return false
	}
	_, err := hex.DecodeString(id)
	return err == nil
}

func inspect(path string, trusted directories) repository {
	repo := repository{Path: path, Access: "unavailable"}
	tree, err := resolveWorktree(path)
	if err != nil {
		return repo
	}
	repo.Root = tree.root
	repo.head = previewHead(tree.gitDir)
	repo.Required = trusted.missing(tree)
	repo.Access = "trusted"
	if len(repo.Required) > 0 {
		repo.Access = "untrusted"
	}
	return repo
}

func discover(ctx context.Context, root string, folders []string, worktree string, trusted directories) (discovery, error) {
	result := discovery{Directories: trusted}
	actual, err := actualDirectory(root)
	if err != nil {
		return result, err
	}
	result.Root = actual
	// A link names the physical worktree, even when the opened folder is
	// an alias. Follow only the path below that folder, like an opened file.
	if relative, ok := strings.CutPrefix(worktree, strings.TrimSuffix(actual, "/")+"/"); ok &&
		strings.Contains(relative, "/") && fs.ValidPath(relative) {
		folders = append(folders, relative)
	}
	seen := make(map[string]bool)
	probe := func(path string) bool {
		if known, ok := seen[path]; ok {
			return known
		}
		_, err := os.Lstat(strings.TrimSuffix(path, "/") + "/.git")
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			result.Incomplete = true
		}
		seen[path] = err == nil
		if err == nil {
			result.Repositories = append(result.Repositories, inspect(path, trusted))
		}
		return err == nil
	}

	for _, folder := range folders {
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		if folder != "" {
			// Follow an opened file's path without scanning siblings or following links.
			dir := root
			for name := range strings.SplitSeq(folder, "/") {
				dir = strings.TrimSuffix(dir, "/") + "/" + name
				info, err := os.Lstat(dir)
				if err != nil || !info.IsDir() {
					break
				}
				probe(dir)
			}
			continue
		}

		if !probe(root) {
			for path := actual; path != "/"; {
				path = filepath.Dir(path)
				if _, err := os.Lstat(filepath.Join(path, ".git")); err == nil {
					parent := inspect(path, trusted)
					result.Parent = &parent
					break
				}
			}
		}
		children, err := os.ReadDir(root)
		if err != nil {
			result.Incomplete = true
		}
		for _, child := range children {
			if ctx.Err() != nil {
				return result, ctx.Err()
			}
			if !child.IsDir() || child.Name() == ".git" {
				continue
			}
			if !utf8.ValidString(child.Name()) {
				result.Incomplete = true
				continue
			}
			probe(strings.TrimSuffix(root, "/") + "/" + child.Name())
		}
	}
	return result, nil
}
