#!/usr/bin/env python3
"""Unit tests for handwriting_recognizer (online EN/AR + PGM renderer)."""

import unittest
from handwriting_recognizer import recognize_online, render_strokes_pgm


class TestHandwritingRecognizer(unittest.TestCase):
    def test_pgm_rasterizer(self) -> None:
        strokes = [[(10.0, 20.0, 0), (50.0, 20.0, 40)]]
        pgm = render_strokes_pgm(strokes, 100, 80)
        hdr = b"P5\n100 80\n255\n"
        self.assertTrue(pgm.startswith(hdr))
        self.assertEqual(len(pgm), len(hdr) + 100 * 80)
        self.assertIn(0, pgm[len(hdr):])

    def test_online_english_sample(self) -> None:
        h1 = [(50, 40, 0), (50, 80, 30), (50, 120, 60), (50, 160, 90)]
        h2 = [(50, 105, 120), (70, 95, 150), (90, 100, 180), (95, 130, 210), (95, 160, 240)]
        i1 = [(130, 100, 300), (130, 130, 330), (130, 160, 360)]
        i2 = [(130, 75, 400), (132, 77, 420)]
        res = recognize_online([h1, h2, i1, i2], 600, 220, lang="en")
        self.assertEqual(res.engine, "google-online")
        self.assertTrue(any(c.lower() == "hi" for c in res.candidates), f"got {res.candidates}")

    def test_online_arabic_sample(self) -> None:
        ba_body = [(260, 110, 0), (255, 135, 40), (230, 145, 80), (190, 145, 120), (150, 135, 160), (140, 115, 200)]
        ba_dot = [(195, 168, 260), (198, 170, 280)]
        res = recognize_online([ba_body, ba_dot], 600, 220, lang="ar")
        self.assertEqual(res.engine, "google-online")
        self.assertIn("ب", res.candidates, f"got {res.candidates}")


if __name__ == "__main__":
    unittest.main()
