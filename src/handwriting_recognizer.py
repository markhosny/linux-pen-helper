#!/usr/bin/env python3
"""Handwriting recognition engine for Pen Handwriting Pad.

- Online mode (default): Google Input Tools stroke recognizer
  (https://inputtools.google.com/request) — supports cursive English & Arabic
  with top-5 candidates, no API key or account required.
- Offline mode (and automatic fallback): local Tesseract OCR over a pure-Python
  PGM rasterization of the pen strokes (eng / ara).
"""

from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import List, Sequence, Tuple

Stroke = List[Tuple[float, float, int]]  # list of (x, y, t_ms)


@dataclass
class RecognitionResult:
    candidates: List[str]
    engine: str  # "google-online" | "tesseract-offline" | "none"
    error: str = ""


def recognize_online(
    strokes: Sequence[Stroke],
    width: int,
    height: int,
    lang: str = "en",
    timeout: float = 4.0,
) -> RecognitionResult:
    if not strokes:
        return RecognitionResult([], "google-online")

    ink = []
    for st in strokes:
        if not st:
            continue
        xs = [int(round(p[0])) for p in st]
        ys = [int(round(p[1])) for p in st]
        ts = [int(p[2]) for p in st]
        ink.append([xs, ys, ts])

    if not ink:
        return RecognitionResult([], "google-online")

    itc = "ar-t-i0-handwrit" if lang == "ar" else "en-t-i0-handwrit"
    url = f"https://inputtools.google.com/request?itc={itc}&app=demopage"
    payload = {
        "options": "enable_pre_space",
        "requests": [
            {
                "writing_guide": {
                    "writing_area_width": int(width),
                    "writing_area_height": int(height),
                },
                "ink": ink,
                "language": "ar" if lang == "ar" else "en",
            }
        ],
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if isinstance(data, list) and len(data) >= 2 and data[0] == "SUCCESS":
            cands = data[1][0][1]
            cleaned = [c.strip() for c in cands if isinstance(c, str) and c.strip()]
            return RecognitionResult(cleaned[:6], "google-online")
        return RecognitionResult([], "google-online", error="unexpected response")
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, IndexError) as exc:
        return RecognitionResult([], "google-online", error=str(exc))


def render_strokes_pgm(
    strokes: Sequence[Stroke], width: int, height: int, radius: int = 3
) -> bytes:
    """Render strokes into an 8-bit grayscale PGM image (white background, black ink)."""
    w = max(64, int(width))
    h = max(64, int(height))
    buf = bytearray([255]) * (w * h)

    def dot(cx: int, cy: int) -> None:
        r2 = radius * radius
        y0 = max(0, cy - radius)
        y1 = min(h - 1, cy + radius)
        x0 = max(0, cx - radius)
        x1 = min(w - 1, cx + radius)
        for yy in range(y0, y1 + 1):
            dy2 = (yy - cy) * (yy - cy)
            row = yy * w
            for xx in range(x0, x1 + 1):
                if (xx - cx) * (xx - cx) + dy2 <= r2:
                    buf[row + xx] = 0

    for st in strokes:
        if not st:
            continue
        if len(st) == 1:
            dot(int(st[0][0]), int(st[0][1]))
            continue
        for i in range(len(st) - 1):
            x0, y0, _ = st[i]
            x1, y1, _ = st[i + 1]
            steps = max(1, int(math.hypot(x1 - x0, y1 - y0)))
            for s in range(steps + 1):
                t = s / steps
                dot(int(round(x0 + (x1 - x0) * t)), int(round(y0 + (y1 - y0) * t)))

    header = f"P5\n{w} {h}\n255\n".encode("ascii")
    return header + bytes(buf)


def recognize_offline(
    strokes: Sequence[Stroke], width: int, height: int, lang: str = "en"
) -> RecognitionResult:
    if not strokes:
        return RecognitionResult([], "tesseract-offline")
    if not shutil.which("tesseract"):
        return RecognitionResult([], "tesseract-offline", error="tesseract not installed")

    pgm = render_strokes_pgm(strokes, width, height)
    tess_lang = "ara" if lang == "ar" else "eng"
    tmp_path = ""
    try:
        with tempfile.NamedTemporaryFile(suffix=".pgm", delete=False) as tf:
            tf.write(pgm)
            tmp_path = tf.name
        proc = subprocess.run(
            ["tesseract", tmp_path, "stdout", "-l", tess_lang, "--psm", "7"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        text = " ".join(proc.stdout.strip().split())
        cands = [text] if text else []
        return RecognitionResult(cands, "tesseract-offline")
    except Exception as exc:
        return RecognitionResult([], "tesseract-offline", error=str(exc))
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def recognize(
    strokes: Sequence[Stroke],
    width: int,
    height: int,
    lang: str = "en",
    mode: str = "auto",
) -> RecognitionResult:
    if mode == "offline":
        return recognize_offline(strokes, width, height, lang)
    res = recognize_online(strokes, width, height, lang)
    if res.candidates or mode == "online":
        return res
    # Fallback to offline Tesseract if online fails (e.g. no internet)
    off = recognize_offline(strokes, width, height, lang)
    if off.candidates:
        return off
    return res if res.error else off
