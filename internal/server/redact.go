package server

import "regexp"

var apiPath = regexp.MustCompile(`/api/[^/]+`)

// redact removes API keys from the bridge state before it goes to the browser.
// The bridge includes them in the list of registered apps, as the owner of
// each scene, rule and resource link, and in the addresses schedules call.
func redact(state map[string]any) map[string]any {
	if config, ok := state["config"].(map[string]any); ok {
		delete(config, "whitelist")
	}
	return redactValue(state).(map[string]any)
}

func redactValue(v any) any {
	switch v := v.(type) {
	case map[string]any:
		delete(v, "owner")
		for k, item := range v {
			v[k] = redactValue(item)
		}
	case []any:
		for i, item := range v {
			v[i] = redactValue(item)
		}
	case string:
		return apiPath.ReplaceAllString(v, "/api/hidden")
	}
	return v
}
