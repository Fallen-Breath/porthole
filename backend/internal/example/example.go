package example

import (
	"encoding/json"
	"log/slog"
	"net/http"
)

func RegisterHelloWorld(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/example", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		err := json.NewEncoder(w).Encode(map[string]string{
			"message": "Hello from Porthole!",
		})
		if err != nil {
			slog.Error("Failed to send the example response", "error", err)
		}
	})
}
