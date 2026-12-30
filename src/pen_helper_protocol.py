"""Parse and format the space-separated runtime files and daemon commands.

These helpers describe the on-disk and socket contracts. Callers should keep
using the same field order and spelling so installed components stay compatible.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Sequence

from pen_helper_config import TAP_RECORD_KIND


@dataclass(frozen=True)
class TapRecord:
    nx: float
    ny: float
    chrome_ext: bool
    seq: str
    app: str
    raw: str


@dataclass(frozen=True)
class EditableRecord:
    seq: str
    editable: bool
    app: str


def format_focus(wm_class: str) -> str:
    return (wm_class or "unknown") + "\n"


def parse_focus(text: str) -> Optional[str]:
    line = (text or "").strip().splitlines()[0].strip() if text and text.strip() else ""
    return line or None


def format_mode(mode: str) -> str:
    return mode.strip().lower() + "\n"


def parse_mode(text: str) -> str:
    return (text or "").strip().lower()


def format_tap(nx: float, ny: float, chrome_ext: bool, seq: int | str, app: str) -> str:
    safe_app = (app or "").replace("\n", " ")[:60]
    return f"{TAP_RECORD_KIND} {nx:.5f} {ny:.5f} {1 if chrome_ext else 0} {seq} {safe_app}\n"


def parse_tap(text: str) -> Optional[TapRecord]:
    raw = (text or "").strip()
    if not raw:
        return None
    parts = raw.split()
    if len(parts) < 5 or parts[0] != TAP_RECORD_KIND:
        return None
    try:
        nx = float(parts[1])
        ny = float(parts[2])
    except ValueError:
        return None
    # Match the historical split: only the first app token is kept.
    app = parts[5] if len(parts) >= 6 else ""
    return TapRecord(
        nx=nx,
        ny=ny,
        chrome_ext=parts[3] in ("1", "true", "on"),
        seq=parts[4],
        app=app,
        raw=raw,
    )


def format_editable(seq: str | int, editable: bool, app: str) -> str:
    return f"{seq} {1 if editable else 0} {app}\n"


def parse_editable(text: str) -> Optional[EditableRecord]:
    parts = (text or "").strip().split()
    if len(parts) < 2:
        return None
    app = parts[2] if len(parts) >= 3 else ""
    return EditableRecord(seq=parts[0], editable=parts[1] == "1", app=app)


def parse_daemon_command(raw: str) -> tuple[str, Sequence[str]]:
    parts = (raw or "").strip().split(None, 2)
    cmd = parts[0].upper() if parts else "GET"
    return cmd, parts[1:]
