import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { CTL_BIN } from './constants.js';
import { SystemKeyboard, openHandwritingPad } from './keyboard.js';
import { focusPath, writeFocusClass } from './runtime-files.js';

export default class PenHelperFocusExtension extends Extension {
  enable() {
    this._focusPath = focusPath();
    this._penOverride = 'auto';
    this._keyboard = new SystemKeyboard(this);
    // Tests and older helpers still read these paths from the extension object.
    this._modePath = this._keyboard._modePath;
    this._editablePath = this._keyboard._editablePath;

    this._focusSignal = global.display.connect('notify::focus-window', () => this._writeFocus());
    this._writeFocus();

    this._indicator = new PanelMenu.Button(0.0, 'Pen Mode', false);
    this._label = new St.Label({
      text: 'Pen: Auto',
      y_align: Clutter.ActorAlign.CENTER,
    });
    this._indicator.add_child(this._label);

    const padItem = new PopupMenu.PopupMenuItem('Open Handwriting Pad');
    padItem.connect('activate', () => {
      this.openHandwritingPad();
    });
    this._indicator.menu.addMenuItem(padItem);
    this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    const addItem = (title, arg, badge) => {
      const item = new PopupMenu.PopupMenuItem(title);
      item.connect('activate', () => {
        this._penOverride = arg;
        this._runCtl(arg);
        this._label.set_text(badge);
        if (arg === 'write' && this._keyboard._oskIsHeld()) this._keyboard._oskCloseKeyboard();
      });
      this._indicator.menu.addMenuItem(item);
    };

    addItem('Auto', 'auto', 'Pen: Auto');
    addItem('Browse (Scroll & Hold-to-Copy)', 'browse', 'Pen: Browse');
    addItem('Write (Pen & Pressure)', 'write', 'Pen: Write');

    Main.panel.addToStatusArea(this.uuid, this._indicator);
    this._keyboard.enable();
  }

  get penOverride() {
    return this._penOverride;
  }

  openHandwritingPad() {
    openHandwritingPad();
  }

  _writeFocus() {
    try {
      const win = global.display.focus_window;
      let cls = 'desktop';
      if (win) cls = win.get_wm_class() || win.get_wm_class_instance() || 'unknown';
      writeFocusClass(this._focusPath, cls);
    } catch (_e) {
      // Focus reporting is best-effort; the watcher can still scan /proc.
    }
  }

  _runCtl(arg) {
    try {
      Gio.Subprocess.new([CTL_BIN, arg], Gio.SubprocessFlags.NONE);
    } catch (e) {
      logError(e, 'Pen helper mode change');
    }
  }

  disable() {
    if (this._keyboard) {
      this._keyboard.disable();
      this._keyboard = null;
    }
    if (this._focusSignal) {
      global.display.disconnect(this._focusSignal);
      this._focusSignal = null;
    }
    if (this._indicator) {
      this._indicator.destroy();
      this._indicator = null;
      this._label = null;
    }
    try {
      GLib.unlink(this._focusPath);
    } catch (_e) {
      // The runtime file may already be gone.
    }
  }
}
