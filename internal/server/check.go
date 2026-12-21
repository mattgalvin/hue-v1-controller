package server

import (
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/mattgalvin/hue-v1-controller/internal/hue"
)

// checkFunc refuses a request body, or adjusts it before it goes to the bridge.
type checkFunc func(body map[string]any) error

var (
	keyPrefix = regexp.MustCompile(`^/api/[^/]+`)
	validPath = regexp.MustCompile(`^(/[A-Za-z0-9_-]+)+$`)
)

// checkConfig lets through only settings that cannot cut the bridge off from
// the network.
func checkConfig(body map[string]any) error {
	if len(body) == 0 {
		return errors.New("no settings given")
	}
	for name, value := range body {
		switch name {
		case "name", "timezone":
		case "linkbutton", "touchlink":
			if value != true {
				return fmt.Errorf("%s can only be set to true", name)
			}
		case "swupdate":
			update, ok := value.(map[string]any)
			if !ok || len(update) != 1 || (update["checkforupdate"] != true && update["updatestate"] != 3.0) {
				return errors.New("swupdate can only check for an update or install one")
			}
		default:
			return fmt.Errorf("changing %q is not allowed here", name)
		}
	}
	return nil
}

// checkSchedule puts this app's key in the command address. The page never
// sees keys, so it sends the address without one or with a hidden one.
func checkSchedule(bridge *hue.Client) checkFunc {
	return func(body map[string]any) error {
		command, given := body["command"]
		if !given {
			return nil
		}
		obj, ok := command.(map[string]any)
		if !ok {
			return errors.New("command must be an object")
		}
		path, err := actionPath(obj)
		if err != nil {
			return err
		}
		obj["address"] = bridge.CommandAddress(path)
		return nil
	}
}

func checkRule(body map[string]any) error {
	actions, given := body["actions"]
	if !given {
		return nil
	}
	list, ok := actions.([]any)
	if !ok {
		return errors.New("actions must be a list")
	}
	for _, action := range list {
		obj, ok := action.(map[string]any)
		if !ok {
			return errors.New("each action must be an object")
		}
		path, err := actionPath(obj)
		if err != nil {
			return err
		}
		obj["address"] = path
	}
	return nil
}

// actionPath returns the address of a schedule command or rule action without
// its API key. Automations may not change the bridge configuration, because
// that would get around checkConfig.
func actionPath(action map[string]any) (string, error) {
	address, _ := action["address"].(string)
	path := keyPrefix.ReplaceAllString(address, "")
	if !validPath.MatchString(path) {
		return "", fmt.Errorf("invalid action address %q", path)
	}
	if first, _, _ := strings.Cut(path[1:], "/"); strings.EqualFold(first, "config") || strings.EqualFold(first, "api") {
		return "", errors.New("schedules and rules cannot change the bridge configuration here")
	}
	return path, nil
}
