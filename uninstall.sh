#!/usr/bin/env bash
# Remove Linux Pen Helper for the desktop user who installed it.
set -euo pipefail

UUID="pen-helper-focus@pen-helper"

if [[ "$(id -u)" -ne 0 ]]; then
  TARGET_USER="${SUDO_USER:-${USER:-$(id -un)}}"
  if command -v pkexec >/dev/null 2>&1; then
    exec pkexec env PEN_TARGET_USER="$TARGET_USER" bash "$0" "$TARGET_USER"
  fi
  exec sudo bash "$0" "$TARGET_USER"
fi

TARGET_USER="${1:-${PEN_TARGET_USER:-${SUDO_USER:-}}}"
if [[ -z "$TARGET_USER" || "$TARGET_USER" == "root" ]]; then
  echo "Could not determine the desktop user. Run: sudo ./uninstall.sh YOUR_USERNAME" >&2
  exit 1
fi
TARGET_HOME="$(getent passwd "$TARGET_USER" | cut -d: -f6 || true)"

echo "Stopping and removing the pen-helper system service..."
systemctl disable --now pen-helper.service 2>/dev/null || true
rm -f /etc/systemd/system/pen-helper.service
rm -f /etc/modules-load.d/pen-helper.conf
rm -rf /usr/local/libexec/pen-helper
rm -f /usr/local/bin/pen-helper-ctl
rm -f /usr/local/bin/pen-handwriting-pad
rm -f /usr/local/bin/pen-helper-uninstall
rm -f /usr/share/applications/pen-helper-toggle.desktop
rm -f /usr/share/applications/pen-handwriting-pad.desktop
rm -f /etc/opt/chrome/policies/managed/pen-helper-extension.json
systemctl daemon-reload

if [[ -n "$TARGET_HOME" && -d "$TARGET_HOME" ]]; then
  echo "Removing user services, the GNOME extension, and local Chrome files for $TARGET_USER..."
  uid="$(id -u "$TARGET_USER")"
  su - "$TARGET_USER" -c "export XDG_RUNTIME_DIR=/run/user/$uid; systemctl --user disable --now pen-helper-watcher.service pen-chrome-ext-server.service pen-chrome-ext-watch.service" 2>/dev/null || true
  su - "$TARGET_USER" -c "export XDG_RUNTIME_DIR=/run/user/$uid; gnome-extensions disable $UUID" 2>/dev/null || true
  rm -f "$TARGET_HOME/.config/systemd/user/pen-helper-watcher.service"
  rm -f "$TARGET_HOME/.config/systemd/user/pen-chrome-ext-server.service"
  rm -f "$TARGET_HOME/.config/systemd/user/pen-chrome-ext-watch.service"
  rm -rf "$TARGET_HOME/.local/share/gnome-shell/extensions/$UUID"
  rm -rf "$TARGET_HOME/.local/share/pen-helper-installer"
  rm -rf "$TARGET_HOME/Documents/Pen-Chrome-Helper"
  rm -rf "$TARGET_HOME/.config/pen-helper"
  rm -f "/run/user/$uid/pen-helper-focus" "/run/user/$uid/pen-helper-tap" "/run/user/$uid/pen-helper-mode" "/run/user/$uid/pen-helper-editable"
  su - "$TARGET_USER" -c "export XDG_RUNTIME_DIR=/run/user/$uid; systemctl --user daemon-reload" 2>/dev/null || true
fi

echo "Pen helper uninstalled. Restart Chrome so it removes the pen extension, then log out and back in."
