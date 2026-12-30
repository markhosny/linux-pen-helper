#!/usr/bin/env python3
"""CLI and GTK4 GUI control tool for pen-helper."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from typing import Any, Dict

_HERE = os.path.dirname(os.path.abspath(__file__))
for _candidate in (_HERE, os.path.join(_HERE, "src"), "/usr/local/libexec/pen-helper"):
    if os.path.isfile(os.path.join(_candidate, "pen_helper_client.py")):
        if _candidate not in sys.path:
            sys.path.insert(0, _candidate)
        break

from pen_helper_client import query_daemon_json  # noqa: E402
from pen_helper_config import CONTROL_SOCKET, HANDWRITING_PAD_BIN  # noqa: E402

SOCK_PATH = CONTROL_SOCKET


def send_cmd(cmd: str) -> Dict[str, Any]:
    return query_daemon_json(cmd, timeout=1.0, recv_bytes=512, sock_path=SOCK_PATH)


def notify(title: str, body: str) -> None:
    if shutil.which("notify-send"):
        try:
            subprocess.Popen(
                ["notify-send", "-a", "Pen Mode", "-i", "input-tablet", title, body],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass


def run_gui() -> int:
    import gi

    gi.require_version("Gtk", "4.0")
    from gi.repository import Gtk

    class PenModeApp(Gtk.Application):
        def __init__(self) -> None:
            super().__init__(application_id="local.penhelper.PenHelper")

        def do_activate(self) -> None:
            win = Gtk.ApplicationWindow(application=self)
            win.set_title("Pen: Browse / Write")
            win.set_default_size(380, 310)
            win.set_resizable(False)

            box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
            box.set_margin_top(16)
            box.set_margin_bottom(16)
            box.set_margin_start(16)
            box.set_margin_end(16)
            win.set_child(box)

            self.status_lbl = Gtk.Label()
            self.status_lbl.set_wrap(True)
            box.append(self.status_lbl)

            btn_pad = Gtk.Button(label="Open Handwriting Pad (Type with Pen in Chrome)")
            btn_pad.add_css_class("suggested-action")
            btn_pad.connect("clicked", lambda *_: subprocess.Popen([HANDWRITING_PAD_BIN]))
            box.append(btn_pad)

            btn_auto = Gtk.Button(label="Auto\nScroll in apps, write in Rnote/drawing apps")
            btn_auto.connect("clicked", lambda *_: self._set("auto"))
            box.append(btn_auto)

            btn_browse = Gtk.Button(label="Browse Mode\nDrag to scroll, tap to click, hold to select & copy/paste")
            btn_browse.connect("clicked", lambda *_: self._set("browse"))
            box.append(btn_browse)

            btn_write = Gtk.Button(label="Write Mode\nNormal pen with pressure & eraser everywhere")
            btn_write.connect("clicked", lambda *_: self._set("write"))
            box.append(btn_write)

            self._refresh()
            win.present()

        def _set(self, mode: str) -> None:
            try:
                st = send_cmd(f"SET {mode}")
                self._render(st)
            except Exception as exc:
                self.status_lbl.set_markup(f"<b>Service not reachable:</b> {exc}")

        def _refresh(self) -> None:
            try:
                st = send_cmd("GET")
                self._render(st)
            except Exception as exc:
                self.status_lbl.set_markup(f"<b>Service not reachable:</b> {exc}")

        def _render(self, st: Dict[str, Any]) -> None:
            ov = st.get("override", "auto").capitalize()
            eff = st.get("effective", "browse").capitalize()
            app = st.get("focused_app", "")
            extra = f" ({app})" if app else ""
            self.status_lbl.set_markup(f"<big><b>Current Pen Mode: {eff}</b></big>\nSetting: {ov}{extra}")

    app = PenModeApp()
    return app.run([])


def main() -> int:
    arg = sys.argv[1].lower() if len(sys.argv) > 1 else "status"
    if arg == "gui":
        return run_gui()
    try:
        if arg in ("status", "get"):
            st = send_cmd("GET")
        elif arg in ("auto", "browse", "write"):
            st = send_cmd(f"SET {arg}")
            notify("Pen Mode", f"Switched to {st.get('effective', arg).capitalize()} ({arg})")
        elif arg == "toggle":
            st = send_cmd("TOGGLE")
            notify("Pen Mode", f"Switched to {st.get('effective', '').capitalize()} mode")
        else:
            print("Usage: pen-helper-ctl [status|auto|browse|write|toggle|gui]", file=sys.stderr)
            return 2
    except OSError as exc:
        print(f"Cannot reach pen-helper daemon ({SOCK_PATH}): {exc}", file=sys.stderr)
        return 1

    print(json.dumps(st))
    return 0


if __name__ == "__main__":
    sys.exit(main())
