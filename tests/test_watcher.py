#!/usr/bin/env python3
"""Watcher tests for editable-field detection, Chrome liveness, and AT-SPI retry."""

import os
import sys
import time
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "src")))
import pen_helper_watcher as w


class FakeStateSet:
    def __init__(self, states):
        self._states = set(states)

    def contains(self, s):
        return s in self._states


class FakeNode:
    def __init__(self, role, states):
        self._role = role
        self._states = FakeStateSet(states)

    def get_role_name(self):
        return self._role

    def get_state_set(self):
        return self._states


class TestWatcherEditable(unittest.TestCase):
    def setUp(self):
        self._orig_edit = w._atspi_state_editable
        self._orig_ro = w._atspi_state_read_only
        w._atspi_state_editable = lambda: "EDITABLE"
        w._atspi_state_read_only = lambda: "READ_ONLY"

    def tearDown(self):
        w._atspi_state_editable = self._orig_edit
        w._atspi_state_read_only = self._orig_ro

    def test_entry_is_editable(self):
        self.assertTrue(w._atspi_node_is_editable(FakeNode("entry", [])))

    def test_readonly_entry_not_editable(self):
        self.assertFalse(w._atspi_node_is_editable(FakeNode("entry", ["READ_ONLY"])))

    def test_contenteditable_paragraph_is_editable(self):
        self.assertTrue(w._atspi_node_is_editable(FakeNode("paragraph", ["EDITABLE"])))

    def test_plain_paragraph_not_editable(self):
        self.assertFalse(w._atspi_node_is_editable(FakeNode("paragraph", [])))

    def test_button_not_editable(self):
        self.assertFalse(w._atspi_node_is_editable(FakeNode("push button", [])))


class TestChromeLiveness(unittest.TestCase):
    def setUp(self):
        w._last_chrome_ping = 0.0
        w._gesture_poll_open = 0
        w._last_gesture_poll = float("-inf")

    def test_idle_page_with_open_gesture_poll_is_alive(self):
        w._last_chrome_ping = time.monotonic() - 600
        w._gesture_poll_begin()
        self.assertTrue(w._chrome_extension_alive())

    def test_recent_ping_is_alive(self):
        w._last_chrome_ping = time.monotonic() - 5
        self.assertTrue(w._chrome_extension_alive())

    def test_between_polls_grace(self):
        w._last_chrome_ping = time.monotonic() - 600
        w._gesture_poll_begin()
        w._gesture_poll_end()
        self.assertTrue(w._chrome_extension_alive())
        self.assertTrue(w._chrome_extension_alive(time.monotonic() + 35))
        self.assertFalse(w._chrome_extension_alive(time.monotonic() + 45))

    def test_never_connected_is_not_alive(self):
        w._last_chrome_ping = time.monotonic() - 600
        self.assertFalse(w._chrome_extension_alive())

    def test_poll_counter_never_negative(self):
        w._gesture_poll_end()
        self.assertEqual(w._gesture_poll_open, 0)


class TestAtspiRetry(unittest.TestCase):
    def test_failed_load_is_retried_later(self):
        w._atspi_mod = None
        w._atspi_next_try = 0.0
        calls = []
        real_import = __builtins__["__import__"] if isinstance(__builtins__, dict) else __builtins__.__import__

        def failing(name, *a, **k):
            if name == "gi":
                calls.append(name)
                raise ImportError("not ready")
            return real_import(name, *a, **k)

        import builtins

        orig = builtins.__import__
        builtins.__import__ = failing
        try:
            self.assertIsNone(w._get_atspi())
            self.assertIsNone(w._get_atspi())
            self.assertEqual(len(calls), 1)
            w._atspi_next_try = 0.0
            w._get_atspi()
            self.assertEqual(len(calls), 2)
        finally:
            builtins.__import__ = orig
            w._atspi_next_try = 0.0


if __name__ == "__main__":
    unittest.main()
