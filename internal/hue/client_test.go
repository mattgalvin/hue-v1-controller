package hue

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const testKey = "test-key"

func bridge(t *testing.T, h http.HandlerFunc) *Client {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return New(strings.TrimPrefix(srv.URL, "http://"), testKey)
}

func TestState(t *testing.T) {
	c := bridge(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/api/test-key" {
			t.Errorf("got %s %s", r.Method, r.URL.Path)
		}
		io.WriteString(w, `{"lights":{}}`)
	})
	got, err := c.State(context.Background())
	if err != nil || string(got) != `{"lights":{}}` {
		t.Fatalf("got %s, %v", got, err)
	}
}

func TestDoSendsBody(t *testing.T) {
	c := bridge(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.Method != "PUT" || r.URL.Path != "/api/test-key/lights/1/state" || string(body) != `{"on":true}` {
			t.Errorf("got %s %s %s", r.Method, r.URL.Path, body)
		}
		if r.ContentLength != 11 {
			t.Errorf("Content-Length = %d", r.ContentLength)
		}
		io.WriteString(w, `[{"success":{"/lights/1/state/on":true}}]`)
	})
	if _, err := c.Do(context.Background(), "PUT", "/lights/1/state", []byte(`{"on":true}`)); err != nil {
		t.Fatal(err)
	}
}

func TestDoReportsBridgeErrors(t *testing.T) {
	c := bridge(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"success":{"/x":1}},{"error":{"type":201,"address":"/lights/1/state/bri","description":"device is off"}}]`)
	})
	_, err := c.Do(context.Background(), "PUT", "/lights/1/state", []byte(`{}`))
	var apiErr *APIError
	if !errors.As(err, &apiErr) || len(apiErr.Errors) != 1 || apiErr.Errors[0].Type != 201 {
		t.Fatalf("got %v", err)
	}
}

func TestDoRejectsBadResponses(t *testing.T) {
	for name, h := range map[string]http.HandlerFunc{
		"status":   func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) },
		"not json": func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "<html>") },
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := bridge(t, h).State(context.Background()); err == nil {
				t.Error("expected an error")
			}
		})
	}
}

func TestConnectionErrorHidesKey(t *testing.T) {
	srv := httptest.NewServer(nil)
	host := strings.TrimPrefix(srv.URL, "http://")
	srv.Close()
	_, err := New(host, testKey).State(context.Background())
	if err == nil {
		t.Fatal("expected an error")
	}
	if strings.Contains(err.Error(), testKey) {
		t.Errorf("error leaks the API key: %v", err)
	}
}

func TestRegister(t *testing.T) {
	c := bridge(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.Method != "POST" || r.URL.Path != "/api" || string(body) != `{"devicetype":"app#phone"}` {
			t.Errorf("got %s %s %s", r.Method, r.URL.Path, body)
		}
		io.WriteString(w, `[{"success":{"username":"new-key"}}]`)
	})
	if got, err := c.Register(context.Background(), "app#phone"); err != nil || got != "new-key" {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestRegisterNeedsLinkButton(t *testing.T) {
	c := bridge(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"error":{"type":101,"address":"","description":"link button not pressed"}}]`)
	})
	if _, err := c.Register(context.Background(), "app"); err == nil {
		t.Fatal("expected an error")
	}
}
