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
- `internal/server/redact.go`: removes API keys from bridge data.
- `internal/server/web`: the page, in plain HTML, CSS and JavaScript with no
  build step. It is embedded in the program, so restart the app after editing it.

The page reads everything from `GET /api/state` (every 10 seconds, and after each
change). Its writes go to `/api/lights`, `/api/groups` and `/api/scenes`, which
`server.go` passes to the same path on the bridge. Only the routes listed there
are passed on. To support a new bridge call, add its route and a case in
`TestForwarding`.

## Rules

- **Do not change the real bridge without Matt's say-so.** That means no PUT,
  POST or DELETE, including through the running app. Reads are fine. Deleted
  scenes and lights cannot simply be restored. Use a fake bridge for tests
  (`httptest`, as in the existing ones).
- **This repo is public.** Never commit `.env`, API keys, the bridge's IP address
  or details of anyone's computer or network. Use placeholders in docs and tests.
- **The API key stays on the server.** It must not reach the browser, logs or
  error messages. The bridge also returns other apps' keys (the whitelist, scene
  owners, schedule addresses), so send its data through `redact`.
- **Keep the local-only protection.** With no login, the `127.0.0.1` listener and
  the Host and Origin checks are what keep other devices and web sites out.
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
- Creating or overwriting a scene stores the lights' current settings.

## Git

- Work is committed on `main` (GitHub: `mattgalvin/hue-v1-controller`).
- Ask Matt before every push. Approval covers that push only.
- Keep the repo's configured commit email, a GitHub no-reply address.
- End commit messages with the `Co-Authored-By` line your session gives you.
