# Hue v1 controller

A local web page for managing an original (round, v1) Philips Hue bridge, which
the official apps no longer support. It targets the bridge's v1 API, version
1.16.0 (bridge model BSB001).

Scope, as decided by Matt:

- Standalone: do not use Home Assistant or any other hub software.
- No users, logins or authentication, and no containers.
- Started by hand when needed, on a computer on the same network as the bridge.

Notes about one particular computer (install paths, local setup) belong in
`CLAUDE.local.md`, which Claude Code also loads and git ignores. Keep them out of
this file.

## Commands

```sh
go run .                                # http://localhost:8080
go run . -port 9000                     # another port
go vet ./... && go test ./...           # run both before committing
gofmt -l .                              # must print nothing
go build -o bin/hue-v1-controller .     # bin/ is ignored by git
```

Run from the repo root, because `.env` is read from the current folder.

Requires Go 1.27 or later. `.vscode/launch.json` has "Run Hue controller"
(terminal only) and "Debug Hue controller" (needs the VS Code Go extension and
Delve).

## Configuration

`.env` holds `HUE_BRIDGE_IP`, `HUE_API_KEY` and optionally `PORT`. See
`.env.example`. Real environment variables override the file, and `-port`
overrides `PORT`.

## Layout

- `main.go`: loads the configuration and listens on `127.0.0.1`.
- `internal/env`: the `.env` reader.
- `internal/hue`: the bridge client. Sends one request at a time.
- `internal/server/server.go`: routes, request checks and error responses.
- `internal/server/check.go`: refuses bodies that change network settings, and
  adds the API key to schedule commands.
- `internal/server/apps.go`: lists, registers and removes apps (API keys).
- `internal/server/redact.go`: removes API keys from bridge data.
- `internal/server/web`: the page, in plain HTML, CSS and JavaScript with no
  build step. It is embedded in the program, so restart the app after editing it.
  `lib.js` has the shared helpers, `app.js` the navigation and polling, and the
  other scripts one page each. They are classic scripts that share globals, so
  their order in `index.html` matters.

The page reads everything from `GET /api/state` (every 10 seconds, and after each
change), and a few extra reads when needed. `server.go` passes other calls to the
same path on the bridge, but only the routes listed there. To support a new
bridge call, add its route and a case in `TestForwarding`.

## Rules

- **Do not change the real bridge without Matt's say-so.** That means no PUT,
  POST or DELETE, including through the running app. Reads are fine. Deleted
  scenes and lights cannot simply be restored. Use a fake bridge for tests
  (`httptest`, as in the existing ones).
- **This repo is public.** Never commit `.env`, API keys, the bridge's IP address
  or details of anyone's computer or network. Use placeholders in docs and tests.
- **The API key stays on the server.** It must not reach the browser, logs or
  error messages. The bridge also returns other apps' keys (the whitelist, scene
  owners, schedule addresses, and some app names), so send its data through
  `redactState` or `redact`.
- **Keep the local-only protection.** With no login, the `127.0.0.1` listener and
  the Host and Origin checks are what keep other devices and web sites out.
- **Network settings stay view only.** `checkConfig` lists the bridge settings that
  may be changed. Never add the IP address, network mask, gateway, DHCP, proxy or
  Zigbee channel. Schedules and rules may not write to `/config` either.
- The page may show a key only once, when it registers another app.
- Use the standard library. Ask before adding a dependency.
- In `app.js`, build elements with `h()`. Never put bridge data in `innerHTML`.

## Bridge behavior

- It reports errors with HTTP status 200, as `[{"error": {...}}]`. One response
  can mix successes and errors. The client turns any error into `*hue.APIError`.
- `reachable: false` usually means the light has no power, for example when it is
  off at the wall. The bridge may still accept commands for it and show its last
  known state.
- It refuses brightness and color changes while a light is off, so the page
  disables those sliders.
- A light can be in only one `Room`, but in any number of `LightGroup`s.
- Group `0` means all lights. Scenes are applied with
  `PUT /groups/{id}/action` and `{"scene": "<id>"}`.
- Schedule commands need `/api/<key>` in their address. Rule actions must not
  have it.
- Sunrise and sunset work only after a location is set on the Daylight sensor. The
  bridge never shows that location, only `configured: true`.
- `GET /groups` leaves out group `0`, so the page builds "All lights" itself.
- Creating or overwriting a scene stores the lights' current settings.

## Git

- Never commit or push to `main` directly. Work on a branch and open a pull
  request to `main` (GitHub: `mattgalvin/hue-v1-controller`).
- CI (`.github/workflows/ci.yml`) must pass before merging. It checks formatting,
  vet, tests, build and JavaScript syntax. Run the same checks before pushing.
- Matt merges pull requests. Ask before pushing, unless Matt asked for the pull
  request.
- Keep the repo's configured commit email, a GitHub no-reply address.
- End commit messages with the `Co-Authored-By` line your session gives you.

More than one Claude chat may work in this folder, and they cannot see each other:

- Before starting, run `git fetch` and `git status`, and read the recent commits.
- Leave changes you did not make alone, and tell Matt about them.
- Commit your finished work before handing back to Matt.
