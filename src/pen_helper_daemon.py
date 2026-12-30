#!/usr/bin/env python3
"""Root systemd daemon for pen gestures and stylus mode switching on Linux/Wayland."""

from __future__ import annotations

import argparse
import errno
import grp
import json
import logging
import os
import selectors
import signal
import socket
import sys
import threading
import time
from typing import Dict, List, Optional

from pen_helper_config import CONTROL_SOCKET, GESTURE_PATH, TAP_FILE_NAME
from pen_helper_core import KEY_LEFTCTRL, Event, PenStateMachine
from pen_helper_io import atomic_write
from pen_helper_protocol import format_tap
from uinput_evdev import (
    ABS_MT_POSITION_X,
    ABS_MT_POSITION_Y,
    ABS_MT_SLOT,
    ABS_MT_TRACKING_ID,
    ABS_X,
    ABS_Y,
    BTN_LEFT,
    BTN_MIDDLE,
    BTN_RIGHT,
    BTN_TOUCH,
    BUS_USB,
    EV_ABS,
    EV_KEY,
    EV_SYN,
    INPUT_PROP_DIRECT,
    SYN_REPORT,
    AbsInfo,
    EvdevDevice,
    UinputDevice,
    find_stylus_device,
)

KEY_ENTER = 28
KEY_C = 46
KEY_V = 47

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [pen-helper] %(levelname)s: %(message)s",
)
log = logging.getLogger("pen-helper")


class UinputSink:
    def __init__(self, touch: UinputDevice, stylus: UinputDevice, pointer: UinputDevice, keyboard: UinputDevice):
        self.touch = touch
        self.stylus = stylus
        self.pointer = pointer
        self.keyboard = keyboard

    def emit_touch(self, events: List[Event]) -> None:
        self.touch.emit_many(events)

    def emit_stylus(self, events: List[Event]) -> None:
        self.stylus.emit_many(events)

    def emit_pointer(self, events: List[Event]) -> None:
        self.pointer.emit_many(events)

    def emit_keyboard(self, events: List[Event]) -> None:
        self.keyboard.emit_many(events)

    def close(self) -> None:
        for dev in (self.touch, self.stylus, self.pointer):
            try:
                dev.close()
            except Exception as exc:
                log.debug("virtual device close failed: %s", exc)


def create_virtual_keyboard() -> UinputDevice:
    return UinputDevice(
        name="Pen Helper Keyboard",
        vendor=0x1D6B,
        product=0x7004,
        version=1,
        bustype=BUS_USB,
        ev_bits=(EV_SYN, EV_KEY),
        key_bits=range(1, 58),
    )


def _emit_combo_async(kbd: UinputDevice, key_code: int, press_enter: bool = False) -> None:
    def _run() -> None:
        try:
            kbd.emit_many([(EV_KEY, KEY_LEFTCTRL, 1), (EV_SYN, SYN_REPORT, 0)])
            time.sleep(0.025)
            kbd.emit_many([(EV_KEY, key_code, 1), (EV_SYN, SYN_REPORT, 0)])
            time.sleep(0.025)
            kbd.emit_many([(EV_KEY, key_code, 0), (EV_SYN, SYN_REPORT, 0)])
            time.sleep(0.025)
            kbd.emit_many([(EV_KEY, KEY_LEFTCTRL, 0), (EV_SYN, SYN_REPORT, 0)])
            if press_enter:
                time.sleep(0.09)
                kbd.emit_many([(EV_KEY, KEY_ENTER, 1), (EV_SYN, SYN_REPORT, 0)])
                time.sleep(0.025)
                kbd.emit_many([(EV_KEY, KEY_ENTER, 0), (EV_SYN, SYN_REPORT, 0)])
        except Exception as exc:
            log.warning("Virtual keyboard combo failed: %s", exc)

    threading.Thread(target=_run, daemon=True).start()


