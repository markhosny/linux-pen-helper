#!/usr/bin/env python3
"""Floating Handwriting Pad for Chrome and desktop apps (GTK4)."""

from __future__ import annotations

import os
import sys
import threading
import time
from typing import List, Optional, Tuple

_HERE = os.path.dirname(os.path.abspath(__file__))
for _candidate in (_HERE, os.path.join(_HERE, "src"), "/usr/local/libexec/pen-helper"):
    if os.path.isfile(os.path.join(_candidate, "pen_helper_client.py")):
        if _candidate not in sys.path:
            sys.path.insert(0, _candidate)
        break

import gi  # noqa: E402

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
from gi.repository import Gdk, GLib, Gtk  # noqa: E402

from handwriting_recognizer import RecognitionResult, Stroke, recognize  # noqa: E402
from pen_helper_client import query_daemon  # noqa: E402

# Scratch-to-erase on the pad canvas. These stay independent of the daemon
# tracker because the pad sees widget pixels, not tablet device units.
PAD_SCRATCH_MIN_POINTS = 6
PAD_SCRATCH_MIN_WIDTH = 40
PAD_SCRATCH_MAX_HEIGHT = 95
PAD_SCRATCH_LEG = 16
PAD_SCRATCH_MIN_REVERSALS = 3
PAD_POINT_MIN_DELTA = 1.5
PAD_RECOGNIZE_DELAY_MS = 700
PAD_INSERT_PASTE_DELAY_MS = 240


def _send_daemon(cmd: str) -> None:
    query_daemon(cmd, timeout=0.4, recv_bytes=256)


