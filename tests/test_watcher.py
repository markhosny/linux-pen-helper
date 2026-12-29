#!/usr/bin/env python3
import sys
import unittest
import os
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'src')))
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


if __name__ == "__main__":
    unittest.main()
