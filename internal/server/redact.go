package server

import (
	"regexp"
	"strings"
)

var apiPath = regexp.MustCompile(`/api/[^/]+`)

// redactState removes API keys from the full bridge state before it goes to
// the browser. The bridge includes them in the list of registered apps, as the
// owner of each scene, rule and resource link, and in the addresses schedules
// call. Some apps also use their key as their name.
func redactState(state map[string]any) map[string]any {
	var pairs []string
	if config, ok := state["config"].(map[string]any); ok {
		whitelist, _ := config["whitelist"].(map[string]any)
		for key := range whitelist {
			if key != "" {
				pairs = append(pairs, key, "(hidden key)")
			}
		}
		delete(config, "whitelist")
	}
	return redactValue(state, strings.NewReplacer(pairs...)).(map[string]any)
}

// redact does the same for other responses, which do not list the keys.
func redact(v any) any { return redactValue(v, strings.NewReplacer()) }

func redactValue(v any, keys *strings.Replacer) any {
	switch v := v.(type) {
	case map[string]any:
		delete(v, "owner")
		for k, item := range v {
			v[k] = redactValue(item, keys)
		}
	case []any:
		for i, item := range v {
			v[i] = redactValue(item, keys)
		}
	case string:
		return keys.Replace(apiPath.ReplaceAllString(v, "/api/hidden"))
	}
	return v
}
