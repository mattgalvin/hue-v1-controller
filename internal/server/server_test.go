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
		{"PUT", "/scenes/ab-C_1/lightstates/3", `{"on":true,"ct":300}`},
		{"DELETE", "/scenes/ab-C_1", ""},
		{"POST", "/lights", `{"deviceid":["45AF34"]}`},
		{"POST", "/sensors", ""},
		{"POST", "/sensors", `{"name":"Flag","type":"CLIPGenericFlag"}`},
		{"PUT", "/sensors/1", `{"name":"Sun"}`},
		{"PUT", "/sensors/1/config", `{"lat":"010.0000N"}`},
		{"PUT", "/sensors/2/state", `{"flag":true}`},
		{"DELETE", "/sensors/2", ""},
		{"POST", "/schedules", `{"localtime":"W127/T23:00:00"}`},
		{"PUT", "/schedules/1", `{"status":"disabled"}`},
		{"DELETE", "/schedules/1", ""},
		{"POST", "/rules", `{"actions":[{"address":"/groups/0/action","body":{"on":false},"method":"PUT"}]}`},
		{"PUT", "/rules/1", `{"status":"disabled"}`},
		{"DELETE", "/rules/1", ""},
		{"POST", "/resourcelinks", `{"links":["/groups/1"],"name":"Link"}`},
		{"PUT", "/resourcelinks/1", `{"name":"Link"}`},
		{"DELETE", "/resourcelinks/1", ""},
		{"PUT", "/config", `{"name":"Bridge"}`},
		{"PUT", "/config", `{"timezone":"Europe/Paris"}`},
		{"PUT", "/config", `{"linkbutton":true}`},
		{"PUT", "/config", `{"touchlink":true}`},
		{"PUT", "/config", `{"swupdate":{"checkforupdate":true}}`},
		{"PUT", "/config", `{"swupdate":{"updatestate":3}}`},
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
		"bad light id":  {"PUT", "/api/scenes/a/lightstates/%2e%2e", "{}", nil, 400},
		"empty config":  {"PUT", "/api/config", "", nil, 400},
		"network":       {"PUT", "/api/config", `{"name":"x","ipaddress":"192.0.2.1"}`, nil, 400},
		"dhcp":          {"PUT", "/api/config", `{"dhcp":false}`, nil, 400},
		"zigbee":        {"PUT", "/api/config", `{"zigbeechannel":11}`, nil, 400},
		"swupdate":      {"PUT", "/api/config", `{"swupdate":{"url":"http://x"}}`, nil, 400},
		"schedule network": {"POST", "/api/schedules",
			`{"command":{"address":"/api/hidden/config","method":"PUT","body":{"dhcp":false}}}`, nil, 400},
		"schedule path": {"POST", "/api/schedules", `{"command":{"address":"/groups/../config"}}`, nil, 400},
		"rule network":  {"PUT", "/api/rules/1", `{"actions":[{"address":"/config","method":"PUT","body":{}}]}`, nil, 400},
		"app name":      {"POST", "/api/apps", `{}`, nil, 400},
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
	for _, path := range []string{"/", "/style.css", "/lib.js", "/lights.js", "/scenes.js", "/automation.js", "/sensors.js", "/bridge.js", "/app.js"} {
		if w := call(app, "GET", path, ""); w.Code != 200 {
			t.Errorf("%s: status %d", path, w.Code)
		}
	}
}

func TestReads(t *testing.T) {
	for _, path := range []string{"/lights/new", "/sensors/new", "/scenes/ab-C_1", "/capabilities", "/info/timezones"} {
		app, last := newApp(t, `{"name":"x","owner":"secret-key"}`)
		w := call(app, "GET", "/api"+path, "")
		if want := "GET " + path + " "; w.Code != 200 || *last != want {
			t.Errorf("status %d, bridge got %q, want %q", w.Code, *last, want)
		}
		if strings.Contains(w.Body.String(), key) {
			t.Errorf("%s: response contains an API key", path)
		}
	}
}

func TestScheduleCommandGetsKey(t *testing.T) {
	for _, address := range []string{"/groups/1/action", "/api/hidden/groups/1/action"} {
		app, last := newApp(t, `[{"success":{"id":"1"}}]`)
		w := call(app, "POST", "/api/schedules", `{"command":{"address":"`+address+`"}}`)
		if want := `POST /schedules {"command":{"address":"/api/secret-key/groups/1/action"}}`; w.Code != 200 || *last != want {
			t.Errorf("status %d, bridge got %q, want %q", w.Code, *last, want)
		}
	}
}

const whitelist = `{"whitelist":{
	"secret-key":{"name":"this","create date":"2020-01-01T00:00:00","last use date":"2020-01-02T00:00:00"},
	"other-key":{"name":"old phone"},
	"named-key":{"name":"named-key"}}}`

func TestAppsAreListedWithoutKeys(t *testing.T) {
	app, _ := newApp(t, `{"config":`+whitelist+`}`)
	body := call(app, "GET", "/api/state", "").Body.String()
	if !strings.Contains(body, "old phone") || !strings.Contains(body, appID("other-key")) || !strings.Contains(body, `"current":true`) {
		t.Errorf("apps missing: %s", body)
	}
	if strings.Contains(body, key) || strings.Contains(body, "other-key") || strings.Contains(body, "named-key") {
		t.Errorf("response contains an API key: %s", body)
	}
}

func TestDeleteApp(t *testing.T) {
	for id, want := range map[string]struct {
		status int
		last   string
	}{
		appID("other-key"): {200, "DELETE /config/whitelist/other-key "},
		appID(key):         {400, "GET /config "},
		"unknown":          {404, "GET /config "},
	} {
		app, last := newApp(t, whitelist)
		if w := call(app, "DELETE", "/api/apps/"+id, ""); w.Code != want.status || *last != want.last {
			t.Errorf("%s: status %d, last call %q", id, w.Code, *last)
		}
	}
}

func TestRegisterApp(t *testing.T) {
	app, _ := newApp(t, `[{"success":{"username":"brand-new"}}]`)
	w := call(app, "POST", "/api/apps", `{"devicetype":"phone"}`)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "brand-new") {
		t.Errorf("status %d: %s", w.Code, w.Body)
	}
}
