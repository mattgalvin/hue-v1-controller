// Package server serves the web page and passes its requests to the bridge.
package server

import (
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"regexp"
	"strings"

	"github.com/mattgalvin/hue-v1-controller/internal/hue"
)

//go:embed web
var webFiles embed.FS

const maxBody = 64 << 10

var validID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

// New returns the handler for the whole application.
func New(bridge *hue.Client) http.Handler {
	mux := http.NewServeMux()

	web, err := fs.Sub(webFiles, "web")
	if err != nil {
		panic(err) // the embedded folder is fixed at build time
	}
	mux.Handle("GET /", http.FileServerFS(web))

	mux.HandleFunc("GET /api/state", func(w http.ResponseWriter, r *http.Request) {
		data, err := bridge.State(r.Context())
		if err != nil {
			writeError(w, err)
			return
		}
		var state map[string]any
		if err := json.Unmarshal(data, &state); err != nil {
			writeError(w, errors.New("the bridge sent an unexpected response"))
			return
		}
		writeJSON(w, http.StatusOK, redact(state))
	})

	// Only the calls the page needs are passed on. {id} is checked by forward.
	for _, route := range []struct{ method, collection, rest string }{
		{"POST", "/lights", ""}, // search for new lights
		{"PUT", "/lights", "/{id}"},
		{"PUT", "/lights", "/{id}/state"},
		{"DELETE", "/lights", "/{id}"},
		{"POST", "/groups", ""},
		{"PUT", "/groups", "/{id}"},
		{"PUT", "/groups", "/{id}/action"},
		{"DELETE", "/groups", "/{id}"},
		{"POST", "/scenes", ""},
		{"PUT", "/scenes", "/{id}"},
		{"DELETE", "/scenes", "/{id}"},
	} {
		mux.HandleFunc(route.method+" /api"+route.collection+route.rest, forward(bridge, route.collection+route.rest))
	}

	// There is no login, so refuse requests that other web sites cause the
	// browser to send: by Origin, and by Host against DNS rebinding.
	return localOnly(http.NewCrossOriginProtection().Handler(mux))
}

func forward(bridge *hue.Client, pattern string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		path := pattern
		if id := r.PathValue("id"); id != "" {
			if !validID.MatchString(id) {
				writeJSON(w, http.StatusBadRequest, errorBody("invalid id"))
				return
			}
			path = strings.Replace(pattern, "{id}", id, 1)
		}

		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
		if err != nil {
			writeJSON(w, http.StatusRequestEntityTooLarge, errorBody("request is too large"))
			return
		}
		if len(body) > 0 {
			var obj map[string]any
			if json.Unmarshal(body, &obj) != nil {
				writeJSON(w, http.StatusBadRequest, errorBody("expected a JSON object"))
				return
			}
		}

		if _, err := bridge.Do(r.Context(), r.Method, path, body); err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

func localOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		switch host {
		case "localhost", "127.0.0.1", "::1", "[::1]":
		default:
			http.Error(w, "this page is only available on localhost", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func errorBody(msg string) map[string]string { return map[string]string{"error": msg} }

// writeError uses 422 when the bridge refused the request and 502 when the
// bridge could not be used at all.
func writeError(w http.ResponseWriter, err error) {
	status := http.StatusBadGateway
	if _, ok := errors.AsType[*hue.APIError](err); ok {
		status = http.StatusUnprocessableEntity
	}
	writeJSON(w, status, errorBody(err.Error()))
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("writing response: %v", err)
	}
}
