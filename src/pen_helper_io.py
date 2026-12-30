"""Atomic file writes used by the daemon and the user watcher."""

from __future__ import annotations

import os
from typing import Optional


def atomic_write(
    path: str,
    text: str,
    mode: int = 0o644,
    uid: Optional[int] = None,
    gid: Optional[int] = None,
) -> None:
    """Write *text* to *path* via a sibling temp file and ``os.replace``.

    Failures leave the previous file in place. Callers that currently ignore
    write errors should keep doing so; this helper re-raises ``OSError``.
    """
    tmp = f"{path}.tmp.{os.getpid()}"
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.chmod(tmp, mode)
        if uid is not None or gid is not None:
            os.chown(tmp, uid if uid is not None else -1, gid if gid is not None else -1)
        os.replace(tmp, path)
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
