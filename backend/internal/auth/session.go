package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"errors"
	"log/slog"
	"sync"
	"time"
)

var (
	errInvalidPassword = errors.New("invalid password")
	errInvalidSession  = errors.New("invalid session")
)

type activeRequest struct {
	digest [sha256.Size]byte
	cancel context.CancelFunc
}

type sessions struct {
	db *sql.DB

	// Hold this lock across lookup and registration, never while serving a request.
	mu     sync.Mutex
	active map[context.Context]activeRequest
}

func newSessions(db *sql.DB) *sessions {
	return &sessions{db: db, active: make(map[context.Context]activeRequest)}
}

func sessionDigest(token string) [sha256.Size]byte {
	return sha256.Sum256([]byte(token))
}

func (s *sessions) create(ctx context.Context, password string, lifetime time.Duration) (string, error) {
	record, err := readPassword(ctx, s.db)
	if err != nil {
		return "", err
	}
	if !record.matches(password) {
		return "", errInvalidPassword
	}

	token := rand.Text()
	digest := sessionDigest(token)
	if _, err := s.db.ExecContext(ctx, "DELETE FROM sessions WHERE expires_at <= ?", time.Now().UnixMilli()); err != nil {
		return "", err
	}

	// Check the exact record again in the INSERT, without holding a transaction during Argon2id.
	result, err := s.db.ExecContext(ctx, `
		INSERT INTO sessions (digest, expires_at)
		SELECT ?, ? FROM instance_password
		WHERE id = 1 AND params = ? AND salt = ? AND hash = ?`,
		digest[:], time.Now().Add(lifetime).UnixMilli(), passwordParams, record.salt, record.hash)
	if err != nil {
		return "", err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return "", err
	}
	if n == 0 {
		return "", errInvalidPassword
	}
	return token, nil
}

func (s *sessions) lookup(ctx context.Context, digest [sha256.Size]byte) (time.Time, error) {
	var expiresAt int64
	err := s.db.QueryRowContext(ctx, "SELECT expires_at FROM sessions WHERE digest = ?", digest[:]).Scan(&expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, errInvalidSession
	}
	if err != nil {
		return time.Time{}, err
	}
	expires := time.UnixMilli(expiresAt)
	if !time.Now().Before(expires) {
		return time.Time{}, errInvalidSession
	}
	return expires, nil
}

func (s *sessions) check(ctx context.Context, token string) error {
	_, err := s.lookup(ctx, sessionDigest(token))
	return err
}

func (s *sessions) begin(ctx context.Context, token string) (context.Context, error) {
	digest := sessionDigest(token)
	s.mu.Lock()
	defer s.mu.Unlock()
	expires, err := s.lookup(ctx, digest)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithDeadline(ctx, expires)
	s.active[ctx] = activeRequest{digest: digest, cancel: cancel}
	return ctx, nil
}

func (s *sessions) end(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active[ctx].cancel()
	delete(s.active, ctx)
}

func (s *sessions) revoke(token string) error {
	digest := sessionDigest(token)
	s.mu.Lock()
	defer s.mu.Unlock()
	// Finish revocation even if the client disconnects before receiving the response.
	result, err := s.db.Exec("DELETE FROM sessions WHERE digest = ?", digest[:])
	if err != nil {
		return err
	}
	for _, req := range s.active {
		if req.digest == digest {
			req.cancel()
		}
	}
	if removed, _ := result.RowsAffected(); removed != 0 {
		slog.Info("Logout successful")
	}
	return nil
}
