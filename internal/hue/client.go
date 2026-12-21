// Package hue is a small client for the Philips Hue v1 bridge API.
package hue

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const maxResponse = 4 << 20

// Client talks to one bridge. The original bridge copes badly with parallel
// requests, so the client sends them one at a time.
type Client struct {
	base string
	http *http.Client
	mu   sync.Mutex
}

// New returns a client for the bridge at host (an IP or host:port).
func New(host, key string) *Client {
	return &Client{
		base: "http://" + host + "/api/" + url.PathEscape(key),
		http: &http.Client{Timeout: 10 * time.Second},
	}
}

// APIError is one or more errors reported by the bridge itself. The bridge
// sends these with HTTP status 200.
type APIError struct {
	Errors []ErrorItem
}

type ErrorItem struct {
	Type        int    `json:"type"`
	Address     string `json:"address"`
	Description string `json:"description"`
}

func (e *APIError) Error() string {
	msgs := make([]string, len(e.Errors))
	for i, it := range e.Errors {
		msgs[i] = fmt.Sprintf("%s (error %d)", it.Description, it.Type)
	}
	return strings.Join(msgs, "; ")
}

// State returns everything the bridge knows: lights, groups, scenes and so on.
func (c *Client) State(ctx context.Context) (json.RawMessage, error) {
	return c.Do(ctx, http.MethodGet, "", nil)
}

// Do sends a request to path (such as "/lights/1/state") and returns the
// response. If the bridge reports any error, Do returns an *APIError. Other
// parts of the same request may still have been applied.
func (c *Client) Do(ctx context.Context, method, path string, body []byte) (json.RawMessage, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	req, err := http.NewRequestWithContext(ctx, method, c.base+path, bytes.NewReader(body))
	if err != nil {
		return nil, errors.New("invalid bridge address or request path")
	}
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		// url.Error includes the URL, and so the API key. Keep only the cause.
		if ue, ok := errors.AsType[*url.Error](err); ok {
			err = ue.Err
		}
		return nil, fmt.Errorf("cannot reach the bridge: %w", err)
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponse))
	if err != nil {
		return nil, fmt.Errorf("reading the bridge response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the bridge answered with HTTP status %d", resp.StatusCode)
	}
	if !json.Valid(data) {
		return nil, errors.New("the bridge sent a response that is not valid JSON")
	}

	var items []struct {
		Error *ErrorItem `json:"error"`
	}
	if json.Unmarshal(data, &items) == nil {
		var apiErr APIError
		for _, it := range items {
			if it.Error != nil {
				apiErr.Errors = append(apiErr.Errors, *it.Error)
			}
		}
		if len(apiErr.Errors) > 0 {
			return nil, &apiErr
		}
	}
	return data, nil
}
