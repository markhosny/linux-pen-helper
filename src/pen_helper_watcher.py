#!/usr/bin/env python3
"""User-session app detector + hardened localhost bridge (127.0.0.1:47891) for Chrome extension.

Security:
- Requires X-Pen-Helper-Token matching ~/.config/pen-helper/bridge-token (0600).
- Rejects any request carrying a non-chrome-extension:// Origin header.
"""

from __future__ import annotations

import hmac
import json
import http.server
import os
import secrets
import socket
import subprocess
import threading
import time
from typing import Optional, Tuple
from urllib.parse import parse_qs, urlsplit

SOCK_PATH = "/run/pen-helper/control.sock"
RUNTIME_DIR = os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
FOCUS_FILE = os.path.join(RUNTIME_DIR, "pen-helper-focus")
TAP_FILE = os.path.join(RUNTIME_DIR, "pen-helper-tap")
MODE_FILE = os.path.join(RUNTIME_DIR, "pen-helper-mode")
EDITABLE_FILE = os.path.join(RUNTIME_DIR, "pen-helper-editable")
TOKEN_PATH = os.path.expanduser("~/.config/pen-helper/bridge-token")
BRIDGE_PORT = 47891
GESTURE_PATH = "/run/pen-helper/gestures.json"

WRITING_APPS = (
    "rnote",
    "xournalpp",
    "xournal",
    "krita",
    "gimp",
    "inkscape",
    "pinta",
    "mypaint",
    "lorien",
    "blender",
    "styluslabs",
    "sdraw",
)

FOCUS_ONLY_WRITING_APPS = WRITING_APPS + (
    "penhandwritingpad",
    "pen-handwriting",
)

_last_chrome_ping = 0.0
_bridge_token = ""

# Liveness of the Chrome extension. The content script only pings /chrome-active
# on pointer activity, so after 30 s without touching the page the old logic
# decided the extension was gone and the daemon turned long-press into a plain
# right-click and horizontal drags into scrolling (copy / select / scratch-erase
# stopped working). The extension's background worker keeps a /gesture long-poll
# open the whole time Chrome runs, so an open (or very recent) poll also counts.
_gesture_poll_open = 0
_last_gesture_poll = float("-inf")
_gesture_lock = threading.Lock()
CHROME_PING_TTL = 30.0
GESTURE_POLL_GRACE = 40.0  # a poll is renewed at least every ~30 s (client abort)


def _gesture_poll_begin() -> None:
    global _gesture_poll_open, _last_gesture_poll
    with _gesture_lock:
        _gesture_poll_open += 1
        _last_gesture_poll = time.monotonic()


def _gesture_poll_end() -> None:
    global _gesture_poll_open, _last_gesture_poll
    with _gesture_lock:
        _gesture_poll_open = max(0, _gesture_poll_open - 1)
        _last_gesture_poll = time.monotonic()


def _chrome_extension_alive(now: Optional[float] = None) -> bool:
    now = time.monotonic() if now is None else now
    if now - _last_chrome_ping < CHROME_PING_TTL:
        return True
    with _gesture_lock:
        if _gesture_poll_open > 0:
            return True
        return now - _last_gesture_poll < GESTURE_POLL_GRACE


