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
		state["apps"] = apps(state, bridge)
		writeJSON(w, http.StatusOK, redactState(state))
	})
	for _, path := range []string{
		"/lights/new", "/sensors/new", "/scenes/{id}", "/capabilities", "/info/timezones",
	} {
		mux.HandleFunc("GET /api"+path, read(bridge, path))
	}

	// Only the calls the page needs are passed on. check may refuse or change
	// the body.
	for _, route := range []struct {
		method, path string
		check        checkFunc
	}{
		{"POST", "/lights", nil}, // search for new lights
		{"PUT", "/lights/{id}", nil},
		{"PUT", "/lights/{id}/state", nil},
		{"DELETE", "/lights/{id}", nil},
		{"POST", "/groups", nil},
		{"PUT", "/groups/{id}", nil},
		{"PUT", "/groups/{id}/action", nil},
		{"DELETE", "/groups/{id}", nil},
		{"POST", "/scenes", nil},
		{"PUT", "/scenes/{id}", nil},
		{"PUT", "/scenes/{id}/lightstates/{light}", nil},
		{"DELETE", "/scenes/{id}", nil},
		{"POST", "/sensors", nil}, // create, or search when there is no body
		{"PUT", "/sensors/{id}", nil},
		{"PUT", "/sensors/{id}/config", nil},
		{"PUT", "/sensors/{id}/state", nil},
		{"DELETE", "/sensors/{id}", nil},
		{"POST", "/schedules", checkSchedule(bridge)},
		{"PUT", "/schedules/{id}", checkSchedule(bridge)},
		{"DELETE", "/schedules/{id}", nil},
		{"POST", "/rules", checkRule},
		{"PUT", "/rules/{id}", checkRule},
		{"DELETE", "/rules/{id}", nil},
		{"POST", "/resourcelinks", nil},
		{"PUT", "/resourcelinks/{id}", nil},
		{"DELETE", "/resourcelinks/{id}", nil},
		{"PUT", "/config", checkConfig},
	} {
		mux.HandleFunc(route.method+" /api"+route.path, forward(bridge, route.path, route.check))
	}

	mux.HandleFunc("POST /api/apps", registerApp(bridge))
	mux.HandleFunc("DELETE /api/apps/{id}", deleteApp(bridge))

	// There is no login, so refuse requests that other web sites cause the
	// browser to send: by Origin, and by Host against DNS rebinding.
	return localOnly(http.NewCrossOriginProtection().Handler(mux))
}

// bridgePath fills in the {id} and {light} parts of a route.
func bridgePath(r *http.Request, pattern string) (string, bool) {
	for _, name := range []string{"id", "light"} {
		placeholder := "{" + name + "}"
		if !strings.Contains(pattern, placeholder) {
			continue
		}
		value := r.PathValue(name)
		if !validID.MatchString(value) {
			return "", false
		}
		pattern = strings.Replace(pattern, placeholder, value, 1)
	}
	return pattern, true
}

func read(bridge *hue.Client, pattern string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		path, ok := bridgePath(r, pattern)
		if !ok {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid id"))
			return
		}
		data, err := bridge.Do(r.Context(), http.MethodGet, path, nil)
		if err != nil {
			writeError(w, err)
			return
		}
		var v any
		if err := json.Unmarshal(data, &v); err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, redact(v))
	}
}

func forward(bridge *hue.Client, pattern string, check checkFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		path, ok := bridgePath(r, pattern)
		if !ok {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid id"))
			return
		}
		body, obj, ok := readObject(w, r)
		if !ok {
			return
		}
		if check != nil {
			err := check(obj)
			if err == nil {
				body, err = json.Marshal(obj)
			}
			if err != nil {
				writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))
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

// readObject reads a request body that is empty or a JSON object. If it is
// neither, readObject answers the request and returns false.
func readObject(w http.ResponseWriter, r *http.Request) ([]byte, map[string]any, bool) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		writeJSON(w, http.StatusRequestEntityTooLarge, errorBody("request is too large"))
		return nil, nil, false
	}
	var obj map[string]any
	if len(body) > 0 && (json.Unmarshal(body, &obj) != nil || obj == nil) {
		writeJSON(w, http.StatusBadRequest, errorBody("expected a JSON object"))
		return nil, nil, false
	}
	return body, obj, true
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
