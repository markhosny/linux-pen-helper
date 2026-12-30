# Developer guide

This document describes how Linux Pen Helper is put together and the contracts between its processes. Runtime behavior, install paths, service names, and CLI commands are part of the compatibility surface.

## Architecture

```text
stylus evdev
    -> pen-helper.service (root daemon)
        -> uinput virtual touch / stylus / pointer / keyboard
        -> /run/user/<uid>/pen-helper-tap
        -> /run/pen-helper/gestures.json
        -> /run/pen-helper/control.sock

GNOME Shell extension
    -> writes pen-helper-focus
    -> reads pen-helper-tap, pen-helper-mode, pen-helper-editable
    -> opens GNOME's on-screen keyboard

pen-helper-watcher.service (user)
    -> reads focus / tap files and /proc
    -> sends APP / CHROME_EXT / STATUS on the control socket
    -> writes pen-helper-mode and pen-helper-editable
    -> serves the Chrome bridge on 127.0.0.1:47891

Chrome extension
    -> background.js long-polls /gesture and forwards pen_gesture messages
    -> content scripts draw the page keyboard and editing toolbar
```

Shared Python helpers live in `src/`:

| Module                   | Role                                                     |
| ------------------------ | -------------------------------------------------------- |
| `pen_helper_config.py`   | Paths, ports, command names, and compatibility constants |
| `pen_helper_protocol.py` | Format and parse runtime files and daemon commands       |
| `pen_helper_io.py`       | Atomic file replace                                      |
| `pen_helper_client.py`   | Unix-socket client used by the watcher, CLI, and pad     |

The GNOME extension is split into `extension.js` (panel and focus), `keyboard.js` (system keyboard), `runtime-files.js`, `constants.js`, and `stylesheet.css`.

The Chrome content script is a list of classic scripts in `manifest.json`. Manifest V3 does not load ES modules from a static `content_scripts.js` list, so each file attaches helpers to `globalThis.PenChrome` and later files use that namespace. Styles live in `keyboard.css`, `action-bar.css`, and `toast.css`.

## Runtime files

All of these files are UTF-8 text. Writers replace them atomically.

| File                                   | Writer          | Reader                   | Format                                           |
| -------------------------------------- | --------------- | ------------------------ | ------------------------------------------------ |
| `$XDG_RUNTIME_DIR/pen-helper-focus`    | GNOME extension | watcher                  | one line: window class, or `desktop` / `unknown` |
| `$XDG_RUNTIME_DIR/pen-helper-mode`     | watcher         | GNOME extension          | `browse` or `write`                              |
| `$XDG_RUNTIME_DIR/pen-helper-tap`      | daemon          | GNOME extension, watcher | `tap <nx> <ny> <chrome_ext> <seq> <app>`         |
| `$XDG_RUNTIME_DIR/pen-helper-editable` | watcher         | GNOME extension          | `<seq> <0\|1> <app>`                             |
| `/run/pen-helper/gestures.json`        | daemon          | watcher                  | `{"cursor": "<id>", "events": [...]}`            |

Tap coordinates are normalized to `0..1` against the stylus axis range. Sequence numbers increase for the life of the daemon process. The GNOME extension treats a tap as the same event when the raw file contents have not changed.

The gesture file keeps the last 20 events. Each event has `type` (`long_press`, `select`, or `erase`), normalized `x`/`y`/`start_x`/`start_y`, `seq`, `id`, and `ts`.

## Control socket

Path: `/run/pen-helper/control.sock`

The client sends one text line and reads one JSON object. Unknown verbs currently still return the status object.

| Command                          | Meaning                                            |
| -------------------------------- | -------------------------------------------------- |
| `GET` or `STATUS`                | Return the current status object                   |
| `SET auto\|browse\|write`        | Set the override mode                              |
| `TOGGLE`                         | Switch between browse and write                    |
| `APP browse\|write [name]`       | Report the focused app mode                        |
| `CHROME_EXT 0\|1`                | Tell the daemon whether Chrome gestures are active |
| `PASTE` / `PASTE_ENTER` / `COPY` | Emit Ctrl+V, Ctrl+V then Enter, or Ctrl+C          |

Status fields: `override`, `app_mode`, `effective`, `active`, `focused_app`, `chrome_ext`.

`pen-helper-ctl` prints that JSON. `pen-helper-ctl gui` opens the GTK mode window.

## Chrome bridge

The watcher listens on `127.0.0.1:47891`. Every request must send `X-Pen-Helper-Token` matching `~/.config/pen-helper/bridge-token`. If an `Origin` header is present, it must start with `chrome-extension://`.

| Route                     | Method | Result                                             |
| ------------------------- | ------ | -------------------------------------------------- |
| `/chrome-active`          | POST   | Marks the extension alive and sends `CHROME_EXT 1` |
| `/open-pad`               | POST   | Starts `/usr/local/bin/pen-handwriting-pad`        |
| `/paste`                  | POST   | Sends `PASTE` to the daemon                        |
| `/copy`                   | POST   | Sends `COPY` to the daemon                         |
| `/gesture?after=<cursor>` | POST   | Long-polls for gesture events                      |

`/gesture` without `after` returns the current cursor and an empty event list. Later polls wait until the cursor changes or about 20 seconds pass. Events older than about 3 seconds are dropped.

The local update server listens on `127.0.0.1:47892` and serves only `/updates.xml` and `/pen-helper.crx`.

## Chrome content-script load order

`manifest.json` injects these files, in order, into one isolated world:

1. `namespace.js`
2. `constants.js`
3. `state.js`
4. `css.js`
5. `editable.js`
6. `clipboard.js`
7. `action-bar.js`
8. `text-edit.js`
9. `keyboard.js`
10. `gestures.js`
11. `content.js`

Do not convert these files to ES modules unless the injection method changes. The installer and packer copy every file in `chrome-extension/`.

## Tests and lint

```bash
npm install
./run-tests.sh
./run-lint.sh
```

Python tests cover gestures, watcher behavior, handwriting recognition with a mocked online service, and the message formats above. JavaScript tests use `node:test`. The GNOME tests load the real extension modules through a small mock of `gi://` and `resource://`. The Chrome tests load the content scripts in manifest order.

## Compatibility notes

Keep these values unless a later change is intentional:

- Install paths, systemd unit names, and `pen-helper-ctl` arguments
- Socket, runtime-file, and bridge formats
- `get.sh` pinned release and checksum
- Address-bar hit box, AT-SPI minimum screen size, Electron launcher list, and `~/Documents/Pen-Chrome-Helper`