class HandwritingPadWindow(Gtk.ApplicationWindow):
    def __init__(self, app: Gtk.Application) -> None:
        super().__init__(application=app)
        self.set_title("Pen Handwriting Pad")
        self.set_default_size(700, 320)

        self.lang = "en"  # "en" | "ar"
        self.engine_mode = "auto"  # "auto" (Google + offline fallback) | "offline"
        self.strokes: List[Stroke] = []
        self.current_stroke: Optional[Stroke] = None
        self.t0_ms: int = 0
        self.rec_timer_id: Optional[int] = None
        self.last_committed_len: int = 0
        self.rec_seq: int = 0
        self.undo_stack: List[Tuple[List[Stroke], str]] = []

        # Automatically switch pen-helper to Write mode while this window is active
        self.connect("notify::is-active", self._on_active_changed)
        self.connect("close-request", self._on_close)

        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        root.set_margin_top(10)
        root.set_margin_bottom(10)
        root.set_margin_start(10)
        root.set_margin_end(10)
        self.set_child(root)

        # Row 1: Text preview entry + Language + Online/Offline toggles
        top_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        root.append(top_row)

        self.entry = Gtk.Entry()
        self.entry.set_hexpand(True)
        self.entry.set_placeholder_text("Write below with your pen — text appears here...")
        top_row.append(self.entry)

        self.btn_en = Gtk.ToggleButton(label="EN")
        self.btn_en.set_active(True)
        self.btn_en.connect("toggled", self._on_lang_en)
        top_row.append(self.btn_en)

        self.btn_ar = Gtk.ToggleButton(label="عربي")
        self.btn_ar.set_group(self.btn_en)
        self.btn_ar.connect("toggled", self._on_lang_ar)
        top_row.append(self.btn_ar)

        self.btn_offline = Gtk.ToggleButton(label="Offline")
        self.btn_offline.set_tooltip_text(
            "Off = Google Input Tools (accurate EN/AR cursive). On = Local Tesseract OCR only."
        )
        self.btn_offline.connect("toggled", self._on_offline_toggled)
        top_row.append(self.btn_offline)

        # Row 2: Candidate chips + status
        cand_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        root.append(cand_row)

        self.cand_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        self.cand_box.set_hexpand(True)
        cand_row.append(self.cand_box)

        self.status_lbl = Gtk.Label(label="Ready (Online EN)")
        self.status_lbl.add_css_class("dim-label")
        cand_row.append(self.status_lbl)

        # Row 3: Writing Canvas
        frame = Gtk.Frame()
        frame.set_vexpand(True)
        root.append(frame)

        self.canvas = Gtk.DrawingArea()
        self.canvas.set_content_width(660)
        self.canvas.set_content_height(150)
        self.canvas.set_hexpand(True)
        self.canvas.set_vexpand(True)
        self.canvas.set_draw_func(self._draw_canvas)
        frame.set_child(self.canvas)

        drag = Gtk.GestureDrag()
        drag.connect("drag-begin", self._on_drag_begin)
        drag.connect("drag-update", self._on_drag_update)
        drag.connect("drag-end", self._on_drag_end)
        self.canvas.add_controller(drag)

        # Row 4: Action buttons (Space, Backspace, Clear, Copy, Insert, Insert+Enter)
        btn_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        root.append(btn_row)

        btn_space = Gtk.Button(label="Space")
        btn_space.connect("clicked", self._on_space)
        btn_row.append(btn_space)

        btn_bs = Gtk.Button(label="Backspace")
        btn_bs.connect("clicked", self._on_backspace)
        btn_row.append(btn_bs)

        btn_undo = Gtk.Button(label="Undo")
        btn_undo.connect("clicked", self._on_undo)
        btn_row.append(btn_undo)

        btn_clear = Gtk.Button(label="Clear")
        btn_clear.connect("clicked", self._on_clear)
        btn_row.append(btn_clear)

        spacer = Gtk.Box()
        spacer.set_hexpand(True)
        btn_row.append(spacer)

        btn_copy = Gtk.Button(label="Copy")
        btn_copy.connect("clicked", self._on_copy_only)
        btn_row.append(btn_copy)

        btn_insert = Gtk.Button(label="Insert")
        btn_insert.add_css_class("suggested-action")
        btn_insert.connect("clicked", lambda *_: self._insert_into_app(press_enter=False))
        btn_row.append(btn_insert)

        btn_insert_enter = Gtk.Button(label="Insert + Enter")
        btn_insert_enter.connect("clicked", lambda *_: self._insert_into_app(press_enter=True))
        btn_row.append(btn_insert_enter)

    def _on_active_changed(self, *_args) -> None:
        if self.is_active():
            _send_daemon("APP write pen-handwriting")
        # When the pad loses focus the watcher reports the newly focused app
        # itself. Sending "APP browse" here could land after that report and
        # leave a drawing app stuck in browse mode.

    def _on_close(self, *_args) -> bool:
        # Leave the mode to the watcher, which reports the app that gets focus.
        return False

    def _on_lang_en(self, btn: Gtk.ToggleButton) -> None:
        if btn.get_active():
            self.lang = "en"
            self._update_status("Ready")

    def _on_lang_ar(self, btn: Gtk.ToggleButton) -> None:
        if btn.get_active():
            self.lang = "ar"
            self._update_status("Ready")

    def _on_offline_toggled(self, btn: Gtk.ToggleButton) -> None:
        self.engine_mode = "offline" if btn.get_active() else "auto"
        self._update_status("Ready")

    def _update_status(self, msg: str) -> None:
        mode_tag = "Offline" if self.engine_mode == "offline" else "Online"
        lang_tag = "AR" if self.lang == "ar" else "EN"
        self.status_lbl.set_text(f"{msg} ({mode_tag} {lang_tag})")

    def _now_ms(self) -> int:
        return int(time.monotonic() * 1000)

    def _on_drag_begin(self, _gesture: Gtk.GestureDrag, x: float, y: float) -> None:
        if self.rec_timer_id is not None:
            GLib.source_remove(self.rec_timer_id)
            self.rec_timer_id = None
        if not self.strokes:
            self.t0_ms = self._now_ms()
        self.current_stroke = [(x, y, max(0, self._now_ms() - self.t0_ms))]
        self.strokes.append(self.current_stroke)
        self.canvas.queue_draw()

    def _on_drag_update(self, gesture: Gtk.GestureDrag, dx: float, dy: float) -> None:
        if self.current_stroke is None:
            return
        ok, sx, sy = gesture.get_start_point()
        if not ok:
            return
        x, y = sx + dx, sy + dy
        last_x, last_y, _ = self.current_stroke[-1]
        if abs(x - last_x) + abs(y - last_y) >= PAD_POINT_MIN_DELTA:
            self.current_stroke.append((x, y, max(0, self._now_ms() - self.t0_ms)))
            self.canvas.queue_draw()

    def _is_scratch_stroke(self, st: Stroke) -> bool:
        # Pad scratch uses pixel thresholds, unlike the daemon's device-unit tracker.
        if len(st) < PAD_SCRATCH_MIN_POINTS:
            return False
        xs = [p[0] for p in st]
        ys = [p[1] for p in st]
        if (max(xs) - min(xs)) < PAD_SCRATCH_MIN_WIDTH or (max(ys) - min(ys)) > PAD_SCRATCH_MAX_HEIGHT:
            return False
        direction = 0
        extreme_x = xs[0]
        reversals = 0
        for x in xs[1:]:
            if direction == 0:
                if abs(x - extreme_x) >= PAD_SCRATCH_LEG:
                    direction = 1 if x > extreme_x else -1
                    extreme_x = x
            elif direction > 0:
                if x > extreme_x:
                    extreme_x = x
                elif extreme_x - x >= PAD_SCRATCH_LEG:
                    direction = -1
                    reversals += 1
                    extreme_x = x
            else:
                if x < extreme_x:
                    extreme_x = x
                elif x - extreme_x >= PAD_SCRATCH_LEG:
                    direction = 1
                    reversals += 1
                    extreme_x = x
        return reversals >= PAD_SCRATCH_MIN_REVERSALS

    def _on_undo(self, *_args) -> None:
        if not self.undo_stack:
            return
        prev_strokes, prev_text = self.undo_stack.pop()
        self.strokes = prev_strokes
        self.entry.set_text(prev_text)
        self.canvas.queue_draw()
        self._update_status("Undone")

    def _on_drag_end(self, _gesture: Gtk.GestureDrag, _dx: float, _dy: float) -> None:
        finished = self.current_stroke
        self.current_stroke = None
        if finished and self._is_scratch_stroke(finished):
            # Remove the scratch stroke itself and erase overlapping strokes (or last word if canvas empty)
            prev_strokes = [list(s) for s in self.strokes[:-1]]
            prev_text = self.entry.get_text()
            self.undo_stack.append((prev_strokes, prev_text))
            sx0, sx1 = min(p[0] for p in finished), max(p[0] for p in finished)
            sy0, sy1 = min(p[1] for p in finished), max(p[1] for p in finished)
            kept = []
            erased_any = False
            for s in self.strokes[:-1]:
                bx0, bx1 = min(p[0] for p in s), max(p[0] for p in s)
                by0, by1 = min(p[1] for p in s), max(p[1] for p in s)
                overlaps = not (bx1 < sx0 or bx0 > sx1 or by1 < sy0 or by0 > sy1)
                if overlaps:
                    erased_any = True
                else:
                    kept.append(s)
            self.strokes = kept
            if not erased_any and prev_text.strip():
                parts = prev_text.rstrip().rsplit(" ", 1)
                self.entry.set_text(parts[0] + " " if len(parts) > 1 else "")
                self.entry.set_position(-1)
            self.canvas.queue_draw()
            self._update_status("Erased")
            return
        self.canvas.queue_draw()
        if self.rec_timer_id is not None:
            GLib.source_remove(self.rec_timer_id)
        self.rec_timer_id = GLib.timeout_add(PAD_RECOGNIZE_DELAY_MS, self._trigger_recognition)

    def _trigger_recognition(self) -> bool:
        self.rec_timer_id = None
        if not self.strokes:
            return False
        strokes_copy = [list(s) for s in self.strokes]
        w = max(200, self.canvas.get_width())
        h = max(100, self.canvas.get_height())
        lang = self.lang
        mode = self.engine_mode
        self.rec_seq += 1
        seq = self.rec_seq
        self._update_status("Recognizing...")

        def worker() -> None:
            res = recognize(strokes_copy, w, h, lang=lang, mode=mode)
            GLib.idle_add(self._on_recognized, seq, res)

        threading.Thread(target=worker, daemon=True).start()
        return False

    def _on_recognized(self, seq: int, res: RecognitionResult) -> bool:
        if seq != self.rec_seq:
            return False
        # Clear old candidate chips
        child = self.cand_box.get_first_child()
        while child is not None:
            nxt = child.get_next_sibling()
            self.cand_box.remove(child)
            child = nxt

        if res.candidates:
            top = res.candidates[0]
            self._append_word(top)
            for cand in res.candidates[:5]:
                btn = Gtk.Button(label=cand)
                btn.connect("clicked", lambda _b, c=cand: self._replace_last_word(c))
                self.cand_box.append(btn)
            # Clear canvas for next word automatically
            self.strokes.clear()
            self.canvas.queue_draw()
            eng = "Offline OCR" if "tesseract" in res.engine else "Google"
            self._update_status(f"Recognized via {eng}")
        else:
            self._update_status(f"No match ({res.error or 'try again'})")
        return False

    def _append_word(self, word: str) -> None:
        cur = self.entry.get_text()
        sep = " " if cur and not cur.endswith(" ") else ""
        added = sep + word
        self.last_committed_len = len(added)
        self.entry.set_text(cur + added)
        self.entry.set_position(-1)

    def _replace_last_word(self, word: str) -> None:
        cur = self.entry.get_text()
        if self.last_committed_len > 0 and len(cur) >= self.last_committed_len:
            base = cur[: -self.last_committed_len]
        else:
            base = cur
        sep = " " if base and not base.endswith(" ") else ""
        added = sep + word
        self.last_committed_len = len(added)
        self.entry.set_text(base + added)
        self.entry.set_position(-1)

    def _on_space(self, *_args) -> None:
        cur = self.entry.get_text()
        self.entry.set_text(cur + " ")
        self.entry.set_position(-1)
        self.last_committed_len = 0

    def _on_backspace(self, *_args) -> None:
        cur = self.entry.get_text()
        if cur:
            self.entry.set_text(cur[:-1])
            self.entry.set_position(-1)
            self.last_committed_len = 0

    def _on_clear(self, *_args) -> None:
        self.strokes.clear()
        self.current_stroke = None
        self.entry.set_text("")
        self.last_committed_len = 0
        self.canvas.queue_draw()
        self._update_status("Cleared")

    def _set_clipboard(self, text: str) -> None:
        display = Gdk.Display.get_default()
        if display is not None:
            display.get_clipboard().set(text)

    def _on_copy_only(self, *_args) -> None:
        text = self.entry.get_text()
        if text:
            self._set_clipboard(text)
            self._update_status("Copied to clipboard")

    def _insert_into_app(self, press_enter: bool = False) -> None:
        text = self.entry.get_text()
        if not text:
            return
        self._set_clipboard(text)
        self.entry.set_text("")
        self.strokes.clear()
        self.last_committed_len = 0
        self.canvas.queue_draw()
        # Return focus to the previously focused window (Chrome) and paste via virtual keyboard
        _send_daemon("APP browse")
        self.minimize()
        cmd = "PASTE_ENTER" if press_enter else "PASTE"
        GLib.timeout_add(PAD_INSERT_PASTE_DELAY_MS, lambda: (_send_daemon(cmd), False)[1])

    def _draw_canvas(self, _area: Gtk.DrawingArea, cr, width: int, height: int) -> None:
        # Clean notepad paper background
        cr.set_source_rgb(0.99, 0.99, 0.98)
        cr.rectangle(0, 0, width, height)
        cr.fill()

        # Subtle baseline guide
        cr.set_source_rgba(0.55, 0.65, 0.80, 0.35)
        cr.set_line_width(1.0)
        base_y = height * 0.72
        cr.move_to(16, base_y)
        cr.line_to(width - 16, base_y)
        cr.stroke()

        # Ink strokes
        cr.set_source_rgb(0.08, 0.12, 0.22)
        cr.set_line_width(3.2)
        cr.set_line_cap(1)  # CAIRO_LINE_CAP_ROUND
        cr.set_line_join(1)  # CAIRO_LINE_JOIN_ROUND
        for st in self.strokes:
            if not st:
                continue
            if len(st) == 1:
                x, y, _ = st[0]
                cr.arc(x, y, 1.8, 0, 6.283)
                cr.fill()
            else:
                cr.move_to(st[0][0], st[0][1])
                for x, y, _ in st[1:]:
                    cr.line_to(x, y)
                cr.stroke()


class HandwritingPadApp(Gtk.Application):
    def __init__(self) -> None:
        super().__init__(application_id="local.penhelper.PenHandwritingPad")
        self.win: Optional[HandwritingPadWindow] = None

    def do_activate(self) -> None:
        if self.win is None:
            self.win = HandwritingPadWindow(self)
        self.win.present()


def main() -> int:
    app = HandwritingPadApp()
    return app.run(sys.argv)


if __name__ == "__main__":
    sys.exit(main())
