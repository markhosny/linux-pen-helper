#!/usr/bin/env python3
"""Unit tests for PenStateMachine gestures and mode switching."""

import unittest
from typing import List, Tuple

from pen_helper_core import PenStateMachine
from uinput_evdev import (
    ABS_PRESSURE,
    ABS_X,
    ABS_Y,
    BTN_LEFT,
    BTN_RIGHT,
    BTN_STYLUS,
    BTN_TOOL_PEN,
    BTN_TOUCH,
    EV_ABS,
    EV_KEY,
    EV_SYN,
    SYN_REPORT,
    AbsInfo,
)


class RecordingSink:
    def __init__(self) -> None:
        self.touch: List[List[Tuple[int, int, int]]] = []
        self.stylus: List[List[Tuple[int, int, int]]] = []
        self.pointer: List[List[Tuple[int, int, int]]] = []
        self.keyboard: List[List[Tuple[int, int, int]]] = []

    def emit_touch(self, events):
        self.touch.append(list(events))

    def emit_stylus(self, events):
        self.stylus.append(list(events))

    def emit_pointer(self, events):
        self.pointer.append(list(events))

    def emit_keyboard(self, events):
        self.keyboard.append(list(events))

    def all_touch(self):
        return [e for f in self.touch for e in f]

    def all_stylus(self):
        return [e for f in self.stylus for e in f]

    def all_pointer(self):
        return [e for f in self.pointer for e in f]

    def all_keyboard(self):
        return [e for f in self.keyboard for e in f]


def send_frame(sm: PenStateMachine, events: List[Tuple[int, int, int]], now: float) -> None:
    for ev_type, code, val in events:
        sm.handle_event(ev_type, code, val, now)
    sm.handle_event(EV_SYN, SYN_REPORT, 0, now)
    sm.poll_timers(now)


