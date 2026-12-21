# Hue v1 controller

A small local web page for managing an original (round, v1) Philips Hue bridge,
which the official apps no longer support. It talks directly to the bridge on
your network and uses only the Go standard library.

## Run it

You need Go 1.27 or later and an API key for your bridge.

```sh
cp .env.example .env   # then fill in your bridge's IP address and API key
go run .
```

Open <http://localhost:8080>. Press Ctrl+C in the terminal to stop.

To use another port, run `go run . -port 9000` or set `PORT` in `.env`.
To build a program you can start without `go run`:

```sh
go build -o bin/hue-v1-controller .
./bin/hue-v1-controller   # run from the folder that holds .env
```

## What it does

- **Rooms and groups:** control one room or all lights: on and off, brightness,
  white tone, color, fade time, blink and color loop. Apply scenes. Create, edit
  and delete rooms and groups.
- **Lights:** the same controls, plus rename, delete, and search for new lights
  (also by serial number or Touchlink).
- **Scenes:** apply, create from the current light settings, choose the lights,
  edit what each light does, overwrite and delete.
- **Automation:** create, edit, switch off and delete schedules, rules (including
  at sunset and sunrise) and resource links. Each form can also be edited as JSON.
- **Sensors:** search, rename, change settings and delete. Set your location for
  sunrise and sunset. Create software sensors and set their values.
- **Bridge:** rename it, set the time zone, press the link button, register and
  remove apps, check for and install software updates, and see how much more the
  bridge can store.

Network settings and the Zigbee channel are view only, because a mistake there
could cut the bridge off.

## Access

There is no login. The page is served on `127.0.0.1` only, so other devices on
your network cannot open it. The API key stays in the Go program and is never
sent to the browser. A key you create for another app is shown once. `.env` is ignored by git.

## Development

```sh
go vet ./...
go test ./...
```

The tests use a fake bridge and never contact a real one.

### VS Code

Install the recommended Go extension and Delve
(`go install github.com/go-delve/delve/cmd/dlv@latest`). In **Run and Debug**,
choose one of these and press F5. Both open the page in your browser.

- **Run Hue controller:** starts the app in a terminal, without the debugger.
  It does not need the extension or Delve.
- **Debug Hue controller:** starts it under the debugger, so breakpoints work.
