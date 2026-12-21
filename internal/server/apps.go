package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/mattgalvin/hue-v1-controller/internal/hue"
)

// app is a registered API key as the page sees it: without the key.
type app struct {
	ID       string `json:"id"`
	Name     any    `json:"name"`
	Created  any    `json:"created"`
	LastUsed any    `json:"lastUsed"`
	Current  bool   `json:"current"`
}

// appID stands in for a key, so that the page can name one without knowing it.
func appID(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:8])
}

// apps lists the registered keys. Call it before redact removes them.
func apps(state map[string]any, bridge *hue.Client) []app {
	config, _ := state["config"].(map[string]any)
	whitelist, _ := config["whitelist"].(map[string]any)
	list := make([]app, 0, len(whitelist))
	for key, v := range whitelist {
		entry, _ := v.(map[string]any)
		list = append(list, app{
			ID: appID(key), Name: entry["name"], Created: entry["create date"],
			LastUsed: entry["last use date"], Current: bridge.IsOwnKey(key),
		})
	}
	slices.SortFunc(list, func(a, b app) int { return strings.Compare(a.ID, b.ID) })
	return list
}

func deleteApp(bridge *hue.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := bridge.Do(r.Context(), http.MethodGet, "/config", nil)
		if err != nil {
			writeError(w, err)
			return
		}
		var config struct {
			Whitelist map[string]json.RawMessage `json:"whitelist"`
		}
		if err := json.Unmarshal(data, &config); err != nil {
			writeError(w, errors.New("the bridge sent an unexpected response"))
			return
		}
		for key := range config.Whitelist {
			if appID(key) != r.PathValue("id") {
				continue
			}
			if bridge.IsOwnKey(key) {
				writeJSON(w, http.StatusBadRequest, errorBody("this controller uses that key, so it cannot be removed here"))
				return
			}
			if _, err := bridge.Do(r.Context(), http.MethodDelete, "/config/whitelist/"+url.PathEscape(key), nil); err != nil {
				// The bridge names the key in its error, so do not pass that on.
				if _, refused := errors.AsType[*hue.APIError](err); refused {
					err = &hue.APIError{Errors: []hue.ErrorItem{{Description: "the bridge refused to remove this app"}}}
				}
				writeError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		writeJSON(w, http.StatusNotFound, errorBody("that app is no longer registered"))
	}
}

// registerApp creates a key for another app and returns it. This is the only
// time the page is given a key.
func registerApp(bridge *hue.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, obj, ok := readObject(w, r)
		if !ok {
			return
		}
		name, _ := obj["devicetype"].(string)
		if name == "" || len(name) > 40 {
			writeJSON(w, http.StatusBadRequest, errorBody("the app name must have 1 to 40 characters"))
			return
		}
		key, err := bridge.Register(r.Context(), name)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"key": key})
	}
}
