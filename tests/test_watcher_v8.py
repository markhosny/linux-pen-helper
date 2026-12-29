
#!/usr/bin/env python3
"""Watcher tests for Chrome-extension liveness and AT-SPI retry (v8)."""
import os
import sys
import time
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'src')))
import pen_helper_watcher as w


class TestChromeLiveness(unittest.TestCase):
    def setUp(self):
        w._last_chrome_ping = 0.0
        w._gesture_poll_open = 0
        w._last_gesture_poll = float("-inf")

    def test_idle_page_with_open_gesture_poll_is_alive(self):
        # Page ping happened long ago (user idle > 30 s), but the background
        # worker still holds its /gesture long-poll open.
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
            self.assertIsNone(w._get_atspi())  # within retry window: no new attempt
            self.assertEqual(len(calls), 1)
            w._atspi_next_try = 0.0  # retry window passed
            w._get_atspi()
            self.assertEqual(len(calls), 2)
        finally:
            builtins.__import__ = orig
            w._atspi_next_try = 0.0


if __name__ == "__main__":
    unittest.main()
