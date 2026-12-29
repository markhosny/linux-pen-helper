#!/usr/bin/env bash
# Install Linux Pen Helper for the current desktop user on GNOME Wayland (Zorin OS / Ubuntu).
set -euo pipefail

SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
UUID="pen-helper-focus@pen-helper"

if [[ "$(id -u)" -ne 0 ]]; then
  TARGET_USER="${SUDO_USER:-${USER:-$(id -un)}}"
  if [[ "$TARGET_USER" == "root" ]]; then
    echo "Run this installer as your normal desktop user, not root." >&2
    exit 1
  fi
  if command -v pkexec >/dev/null 2>&1; then
    exec pkexec env PEN_TARGET_USER="$TARGET_USER" bash "$SRC_DIR/install.sh" "$TARGET_USER"
  fi
  exec sudo env PEN_TARGET_USER="$TARGET_USER" bash "$SRC_DIR/install.sh" "$TARGET_USER"
fi

TARGET_USER="${1:-${PEN_TARGET_USER:-${SUDO_USER:-}}}"
if [[ -z "$TARGET_USER" || "$TARGET_USER" == "root" ]]; then
  echo "Could not determine the desktop user. Run: sudo ./install.sh YOUR_USERNAME" >&2
  exit 1
fi
TARGET_HOME="$(getent passwd "$TARGET_USER" | cut -d: -f6)"
TARGET_GROUP="$(id -gn "$TARGET_USER")"
if [[ -z "$TARGET_HOME" || ! -d "$TARGET_HOME" ]]; then
  echo "Home directory for $TARGET_USER was not found." >&2
  exit 1
fi

as_user() {
  local uid
  uid="$(id -u "$TARGET_USER")"
  su - "$TARGET_USER" -c "export XDG_RUNTIME_DIR=/run/user/$uid; $*"
}

echo "[1/8] Installing packages used by the handwriting pad and Chrome extension..."
if command -v apt-get >/dev/null 2>&1; then
  missing=()
  for pkg in python3 python3-gi gir1.2-gtk-4.0 gir1.2-atspi-2.0 python3-cryptography tesseract-ocr tesseract-ocr-eng tesseract-ocr-ara; do
    dpkg -s "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if ((${#missing[@]})); then
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}" || true
  fi
fi

echo "[2/8] Installing the pen daemon, handwriting pad, and controls..."
install -d -m 0755 /usr/local/libexec/pen-helper
for f in uinput_evdev.py pen_helper_core.py handwriting_recognizer.py pen_helper_daemon.py pen_helper_watcher.py; do
  install -m 0644 "$SRC_DIR/src/$f" "/usr/local/libexec/pen-helper/$f"
done
chmod 0755 /usr/local/libexec/pen-helper/pen_helper_daemon.py /usr/local/libexec/pen-helper/pen_helper_watcher.py
install -m 0755 "$SRC_DIR/src/pen_helper_ctl.py" /usr/local/bin/pen-helper-ctl
install -m 0755 "$SRC_DIR/src/pen_handwriting_pad.py" /usr/local/bin/pen-handwriting-pad
install -m 0755 "$SRC_DIR/uninstall.sh" /usr/local/bin/pen-helper-uninstall
install -m 0644 "$SRC_DIR/desktop/pen-helper-toggle.desktop" /usr/share/applications/pen-helper-toggle.desktop
install -m 0644 "$SRC_DIR/desktop/pen-handwriting-pad.desktop" /usr/share/applications/pen-handwriting-pad.desktop

echo "[3/8] Loading uinput and starting the system service..."
modprobe uinput || true
echo uinput > /etc/modules-load.d/pen-helper.conf
sed "s/@PEN_GROUP@/$TARGET_GROUP/" "$SRC_DIR/systemd/pen-helper.service" > /etc/systemd/system/pen-helper.service
chmod 0644 /etc/systemd/system/pen-helper.service
systemctl daemon-reload
systemctl enable pen-helper.service
systemctl restart pen-helper.service

echo "[4/8] Creating a local bridge token for $TARGET_USER..."
install -d -m 0700 -o "$TARGET_USER" -g "$TARGET_GROUP" "$TARGET_HOME/.config/pen-helper"
TOKEN_PATH="$TARGET_HOME/.config/pen-helper/bridge-token"
if [[ ! -s "$TOKEN_PATH" ]]; then
  python3 -c 'import secrets; print(secrets.token_hex(32))' > "$TOKEN_PATH"
fi
chown "$TARGET_USER:$TARGET_GROUP" "$TOKEN_PATH"
chmod 0600 "$TOKEN_PATH"

echo "[5/8] Installing the GNOME extension and user services..."
EXT_DIR="$TARGET_HOME/.local/share/gnome-shell/extensions/$UUID"
install -d -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$EXT_DIR"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/gnome-extension/extension.js" "$EXT_DIR/extension.js"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/gnome-extension/metadata.json" "$EXT_DIR/metadata.json"

