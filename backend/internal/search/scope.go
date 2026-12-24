package search

import "strings"

type searchScope struct {
	Root          string `json:"root"`
	UseGitignore  bool   `json:"useGitignore"`
	IncludeHidden bool   `json:"includeHidden"`
}

func (scope searchScope) appendArgs(args []string) []string {
	args = append(args, "--hidden")
	if scope.UseGitignore {
		args = append(args, "--no-require-git", "--no-ignore-parent", "--no-ignore-global",
			"--no-ignore-exclude", "--no-ignore-dot")
	} else {
		args = append(args, "--no-ignore")
	}
	// A negated rule in .gitignore can override --no-hidden. Exclusion
	// globs take precedence even for paths explicitly included there.
	if scope.IncludeHidden {
		args = append(args, "-g", "!.git")
	} else {
		args = append(args, "-g", "!.*")
	}
	return append(args, "--", ".")
}

// Positive globs override .gitignore. File types run after ignore rules and
// can express a list of filename suffixes without a second directory walk.
func (req contentSearchRequest) fileTypes() bool {
	if req.Subdir != "" || len(req.Include) == 0 {
		return false
	}
	for _, pattern := range req.Include {
		pattern = strings.TrimPrefix(pattern, "**/")
		// Unlike --type-add, -g drops unescaped trailing spaces.
		if !strings.HasPrefix(pattern, "*") || len(pattern) == 1 || strings.HasSuffix(pattern, " ") ||
			strings.ContainsAny(pattern[1:], `/*?[]{}\:`) {
			return false
		}
	}
	return true
}

var escapeFolder = strings.NewReplacer(
	`\`, `\\`, "*", `\*`, "?", `\?`, "[", `\[`, "]", `\]`, "{", `\{`, "}", `\}`,
)

func scopedGlob(folder, pattern string) string {
	if !strings.Contains(pattern, "/") {
		return folder + "**/" + pattern
	}
	pattern = strings.TrimPrefix(strings.TrimPrefix(pattern, "./"), "/")
	if strings.HasSuffix(pattern, "/") {
		pattern += "**"
	}
	return folder + pattern
}

func (req contentSearchRequest) matchOptions() []string {
	args := []string{"--no-config", "--json", "--threads=1", "--line-buffered", "--no-mmap", "--crlf"}
	if !req.Regex {
		args = append(args, "--fixed-strings")
	}
	if !req.CaseSensitive {
		args = append(args, "--ignore-case")
	}
	if req.WholeWord {
		args = append(args, "--word-regexp")
	}
	return append(args, "-e", req.Query)
}

func (req contentSearchRequest) arguments() (args []string, checkPaths bool, err error) {
	args = req.matchOptions()
	folder := "/"
	if req.Subdir != "" {
		folder += escapeFolder.Replace(req.Subdir) + "/"
	}
	// A long subdirectory can be repeated in many patterns in a small request.
	// Bound expansion before constructing all of the argument strings.
	if len(folder)*(len(req.Include)+len(req.Exclude)) > 1<<20 {
		return nil, false, errInvalidGlob
	}
	switch {
	case req.fileTypes():
		args = append(args, "--type-clear", "porthole")
		for _, pattern := range req.Include {
			args = append(args, "--type-add", "porthole:"+strings.TrimPrefix(pattern, "**/"))
		}
		args = append(args, "--type", "porthole")
	case len(req.Include) != 0:
		for _, pattern := range req.Include {
			args = append(args, "-g", scopedGlob(folder, pattern))
		}
		checkPaths = req.UseGitignore
	case req.Subdir != "":
		args = append(args, "-g", folder+"**")
		checkPaths = req.UseGitignore
	}
	for _, pattern := range req.Exclude {
		args = append(args, "-g", "!"+scopedGlob(folder, pattern))
	}
	return req.searchScope.appendArgs(args), checkPaths, nil
}
