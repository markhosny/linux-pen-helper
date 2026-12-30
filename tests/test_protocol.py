#!/usr/bin/env python3
"""Tests for runtime-file, daemon-socket, and bridge message formats."""

import json
import os
import tempfile
import unittest

from pen_helper_config import (
    BRIDGE_PORT,
    CONTROL_SOCKET,
    GESTURE_PATH,
    TAP_FILE_NAME,
    UPDATE_SERVER_PORT,
)
from pen_helper_io import atomic_write
from pen_helper_protocol import (
    format_editable,
    format_focus,
    format_mode,
    format_tap,
    parse_daemon_command,
    parse_editable,
    parse_focus,
    parse_mode,
    parse_tap,
)


class TestRuntimeFileProtocol(unittest.TestCase):
    def test_tap_round_trip(self):
        line = format_tap(0.36603, 0.07813, True, 7, "google-chrome")
        self.assertEqual(line, "tap 0.36603 0.07813 1 7 google-chrome\n")
        tap = parse_tap(line)
        self.assertIsNotNone(tap)
        self.assertAlmostEqual(tap.nx, 0.36603)
        self.assertAlmostEqual(tap.ny, 0.07813)
        self.assertTrue(tap.chrome_ext)
        self.assertEqual(tap.seq, "7")
        self.assertEqual(tap.app, "google-chrome")

    def test_tap_rejects_short_or_unknown_records(self):
        self.assertIsNone(parse_tap(""))
        self.assertIsNone(parse_tap("tap 0.1 0.2"))
        self.assertIsNone(parse_tap("move 0.1 0.2 1 3 app"))

    def test_editable_and_mode_and_focus(self):
        self.assertEqual(format_editable(4, True, "grok-bot"), "4 1 grok-bot\n")
        rec = parse_editable("4 0 grok-bot\n")
        self.assertEqual(rec.seq, "4")
        self.assertFalse(rec.editable)
        self.assertEqual(format_mode("WRITE"), "write\n")
        self.assertEqual(parse_mode(" Browse \n"), "browse")
        self.assertEqual(format_focus("google-chrome"), "google-chrome\n")
        self.assertEqual(parse_focus("google-chrome\n"), "google-chrome")

    def test_daemon_commands(self):
        cmd, args = parse_daemon_command("SET browse")
        self.assertEqual(cmd, "SET")
        self.assertEqual(list(args), ["browse"])
        cmd, args = parse_daemon_command("APP write rnote")
        self.assertEqual(cmd, "APP")
        self.assertEqual(list(args), ["write", "rnote"])
        cmd, _args = parse_daemon_command("")
        self.assertEqual(cmd, "GET")

    def test_atomic_write_replaces_contents(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "pen-helper-mode")
            atomic_write(path, "browse\n")
            atomic_write(path, "write\n")
            with open(path, encoding="utf-8") as handle:
                self.assertEqual(handle.read(), "write\n")

    def test_shared_endpoints_are_unchanged(self):
        self.assertEqual(CONTROL_SOCKET, "/run/pen-helper/control.sock")
        self.assertEqual(GESTURE_PATH, "/run/pen-helper/gestures.json")
        self.assertEqual(TAP_FILE_NAME, "pen-helper-tap")
        self.assertEqual(BRIDGE_PORT, 47891)
        self.assertEqual(UPDATE_SERVER_PORT, 47892)

    def test_gesture_file_shape(self):
        payload = {"cursor": "123-1", "events": [{"type": "select", "seq": 1, "id": "123-1", "ts": 1.0}]}
        encoded = json.dumps(payload)
        decoded = json.loads(encoded)
        self.assertEqual(decoded["cursor"], "123-1")
        self.assertEqual(decoded["events"][0]["type"], "select")


if __name__ == "__main__":
    unittest.main()