def _ensure_resolution(info: AbsInfo, fallback_mm: int) -> AbsInfo:
    if info.resolution > 0:
        return info
    span = max(1, info.maximum - info.minimum)
    res = max(1, span // fallback_mm)
    return AbsInfo(
        value=info.value,
        minimum=info.minimum,
        maximum=info.maximum,
        fuzz=info.fuzz,
        flat=info.flat,
        resolution=res,
    )


def create_virtual_devices(real_stylus: EvdevDevice, vkbd: UinputDevice) -> UinputSink:
    abs_x = _ensure_resolution(real_stylus.abs_info[ABS_X], 256)
    abs_y = _ensure_resolution(real_stylus.abs_info[ABS_Y], 144)

    touch_axes: Dict[int, AbsInfo] = {
        ABS_X: abs_x,
        ABS_Y: abs_y,
        ABS_MT_SLOT: AbsInfo(0, 0, 1, 0, 0, 0),
        ABS_MT_TRACKING_ID: AbsInfo(0, 0, 65535, 0, 0, 0),
        ABS_MT_POSITION_X: abs_x,
        ABS_MT_POSITION_Y: abs_y,
    }
    vtouch = UinputDevice(
        name="Pen Helper Touch",
        vendor=0x1D6B,
        product=0x7001,
        version=1,
        bustype=BUS_USB,
        ev_bits=(EV_SYN, EV_KEY, EV_ABS),
        key_bits=(BTN_TOUCH,),
        abs_axes=touch_axes,
        prop_bits=(INPUT_PROP_DIRECT,),
    )

    vstylus = UinputDevice(
        name="Pen Helper Stylus",
        vendor=0x1D6B,
        product=0x7002,
        version=1,
        bustype=BUS_USB,
        ev_bits=(EV_SYN, EV_KEY, EV_ABS),
        key_bits=real_stylus.key_bits,
        abs_axes=real_stylus.abs_info,
        prop_bits=real_stylus.prop_bits or (INPUT_PROP_DIRECT,),
    )

    vpointer = UinputDevice(
        name="Pen Helper Pointer",
        vendor=0x1D6B,
        product=0x7003,
        version=1,
        bustype=BUS_USB,
        ev_bits=(EV_SYN, EV_KEY, EV_ABS),
        key_bits=(BTN_LEFT, BTN_RIGHT, BTN_MIDDLE),
        abs_axes={ABS_X: abs_x, ABS_Y: abs_y},
        prop_bits=(),
    )

    return UinputSink(vtouch, vstylus, vpointer, vkbd)


class ControlServer:
    def __init__(self, sock_path: str, group_name: Optional[str] = None, kbd: Optional[UinputDevice] = None):
        self.sock_path = sock_path
        self.kbd = kbd
        parent = os.path.dirname(sock_path)
        os.makedirs(parent, mode=0o755, exist_ok=True)
        try:
            os.unlink(sock_path)
        except FileNotFoundError:
            pass
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.bind(sock_path)
        if group_name:
            try:
                gid = grp.getgrnam(group_name).gr_gid
                os.chown(sock_path, 0, gid)
                os.chmod(sock_path, 0o660)
            except KeyError:
                os.chmod(sock_path, 0o666)
        else:
            os.chmod(sock_path, 0o666)
        self.sock.listen(8)
        self.sock.setblocking(False)

    def handle_accept(self, sm: Optional[PenStateMachine], state_cache: Dict[str, str]) -> None:
        while True:
            try:
                conn, _ = self.sock.accept()
            except BlockingIOError:
                break
            try:
                conn.settimeout(0.5)
                raw = conn.recv(256).decode("utf-8", "replace").strip()
                reply = self._process_cmd(raw, sm, state_cache)
                conn.sendall((json.dumps(reply) + "\n").encode("utf-8"))
            except Exception as exc:
                log.debug("control socket client error: %s", exc)
            finally:
                try:
                    conn.close()
                except Exception as close_exc:
                    log.debug("control socket close failed: %s", close_exc)

    def _process_cmd(self, raw: str, sm: Optional[PenStateMachine], state_cache: Dict[str, str]) -> Dict[str, str]:
        parts = raw.split(None, 2)
        cmd = parts[0].upper() if parts else "GET"

        if cmd == "SET" and len(parts) >= 2 and parts[1].lower() in ("auto", "browse", "write"):
            val = parts[1].lower()
            state_cache["override"] = val
            if sm is not None:
                sm.set_override(val)
        elif cmd == "TOGGLE":
            if sm is not None:
                val = sm.toggle_override()
                state_cache["override"] = val
            else:
                cur = state_cache.get("override", "auto")
                eff = state_cache.get("app_mode", "browse") if cur == "auto" else cur
                state_cache["override"] = "write" if eff == "browse" else "browse"
        elif cmd == "APP" and len(parts) >= 2 and parts[1].lower() in ("browse", "write"):
            mode = parts[1].lower()
            app_name = parts[2][:80] if len(parts) >= 3 else ""
            state_cache["app_mode"] = mode
            state_cache["focused_app"] = app_name
            if sm is not None:
                sm.set_app_mode(mode, app_name)
        elif cmd == "CHROME_EXT" and len(parts) >= 2:
            active = parts[1] in ("1", "true", "on")
            state_cache["chrome_ext"] = "1" if active else "0"
            if sm is not None:
                sm.set_chrome_ext_active(active)
        elif cmd in ("PASTE", "PASTE_ENTER") and self.kbd is not None:
            _emit_combo_async(self.kbd, KEY_V, press_enter=(cmd == "PASTE_ENTER"))
        elif cmd == "COPY" and self.kbd is not None:
            _emit_combo_async(self.kbd, KEY_C, press_enter=False)

        if sm is not None:
            return sm.status_dict()
        ov = state_cache.get("override", "auto")
        am = state_cache.get("app_mode", "browse")
        eff = am if ov == "auto" else ov
        return {
            "override": ov,
            "app_mode": am,
            "effective": eff,
            "active": "disconnected",
            "focused_app": state_cache.get("focused_app", ""),
            "chrome_ext": state_cache.get("chrome_ext", "0"),
        }

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception as exc:
            log.debug("control server close failed: %s", exc)
        try:
            os.unlink(self.sock_path)
        except OSError:
            pass


def _first_session_uid() -> int:
    try:
        ids = sorted(int(n) for n in os.listdir("/run/user") if n.isdigit() and int(n) >= 1000)
    except OSError:
        ids = []
    return ids[0] if ids else -1


def _make_tap_writer(sm: PenStateMachine, group_name: str):
    """Record quick pen taps so the GNOME extension can open the OSK on Chrome's address bar."""
    import pwd

    uid = -1
    if group_name:
        try:
            uid = pwd.getpwnam(group_name).pw_uid
        except KeyError:
            uid = -1
    if uid < 0:
        uid = _first_session_uid()
    path = f"/run/user/{uid}/{TAP_FILE_NAME}" if uid >= 0 else ""
    seq = {"n": 0}

    def _write(x: int, y: int, focused_app: str, chrome_ext: bool) -> None:
        span_x = max(1, sm.abs_x.maximum - sm.abs_x.minimum)
        span_y = max(1, sm.abs_y.maximum - sm.abs_y.minimum)
        nx = (x - sm.abs_x.minimum) / span_x
        ny = (y - sm.abs_y.minimum) / span_y
        seq["n"] += 1
        text = format_tap(nx, ny, chrome_ext, seq["n"], focused_app)
        if not path:
            return
        try:
            atomic_write(path, text, mode=0o644)
        except OSError as exc:
            log.debug("tap report failed: %s", exc)

    return _write


def _make_gesture_writer(group_name: str = ""):
    gestures = []
    instance = str(time.time_ns())

    def _write(gesture: dict) -> None:
        seq = len(gestures) and gestures[-1]["seq"] or 0
        seq += 1
        item = dict(gesture)
        item.update({"seq": seq, "id": f"{instance}-{seq}", "ts": time.time()})
        gestures.append(item)
        del gestures[:-20]
        payload = json.dumps({"cursor": item["id"], "events": gestures})
        gid = None
        mode = 0o644
        try:
            gid = grp.getgrnam(group_name).gr_gid
            mode = 0o640
        except KeyError:
            gid = None
        try:
            atomic_write(GESTURE_PATH, payload, mode=mode, uid=0 if gid is not None else None, gid=gid)
        except OSError as exc:
            # PermissionError on chown used to fall back to world-readable.
            if gid is not None:
                try:
                    atomic_write(GESTURE_PATH, payload, mode=0o644)
                    return
                except OSError as fallback_exc:
                    log.warning("Gesture report failed: %s", fallback_exc)
                    return
            log.warning("Gesture report failed: %s", exc)

    return _write


_shared_gesture_writer = None


def main() -> int:
    parser = argparse.ArgumentParser(description="Pen helper daemon for scrolling, editing, and handwriting")
    parser.add_argument("--device-name", default="", help="Optional stylus device name. Empty means auto-detect.")
    parser.add_argument("--socket", default=CONTROL_SOCKET)
    parser.add_argument("--group", default="")
    args = parser.parse_args()
    global _shared_gesture_writer
    _shared_gesture_writer = _make_gesture_writer(args.group)

    running = True

    def _stop(_sig: int, _frame: object) -> None:
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    vkbd = create_virtual_keyboard()
    ctrl = ControlServer(args.socket, args.group, kbd=vkbd)
    state_cache: Dict[str, str] = {
        "override": "auto",
        "app_mode": "browse",
        "focused_app": "",
        "chrome_ext": "0",
    }

    log.info("Started pen-helper daemon (socket=%s, preferred=%r)", args.socket, args.device_name)

    try:
        while running:
            stylus = find_stylus_device(args.device_name)
            if stylus is None:
                sel = selectors.DefaultSelector()
                sel.register(ctrl.sock, selectors.EVENT_READ, "ctrl")
                try:
                    for key, _ in sel.select(timeout=1.0):
                        if key.data == "ctrl":
                            ctrl.handle_accept(None, state_cache)
                finally:
                    sel.close()
                continue

            log.info("Attached to stylus %s (%s)", stylus.path, stylus.name)
            sink: Optional[UinputSink] = None
            sm: Optional[PenStateMachine] = None
            sel = selectors.DefaultSelector()
            try:
                sink = create_virtual_devices(stylus, vkbd)
                sm = PenStateMachine(
                    sink=sink,
                    abs_x=stylus.abs_info[ABS_X],
                    abs_y=stylus.abs_info[ABS_Y],
                )
                sm.set_app_mode(state_cache["app_mode"], state_cache["focused_app"])
                sm.set_override(state_cache["override"])
                sm.set_chrome_ext_active(state_cache["chrome_ext"] == "1")
                sm.tap_listener = _make_tap_writer(sm, args.group)
                sm.gesture_listener = _shared_gesture_writer

                stylus.grab()
                sel.register(stylus.fd, selectors.EVENT_READ, "stylus")
                sel.register(ctrl.sock, selectors.EVENT_READ, "ctrl")

                while running:
                    now = time.monotonic()
                    sm.poll_timers(now)
                    deadline = sm.next_deadline()
                    timeout = 0.5 if deadline is None else max(0.0, min(0.5, deadline - time.monotonic()))

                    ready = sel.select(timeout=timeout)
                    now = time.monotonic()
                    for key, _ in ready:
                        if key.data == "ctrl":
                            ctrl.handle_accept(sm, state_cache)
                        elif key.data == "stylus":
                            try:
                                events = stylus.read_events()
                            except OSError as exc:
                                if exc.errno in (errno.ENODEV, errno.EIO):
                                    log.warning("Stylus disconnected (%s); will re-scan", exc)
                                    raise
                                raise
                            for ev_type, code, value in events:
                                sm.handle_event(ev_type, code, value, now)
                    sm.poll_timers(time.monotonic())

            except OSError as exc:
                log.warning("Stylus session ended: %s", exc)
                time.sleep(0.5)
            finally:
                sel.close()
                if sm is not None:
                    try:
                        sm.reset_all()
                    except Exception as exc:
                        log.debug("state machine reset failed: %s", exc)
                try:
                    stylus.close()
                except Exception as exc:
                    log.debug("stylus close failed: %s", exc)
                if sink is not None:
                    sink.close()
                log.info("Released stylus and virtual devices")
    finally:
        ctrl.close()
        vkbd.close()
        log.info("Stopped pen-helper daemon cleanly")

    return 0


if __name__ == "__main__":
    sys.exit(main())
