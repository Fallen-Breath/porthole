package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"

	"golang.org/x/crypto/argon2"
)

const (
	argonMemory = 19 * 1024 // KiB
	argonTime   = 2
	argonLanes  = 1
	saltSize    = 16
	hashSize    = 32
)

var passwordParams = fmt.Sprintf("argon2id$v=%d$m=%d,t=%d,p=%d", argon2.Version, argonMemory, argonTime, argonLanes)

type passwordRecord struct {
	salt []byte
	hash []byte
}

func hashPassword(password string, salt []byte) []byte {
	return argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonLanes, hashSize)
}

func (p passwordRecord) matches(password string) bool {
	return subtle.ConstantTimeCompare(hashPassword(password, p.salt), p.hash) == 1
}

func readPassword(ctx context.Context, db *sql.DB) (passwordRecord, error) {
	var p passwordRecord
	var params string
	err := db.QueryRowContext(ctx, "SELECT params, salt, hash FROM instance_password WHERE id = 1").Scan(&params, &p.salt, &p.hash)
	if err != nil {
		return passwordRecord{}, err
	}
	if params != passwordParams || len(p.salt) != saltSize || len(p.hash) != hashSize {
		return passwordRecord{}, errors.New("invalid or unsupported password record")
	}
	return p, nil
}

func ConfigurePassword(db *sql.DB, password string) (generated string, err error) {
	if password != "" {
		if err := validateLoginPassword(password); err != nil {
			return "", err
		}
	}
	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS instance_password (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			params TEXT NOT NULL,
			salt BLOB NOT NULL,
			hash BLOB NOT NULL
		);
		CREATE TABLE IF NOT EXISTS sessions (
			digest BLOB PRIMARY KEY NOT NULL,
			expires_at INTEGER NOT NULL
		)`)
	if err != nil {
		return "", err
	}

	current, err := readPassword(context.Background(), db)
	if err == nil {
		if password == "" || current.matches(password) {
			return "", nil
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}

	if password == "" {
		generated = rand.Text()
		password = generated
	}
	salt := make([]byte, saltSize)
	rand.Read(salt)
	hash := hashPassword(password, salt)

	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT OR REPLACE INTO instance_password (id, params, salt, hash) VALUES (1, ?, ?, ?)",
		passwordParams, salt, hash); err != nil {
		return "", err
	}
	if _, err := tx.Exec("DELETE FROM sessions"); err != nil {
		return "", err
	}
	if err := tx.Commit(); err != nil {
		return "", err
	}
	return generated, nil
}
