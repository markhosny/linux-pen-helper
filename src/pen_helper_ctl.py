#!/usr/bin/env python3
"""CLI and GTK4 GUI control tool for pen-helper."""

from __future__ import annotations

import json
import shutil
import socket
import subprocess
import sys
from typing import Any, Dict

SOCK_PATH = "/run/pen-helper/control.sock"


def send_cmd(cmd: str) -> Dict[str, Any]:
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(1.0)
        s.connect(SOCK_PATH)
        s.sendall((cmd.strip() + "\n").encode("utf-8"))
        data = s.recv(512).decode("utf-8", "replace").strip()
    return json.loads(data) if data else {}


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
            btn_pad.connect("clicked", lambda *_: subprocess.Popen(["/usr/local/bin/pen-handwriting-pad"]))
            box.append(btn_pad)

            btn_auto = Gtk.Button(label="Auto (Windows 11 Style)\nScroll in apps, write in Rnote/drawing apps")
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
            self.status_lbl.set_markup(
                f"<big><b>Current Pen Mode: {eff}</b></big>\nSetting: {ov}{extra}"
            )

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
