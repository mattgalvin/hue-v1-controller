package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mattgalvin/hue-v1-controller/internal/hue"
)

const key = "secret-key"

// newApp returns the app in front of a fake bridge that records the last call.
func newApp(t *testing.T, reply string) (http.Handler, *string) {
	t.Helper()
	last := new(string)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		*last = r.Method + " " + strings.TrimPrefix(r.URL.Path, "/api/"+key) + " " + string(body)
		io.WriteString(w, reply)
	}))
	t.Cleanup(srv.Close)
	return New(hue.New(strings.TrimPrefix(srv.URL, "http://"), key)), last
}

func call(app http.Handler, method, target, body string, header ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	r.Host = "localhost:8080"
	for i := 0; i+1 < len(header); i += 2 {
		if header[i] == "Host" {
			r.Host = header[i+1]
		} else {
			r.Header.Set(header[i], header[i+1])
		}
	}
	w := httptest.NewRecorder()
	app.ServeHTTP(w, r)
	return w
}

func TestForwarding(t *testing.T) {
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/lights", ""},
		{"PUT", "/lights/1", `{"name":"Desk"}`},
		{"PUT", "/lights/1/state", `{"on":true}`},
		{"DELETE", "/lights/1", ""},
		{"POST", "/groups", `{"name":"Den","lights":["1"]}`},
		{"PUT", "/groups/2", `{"name":"Den"}`},
		{"PUT", "/groups/0/action", `{"scene":"ab-C_1"}`},
		{"DELETE", "/groups/2", ""},
		{"POST", "/scenes", `{"name":"Dusk"}`},
		{"PUT", "/scenes/ab-C_1", `{"storelightstate":true}`},
		{"DELETE", "/scenes/ab-C_1", ""},
	} {
		app, last := newApp(t, `[{"success":{}}]`)
		w := call(app, tc.method, "/api"+tc.path, tc.body)
		if want := tc.method + " " + tc.path + " " + tc.body; w.Code != 200 || *last != want {
			t.Errorf("status %d, bridge got %q, want %q", w.Code, *last, want)
		}
	}
}

func TestRefusedRequestsNeverReachBridge(t *testing.T) {
	for name, tc := range map[string]struct {
		method, path, body string
		header             []string
		status             int
	}{
		"bad id":        {"DELETE", "/api/lights/..%2Fconfig", "", nil, 400},
		"not an object": {"PUT", "/api/lights/1/state", "[1]", nil, 400},
		"unknown route": {"DELETE", "/api/config/whitelist/x", "", nil, 405},
		"cross origin":  {"PUT", "/api/lights/1/state", `{"on":true}`, []string{"Origin", "http://evil.example"}, 403},
		"foreign host":  {"GET", "/api/state", "", []string{"Host", "evil.example:8080"}, 403},
	} {
		t.Run(name, func(t *testing.T) {
			app, last := newApp(t, `[]`)
			if w := call(app, tc.method, tc.path, tc.body, tc.header...); w.Code != tc.status {
				t.Errorf("status %d, want %d", w.Code, tc.status)
			}
			if *last != "" {
				t.Errorf("bridge got %q", *last)
			}
		})
	}
}

func TestStateHidesKeys(t *testing.T) {
	app, _ := newApp(t, `{
		"config":{"name":"Hue","whitelist":{"secret-key":{"name":"app"}}},
		"scenes":{"a":{"name":"Relax","owner":"secret-key"}},
		"schedules":{"1":{"command":{"address":"/api/secret-key/groups/0/action"}}}}`)
	w := call(app, "GET", "/api/state", "")
	body := w.Body.String()
	if w.Code != 200 || !strings.Contains(body, "Relax") || !strings.Contains(body, "/groups/0/action") {
		t.Fatalf("status %d: %s", w.Code, body)
	}
	if strings.Contains(body, key) {
		t.Errorf("response contains an API key: %s", body)
	}
}

func TestBridgeErrorIsReported(t *testing.T) {
	app, _ := newApp(t, `[{"error":{"type":3,"address":"/lights/9","description":"resource not available"}}]`)
	w := call(app, "DELETE", "/api/lights/9", "")
	if w.Code != 422 || !strings.Contains(w.Body.String(), "resource not available") {
		t.Errorf("status %d: %s", w.Code, w.Body)
	}
}

func TestServesPage(t *testing.T) {
	app, _ := newApp(t, `{}`)
	for _, path := range []string{"/", "/app.js", "/style.css"} {
		if w := call(app, "GET", path, ""); w.Code != 200 {
			t.Errorf("%s: status %d", path, w.Code)
		}
	}
}
