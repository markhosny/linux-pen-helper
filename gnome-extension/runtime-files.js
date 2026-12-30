import GLib from 'gi://GLib';

import { EDITABLE_FILE, FOCUS_FILE, MODE_FILE, TAP_FILE } from './constants.js';

export function runtimePath(name) {
  return GLib.build_filenamev([GLib.get_user_runtime_dir(), name]);
}

export function readTextFile(path) {
  const [ok, bytes] = GLib.file_get_contents(path);
  if (!ok) return null;
  return new TextDecoder().decode(bytes);
}

export function writeFocusClass(path, wmClass) {
  GLib.file_set_contents(path, `${wmClass}\n`);
}

export function parseTapLine(text) {
  const parts = (text || '').trim().split(/\s+/);
  if (parts.length < 5 || parts[0] !== 'tap') return null;
  const nx = Number(parts[1]);
  const ny = Number(parts[2]);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
  return {
    nx,
    ny,
    chromeExt: parts[3] === '1',
    seq: parts[4],
    app: parts.length >= 6 ? parts[5] : '',
    raw: (text || '').trim(),
  };
}

export function parseEditableLine(text) {
  const parts = (text || '').trim().split(/\s+/);
  if (parts.length < 2) return null;
  return {
    seq: parts[0],
    editable: parts[1] === '1',
    app: parts.length >= 3 ? parts[2] : '',
  };
}

export function focusPath() {
  return runtimePath(FOCUS_FILE);
}

export function modePath() {
  return runtimePath(MODE_FILE);
}

export function editablePath() {
  return runtimePath(EDITABLE_FILE);
}

export function tapPath() {
  return runtimePath(TAP_FILE);
}