install -d -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$TARGET_HOME/.config/systemd/user"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/systemd/pen-helper-watcher.service" "$TARGET_HOME/.config/systemd/user/pen-helper-watcher.service"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/systemd/pen-chrome-ext-server.service" "$TARGET_HOME/.config/systemd/user/pen-chrome-ext-server.service"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/systemd/pen-chrome-ext-watch.service" "$TARGET_HOME/.config/systemd/user/pen-chrome-ext-watch.service"

echo "[6/8] Preparing the Chrome extension and its local update server..."
CHROME_SRC="$TARGET_HOME/Documents/Pen-Chrome-Helper"
INSTALLER_DIR="$TARGET_HOME/.local/share/pen-helper-installer/chrome-install"
install -d -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$CHROME_SRC" "$INSTALLER_DIR"
install -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/chrome-install/pen-chrome-ext-pack" "$INSTALLER_DIR/pen-chrome-ext-pack"
install -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/chrome-install/pen-chrome-ext-server" "$INSTALLER_DIR/pen-chrome-ext-server"
install -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/chrome-install/pen-chrome-ext-watch" "$INSTALLER_DIR/pen-chrome-ext-watch"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/chrome-extension/manifest.json" "$CHROME_SRC/manifest.json"
install -m 0644 -o "$TARGET_USER" -g "$TARGET_GROUP" "$SRC_DIR/chrome-extension/content.js" "$CHROME_SRC/content.js"
python3 - "$SRC_DIR/chrome-extension/background.js" "$CHROME_SRC/background.js" "$TOKEN_PATH" << 'PY'
import sys
src, dest, token_path = sys.argv[1:]
token = open(token_path, encoding="utf-8").read().strip()
text = open(src, encoding="utf-8").read().replace("__PEN_HELPER_BRIDGE_TOKEN__", token)
open(dest, "w", encoding="utf-8").write(text)
PY
chown "$TARGET_USER:$TARGET_GROUP" "$CHROME_SRC/background.js"
chmod 0600 "$CHROME_SRC/background.js"

as_user "python3 '$INSTALLER_DIR/pen-chrome-ext-pack'"
EID="$(as_user "python3 -c 'import json,os; print(json.load(open(os.path.expanduser(\"~/.config/pen-helper/chrome-ext/state.json\")))[\"id\"])'")"
install -d -m 0755 /etc/opt/chrome/policies/managed
cat > /etc/opt/chrome/policies/managed/pen-helper-extension.json << POLICY
{
  "ExtensionInstallForcelist": [
    "$EID;http://127.0.0.1:47892/updates.xml"
  ],
  "ExtensionSettings": {
    "$EID": {
      "installation_mode": "force_installed",
      "update_url": "http://127.0.0.1:47892/updates.xml",
      "override_update_url": true
    }
  }
}
POLICY
chmod 0644 /etc/opt/chrome/policies/managed/pen-helper-extension.json

echo "[7/8] Enabling Wayland IME for common Electron/Chromium desktop launchers (if installed)..."
APP_DIR="$TARGET_HOME/.local/share/applications"
install -d -m 0755 -o "$TARGET_USER" -g "$TARGET_GROUP" "$APP_DIR"
for desktop_name in grok-bot.desktop code.desktop obsidian.desktop discord.desktop slack.desktop; do
  sys_file="/usr/share/applications/$desktop_name"
  user_file="$APP_DIR/$desktop_name"
  if [[ -f "$sys_file" && ! -f "$user_file" ]]; then
    if ! grep -q "enable-wayland-ime" "$sys_file"; then
      python3 - "$sys_file" "$user_file" << 'PY'
import re, sys
src, dst = sys.argv[1], sys.argv[2]
lines = open(src, encoding="utf-8").read().splitlines(True)
out = []
for line in lines:
    if line.startswith("Exec=") and "--enable-wayland-ime" not in line:
        if " -- " in line:
            line = line.replace(" -- ", " --enable-wayland-ime --wayland-text-input-version=3 -- ", 1)
        else:
            line = re.sub(r"^(Exec=\S+)", r"\1 --enable-wayland-ime --wayland-text-input-version=3", line, count=1)
    out.append(line)
open(dst, "w", encoding="utf-8").writelines(out)
PY
      chown "$TARGET_USER:$TARGET_GROUP" "$user_file"
    fi
  fi
done
as_user "update-desktop-database '$APP_DIR' 2>/dev/null || true"

echo "[8/8] Enabling user services and the GNOME extension..."
as_user "systemctl --user daemon-reload"
as_user "systemctl --user enable --now pen-helper-watcher.service pen-chrome-ext-server.service pen-chrome-ext-watch.service"
as_user "gnome-extensions enable $UUID" || true

echo
echo "Installed for $TARGET_USER."
echo "Log out and log back in once so GNOME loads the pen extension."
echo "Then restart Chrome so it installs the pen extension from the local policy."
echo "Chrome may show Managed by your organization because of that local policy."
