package git

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
	"github.com/Fallen-Breath/porthole/backend/internal/logging"
	"github.com/Fallen-Breath/porthole/backend/internal/response"
)

func Register(mux *http.ServeMux, db *sql.DB, dataDir, binary string, trustChanged ...func()) error {
	s, err := newService(db, dataDir)
	if err != nil {
		return err
	}
	cleanDiffInputs(s.diffDir)
	s.binary = binary
	s.trustChanged = trustChanged
	mux.HandleFunc("POST /api/git/discover", s.discover)
	mux.HandleFunc("POST /api/git/access", s.checkTrust)
	mux.HandleFunc("POST /api/git/trust", s.changeTrust)
	mux.HandleFunc("GET /api/git/status", s.status)
	mux.HandleFunc("GET /api/git/diff", s.diff)
	mux.HandleFunc("GET /api/git/index", s.index)
	mux.HandleFunc("GET /api/git/blob", s.blob)
	mux.HandleFunc("POST /api/git/safe-directory", s.addSafeDirectory)
	return nil
}

func readRequest(w http.ResponseWriter, r *http.Request, req any) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return false
	}
	if err := json.UnmarshalRead(r.Body, req, json.RejectUnknownMembers(true)); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return false
	}
	return true
}

type discoverRequest struct {
	Root     string   `json:"root"`
	Folders  []string `json:"folders"`
	Worktree string   `json:"worktree"`
}