class TestPenStateMachine(unittest.TestCase):
    def setUp(self) -> None:
        self.sink = RecordingSink()
        self.abs_x = AbsInfo(0, 0, 25600, 0, 0, 100)
        self.abs_y = AbsInfo(0, 0, 14400, 0, 0, 100)
        self.sm = PenStateMachine(self.sink, self.abs_x, self.abs_y, drag_threshold=300, long_press_sec=0.5)
        self.gestures = []
        self.sm.gesture_listener = self.gestures.append

    def test_vertical_drag_in_chrome_scrolls_via_touch(self) -> None:
        self.sm.set_chrome_ext_active(True)
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_ABS, ABS_X, 5000), (EV_ABS, ABS_Y, 4000)], now=1.0)
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 1)], now=1.05)
        send_frame(self.sm, [(EV_ABS, ABS_X, 5050), (EV_ABS, ABS_Y, 4600)], now=1.08)
        self.assertEqual(self.sm.browse_state, "touch_drag")
        self.assertIn((EV_KEY, BTN_TOUCH, 1), self.sink.all_touch())
        self.assertEqual(self.sink.pointer, [])

    def test_horizontal_drag_in_chrome_selects_via_pointer_and_opens_toolbar(self) -> None:
        self.sm.set_chrome_ext_active(True)
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_ABS, ABS_X, 5000), (EV_ABS, ABS_Y, 4000)], now=1.0)
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 1)], now=1.05)
        # Move horizontally first -> enters pointer_select (no touch handles!)
        send_frame(self.sm, [(EV_ABS, ABS_X, 5600), (EV_ABS, ABS_Y, 4030)], now=1.08)
        self.assertEqual(self.sm.browse_state, "pointer_select")
        self.assertEqual(self.sink.touch, [])
        self.assertIn((EV_KEY, BTN_LEFT, 1), self.sink.all_pointer())
        # Can now extend downward onto next line!
        send_frame(self.sm, [(EV_ABS, ABS_X, 6200), (EV_ABS, ABS_Y, 4800)], now=1.20)
        # Lift pen -> releases BTN_LEFT and sends a selection gesture
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 0)], now=1.30)
        self.sm.poll_timers(1.60)
        self.assertIn((EV_KEY, BTN_LEFT, 0), self.sink.all_pointer())
        self.assertEqual([g["type"] for g in self.gestures], ["select"])
        self.assertEqual(self.sink.all_keyboard(), [])

    def test_scratch_to_erase_sends_erase_gesture(self) -> None:
        self.sm.set_chrome_ext_active(True)
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_ABS, ABS_X, 5000), (EV_ABS, ABS_Y, 4000)], now=1.0)
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 1)], now=1.05)
        # Scribble right -> left -> right -> left (3 reversals)
        send_frame(self.sm, [(EV_ABS, ABS_X, 5800), (EV_ABS, ABS_Y, 4010)], now=1.10)
        send_frame(self.sm, [(EV_ABS, ABS_X, 5000), (EV_ABS, ABS_Y, 4050)], now=1.20)
        send_frame(self.sm, [(EV_ABS, ABS_X, 5800), (EV_ABS, ABS_Y, 4020)], now=1.30)
        send_frame(self.sm, [(EV_ABS, ABS_X, 5000), (EV_ABS, ABS_Y, 4060)], now=1.40)
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 0)], now=1.45)
        self.sm.poll_timers(1.80)
        self.assertEqual([g["type"] for g in self.gestures], ["erase"])
        self.assertEqual(self.sink.all_keyboard(), [])

    def test_long_press_chrome_sends_long_press_gesture(self) -> None:
        self.sm.set_chrome_ext_active(True)
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_ABS, ABS_X, 8000), (EV_ABS, ABS_Y, 6000)], now=2.0)
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 1)], now=2.05)
        self.sm.poll_timers(2.56)
        self.sm.poll_timers(3.0)
        self.assertNotIn((EV_KEY, BTN_RIGHT, 1), self.sink.all_pointer())
        self.assertEqual(self.sink.all_keyboard(), [])
        self.assertEqual([g["type"] for g in self.gestures], ["long_press"])
        self.assertAlmostEqual(self.gestures[0]["x"], 8000 / 25600, places=4)
        self.assertAlmostEqual(self.gestures[0]["y"], 6000 / 14400, places=4)

    def test_long_press_outside_chrome_opens_right_click_menu(self) -> None:
        self.sm.set_chrome_ext_active(False)
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_ABS, ABS_X, 8000), (EV_ABS, ABS_Y, 6000)], now=2.0)
        send_frame(self.sm, [(EV_KEY, BTN_TOUCH, 1)], now=2.05)
        self.sm.poll_timers(2.56)
        self.sm.poll_timers(3.0)
        self.assertIn((EV_KEY, BTN_RIGHT, 1), self.sink.all_pointer())
        self.assertIn((EV_KEY, BTN_RIGHT, 0), self.sink.all_pointer())
        self.assertEqual(self.sink.keyboard, [])

    def test_side_button_remains_right_click(self) -> None:
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_ABS, ABS_X, 3000), (EV_ABS, ABS_Y, 2000)], now=1.0)
        send_frame(self.sm, [(EV_KEY, BTN_STYLUS, 1)], now=1.05)
        send_frame(self.sm, [(EV_KEY, BTN_STYLUS, 0)], now=1.10)
        self.assertIn((EV_KEY, BTN_RIGHT, 1), self.sink.all_pointer())

    def test_write_mode_passthrough(self) -> None:
        self.sm.set_app_mode("write", "rnote")
        send_frame(self.sm, [(EV_KEY, BTN_TOOL_PEN, 1), (EV_KEY, BTN_TOUCH, 1), (EV_ABS, ABS_PRESSURE, 2048)], now=1.0)
        self.assertIn((EV_ABS, ABS_PRESSURE, 2048), self.sink.all_stylus())


if __name__ == "__main__":
    unittest.main()
