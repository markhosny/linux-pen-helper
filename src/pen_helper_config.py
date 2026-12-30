"""Shared paths, ports, and command names for Linux Pen Helper.

Install paths, service names, and protocol strings stay centralized here so the
daemon, watcher, control tool, handwriting pad, and Chrome helpers do not drift.
"""

from __future__ import annotations

import os

# Unix socket spoken by the root daemon.
CONTROL_SOCKET = "/run/pen-helper/control.sock"
GESTURE_PATH = "/run/pen-helper/gestures.json"

# Per-user runtime files under $XDG_RUNTIME_DIR (usually /run/user/<uid>).
FOCUS_FILE_NAME = "pen-helper-focus"
TAP_FILE_NAME = "pen-helper-tap"
MODE_FILE_NAME = "pen-helper-mode"
EDITABLE_FILE_NAME = "pen-helper-editable"

# Local-only network endpoints.
BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = 47891
UPDATE_SERVER_PORT = 47892

# User configuration created by the installer.
CONFIG_DIR = os.path.expanduser("~/.config/pen-helper")
TOKEN_PATH = os.path.join(CONFIG_DIR, "bridge-token")
CHROME_EXT_STATE_DIR = os.path.join(CONFIG_DIR, "chrome-ext")

# Existing install locations. Do not rename: services and desktop files use them.
LIBEXEC_DIR = "/usr/local/libexec/pen-helper"
CTL_BIN = "/usr/local/bin/pen-helper-ctl"
HANDWRITING_PAD_BIN = "/usr/local/bin/pen-handwriting-pad"

# Chrome unpacked sources still live in the historical Documents folder so
# upgrades keep packing the same tree the watcher already monitors.
CHROME_SOURCE_DIRNAME = os.path.join("Documents", "Pen-Chrome-Helper")
CHROME_INSTALLER_DIR = os.path.expanduser("~/.local/share/pen-helper-installer/chrome-install")

# Daemon control verbs. The socket protocol is a single text line plus JSON reply.
CMD_GET = "GET"
CMD_STATUS = "STATUS"
CMD_SET = "SET"
CMD_TOGGLE = "TOGGLE"
CMD_APP = "APP"
CMD_CHROME_EXT = "CHROME_EXT"
CMD_PASTE = "PASTE"
CMD_PASTE_ENTER = "PASTE_ENTER"
CMD_COPY = "COPY"

# Bridge routes used by the Chrome extension.
BRIDGE_TOKEN_HEADER = "X-Pen-Helper-Token"
ROUTE_GESTURE = "/gesture"
ROUTE_CHROME_ACTIVE = "/chrome-active"
ROUTE_OPEN_PAD = "/open-pad"
ROUTE_PASTE = "/paste"
ROUTE_COPY = "/copy"

# Runtime-file record prefixes.
TAP_RECORD_KIND = "tap"

# AT-SPI hit testing currently floors the screen size at this laptop panel.
# Changing these values would change which widgets are considered under a tap.
ATSPI_MIN_SCREEN_WIDTH = 1366
ATSPI_MIN_SCREEN_HEIGHT = 768

# Chrome address-bar hit box, in window-relative pixels. Fullscreen is excluded.
ADDRESS_BAR_MIN_Y = 24
ADDRESS_BAR_MAX_Y = 108
ADDRESS_BAR_MIN_X = 80
ADDRESS_BAR_RIGHT_INSET = 120

# Electron launchers the installer may wrap with Wayland IME flags.
ELECTRON_LAUNCHER_NAMES = (
    "grok-bot.desktop",
    "code.desktop",
    "obsidian.desktop",
    "discord.desktop",
    "slack.desktop",
)

WRITING_APPS = (
    "rnote",
    "xournalpp",
    "xournal",
    "krita",
    "gimp",
    "inkscape",
    "pinta",
    "mypaint",
    "lorien",
    "blender",
    "styluslabs",
    "sdraw",
)

FOCUS_ONLY_WRITING_APPS = WRITING_APPS + (
    "penhandwritingpad",
    "pen-handwriting",
)


def runtime_dir(uid: int | None = None) -> str:
    """Return the desktop user's runtime directory."""
    if uid is None:
        env = os.environ.get("XDG_RUNTIME_DIR")
        if env:
            return env
        uid = os.getuid()
    return f"/run/user/{uid}"


def runtime_file(name: str, uid: int | None = None) -> str:
    return os.path.join(runtime_dir(uid), name)


def chrome_source_dir(home: str | None = None) -> str:
    root = home if home is not None else os.path.expanduser("~")
    return os.path.join(root, CHROME_SOURCE_DIRNAME)
