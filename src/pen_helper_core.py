#!/usr/bin/env python3
"""Core pen gesture translator and state machine.

Browse mode:
- Vertical drag: native virtual touchscreen drag-scroll/pan & flick
- Horizontal drag (when Chrome extension is active): mouse drag-to-select text
  (no blue touch handles; extends across lines once started):
    * Normal release -> local bridge "select" (Chrome shows floating Copy/Cut toolbar)
    * Scratch/scribble (>=3 horizontal reversals) -> local bridge "erase" (Chrome erases editable text)
- Quick tap (< 0.5s): clean touch tap
- Long-press (0.5s):
    * Chrome extension active: moves pointer to tip + local bridge "long_press"
      (Chrome selects word & shows Copy toolbar on text, OR shows Paste toolbar on input)
    * Outside Chrome: native right-click (BTN_RIGHT) context menu on press-and-hold
- Side button (BTN_STYLUS): native right-click (BTN_RIGHT) at pen tip everywhere.
- Eraser end (BTN_TOOL_RUBBER): passes through to virtual stylus.

Write mode:
- Full stylus pass-through with pressure, tilt, side button, and eraser.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Protocol, Tuple

from uinput_evdev import (
    ABS_MT_POSITION_X,
    ABS_MT_POSITION_Y,
    ABS_MT_SLOT,
    ABS_MT_TRACKING_ID,
    ABS_PRESSURE,
    ABS_X,
    ABS_Y,
    BTN_LEFT,
    BTN_RIGHT,
    BTN_STYLUS,
    BTN_STYLUS2,
    BTN_TOOL_PEN,
    BTN_TOOL_RUBBER,
    BTN_TOUCH,
    EV_ABS,
    EV_KEY,
    EV_SYN,
    SYN_REPORT,
    AbsInfo,
)

KEY_LEFTCTRL = 29

Event = Tuple[int, int, int]


class EventSink(Protocol):
    def emit_touch(self, events: List[Event]) -> None: ...
    def emit_stylus(self, events: List[Event]) -> None: ...
    def emit_pointer(self, events: List[Event]) -> None: ...
    def emit_keyboard(self, events: List[Event]) -> None: ...


@dataclass
class ScheduledAction:
    at: float
    kind: str
    payload: Tuple[int, ...] = ()


def compute_drag_threshold(abs_x: AbsInfo, abs_y: AbsInfo) -> float:
    span_x = max(1, abs_x.maximum - abs_x.minimum)
    if abs_x.resolution > 0:
        raw = 3.5 * abs_x.resolution
        return max(0.008 * span_x, min(0.03 * span_x, raw))
    return max(10.0, 0.015 * span_x)


class PenStateMachine:
    LONG_PRESS_SEC = 0.50
    TAP_RELEASE_SEC = 0.020
    PTR_MOVE_SETTLE_SEC = 0.030
    CLICK_HOLD_SEC = 0.025
    GESTURE_RELEASE_DELAY_SEC = 0.030
    HORIZONTAL_SELECT_RATIO = 1.4
    SCRATCH_MIN_REVERSALS = 3
    SCRATCH_MAX_SEC = 2.2
    SCRATCH_LEG_MIN = 120.0
    SCRATCH_LEG_THRESHOLD_FACTOR = 0.75
    SCRATCH_BAND_THRESHOLD_FACTOR = 5.0
    SCRATCH_BAND_SPAN_FACTOR = 0.18
    TRACKING_ID_MAX = 65000

    def __init__(
        self,
        sink: EventSink,
        abs_x: AbsInfo,
        abs_y: AbsInfo,
        drag_threshold: Optional[float] = None,
        long_press_sec: float = LONG_PRESS_SEC,
    ):
        self.sink = sink
        self.abs_x = abs_x
        self.abs_y = abs_y
        self.drag_threshold = drag_threshold if drag_threshold is not None else compute_drag_threshold(abs_x, abs_y)
        self.long_press_sec = long_press_sec

        self.override_mode: str = "auto"
        self.app_mode: str = "browse"
        self.focused_app: str = ""
        self.active_mode: str = "browse"
        self.chrome_ext_active: bool = False
        self.tap_listener = None
        self.gesture_listener = None

        self._frame_events: List[Event] = []

        self.last_x: int = abs_x.minimum
        self.last_y: int = abs_y.minimum
        self.last_pressure: int = 0
        self.phys_touch: bool = False
        self.phys_tool_pen: bool = False
        self.phys_tool_rubber: bool = False
        self.phys_stylus_btn: bool = False

        # "idle" | "pending" | "touch_drag" | "pointer_select" | "long_press_fired" | "rubber_passthrough"
        self.browse_state: str = "idle"
        self._press_x: int = 0
        self._press_y: int = 0
        self._press_time: float = 0.0
        self._tracking_id: int = 1
        self._touch_slot_active: bool = False
        self._last_touch_x: Optional[int] = None
        self._last_touch_y: Optional[int] = None

        # Scratch-to-erase tracker during pointer_select
        self._sel_dir: int = 0  # -1 left, +1 right, 0 unset
        self._sel_extreme_x: int = 0
        self._sel_reversals: int = 0
        self._sel_min_y: int = 0
        self._sel_max_y: int = 0
        self._sel_start_time: float = 0.0
        self._ptr_left_down: bool = False

        self._vstylus_active: bool = False
        self._vstylus_keys: Dict[int, int] = {}

        self._last_ptr_x: Optional[int] = None
        self._last_ptr_y: Optional[int] = None
        self._ptr_right_down: bool = False

        self._timers: List[ScheduledAction] = []

    @property
    def desired_mode(self) -> str:
        if self.override_mode in ("browse", "write"):
            return self.override_mode
        return self.app_mode

    def status_dict(self) -> Dict[str, str]:
        return {
            "override": self.override_mode,
            "app_mode": self.app_mode,
            "effective": self.desired_mode,
            "active": self.active_mode,
            "focused_app": self.focused_app,
            "chrome_ext": "1" if self.chrome_ext_active else "0",
        }

    def set_override(self, mode: str) -> None:
        if mode in ("auto", "browse", "write"):
            self.override_mode = mode
            self._maybe_switch_mode()

    def toggle_override(self) -> str:
        target = "write" if self.desired_mode == "browse" else "browse"
        self.override_mode = target
        self._maybe_switch_mode()
        return target

    def set_app_mode(self, mode: str, app_name: str = "") -> None:
        if mode in ("browse", "write"):
            self.app_mode = mode
            self.focused_app = app_name
            self._maybe_switch_mode()

    def set_chrome_ext_active(self, active: bool) -> None:
        self.chrome_ext_active = bool(active)

    def _is_busy_stroke(self) -> bool:
        return self.phys_touch or self._touch_slot_active or self._ptr_right_down or self._ptr_left_down

    def _maybe_switch_mode(self) -> None:
        target = self.desired_mode
        if target == self.active_mode:
            return
        if self._is_busy_stroke():
            return
        self._release_all_virtual()
        self.active_mode = target

    def reset_all(self) -> None:
        self._timers.clear()
        self._frame_events.clear()
        self._release_all_virtual()
        self.phys_touch = False
        self.phys_tool_pen = False
        self.phys_tool_rubber = False
        self.phys_stylus_btn = False
        self.browse_state = "idle"

    def _release_all_virtual(self) -> None:
        self._cancel_timer("long_press_check")
        if self._touch_slot_active:
            self.sink.emit_touch(
                [
                    (EV_ABS, ABS_MT_SLOT, 0),
                    (EV_ABS, ABS_MT_TRACKING_ID, -1),
                    (EV_KEY, BTN_TOUCH, 0),
                    (EV_SYN, SYN_REPORT, 0),
                ]
            )
            self._touch_slot_active = False
            self._last_touch_x = None
            self._last_touch_y = None
        if self._vstylus_active or any(self._vstylus_keys.values()):
            evs: List[Event] = []
            for key_code in (BTN_TOUCH, BTN_STYLUS, BTN_STYLUS2, BTN_TOOL_PEN, BTN_TOOL_RUBBER):
                if self._vstylus_keys.get(key_code, 0):
                    evs.append((EV_KEY, key_code, 0))
                    self._vstylus_keys[key_code] = 0
            if evs:
                evs.append((EV_SYN, SYN_REPORT, 0))
                self.sink.emit_stylus(evs)
            self._vstylus_active = False
        if self._ptr_right_down:
            self.sink.emit_pointer([(EV_KEY, BTN_RIGHT, 0), (EV_SYN, SYN_REPORT, 0)])
            self._ptr_right_down = False
        if self._ptr_left_down:
            self.sink.emit_pointer([(EV_KEY, BTN_LEFT, 0), (EV_SYN, SYN_REPORT, 0)])
            self._ptr_left_down = False
        self.browse_state = "idle"

    def _schedule(self, at: float, kind: str, payload: Tuple[int, ...] = ()) -> None:
        self._timers.append(ScheduledAction(at=at, kind=kind, payload=payload))
        self._timers.sort(key=lambda a: a.at)

    def _cancel_timer(self, kind: str) -> None:
        self._timers = [t for t in self._timers if t.kind != kind]

    def next_deadline(self) -> Optional[float]:
        if not self._timers:
            return None
        return self._timers[0].at

    def poll_timers(self, now: float) -> None:
        while self._timers and self._timers[0].at <= now:
            action = self._timers.pop(0)
            self._run_timer(action, now)

    def _run_timer(self, action: ScheduledAction, now: float) -> None:
        if action.kind == "long_press_check":
            if self.browse_state == "pending" and self.phys_touch:
                self.browse_state = "long_press_fired"
                self._start_long_press(self._press_x, self._press_y, now)
        elif action.kind == "tap_up":
            if self._touch_slot_active and self.browse_state != "touch_drag":
                self.sink.emit_touch(
                    [
                        (EV_ABS, ABS_MT_SLOT, 0),
                        (EV_ABS, ABS_MT_TRACKING_ID, -1),
                        (EV_KEY, BTN_TOUCH, 0),
                        (EV_SYN, SYN_REPORT, 0),
                    ]
                )
                self._touch_slot_active = False
                self._last_touch_x = None
                self._last_touch_y = None
                self._maybe_switch_mode()
        elif action.kind == "ptr_btn":
            btn_code, btn_val = action.payload
            self.sink.emit_pointer(
                [
                    (EV_KEY, btn_code, btn_val),
                    (EV_SYN, SYN_REPORT, 0),
                ]
            )
        elif action.kind.startswith("chrome_gesture:"):
            if self.gesture_listener is not None:
                x, y, sx, sy = action.payload
                span_x = max(1, self.abs_x.maximum - self.abs_x.minimum)
                span_y = max(1, self.abs_y.maximum - self.abs_y.minimum)

                def norm(v, lo, span):
                    return round(min(1.0, max(0.0, (v - lo) / span)), 5)

                try:
                    self.gesture_listener(
                        {
                            "type": action.kind.split(":", 1)[1],
                            "x": norm(x, self.abs_x.minimum, span_x),
                            "y": norm(y, self.abs_y.minimum, span_y),
                            "start_x": norm(sx, self.abs_x.minimum, span_x),
                            "start_y": norm(sy, self.abs_y.minimum, span_y),
                        }
                    )
                except Exception:
                    # Gesture delivery must not interrupt the input loop.
                    pass

    def _move_pointer_to(self, x: int, y: int) -> None:
        if self._last_ptr_x == x and self._last_ptr_y == y:
            nudge_x = x + 1 if x < self.abs_x.maximum else max(self.abs_x.minimum, x - 1)
            self.sink.emit_pointer(
                [
                    (EV_ABS, ABS_X, nudge_x),
                    (EV_ABS, ABS_Y, y),
                    (EV_SYN, SYN_REPORT, 0),
                ]
            )
        self.sink.emit_pointer(
            [
                (EV_ABS, ABS_X, x),
                (EV_ABS, ABS_Y, y),
                (EV_SYN, SYN_REPORT, 0),
            ]
        )
        self._last_ptr_x = x
        self._last_ptr_y = y

    def _schedule_chrome_gesture(self, gesture: str, x: int, y: int, start_at: float) -> None:
        # Deliver gestures over the local bridge; no keyboard events are generated.
        self._schedule(start_at, "chrome_gesture:" + gesture, (x, y, self._press_x, self._press_y))

    def _start_long_press(self, x: int, y: int, now: float) -> None:
        """Long press:
        - Inside Chrome (extension active): move pointer to exact pen tip + local bridge "long_press"
          so Chrome shows floating Copy toolbar (on text) or Paste toolbar (on input).
        - Outside Chrome: normal press-and-hold right-click context menu.
        """
        self._move_pointer_to(x, y)
        t = now + self.PTR_MOVE_SETTLE_SEC
        if self.chrome_ext_active:
            self._schedule_chrome_gesture("long_press", x, y, t)
        else:
            self._schedule(t, "ptr_btn", (BTN_RIGHT, 1))
            t += self.CLICK_HOLD_SEC
            self._schedule(t, "ptr_btn", (BTN_RIGHT, 0))

    def _init_scratch_tracker(self, x0: int, x1: int, y0: int, y1: int, now: float) -> None:
        self._sel_dir = 1 if x1 >= x0 else -1
        self._sel_extreme_x = x1
        self._sel_reversals = 0
        self._sel_min_y = min(y0, y1)
        self._sel_max_y = max(y0, y1)
        self._sel_start_time = now

    def _update_scratch_tracker(self, x: int, y: int) -> None:
        self._sel_min_y = min(self._sel_min_y, y)
        self._sel_max_y = max(self._sel_max_y, y)
        leg_min = max(self.SCRATCH_LEG_MIN, self.SCRATCH_LEG_THRESHOLD_FACTOR * self.drag_threshold)
        if self._sel_dir > 0:
            if x > self._sel_extreme_x:
                self._sel_extreme_x = x
            elif self._sel_extreme_x - x >= leg_min:
                self._sel_dir = -1
                self._sel_reversals += 1
                self._sel_extreme_x = x
        else:
            if x < self._sel_extreme_x:
                self._sel_extreme_x = x
            elif x - self._sel_extreme_x >= leg_min:
                self._sel_dir = 1
                self._sel_reversals += 1
                self._sel_extreme_x = x

    def _is_scratch_gesture(self, now: float) -> bool:
        elapsed = now - self._sel_start_time
        span_y = self._sel_max_y - self._sel_min_y
        max_band_y = max(
            self.drag_threshold * self.SCRATCH_BAND_THRESHOLD_FACTOR,
            self.SCRATCH_BAND_SPAN_FACTOR * max(1, self.abs_y.maximum - self.abs_y.minimum),
        )
        return (
            self._sel_reversals >= self.SCRATCH_MIN_REVERSALS
            and elapsed <= self.SCRATCH_MAX_SEC
            and span_y <= max_band_y
        )

    def _next_tid(self) -> int:
        tid = self._tracking_id
        self._tracking_id = 1 if tid >= self.TRACKING_ID_MAX else tid + 1
        return tid

    def _emit_touch_down(self, x: int, y: int) -> None:
        tid = self._next_tid()
        self.sink.emit_touch(
            [
                (EV_ABS, ABS_MT_SLOT, 0),
                (EV_ABS, ABS_MT_TRACKING_ID, tid),
                (EV_ABS, ABS_MT_POSITION_X, x),
                (EV_ABS, ABS_MT_POSITION_Y, y),
                (EV_KEY, BTN_TOUCH, 1),
                (EV_ABS, ABS_X, x),
                (EV_ABS, ABS_Y, y),
                (EV_SYN, SYN_REPORT, 0),
            ]
        )
        self._touch_slot_active = True
        self._last_touch_x = x
        self._last_touch_y = y

    def _emit_touch_move(self, x: int, y: int) -> None:
        evs: List[Event] = []
        if x != self._last_touch_x:
            evs.append((EV_ABS, ABS_MT_POSITION_X, x))
            evs.append((EV_ABS, ABS_X, x))
            self._last_touch_x = x
        if y != self._last_touch_y:
            evs.append((EV_ABS, ABS_MT_POSITION_Y, y))
            evs.append((EV_ABS, ABS_Y, y))
            self._last_touch_y = y
        if evs:
            evs.append((EV_SYN, SYN_REPORT, 0))
            self.sink.emit_touch(evs)

    def _emit_touch_up(self) -> None:
        if self._touch_slot_active:
            self.sink.emit_touch(
                [
                    (EV_ABS, ABS_MT_SLOT, 0),
                    (EV_ABS, ABS_MT_TRACKING_ID, -1),
                    (EV_KEY, BTN_TOUCH, 0),
                    (EV_SYN, SYN_REPORT, 0),
                ]
            )
            self._touch_slot_active = False
            self._last_touch_x = None
            self._last_touch_y = None

    def handle_event(self, ev_type: int, code: int, value: int, now: float) -> None:
        if ev_type == EV_SYN and code == SYN_REPORT:
            frame = self._frame_events
            self._frame_events = []
            self._process_frame(frame, now)
        elif ev_type in (EV_KEY, EV_ABS):
            self._frame_events.append((ev_type, code, value))

    def _process_frame(self, frame: List[Event], now: float) -> None:
        if not frame:
            return

        prev_touch = self.phys_touch
        prev_rubber = self.phys_tool_rubber
        prev_stylus_btn = self.phys_stylus_btn

        for ev_type, code, value in frame:
            if ev_type == EV_ABS:
                if code == ABS_X:
                    self.last_x = value
                elif code == ABS_Y:
                    self.last_y = value
                elif code == ABS_PRESSURE:
                    self.last_pressure = value
            elif ev_type == EV_KEY:
                if code == BTN_TOUCH:
                    self.phys_touch = bool(value)
                elif code == BTN_TOOL_PEN:
                    self.phys_tool_pen = bool(value)
                elif code == BTN_TOOL_RUBBER:
                    self.phys_tool_rubber = bool(value)
                elif code == BTN_STYLUS:
                    self.phys_stylus_btn = bool(value)

        if self.active_mode == "write":
            self._forward_stylus_frame(frame)
            if not self.phys_touch:
                self._maybe_switch_mode()
            return

        # --- BROWSE MODE ---
        if self.phys_tool_rubber or (prev_rubber and not self.phys_tool_rubber):
            if self._touch_slot_active:
                self._emit_touch_up()
            self._cancel_timer("long_press_check")
            self.browse_state = "rubber_passthrough" if self.phys_tool_rubber else "idle"
            self._forward_stylus_frame(frame)
            if not self.phys_touch:
                self._maybe_switch_mode()
            return

        # Side button (BTN_STYLUS) -> always right-click at pen tip
        if self.phys_stylus_btn and not prev_stylus_btn and self.browse_state not in ("touch_drag", "pointer_select"):
            self._cancel_timer("long_press_check")
            if self.browse_state == "pending":
                self.browse_state = "idle"
            self._move_pointer_to(self.last_x, self.last_y)
            self.sink.emit_pointer([(EV_KEY, BTN_RIGHT, 1), (EV_SYN, SYN_REPORT, 0)])
            self._ptr_right_down = True
            return

        if not self.phys_stylus_btn and prev_stylus_btn and self._ptr_right_down:
            self.sink.emit_pointer([(EV_KEY, BTN_RIGHT, 0), (EV_SYN, SYN_REPORT, 0)])
            self._ptr_right_down = False
            self._maybe_switch_mode()
            return

        if self._ptr_right_down:
            return

        if self.phys_touch and not prev_touch:
            self._cancel_timer("tap_up")
            if self._touch_slot_active:
                self._emit_touch_up()
            self.browse_state = "pending"
            self._press_x = self.last_x
            self._press_y = self.last_y
            self._press_time = now
            self._schedule(now + self.long_press_sec, "long_press_check")
            return

        if self.phys_touch and prev_touch:
            if self.browse_state == "pending":
                dx = abs(self.last_x - self._press_x)
                dy = abs(self.last_y - self._press_y)
                dist = math.hypot(dx, dy)
                if dist > self.drag_threshold:
                    self._cancel_timer("long_press_check")
                    # Horizontal initial drag in Chrome -> mouse drag-to-select (no blue handles!)
                    if self.chrome_ext_active and dx > dy * self.HORIZONTAL_SELECT_RATIO:
                        self.browse_state = "pointer_select"
                        self._init_scratch_tracker(self._press_x, self.last_x, self._press_y, self.last_y, now)
                        self._move_pointer_to(self._press_x, self._press_y)
                        self.sink.emit_pointer([(EV_KEY, BTN_LEFT, 1), (EV_SYN, SYN_REPORT, 0)])
                        self._ptr_left_down = True
                        self._move_pointer_to(self.last_x, self.last_y)
                    else:
                        self.browse_state = "touch_drag"
                        self._emit_touch_down(self._press_x, self._press_y)
                        self._emit_touch_move(self.last_x, self.last_y)
            elif self.browse_state == "touch_drag":
                self._emit_touch_move(self.last_x, self.last_y)
            elif self.browse_state == "pointer_select":
                self._update_scratch_tracker(self.last_x, self.last_y)
                self._move_pointer_to(self.last_x, self.last_y)
            return

        if not self.phys_touch and prev_touch:
            self._cancel_timer("long_press_check")
            if self.browse_state == "pending":
                self.browse_state = "idle"
                self._emit_touch_down(self._press_x, self._press_y)
                self._schedule(now + self.TAP_RELEASE_SEC, "tap_up")
                if self.tap_listener is not None:
                    try:
                        self.tap_listener(self._press_x, self._press_y, self.focused_app, self.chrome_ext_active)
                    except Exception:
                        # Tap reporting is best-effort; the click still happens.
                        pass
            elif self.browse_state == "touch_drag":
                self._emit_touch_up()
                self.browse_state = "idle"
                self._maybe_switch_mode()
            elif self.browse_state == "pointer_select":
                if self._ptr_left_down:
                    self.sink.emit_pointer([(EV_KEY, BTN_LEFT, 0), (EV_SYN, SYN_REPORT, 0)])
                    self._ptr_left_down = False
                is_scratch = self._is_scratch_gesture(now)
                self.browse_state = "idle"
                # Notify Chrome extension through the local bridge.
                self._schedule_chrome_gesture(
                    "erase" if is_scratch else "select",
                    self.last_x,
                    self.last_y,
                    now + self.GESTURE_RELEASE_DELAY_SEC,
                )
                self._maybe_switch_mode()
            else:
                self.browse_state = "idle"
                self._maybe_switch_mode()
            return

    def _forward_stylus_frame(self, frame: List[Event]) -> None:
        out: List[Event] = []
        for ev_type, code, value in frame:
            if ev_type == EV_KEY:
                self._vstylus_keys[code] = value
                if value:
                    self._vstylus_active = True
            out.append((ev_type, code, value))
        out.append((EV_SYN, SYN_REPORT, 0))
        self.sink.emit_stylus(out)
        if not any(self._vstylus_keys.values()):
            self._vstylus_active = False
