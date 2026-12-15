package files

import (
	"encoding/json/v2"
	"net/http"
	"net/url"
)

type directoryFailure struct {
	Error string `json:"error"`
}

func ListDirectory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["root"]) != 1 || len(query["path"]) > 1 {
		w.WriteHeader(http.StatusBadRequest)
		json.MarshalWrite(w, directoryFailure{Error: "invalidPath"})
		return
	}

	listing, err := readDirectory(r.Context(), directoryRequest{
		root: query.Get("root"),
		path: query.Get("path"),
	})
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		code := fileError(err)
		switch code {
		case "invalidPath":
			w.WriteHeader(http.StatusBadRequest)
		case "permissionDenied":
			w.WriteHeader(http.StatusForbidden)
		case "notFound":
			w.WriteHeader(http.StatusNotFound)
		case "notDirectory", "cycle", "tooManyLinks":
			w.WriteHeader(http.StatusConflict)
		default:
			w.WriteHeader(http.StatusInternalServerError)
		}
		json.MarshalWrite(w, directoryFailure{Error: code})
		return
	}
	json.MarshalWrite(w, listing)
}
