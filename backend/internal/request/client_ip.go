package request

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5/middleware"
)

func WithClientIP(next http.Handler, trustedPrefixes []string, header string) http.Handler {
	// ClientIPFromHeader trusts every peer when given no prefixes.
	if len(trustedPrefixes) == 0 {
		return middleware.ClientIPFromRemoteAddr(next)
	}
	if header == "X-Forwarded-For" {
		return middleware.ClientIPFromXFF(trustedPrefixes...)(next)
	}
	return middleware.ClientIPFromHeader(header, trustedPrefixes...)(next)
}

func ClientIP(ctx context.Context) string {
	return middleware.GetClientIP(ctx)
}