def _load_or_create_token() -> str:
    os.makedirs(os.path.dirname(TOKEN_PATH), mode=0o700, exist_ok=True)
    if os.path.exists(TOKEN_PATH):
        with open(TOKEN_PATH, "r", encoding="utf-8") as f:
            tok = f.read().strip()
        if len(tok) >= 32:
            os.chmod(TOKEN_PATH, 0o600)
            return tok
    tok = secrets.token_hex(32)
    fd = os.open(TOKEN_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(tok + "\n")
    return tok


def query_daemon(cmd: str) -> Optional[str]:
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            s.settimeout(0.5)
            s.connect(SOCK_PATH)
            s.sendall((cmd.strip() + "\n").encode("utf-8"))
            data = s.recv(1024)
        return data.decode("utf-8", "replace").strip()
    except OSError:
        return None


def send_daemon(cmd: str) -> bool:
    return query_daemon(cmd) is not None


def _atomic_write(path: str, text: str) -> None:
    tmp = f"{path}.tmp.{os.getpid()}"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass


_ATSPI_EDITABLE_ROLES = {
    "entry",
    "password text",
    "text",
    "terminal",
    "spin button",
    "document text",
}

_ATSPI_MAYBE_EDITABLE_ROLES = {
    "paragraph",
    "section",
    "document web",
    "combo box",
    "panel",
    "generic",
    "div",
}


def _atspi_node_is_editable(node) -> bool:
    if node is None:
        return False
    try:
        states = node.get_state_set()
        if states is not None:
            if states.contains(_atspi_state_editable()):
                return True
        role = (node.get_role_name() or "").lower()
        if role in _ATSPI_EDITABLE_ROLES:
            if states is None or not states.contains(_atspi_state_read_only()):
                return True
        if role in _ATSPI_MAYBE_EDITABLE_ROLES and states is not None:
            if states.contains(_atspi_state_editable()):
                return True
    except Exception:
        return False
    return False


_atspi_mod = None
_atspi_next_try = 0.0
_ATSPI_RETRY_SEC = 10.0


def _get_atspi():
    """Load AT-SPI, retrying later if it was not ready yet (e.g. watcher started
    before the accessibility bus). A failure used to be cached forever."""
    global _atspi_mod, _atspi_next_try
    if _atspi_mod is not None:
        return _atspi_mod
    now = time.monotonic()
    if now < _atspi_next_try:
        return None
    _atspi_next_try = now + _ATSPI_RETRY_SEC
    try:
        import gi  # type: ignore
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi  # type: ignore
        _atspi_mod = Atspi
    except Exception:
        _atspi_mod = None
    return _atspi_mod


def _atspi_state_editable():
    Atspi = _get_atspi()
    return Atspi.StateType.EDITABLE if Atspi else None


def _atspi_state_read_only():
    Atspi = _get_atspi()
    return getattr(Atspi.StateType, "READ_ONLY", None) if Atspi else None


def _atspi_check_focused_or_point(app_hint: str, nx: float, ny: float, max_nodes: int = 450) -> bool:
    """Return True if the active app has a focused editable widget or an editable widget at (nx, ny)."""
    Atspi = _get_atspi()
    if Atspi is None:
        return False
    try:
        desktop = Atspi.get_desktop(0)
        if desktop is None:
            return False
        hint = (app_hint or "").lower()
        candidates = []
        fallback = []
        count = desktop.get_child_count()
        for i in range(count):
            app = desktop.get_child_at_index(i)
            if app is None:
                continue
            name = (app.get_name() or "").lower()
            if hint and (hint in name or name in hint):
                candidates.append(app)
            else:
                fallback.append(app)

        ordered = candidates + fallback
        state_active = Atspi.StateType.ACTIVE
        state_focused = Atspi.StateType.FOCUSED
        state_showing = Atspi.StateType.SHOWING
        deadline = time.monotonic() + 0.22

        # Pass 1: hit-test active window at tap point (fast O(depth))
        for app in ordered:
            if time.monotonic() > deadline:
                break
            try:
                wcount = app.get_child_count()
            except Exception:
                continue
            for wi in range(wcount):
                win = app.get_child_at_index(wi)
                if win is None:
                    continue
                try:
                    wstates = win.get_state_set()
                    if wstates is None or not wstates.contains(state_active):
                        continue
                    comp = win.get_component_iface()
                    if comp is not None:
                        ext = comp.get_extents(Atspi.CoordType.SCREEN)
                        # Approximate screen size from desktop or active window if maximized
                        sw = max(ext.x + ext.width, 1366)
                        sh = max(ext.y + ext.height, 768)
                        px = int(nx * sw)
                        py = int(ny * sh)
                        cur = win
                        for _depth in range(25):
                            c_iface = cur.get_component_iface()
                            if c_iface is None:
                                break
                            nxt = c_iface.get_accessible_at_point(px, py, Atspi.CoordType.SCREEN)
                            if nxt is None or nxt == cur:
                                break
                            if _atspi_node_is_editable(nxt):
                                return True
                            cur = nxt
                    # Pass 2: bounded BFS inside the active window for FOCUSED + EDITABLE
                    queue = [win]
                    visited = 0
                    while queue and visited < max_nodes and time.monotonic() <= deadline:
                        node = queue.pop(0)
                        visited += 1
                        try:
                            nstates = node.get_state_set()
                            if nstates is not None and nstates.contains(state_focused):
                                if _atspi_node_is_editable(node):
                                    return True
                            if nstates is not None and not nstates.contains(state_showing) and node != win:
                                continue
                            cc = node.get_child_count()
                            for ci in range(min(cc, 60)):
                                ch = node.get_child_at_index(ci)
                                if ch is not None:
                                    queue.append(ch)
                        except Exception:
                            continue
                except Exception:
                    continue
    except Exception:
        return False
    return False


def _tap_editable_loop() -> None:
    last_raw = ""
    try:
        with open(TAP_FILE, "r", encoding="utf-8", errors="replace") as f:
            last_raw = f.read().strip()
    except OSError:
        pass

    while True:
        time.sleep(0.08)
        try:
            with open(TAP_FILE, "r", encoding="utf-8", errors="replace") as f:
                raw = f.read().strip()
        except OSError:
            continue
        if not raw or raw == last_raw:
            continue
        last_raw = raw
        parts = raw.split()
        if len(parts) < 5 or parts[0] != "tap":
            continue
        try:
            nx = float(parts[1])
            ny = float(parts[2])
        except ValueError:
            continue
        seq = parts[4]
        app = parts[5] if len(parts) >= 6 else ""
        if "chrome" in app.lower() or "chromium" in app.lower():
            continue
        time.sleep(0.10)
        editable = _atspi_check_focused_or_point(app, nx, ny)
        _atomic_write(EDITABLE_FILE, f"{seq} {1 if editable else 0} {app}\n")


def _start_tap_editable_watcher() -> None:
    threading.Thread(target=_tap_editable_loop, daemon=True).start()


class _BridgeHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, _fmt: str, *_args) -> None:
        return

    def _authorized(self) -> bool:
        origin = self.headers.get("Origin", "")
        if origin and not origin.startswith("chrome-extension://"):
            return False
        provided = self.headers.get("X-Pen-Helper-Token", "")
        if not _bridge_token or not provided:
            return False
        return hmac.compare_digest(provided, _bridge_token)

    def do_POST(self) -> None:
        global _last_chrome_ping
        if not self._authorized():
            self.send_response(403)
            self.send_header("Content-Length", "9")
            self.end_headers()
            self.wfile.write(b"forbidden")
            return

        parsed = urlsplit(self.path)
        if parsed.path == "/gesture":
            query = parse_qs(parsed.query)
            after = query.get("after", [None])[0]
            _gesture_poll_begin()
            try:
                resp = _gesture_response(after)
            finally:
                _gesture_poll_end()
            body = json.dumps(resp).encode("utf-8")
            try:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

        if self.path == "/chrome-active":
            _last_chrome_ping = time.monotonic()
            send_daemon("CHROME_EXT 1")
        elif self.path == "/open-pad":
            try:
                subprocess.Popen(
                    ["/usr/local/bin/pen-handwriting-pad"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except Exception:
                pass
        elif self.path == "/paste":
            send_daemon("PASTE")
        elif self.path == "/copy":
            send_daemon("COPY")
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")


def _read_gestures() -> dict:
    try:
        with open(GESTURE_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            return data
    except (OSError, ValueError):
        pass
    return {"cursor": "start", "events": []}


def _gesture_response(after: Optional[str], wait: float = 20.0) -> dict:
    data = _read_gestures()
    if after is None:
        return {"cursor": data.get("cursor", "start"), "events": []}
    deadline = time.monotonic() + wait
    while data.get("cursor", "start") == after:
        if time.monotonic() >= deadline:
            return {"cursor": after, "events": []}
        time.sleep(0.04)
        data = _read_gestures()
    events = data.get("events", [])
    ids = [e.get("id") for e in events]
    if after in ids:
        events = events[ids.index(after) + 1:]
    now = time.time()
    events = [e for e in events if isinstance(e.get("ts"), (int, float)) and -1 <= now - e["ts"] <= 3.0]
    return {"cursor": data.get("cursor", "start"), "events": events}


def _start_bridge() -> None:
    try:
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", BRIDGE_PORT), _BridgeHandler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    except OSError:
        pass


def _matches(text: str, names: Tuple[str, ...]) -> Optional[str]:
    low = text.lower()
    for app in names:
        if app in low:
            return app
    return None


def _read_extension_focus() -> Optional[Tuple[str, str]]:
    try:
        st = os.stat(FOCUS_FILE)
        if time.time() - st.st_mtime > 86400:
            return None
        with open(FOCUS_FILE, "r", encoding="utf-8", errors="replace") as f:
            line = f.readline().strip()
    except OSError:
        return None
    if not line:
        return None
    matched = _matches(line, FOCUS_ONLY_WRITING_APPS)
    if matched:
        return ("write", matched)
    return ("browse", line[:60])


def _scan_running_writing_apps() -> Tuple[str, str]:
    my_uid = os.getuid()
    try:
        entries = os.listdir("/proc")
    except OSError:
        return ("browse", "")
    for entry in entries:
        if not entry.isdigit():
            continue
        pdir = f"/proc/{entry}"
        try:
            if os.stat(pdir).st_uid != my_uid:
                continue
            with open(f"{pdir}/comm", "r", encoding="utf-8", errors="replace") as f:
                comm = f.read().strip()
            matched = _matches(comm, WRITING_APPS)
            if matched:
                return ("write", matched)
            with open(f"{pdir}/cmdline", "rb") as f:
                cmd = f.read(512).replace(b"\x00", b" ").decode("utf-8", "replace")
            if "pen_helper" in cmd or "pen-helper" in cmd or "handwriting" in cmd:
                continue
            matched = _matches(cmd, WRITING_APPS)
            if matched:
                return ("write", matched)
        except OSError:
            continue
    return ("browse", "")


def main() -> None:
    global _bridge_token
    _bridge_token = _load_or_create_token()
    _start_bridge()
    _start_tap_editable_watcher()
    last_sent: Optional[Tuple[str, str]] = None
    last_chrome_ext: Optional[bool] = None
    last_mode_written: Optional[str] = None

    while True:
        ext_result = _read_extension_focus()
        if ext_result is not None:
            current = ext_result
            focused_is_chrome = "chrome" in current[1].lower() or "chromium" in current[1].lower()
            chrome_ext_now = focused_is_chrome and _chrome_extension_alive()
        else:
            current = _scan_running_writing_apps()
            chrome_ext_now = (current[0] == "browse") and _chrome_extension_alive()

        if current != last_sent:
            msg = f"APP {current[0]} {current[1]}" if current[1] else f"APP {current[0]}"
            if send_daemon(msg):
                last_sent = current

        if chrome_ext_now != last_chrome_ext:
            if send_daemon("CHROME_EXT 1" if chrome_ext_now else "CHROME_EXT 0"):
                last_chrome_ext = chrome_ext_now

        status_raw = query_daemon("STATUS")
        eff_mode = current[0]
        if status_raw:
            try:
                eff_mode = json.loads(status_raw).get("effective", current[0])
            except ValueError:
                pass
        if eff_mode != last_mode_written:
            _atomic_write(MODE_FILE, eff_mode + "\n")
            last_mode_written = eff_mode

        time.sleep(0.5)


if __name__ == "__main__":
    main()