func (s *service) discover(w http.ResponseWriter, r *http.Request) {
	var req discoverRequest
	if !readRequest(w, r, &req) {
		return
	}
	if !absolute(req.Root) || len(req.Folders) == 0 || (req.Worktree != "" && !absolute(req.Worktree)) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	for _, folder := range req.Folders {
		if folder != "" && (folder == "." || !fs.ValidPath(folder)) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
	}
	result, err := discover(r.Context(), req.Root, req.Folders, req.Worktree, s.directories())
	if err != nil {
		if !errors.Is(err, errMetadata) {
			logGitError(r, "Git repository discovery", req.Root, err)
		}
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	response.WriteJSON(w, r, http.StatusOK, result)
}

type accessRequest struct {
	Paths []string `json:"paths"`
}

type accessResponse struct {
	Directories  directories  `json:"directories"`
	Repositories []repository `json:"repositories"`
}

func (s *service) checkTrust(w http.ResponseWriter, r *http.Request) {
	var req accessRequest
	if !readRequest(w, r, &req) {
		return
	}
	status := accessResponse{Directories: s.directories()}
	for _, path := range req.Paths {
		if r.Context().Err() != nil {
			return
		}
		if !absolute(path) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		status.Repositories = append(status.Repositories, inspect(path, status.Directories))
	}
	response.WriteJSON(w, r, http.StatusOK, status)
}

type trustStatus struct {
	Directories directories `json:"directories"`
	Repository  *repository `json:"repository,omitzero"`
}

func (s *service) writeTrustStatus(w http.ResponseWriter, r *http.Request, path string) {
	status := trustStatus{Directories: s.directories()}
	if path != "" {
		repo := inspect(path, status.Directories)
		status.Repository = &repo
	}
	response.WriteJSON(w, r, http.StatusOK, status)
}

func (s *service) changeTrust(w http.ResponseWriter, r *http.Request) {
	var req trustRequest
	if !readRequest(w, r, &req) {
		return
	}
	if !req.valid() {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	var preview []trustPath
	var err error
	if req.Action == "remove" {
		err = s.revoke(r.Context(), req.Path)
	} else {
		preview, err = s.grant(r.Context(), req)
	}
	switch {
	case errors.Is(err, errChanged):
		response.WriteJSON(w, r, http.StatusConflict, preview)
	case errors.Is(err, errMetadata):
		w.WriteHeader(http.StatusUnprocessableEntity)
	case err != nil:
		if r.Context().Err() == nil {
			slog.Error("Failed to update Git trust rule", "action", req.Action, "path", req.Path, "error", err)
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	case req.Action == "preview":
		response.WriteJSON(w, r, http.StatusOK, preview)
	case req.Action == "addRepository":
		s.writeTrustStatus(w, r, req.Path)
	default:
		s.writeTrustStatus(w, r, "")
	}
}

type statusBatch struct {
	Head      *head    `json:"head,omitzero"`
	Changes   []change `json:"changes,omitzero"`
	End       string   `json:"end,omitzero"`
	ElapsedMS int64    `json:"elapsedMs,omitzero"`
}

func (s *service) status(w http.ResponseWriter, r *http.Request) {
	params, err := url.ParseQuery(r.URL.RawQuery)
	path, root := params.Get("path"), params.Get("root")
	if err != nil || len(params["path"]) != 1 || len(params["root"]) != 1 || !absolute(path) || !absolute(root) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	var stream *response.JSONStream
	var incomplete bool
	start := time.Now()
	err = s.run(r.Context(), path, root, readTimeout, func(q *query) error {
		info, err := q.readHead()
		if err != nil {
			return err
		}
		stream = response.NewJSONStream(w, r)
		// Interrupt a blocked batch on revocation or timeout. Between batches
		// the connection can still deliver the reason the query ended.
		send := func(batch statusBatch) error {
			if err := q.ctx.Err(); err != nil {
				return err
			}
			defer response.InterruptWritesOnCancel(w, q.ctx)()
			return stream.Send(batch)
		}
		if err := send(statusBatch{Head: &info}); err != nil {
			return err
		}
		incomplete, err = q.readStatus(info.Commit, func(changes []change) error {
			logging.Trace("Git status batch", "changes", len(changes))
			return send(statusBatch{Changes: changes})
		})
		return err
	}, s.slots)
	if stream != nil {
		if err != nil {
			logGitError(r, "Git status query", root, err)
		}
		end := "complete"
		switch {
		case errors.Is(err, errUntrusted):
			end = "untrusted"
		case errors.Is(err, errChanged):
			end = "changed"
		case errors.Is(err, context.DeadlineExceeded):
			end = "timeout"
		case err != nil:
			end = "readFailed"
		case incomplete:
			end = "incomplete"
		}
		elapsed := time.Since(start)
		slog.Debug("Git status query ended", "root", root, "end", end, "duration", elapsed)
		// The query has already released its slot and cancellation handler.
		http.NewResponseController(w).SetWriteDeadline(time.Now().Add(15 * time.Second))
		if err := stream.Send(statusBatch{End: end, ElapsedMS: elapsed.Milliseconds()}); err != nil {
			panic(http.ErrAbortHandler)
		}
		stream.Close()
		return
	}
	writeReadError(w, r, "Git status query", root, err)
}

func validFileQuery(params url.Values) bool {
	file := params.Get("file")
	return len(params["path"]) == 1 && absolute(params.Get("path")) &&
		len(params["root"]) == 1 && absolute(params.Get("root")) &&
		len(params["file"]) == 1 && fs.ValidPath(file) && file != "." && !strings.ContainsRune(file, 0)
}

type diffResponse struct {
	comparison
	ElapsedMS int64 `json:"elapsedMs"`
}

type diffCheckResponse struct {
	Same      bool   `json:"same"`
	OldCommit string `json:"oldCommit,omitzero"`
	Context   string `json:"context,omitzero"`
	ElapsedMS int64  `json:"elapsedMs"`
}

type diffGoneResponse struct {
	ElapsedMS int64 `json:"elapsedMs"`
}

func (s *service) diff(w http.ResponseWriter, r *http.Request) {
	params, err := url.ParseQuery(r.URL.RawQuery)
	path, root := params.Get("path"), params.Get("root")
	file, scope := params.Get("file"), params.Get("scope")
	req := comparisonRequest{
		scope: scope, path: file, contextBase: params.Get("contextBase"),
		knownVersion: params.Get("knownVersion"), checkOnly: params.Has("checkOnly"),
		ignoreWhitespace: params.Has("ignoreWhitespace"), worktreeContext: params.Has("worktreeContext"),
	}
	if err != nil || !validFileQuery(params) ||
		(params.Has("contextBase") && (len(params["contextBase"]) != 1 || !validObjectID(req.contextBase))) ||
		(params.Has("knownVersion") && (len(params["knownVersion"]) != 1 || len(req.knownVersion) != 64 || !validObjectID(req.knownVersion))) ||
		(req.checkOnly && (len(params["checkOnly"]) != 1 || params.Get("checkOnly") != "1" || req.knownVersion == "")) ||
		(req.ignoreWhitespace && (len(params["ignoreWhitespace"]) != 1 || params.Get("ignoreWhitespace") != "1")) ||
		(req.worktreeContext && (len(params["worktreeContext"]) != 1 || params.Get("worktreeContext") != "1" ||
			!req.checkOnly || !req.ignoreWhitespace || (scope != "unstaged" && scope != "all"))) ||
		len(params["scope"]) != 1 || (scope != "staged" && scope != "unstaged" && scope != "all" && scope != "untracked") {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	sent := false
	start := time.Now()
	err = s.run(r.Context(), path, root, readTimeout, func(q *query) error {
		result, err := q.compare(req, s.diffDir)
		if err != nil {
			return err
		}
		if err := q.ctx.Err(); err != nil {
			return err
		}
		defer response.InterruptWritesOnCancel(w, q.ctx)()
		elapsed := time.Since(start).Milliseconds()
		same := req.knownVersion != "" && result.Version == req.knownVersion
		logging.Trace("Git diff checked", "root", root, "file", file, "scope", scope, "same", same, "checkOnly", req.checkOnly)
		if same || req.checkOnly {
			check := diffCheckResponse{Same: same, Context: result.Context, ElapsedMS: elapsed}
			if !req.checkOnly && result.Old.Source == "index" {
				check.OldCommit = result.Old.Commit
			}
			response.WriteJSON(w, r, http.StatusOK, check)
		} else {
			response.WriteJSON(w, r, http.StatusOK, diffResponse{comparison: result, ElapsedMS: elapsed})
		}
		sent = true
		return nil
	}, s.diffSlots, s.slots)
	if errors.Is(err, errGone) {
		// The page keeps polling the original scope even when the change disappears.
		response.WriteJSON(w, r, http.StatusGone, diffGoneResponse{ElapsedMS: time.Since(start).Milliseconds()})
	} else if !sent {
		writeReadError(w, r, "Git diff query", root, err)
	}
}

type indexResponse struct {
	ID        string `json:"id"` // Empty when there is no single staged blob at this path.
	ElapsedMS int64  `json:"elapsedMs"`
}

func (s *service) index(w http.ResponseWriter, r *http.Request) {
	params, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || !validFileQuery(params) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	start := time.Now()
	var id string
	err = s.run(r.Context(), params.Get("path"), params.Get("root"), readTimeout, func(q *query) error {
		var err error
		id, err = q.indexBlob(params.Get("file"))
		return err
	}, s.slots)
	if err != nil {
		writeReadError(w, r, "Git index query", params.Get("root"), err)
		return
	}
	response.WriteJSON(w, r, http.StatusOK, indexResponse{ID: id, ElapsedMS: time.Since(start).Milliseconds()})
}

func (s *service) blob(w http.ResponseWriter, r *http.Request) {
	params, err := url.ParseQuery(r.URL.RawQuery)
	path, root, id := params.Get("path"), params.Get("root"), params.Get("id")
	if err != nil || len(params["path"]) != 1 || len(params["root"]) != 1 || !absolute(path) || !absolute(root) ||
		len(params["id"]) != 1 || !validObjectID(id) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	sent := false
	err = s.run(r.Context(), path, root, readTimeout, func(q *query) error {
		data, err := q.readBlob(id)
		if err != nil {
			return err
		}
		if !sourceText(data) || lineCount(data) > maxSourceLines {
			return errUnsupported
		}
		if err := q.ctx.Err(); err != nil {
			return err
		}
		defer response.InterruptWritesOnCancel(w, q.ctx)()
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		response.WriteBytes(w, r, data)
		sent = true
		return nil
	}, s.diffSlots, s.slots)
	if !sent {
		writeReadError(w, r, "Git blob query", root, err)
	}
}

var errUnsupported = errors.New("cannot preview Git object")

func logGitError(r *http.Request, operation, root string, err error) {
	if r.Context().Err() != nil {
		return
	}
	var networkError *net.OpError
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		slog.Warn(operation+" timed out", "endpoint", r.URL.Path, "root", root)
	case errors.Is(err, errGitMissing), errors.Is(err, errGitVersion):
		slog.Warn("Git unavailable", "endpoint", r.URL.Path, "root", root, "error", err)
	case errors.Is(err, errUntrusted), errors.Is(err, errChanged), errors.Is(err, errBusy),
		errors.Is(err, errOwnership), errors.Is(err, errUnsupported), errors.Is(err, errWildcard),
		files.IsExpectedError(err), errors.As(err, &networkError):
		slog.Debug(operation+" stopped", "endpoint", r.URL.Path, "root", root, "error", err)
	default:
		slog.Error(operation+" failed", "endpoint", r.URL.Path, "root", root, "error", err)
	}
}

func writeReadError(w http.ResponseWriter, r *http.Request, operation, root string, err error) {
	logGitError(r, operation, root, err)
	switch {
	case errors.Is(err, errUnsupported), errors.Is(err, files.ErrTooLarge):
		response.WriteJSON(w, r, http.StatusUnprocessableEntity, "unsupported")
	case errors.Is(err, errUntrusted):
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, errChanged):
		w.WriteHeader(http.StatusConflict)
	case errors.Is(err, errBusy):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "busy")
	case errors.Is(err, context.DeadlineExceeded):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "timeout")
	case errors.Is(err, errGitMissing):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "gitMissing")
	case errors.Is(err, errGitVersion):
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "gitVersion")
	case errors.Is(err, errOwnership):
		response.WriteJSON(w, r, http.StatusForbidden, "ownership")
	default:
		response.WriteJSON(w, r, http.StatusServiceUnavailable, "readFailed")
	}
}

type safeDirectoryRequest struct {
	Path string `json:"path"`
	Root string `json:"root"`
}

func (s *service) addSafeDirectory(w http.ResponseWriter, r *http.Request) {
	var req safeDirectoryRequest
	if !readRequest(w, r, &req) {
		return
	}
	if !absolute(req.Path) || !absolute(req.Root) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	err := s.run(r.Context(), req.Path, req.Root, configTimeout, (*query).addSafeDirectory, s.configSlot)
	if err != nil {
		logGitError(r, "Global Git safe.directory update", req.Root, err)
	}
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, errUntrusted):
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, errChanged):
		w.WriteHeader(http.StatusConflict)
	case errors.Is(err, errWildcard):
		w.WriteHeader(http.StatusUnprocessableEntity)
	case errors.Is(err, context.DeadlineExceeded):
		w.WriteHeader(http.StatusGatewayTimeout)
	default:
		w.WriteHeader(http.StatusServiceUnavailable)
	}
}
