"""Client for the pen-helper daemon Unix socket."""

from __future__ import annotations

import json
import socket
from typing import Any, Dict, Optional

from pen_helper_config import CONTROL_SOCKET


def query_daemon(
    cmd: str,
    timeout: float = 0.5,
    recv_bytes: int = 1024,
    sock_path: str = CONTROL_SOCKET,
) -> Optional[str]:
    """Send one command line and return the raw reply, or ``None`` on I/O error."""
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(timeout)
            sock.connect(sock_path)
            sock.sendall((cmd.strip() + "\n").encode("utf-8"))
            data = sock.recv(recv_bytes)
        return data.decode("utf-8", "replace").strip()
    except OSError:
        return None


def send_daemon(
    cmd: str,
    timeout: float = 0.5,
    recv_bytes: int = 1024,
    sock_path: str = CONTROL_SOCKET,
) -> bool:
    """Return True if the daemon accepted the connection and sent a reply."""
    return query_daemon(cmd, timeout=timeout, recv_bytes=recv_bytes, sock_path=sock_path) is not None


def query_daemon_json(
    cmd: str,
    timeout: float = 1.0,
    recv_bytes: int = 512,
    sock_path: str = CONTROL_SOCKET,
) -> Dict[str, Any]:
    """Send a command and parse the JSON status object.

    Unlike :func:`query_daemon`, connection errors propagate so the CLI can
    print the original failure.
    """
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.settimeout(timeout)
        sock.connect(sock_path)
        sock.sendall((cmd.strip() + "\n").encode("utf-8"))
        data = sock.recv(recv_bytes).decode("utf-8", "replace").strip()
    return json.loads(data) if data else {}
