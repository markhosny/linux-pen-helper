#!/usr/bin/env bash
# Linux Pen Helper one-line installer (bootstrap).
#
#   curl -fsSL https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash
#   wget -qO- https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash
#
# Downloads the pinned release archive, checks its SHA-256 against the checksum
# embedded below, extracts it for the current user, and runs ./install.sh.
#
# Options (pass after "bash -s --" when piping):
#   --force     continue even if the GNOME 46 / Wayland / apt checks fail
#   --help      show this help
#
# Made by: Mark Hosny
set -euo pipefail

VERSION="1.0.1"
ARCHIVE="linux-pen-helper-$VERSION.tar.gz"
TOPDIR="linux-pen-helper-$VERSION"
RELEASE_URL="https://github.com/markhosny/linux-pen-helper/releases/download/v$VERSION/$ARCHIVE"
# SHA-256 of $ARCHIVE. get.sh is not part of the archive, so this value stays valid.
SHA256="418542b4707a2c655f8707e619ac6ae61d2435818b8bef019718e645b9f76756"

FORCE=0
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    -h|--help)
      cat <<USAGE
Linux Pen Helper $VERSION installer

Usage:
  curl -fsSL https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash
  curl -fsSL https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash -s -- --force
  wget -qO- https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash
  wget -qO- https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash -s -- --force

  --force   install even if GNOME 46, Wayland, or apt is not detected
USAGE
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (try --help)" >&2
      exit 2
      ;;
  esac
done

die() {
  echo "Linux Pen Helper: $*" >&2
  exit 1
}

# ---------------------------------------------------------------- user check
if [[ "$(id -u)" -eq 0 ]]; then
  die "please run this as your normal desktop user, not as root or with sudo.
The installer asks for administrator approval itself when it needs it."
fi

if [[ -z "${HOME:-}" || ! -d "$HOME" ]]; then
  die "HOME is not set to an existing directory."
fi

# ------------------------------------------------------- environment checks
problems=()

if [[ "$(uname -s)" != "Linux" ]]; then
  problems+=("This is not Linux ($(uname -s)). Linux Pen Helper only runs on Linux.")
fi

if ! command -v apt-get >/dev/null 2>&1; then
  problems+=("apt-get was not found. The installer needs apt (Debian, Ubuntu, Zorin OS, and similar).")
fi

session_type="${XDG_SESSION_TYPE:-}"
if [[ -z "$session_type" ]] && command -v loginctl >/dev/null 2>&1; then
  sid="${XDG_SESSION_ID:-}"
  if [[ -z "$sid" ]]; then
    sid="$(loginctl show-user "$(id -u)" -p Display --value 2>/dev/null || true)"
  fi
  if [[ -n "$sid" ]]; then
    session_type="$(loginctl show-session "$sid" -p Type --value 2>/dev/null || true)"
  fi
fi
if [[ "$session_type" != "wayland" ]]; then
  if [[ -z "$session_type" && -n "${WAYLAND_DISPLAY:-}" ]]; then
    : # Wayland display present, session type unknown: accept
  else
    problems+=("This is not a Wayland session (detected: ${session_type:-unknown}). Log in to a GNOME session on Wayland.")
  fi
fi

desktop="${XDG_CURRENT_DESKTOP:-}"
if [[ -n "$desktop" && "${desktop^^}" != *GNOME* ]]; then
  problems+=("This desktop is $desktop, not GNOME. Linux Pen Helper needs GNOME 46.")
fi

gnome_version=""
if command -v gnome-shell >/dev/null 2>&1; then
  gnome_version="$(gnome-shell --version 2>/dev/null | grep -oE '[0-9]+' | head -n1 || true)"
fi
if [[ -z "$gnome_version" ]]; then
  problems+=("GNOME Shell was not found. Linux Pen Helper needs GNOME 46.")
elif [[ "$gnome_version" != "46" ]]; then
  problems+=("GNOME Shell $gnome_version was found, but Linux Pen Helper is built for GNOME 46.")
fi

if (( ${#problems[@]} )); then
  if (( FORCE )); then
    echo "Warning: continuing because --force was given:" >&2
    printf '  - %s\n' "${problems[@]}" >&2
  else
    echo "Linux Pen Helper cannot be installed on this computer:" >&2
    printf '  - %s\n' "${problems[@]}" >&2
    echo "It is built for Linux desktops running GNOME 46 on Wayland (for example Zorin OS 18) with apt." >&2
    echo "If you are sure this computer is supported, run again with --force:" >&2
    echo "  curl -fsSL https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash -s -- --force" >&2
    echo "  wget -qO- https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash -s -- --force" >&2
    exit 1
  fi
fi

for tool in tar sha256sum; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is required but was not found."
done

if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
  die "curl or wget is required to download Linux Pen Helper, but neither was found. Install one with: sudo apt-get install wget"
fi

# ------------------------------------------------------------- download
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/linux-pen-helper.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

echo "Downloading Linux Pen Helper $VERSION..."
downloaded=0
if command -v curl >/dev/null 2>&1; then
  if curl -fsSL --retry 3 -o "$WORK_DIR/$ARCHIVE" "$RELEASE_URL"; then
    downloaded=1
  elif command -v wget >/dev/null 2>&1; then
    echo "curl could not download the package; trying wget..." >&2
    rm -f "$WORK_DIR/$ARCHIVE"
  fi
fi
if (( ! downloaded )) && command -v wget >/dev/null 2>&1; then
  if wget -q --tries=3 -O "$WORK_DIR/$ARCHIVE" "$RELEASE_URL"; then
    downloaded=1
  fi
fi
if (( ! downloaded )); then
  die "download failed: $RELEASE_URL"
fi

echo "Checking the download..."
actual="$(sha256sum "$WORK_DIR/$ARCHIVE" | awk '{print $1}')"
if [[ "$actual" != "$SHA256" ]]; then
  die "checksum mismatch for $ARCHIVE.
  expected: $SHA256
  got:      $actual
The download may be incomplete or altered. Nothing was installed."
fi
echo "Checksum OK."

# -------------------------------------------------------------- extract
DEST_PARENT="${XDG_DATA_HOME:-$HOME/.local/share}/linux-pen-helper"
DEST="$DEST_PARENT/$TOPDIR"
mkdir -p "$DEST_PARENT"
rm -rf "$DEST"
tar -xzf "$WORK_DIR/$ARCHIVE" -C "$DEST_PARENT" --no-same-owner
[[ -f "$DEST/install.sh" ]] || die "the archive did not contain $TOPDIR/install.sh."
chmod 0755 "$DEST/install.sh"
if [[ -f "$DEST/uninstall.sh" ]]; then
  chmod 0755 "$DEST/uninstall.sh"
fi
echo "Extracted to $DEST"

# -------------------------------------------------------------- install
# When this script is piped into bash, stdin carries the script itself, so the
# installer must read from the terminal instead.
echo
echo "Starting the installer. It will ask for administrator approval."
cd "$DEST"
if (exec </dev/tty) 2>/dev/null; then
  bash ./install.sh </dev/tty
else
  echo "Linux Pen Helper: no terminal is available for the installer's password prompt." >&2
  echo "The files are ready. Open a terminal and run:" >&2
  echo "  cd \"$DEST\" && ./install.sh" >&2
  exit 1
fi

echo
echo "Project files are kept in $DEST (you can uninstall from there with ./uninstall.sh)."
