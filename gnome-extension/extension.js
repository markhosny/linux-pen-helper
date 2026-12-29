import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as InputSourceManager from 'resource:///org/gnome/shell/ui/status/keyboard.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

export default class PenHelperFocusExtension extends Extension {
    enable() {
        this._focusPath = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'pen-helper-focus']);
        this._modePath = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'pen-helper-mode']);
        this._editablePath = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'pen-helper-editable']);
        this._penOverride = 'auto';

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
            this._openHandwritingPad();
        });
        this._indicator.menu.addMenuItem(padItem);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const addItem = (title, arg, badge) => {
            const item = new PopupMenu.PopupMenuItem(title);
            item.connect('activate', () => {
                this._penOverride = arg;
                this._runCtl(arg);
                this._label.set_text(badge);
                if (arg === 'write' && this._oskIsHeld())
                    this._oskCloseKeyboard();
            });
            this._indicator.menu.addMenuItem(item);
        };

        addItem('Auto (Windows 11 Style)', 'auto', 'Pen: Auto');
        addItem('Browse (Scroll & Hold-to-Copy)', 'browse', 'Pen: Browse');
        addItem('Write (Pen & Pressure)', 'write', 'Pen: Write');

        Main.panel.addToStatusArea(this.uuid, this._indicator);
        console.log('Pen keyboard helper loaded: system-osk-v9');
        this._oskEnable();
    }

    _openHandwritingPad() {
        try {
            Gio.Subprocess.new(['/usr/local/bin/pen-handwriting-pad'], Gio.SubprocessFlags.NONE);
        } catch (_e) {}
    }

    _oskIsChrome(win) {
        if (!win)
            return false;
        const cls = (win.get_wm_class() || '') + ' ' + (win.get_wm_class_instance() || '');
        return /chrome|chromium/i.test(cls);
    }

    _oskIsHeld() {
        return this._oskMode === 'address' || this._oskMode === 'app';
    }

    _oskIsWriteMode() {
        if (this._penOverride === 'write')
            return true;
        try {
            const [ok, bytes] = GLib.file_get_contents(this._modePath);
            if (ok) {
                const mode = new TextDecoder().decode(bytes).trim().toLowerCase();
                if (mode === 'write')
                    return true;
                if (mode === 'browse')
                    return false;
            }
        } catch (_e) {}
        return false;
    }

    _oskHasWaylandEditable() {
        try {
            if (Main.inputMethod && Main.inputMethod.currentFocus)
                return true;
        } catch (_e) {}
        try {
            if (global.stage && global.stage.key_focus instanceof Clutter.Text)
                return true;
        } catch (_e) {}
        return false;
    }

    _oskHasAtspiEditable(expectedSeq) {
        try {
            const [ok, bytes] = GLib.file_get_contents(this._editablePath);
            if (!ok)
                return false;
            const text = new TextDecoder().decode(bytes).trim();
            const parts = text.split(/\s+/);
            if (parts.length < 2)
                return false;
            if (!expectedSeq || parts[0] !== String(expectedSeq))
                return false;
            return parts[1] === '1';
        } catch (_e) {
            return false;
        }
    }

    _oskClearTimer() {
        if (this._oskTimer) {
            GLib.source_remove(this._oskTimer);
            this._oskTimer = 0;
        }
        if (this._oskRetryTimer) {
            GLib.source_remove(this._oskRetryTimer);
            this._oskRetryTimer = 0;
        }
    }

    _oskEnable() {
        this._oskMode = null;
        this._oskPrevMode = null;
        this._oskWindow = null;
        this._oskTap = null;
        this._oskTimer = 0;
        this._oskRetryTimer = 0;
        this._oskAllowClose = false;
        this._oskFloating = false;
        this._oskFloatX = null;
        this._oskFloatLift = 24;
        this._oskDrag = null;
        this._oskToolbar = null;
        this._oskLangBtn = null;
        this._oskFloatBtn = null;
        this._oskMinPill = null;
        this._oskLastTapTime = 0;
        this._oskLastDaemonSeq = null;
        this._oskLastDaemonTapTime = -10000;
        this._oskOutsideTap = null;
        this._oskOutsideSeq = 0;

        this._oskEvent = global.stage.connect('captured-event', (_stage, event) => {
            try { this._oskHandle(event); } catch (e) { logError(e, 'Pen keyboard fallback'); }
            return Clutter.EVENT_PROPAGATE;
        });
        this._oskTapPath = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'pen-helper-tap']);
        this._oskTapSeq = '';
        try {
            const [ok0, bytes0] = GLib.file_get_contents(this._oskTapPath);
            if (ok0) this._oskTapSeq = new TextDecoder().decode(bytes0).trim();
        } catch (_e) {}
        try {
            this._oskTapGFile = Gio.File.new_for_path(this._oskTapPath);
            this._oskTapMonitor = this._oskTapGFile.monitor_file(Gio.FileMonitorFlags.NONE, null);
            this._oskTapMonitor.connect('changed', () => this._oskOnDaemonTap());
        } catch (e) {
            logError(e, 'Pen keyboard tap monitor');
        }
        this._oskPoll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            try {
                this._oskOnDaemonTap();
                this._oskWatchdog();
            } catch (e) {
                if (!this._oskPollErrorLogged) {
                    this._oskPollErrorLogged = true;
                    logError(e, 'Pen keyboard poll');
                }
            }
            return GLib.SOURCE_CONTINUE;
        });
        this._oskFocusSignal = global.display.connect('notify::focus-window', () => this._oskOnFocusChanged());
        this._oskWrapClose();

        this._oskVisibility = Main.keyboard.connect('visibility-changed', () => {
            if (this._oskIsHeld()) {
                if (Main.keyboard.visible)
                    this._oskDecorate();
                return;
            }
            if (this._oskMode === 'page' && Main.keyboard.visible) {
                this._oskClearTimer();
                this._oskTimer = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._oskTimer = 0;
                    if (this._oskMode === 'page')
                        this._oskForceClose();
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
            if (Main.keyboard.visible && this._oskMode === null) {
                const fw = global.display.focus_window;
                if (fw && !this._oskIsChrome(fw) && !this._oskIsWriteMode()) {
                    const recentTap = (GLib.get_monotonic_time() / 1000 - this._oskLastTapTime) < 2500;
                    if (recentTap || this._oskHasWaylandEditable()) {
                        this._oskAppViaIme = this._oskHasWaylandEditable();
                        this._oskMode = 'app';
                        this._oskWindow = fw;
                        this._oskWrapClose();
                        this._oskDecorate();
                    }
                }
            }
        });
    }

    _oskDisable() {
        this._oskHideMinPill();
        this._oskRemoveToolbar();
        this._oskUnwrapClose();
        if (this._oskFocusSignal) {
            global.display.disconnect(this._oskFocusSignal);
            this._oskFocusSignal = 0;
        }
        if (this._oskPoll) {
            GLib.source_remove(this._oskPoll);
            this._oskPoll = 0;
        }
        if (this._oskTapMonitor) {
            this._oskTapMonitor.cancel();
            this._oskTapMonitor = null;
        }
        if (!this._oskEvent) return;
        global.stage.disconnect(this._oskEvent);
        Main.keyboard.disconnect(this._oskVisibility);
        this._oskEvent = 0;
        this._oskClearTimer();
    }

    _oskForceClose() {
        this._oskAllowClose = true;
        try {
            const kb = this._oskKeyboardObject();
            if (kb)
                kb.close(true);
            else
                Main.keyboard.close();
        } catch (_e) {
        } finally {
            this._oskAllowClose = false;
        }
    }

    _oskOpenKeyboard() {
        const win = this._oskWindow || global.display.focus_window;
        const monitor = win && win.get_monitor ? win.get_monitor() : Main.layoutManager.primaryIndex;
        try {
            const kb = this._oskKeyboardObject();
            if (kb) {
                // GNOME's open() restarts a 300 ms delay on every call, so
                // repeated calls would never show the keyboard. Open at once.
                Main.layoutManager.keyboardIndex = monitor;
                this._oskWrapClose();
                if (!kb.visible)
                    kb.open(true);
                this._oskDecorate();
            } else {
                Main.keyboard.open(monitor);
            }
        } catch (e) {
            logError(e, 'Pen keyboard open');
        }
    }

    // Toolbar and sizing must never stop the keyboard from opening.
    _oskDecorate() {
        try {
            this._oskEnsureToolbar();
            this._oskApplyFloatTransform();
        } catch (e) {
            if (!this._oskDecorateErrorLogged) {
                this._oskDecorateErrorLogged = true;
                logError(e, 'Pen keyboard toolbar');
            }
        }
    }

    _oskCurrentLangLabel() {
        try {
            const ism = InputSourceManager.getInputSourceManager();
            const cur = ism && ism.currentSource;
            const id = (cur && (cur.id || cur.xkbId) || '').toLowerCase();
            if (id.startsWith('eg') || id.startsWith('ara'))
                return 'عربي / EN';
            return 'EN / عربي';
        } catch (_e) {
            return 'EN / عربي';
        }
    }

    _oskCycleLanguage() {
        try {
            const ism = InputSourceManager.getInputSourceManager();
            if (!ism || !ism.inputSources)
                return;
            const keys = Object.keys(ism.inputSources).map(Number).sort((a, b) => a - b);
            if (keys.length < 2)
                return;
            const curIdx = ism.currentSource ? ism.currentSource.index : keys[0];
            const pos = keys.indexOf(curIdx);
            const nextKey = keys[(pos + 1) % keys.length];
            const nextSrc = ism.inputSources[nextKey];
            if (nextSrc && typeof nextSrc.activate === 'function')
                nextSrc.activate();
            if (this._oskLangBtn)
                this._oskLangBtn.label = this._oskCurrentLangLabel();
        } catch (e) {
            logError(e, 'Pen keyboard language switch');
        }
    }

    _oskPasteClipboard() {
        try {
            const kb = this._oskKeyboardObject();
            const ctrl = kb && kb._keyboardController;
            if (!ctrl || typeof ctrl.keyvalPress !== 'function')
                return;
            ctrl.keyvalPress(Clutter.KEY_Control_L);
            ctrl.keyvalPress(Clutter.KEY_v);
            if (typeof ctrl.keyvalRelease === 'function') {
                ctrl.keyvalRelease(Clutter.KEY_v);
                ctrl.keyvalRelease(Clutter.KEY_Control_L);
            }
        } catch (e) {
            logError(e, 'Pen keyboard paste');
        }
    }

    _oskApplyFloatTransform() {
        const kb = this._oskKeyboardObject();
        if (!kb)
            return;
        const monitor = Main.layoutManager.keyboardMonitor || Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        if (this._oskFloating) {
            const targetW = Math.round(monitor.width * 0.72);
            const targetH = Math.round(monitor.height * 0.36);
            kb.width = targetW;
            kb.height = targetH;
            if (this._oskFloatX === null)
                this._oskFloatX = Math.round((monitor.width - targetW) / 2);
            const maxX = Math.max(0, monitor.width - targetW);
            const maxLift = Math.max(0, monitor.height - targetH - 48);
            this._oskFloatX = Math.max(0, Math.min(maxX, this._oskFloatX));
            this._oskFloatLift = Math.max(0, Math.min(maxLift, this._oskFloatLift));
            kb.translation_x = this._oskFloatX;
            if (kb.visible)
                kb.translation_y = -kb.height - this._oskFloatLift;
            kb.style = 'border-radius: 14px; border: 1px solid rgba(255,255,255,0.22);';
        } else {
            kb.width = monitor.width;
            kb.height = monitor.width > monitor.height
                ? Math.round(monitor.height * 0.38)
                : Math.round(monitor.height * 0.28);
            kb.translation_x = 0;
            if (kb.visible)
                kb.translation_y = -kb.height;
            kb.style = '';
        }
        if (this._oskFloatBtn)
            this._oskFloatBtn.label = this._oskFloating ? 'Dock' : 'Float';
        if (this._oskLangBtn)
            this._oskLangBtn.label = this._oskCurrentLangLabel();
    }

    _oskToggleFloat() {
        this._oskFloating = !this._oskFloating;
        this._oskApplyFloatTransform();
    }

    _oskMinimize() {
        if (!this._oskIsHeld())
            return;
        this._oskPrevMode = this._oskMode;
        this._oskMode = 'minimized';
        this._oskClearTimer();
        this._oskForceClose();
        this._oskShowMinPill();
    }

    _oskRestoreFromMinimize() {
        const prev = this._oskPrevMode || 'app';
        this._oskHideMinPill();
        this._oskMode = prev;
        this._oskPrevMode = null;
        this._oskOpenKeyboard();
    }

    _oskShowMinPill() {
        if (this._oskMinPill)
            return;
        if (typeof St.Button !== 'function')
            return;
        const monitor = Main.layoutManager.keyboardMonitor || Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const pill = new St.Button({
            label: '⌨ Keyboard',
            reactive: true,
            can_focus: false,
            style: 'background-color: rgba(24,26,32,0.92); color: #ffffff; border: 1px solid rgba(255,255,255,0.25); border-radius: 20px; padding: 8px 16px; font-size: 14px; font-weight: bold;',
        });
        pill.connect('clicked', () => this._oskRestoreFromMinimize());
        this._oskMinPill = pill;
        try {
            Main.layoutManager.addChrome(pill, {affectsInputRegion: true});
            pill.set_position(monitor.x + monitor.width - 148, monitor.y + monitor.height - 56);
        } catch (e) {
            logError(e, 'Pen keyboard minimize pill');
        }
    }

    _oskHideMinPill() {
        if (!this._oskMinPill)
            return;
        try {
            Main.layoutManager.removeChrome(this._oskMinPill);
        } catch (_e) {}
        try {
            this._oskMinPill.destroy();
        } catch (_e) {}
        this._oskMinPill = null;
    }

    _oskEnsureToolbar() {
        const kb = this._oskKeyboardObject();
        if (!kb || this._oskToolbar || typeof St.BoxLayout !== 'function' || typeof St.Button !== 'function')
            return;
        if (typeof kb.insert_child_at_index !== 'function')
            return;
        const bar = new St.BoxLayout({
            vertical: false,
            reactive: true,
            x_expand: true,
            style: 'padding: 4px 10px; spacing: 8px; background-color: rgba(20,22,28,0.92); border-bottom: 1px solid rgba(255,255,255,0.12);',
        });

        const btnStyle = 'background-color: rgba(255,255,255,0.12); color: #ffffff; border-radius: 8px; padding: 4px 12px; font-size: 13px; font-weight: bold;';
        const makeBtn = (label, onClick) => {
            const btn = new St.Button({
                label,
                reactive: true,
                can_focus: false,
                style: btnStyle,
            });
            btn.connect('clicked', onClick);
            return btn;
        };

        this._oskLangBtn = makeBtn(this._oskCurrentLangLabel(), () => this._oskCycleLanguage());
        this._oskFloatBtn = makeBtn(this._oskFloating ? 'Dock' : 'Float', () => this._oskToggleFloat());
        const pasteBtn = makeBtn('Paste', () => this._oskPasteClipboard());
        const padBtn = makeBtn('Pad', () => this._openHandwritingPad());
        const minBtn = makeBtn('—', () => this._oskMinimize());
        const closeBtn = makeBtn('✕', () => this._oskCloseKeyboard());

        const dragHandle = new St.Label({
            text: '⋮⋮',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'color: rgba(255,255,255,0.55); font-size: 14px; padding-left: 8px;',
        });

        bar.add_child(this._oskLangBtn);
        bar.add_child(this._oskFloatBtn);
        bar.add_child(pasteBtn);
        bar.add_child(padBtn);
        bar.add_child(dragHandle);
        bar.add_child(minBtn);
        bar.add_child(closeBtn);

        const startDrag = event => {
            if (!this._oskFloating)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            this._oskDrag = {x, y, startX: this._oskFloatX || 0, startLift: this._oskFloatLift};
            return Clutter.EVENT_STOP;
        };
        bar.connect('button-press-event', (_actor, event) =>
            event.get_button() === 1 ? startDrag(event) : Clutter.EVENT_PROPAGATE);
        bar.connect('touch-event', (_actor, event) =>
            event.type() === Clutter.EventType.TOUCH_BEGIN ? startDrag(event) : Clutter.EVENT_PROPAGATE);

        this._oskToolbar = bar;
        kb.insert_child_at_index(bar, 0);
    }

    _oskRemoveToolbar() {
        if (!this._oskToolbar)
            return;
        try {
            const parent = this._oskToolbar.get_parent();
            if (parent)
                parent.remove_child(this._oskToolbar);
            this._oskToolbar.destroy();
        } catch (_e) {}
        this._oskToolbar = null;
        this._oskLangBtn = null;
        this._oskFloatBtn = null;
    }

    _oskActorContains(actor, x, y) {
        if (!actor)
            return false;
        try {
            if (actor.visible === false)
                return false;
            const [ax, ay] = actor.get_transformed_position();
            const [aw, ah] = actor.get_transformed_size();
            if (!(aw > 1 && ah > 1))
                return false;
            return x >= ax - 4 && x <= ax + aw + 4 && y >= ay - 4 && y <= ay + ah + 4;
        } catch (_e) {
            return false;
        }
    }

    _oskInKeyboard(x, y, actor) {
        const kb = Main.layoutManager.keyboardBox;
        if (actor && kb && (actor === kb || kb.contains(actor)))
            return true;
        if (this._oskActorContains(kb, x, y))
            return true;
        const keyboardActor = Main.keyboard && Main.keyboard.keyboardActor;
        if (actor && keyboardActor && (actor === keyboardActor || keyboardActor.contains(actor)))
            return true;
        if (this._oskActorContains(keyboardActor, x, y))
            return true;
        if (this._oskMinPill) {
            if (actor && (actor === this._oskMinPill || this._oskMinPill.contains(actor)))
                return true;
            if (this._oskActorContains(this._oskMinPill, x, y))
                return true;
        }
        return false;
    }

    _oskIsHideButton(actor) {
        for (let a = actor, depth = 0; a && depth < 4; a = a.get_parent(), depth++) {
            try {
                if (a.has_style_class_name && a.has_style_class_name('hide-key'))
                    return true;
                if (a.icon_name === 'keyboard-hide-symbolic')
                    return true;
                const child = typeof a.get_child === 'function' ? a.get_child() : null;
                if (child && child.icon_name === 'keyboard-hide-symbolic')
                    return true;
            } catch (_e) {}
        }
        return false;
    }

    // Sequence of the daemon tap recorded at this spot, if any. The daemon
    // writes it together with the touch-down, so match by position.
    _oskTapSeqAt(x, y) {
        try {
            const [ok, bytes] = GLib.file_get_contents(this._oskTapPath);
            if (!ok)
                return null;
            const parts = new TextDecoder().decode(bytes).trim().split(/\s+/);
            if (parts.length < 5 || parts[0] !== 'tap')
                return null;
            const win = this._oskWindow || global.display.focus_window;
            const idx = win ? win.get_monitor() : Main.layoutManager.primaryIndex;
            const mon = Main.layoutManager.monitors[idx] || Main.layoutManager.primaryMonitor;
            const tx = mon.x + Number(parts[1]) * mon.width;
            const ty = mon.y + Number(parts[2]) * mon.height;
            return Math.hypot(tx - x, ty - y) <= 20 ? parts[4] : null;
        } catch (_e) {
            return null;
        }
    }

    // A completed pen tap on an app window while the keyboard is held.
    _oskOutsideTapDone(tap, x, y) {
        if (!this._oskIsHeld())
            return;
        const fw = global.display.focus_window;
        if (this._oskMode === 'address') {
            // Chrome: taps in the address bar keep it; taps on the web page close it.
            if (fw && this._oskIsChrome(fw) && !this._oskAddressHit(fw, x, y))
                this._oskCloseKeyboard();
            return;
        }
        const id = ++this._oskOutsideSeq;
        let tries = 0;
        const check = () => {
            if (id !== this._oskOutsideSeq || this._oskMode !== 'app')
                return GLib.SOURCE_REMOVE;
            tries++;
            if (this._oskAppViaIme) {
                // Close only once the app itself says no text field is focused.
                if (tries < 3)
                    return GLib.SOURCE_CONTINUE;
                if (!this._oskHasWaylandEditable())
                    this._oskCloseKeyboard();
                return GLib.SOURCE_REMOVE;
            }
            const seq = this._oskTapSeqAt(tap.x, tap.y);
            if (seq) {
                try {
                    const [ok, bytes] = GLib.file_get_contents(this._editablePath);
                    const parts = ok ? new TextDecoder().decode(bytes).trim().split(/\s+/) : [];
                    if (parts.length >= 2 && parts[0] === String(seq)) {
                        if (parts[1] === '0')
                            this._oskCloseKeyboard();
                        return GLib.SOURCE_REMOVE;
                    }
                } catch (_e) {}
            }
            return tries >= 10 ? GLib.SOURCE_REMOVE : GLib.SOURCE_CONTINUE;
        };
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, check);
    }

    _oskKeyboardObject() {
        return Main.keyboard && Main.keyboard.keyboardActor;
    }

    _oskWrapClose() {
        const kb = this._oskKeyboardObject();
        if (!kb || kb._penOskWrapped)
            return;
        const self = this;
        this._oskWrappedKeyboard = kb;
        this._oskOrigClose = kb.close;
        kb.close = function (immediate) {
            if (self._oskIsHeld() && !self._oskAllowClose)
                return;
            return self._oskOrigClose.call(this, immediate);
        };
        if (typeof kb._relayout === 'function') {
            this._oskOrigRelayout = kb._relayout;
            kb._relayout = function () {
                const res = self._oskOrigRelayout.call(this);
                try { self._oskApplyFloatTransform(); } catch (_e) {}
                return res;
            };
        }
        if (typeof kb._animateShowComplete === 'function') {
            this._oskOrigAnimateShowComplete = kb._animateShowComplete;
            kb._animateShowComplete = function () {
                const res = self._oskOrigAnimateShowComplete.call(this);
                try { self._oskApplyFloatTransform(); } catch (_e) {}
                return res;
            };
        }
        kb._penOskWrapped = true;

        const ctrl = kb._keyboardController;
        if (ctrl && typeof ctrl.keyvalPress === 'function' && !ctrl._penOskWrapped) {
            this._oskWrappedController = ctrl;
            this._oskOrigKeyvalPress = ctrl.keyvalPress;
            ctrl.keyvalPress = function (keyval) {
                const result = self._oskOrigKeyvalPress.call(this, keyval);
                if (self._oskIsHeld() &&
                    (keyval === Clutter.KEY_Return || keyval === Clutter.KEY_KP_Enter || keyval === Clutter.KEY_Escape))
                    self._oskCloseKeyboard();
                return result;
            };
            ctrl._penOskWrapped = true;
        }
        if (ctrl && typeof ctrl.commit === 'function' && !ctrl._penOskCommitWrapped) {
            this._oskWrappedController = ctrl;
            this._oskOrigCommit = ctrl.commit;
            ctrl.commit = function (str, modifiers) {
                const result = self._oskOrigCommit.call(this, str, modifiers);
                if (self._oskIsHeld() && (str === '\n' || str === '\r'))
                    self._oskCloseKeyboard();
                return result;
            };
            ctrl._penOskCommitWrapped = true;
        }
    }

    _oskUnwrapClose() {
        const kb = this._oskWrappedKeyboard;
        if (kb) {
            if (this._oskOrigClose)
                kb.close = this._oskOrigClose;
            if (this._oskOrigRelayout)
                kb._relayout = this._oskOrigRelayout;
            if (this._oskOrigAnimateShowComplete)
                kb._animateShowComplete = this._oskOrigAnimateShowComplete;
            kb._penOskWrapped = false;
            try {
                kb.translation_x = 0;
                kb.style = '';
            } catch (_e) {}
        }
        const ctrl = this._oskWrappedController;
        if (ctrl && this._oskOrigKeyvalPress) {
            ctrl.keyvalPress = this._oskOrigKeyvalPress;
            ctrl._penOskWrapped = false;
        }
        if (ctrl && this._oskOrigCommit) {
            ctrl.commit = this._oskOrigCommit;
            ctrl._penOskCommitWrapped = false;
        }
        this._oskWrappedKeyboard = null;
        this._oskWrappedController = null;
    }

    _oskWindowMatches(fw, win) {
        if (!fw || fw === win)
            return true;
        if (this._oskMode === 'address' && this._oskIsChrome(fw))
            return true;
        return false;
    }

    _oskWatchdog() {
        if (!this._oskIsHeld() && this._oskMode !== 'minimized')
            return;
        this._oskWrapClose();
        const win = this._oskWindow;
        const alive = win && global.get_window_actors().some(a => a.meta_window === win);
        if (!alive) {
            this._oskCloseKeyboard();
            return;
        }
        const fw = global.display.focus_window;
        if (fw && !this._oskWindowMatches(fw, win)) {
            this._oskCloseKeyboard();
            return;
        }
        if (this._oskIsHeld() && !Main.keyboard.visible && !this._oskTimer)
            this._oskOpenKeyboard();
    }

    _oskOnFocusChanged() {
        const focused = global.display.focus_window;
        if (this._oskMode === 'page') {
            if (focused && !this._oskIsChrome(focused))
                this._oskMode = null;
            return;
        }
        if (!this._oskIsHeld() && this._oskMode !== 'minimized')
            return;
        if (!this._oskWindow || (focused && !this._oskWindowMatches(focused, this._oskWindow)))
            this._oskCloseKeyboard();
    }

    _oskCloseKeyboard() {
        this._oskHideMinPill();
        this._oskMode = null;
        this._oskPrevMode = null;
        this._oskWindow = null;
        this._oskTap = null;
        this._oskDrag = null;
        this._oskClearTimer();
        this._oskForceClose();
    }

    // Backwards-compatible alias
    _oskCloseAddressKeyboard() {
        this._oskCloseKeyboard();
    }

    _oskAddressHit(win, x, y) {
        if (!win) return false;
        const r = win.get_frame_rect();
        const dx = x - r.x, dy = y - r.y;
        const fullscreen = win.is_fullscreen && win.is_fullscreen();
        // Tab strip sits above the address row. Allow a little slack for scaling and bookmarks.
        return !fullscreen && dy >= 24 && dy <= 108 && dx >= 80 && dx <= r.width - 120;
    }

    _oskScheduleAppEditableCheck(win, seq) {
        this._oskClearTimer();
        const started = GLib.get_monotonic_time() / 1000;
        const tryOpen = () => {
            if (this._oskIsHeld() || this._oskIsWriteMode())
                return true;
            if (global.display.focus_window !== win)
                return true;
            // The same tap arrives twice (daemon file and touch release), so
            // reuse the daemon's sequence number for the accessibility check.
            const useSeq = seq || (Math.abs(this._oskLastDaemonTapTime - started) < 600 ? this._oskLastDaemonSeq : null);
            const viaIme = this._oskHasWaylandEditable();
            if (viaIme || this._oskHasAtspiEditable(useSeq)) {
                this._oskAppViaIme = viaIme;
                this._oskHideMinPill();
                this._oskMode = 'app';
                this._oskWindow = win;
                this._oskOpenKeyboard();
                return true;
            }
            return false;
        };

        this._oskTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            this._oskTimer = 0;
            if (!tryOpen()) {
                let tries = 0;
                this._oskRetryTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                    tries++;
                    if (tryOpen() || tries >= 5) {
                        this._oskRetryTimer = 0;
                        return GLib.SOURCE_REMOVE;
                    }
                    return GLib.SOURCE_CONTINUE;
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _oskOnDaemonTap() {
        let text = '';
        try {
            const [ok, bytes] = GLib.file_get_contents(this._oskTapPath);
            if (!ok) return;
            text = new TextDecoder().decode(bytes).trim();
        } catch (_e) {
            return;
        }
        if (!text || text === this._oskTapSeq) return;
        this._oskTapSeq = text;
        const parts = text.split(/\s+/);
        if (parts[0] !== 'tap' || parts.length < 5) return;
        const nx = Number(parts[1]);
        const ny = Number(parts[2]);
        const seq = parts[4];
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;

        this._oskLastTapTime = GLib.get_monotonic_time() / 1000;
        this._oskLastDaemonSeq = seq;
        this._oskLastDaemonTapTime = this._oskLastTapTime;

        const focused = global.display.focus_window;
        const win = this._oskWindow || focused;
        const monitorIndex = win ? win.get_monitor() : Main.layoutManager.primaryIndex;
        const mon = Main.layoutManager.monitors[monitorIndex] || Main.layoutManager.primaryMonitor;
        if (!mon) return;
        const x = mon.x + nx * mon.width;
        const y = mon.y + ny * mon.height;

        // Taps never close an already-open keyboard: key presses on GNOME's OSK
        // arrive as quick pen taps too.
        if (this._oskIsHeld())
            return;
        if (this._oskMode === 'minimized' && this._oskInKeyboard(x, y, null))
            return;

        if (!focused)
            return;

        // Chrome path: keep v5 address-bar and web-page separation unchanged.
        if (this._oskIsChrome(focused)) {
            if (this._oskAddressHit(focused, x, y)) {
                this._oskHideMinPill();
                this._oskMode = 'address';
                this._oskWindow = focused;
                this._oskClearTimer();
                this._oskTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 220, () => {
                    this._oskTimer = 0;
                    if (this._oskMode === 'address')
                        this._oskOpenKeyboard();
                    return GLib.SOURCE_REMOVE;
                });
            } else {
                this._oskMode = 'page';
            }
            return;
        }

        // System-wide non-Chrome path: never open in write/drawing mode.
        if (this._oskIsWriteMode())
            return;

        this._oskScheduleAppEditableCheck(focused, seq);
    }

    _oskHandle(event) {
        const type = event.type();
        if (this._oskDrag) {
            if (type === Clutter.EventType.TOUCH_UPDATE || type === Clutter.EventType.MOTION) {
                const [dx, dy] = event.get_coords();
                this._oskFloatX = this._oskDrag.startX + (dx - this._oskDrag.x);
                this._oskFloatLift = this._oskDrag.startLift - (dy - this._oskDrag.y);
                this._oskApplyFloatTransform();
                return;
            }
            if (type === Clutter.EventType.TOUCH_END || type === Clutter.EventType.TOUCH_CANCEL ||
                type === Clutter.EventType.BUTTON_RELEASE) {
                this._oskDrag = null;
                return;
            }
        }
        if (type === Clutter.EventType.KEY_PRESS) {
            const sym = event.get_key_symbol();
            if (this._oskIsHeld() &&
                (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_Escape)) {
                this._oskCloseKeyboard();
            }
            return;
        }

        const dev = event.get_source_device();
        const penButton = type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.BUTTON_RELEASE;
        const isPen = dev && dev.device_type === Clutter.InputDeviceType.TABLET_DEVICE;
        const begin = type === Clutter.EventType.TOUCH_BEGIN || (isPen && type === Clutter.EventType.BUTTON_PRESS);
        const end = type === Clutter.EventType.TOUCH_END || (isPen && type === Clutter.EventType.BUTTON_RELEASE);
        if (!begin && !end) {
            if (type === Clutter.EventType.TOUCH_CANCEL) { this._oskTap = null; this._oskOutsideTap = null; }
            return;
        }
        if (penButton && event.get_button() !== 1) return;

        const actor = global.stage.get_event_actor(event);
        const [x, y] = event.get_coords();
        if (begin && this._oskIsHeld() && this._oskIsHideButton(actor)) {
            this._oskCloseKeyboard();
            return;
        }

        if (this._oskInKeyboard(x, y, actor)) {
            this._oskOutsideTap = null;
            return;
        }

        if (this._oskIsHeld()) {
            if (begin) {
                // Only taps that land on an app window count as outside.
                let onWindow = false;
                for (let a = actor; a; a = a.get_parent()) {
                    if (a.meta_window) { onWindow = true; break; }
                }
                this._oskOutsideTap = onWindow ? {x, y, time: event.get_time()} : null;
            } else {
                const ot = this._oskOutsideTap;
                this._oskOutsideTap = null;
                if (ot && Math.hypot(x - ot.x, y - ot.y) <= 15 && event.get_time() - ot.time <= 700)
                    this._oskOutsideTapDone(ot, x, y);
            }
            return;
        }

        if (begin) {
            this._oskTap = null;
            let win = null;
            for (let a = actor; a; a = a.get_parent()) {
                if (a.meta_window) { win = a.meta_window; break; }
            }
            if (this._oskIsHeld())
                return;
            if (!win)
                return;
            if (this._oskIsChrome(win)) {
                if (this._oskAddressHit(win, x, y)) {
                    this._oskHideMinPill();
                    this._oskMode = 'address';
                    this._oskWindow = win;
                    this._oskTap = {x, y, time: event.get_time(), win, kind: 'address'};
                } else {
                    this._oskMode = 'page';
                }
                return;
            }
            if (!this._oskIsWriteMode()) {
                this._oskTap = {x, y, time: event.get_time(), win, kind: 'app'};
            }
            return;
        }

        const tap = this._oskTap;
        this._oskTap = null;
        if (!tap) return;
        if (Math.hypot(x - tap.x, y - tap.y) > 15 || event.get_time() - tap.time > 700) return;

        if (tap.kind === 'address') {
            this._oskClearTimer();
            this._oskTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._oskTimer = 0;
                if (this._oskMode === 'address') {
                    this._oskWindow = tap.win;
                    this._oskOpenKeyboard();
                }
                return GLib.SOURCE_REMOVE;
            });
        } else if (tap.kind === 'app' && !this._oskIsWriteMode()) {
            this._oskLastTapTime = GLib.get_monotonic_time() / 1000;
            this._oskScheduleAppEditableCheck(tap.win, null);
        }
    }

    _writeFocus() {
        try {
            const win = global.display.focus_window;
            let cls = 'desktop';
            if (win) {
                cls = win.get_wm_class() || win.get_wm_class_instance() || 'unknown';
            }
            GLib.file_set_contents(this._focusPath, cls + '\n');
        } catch (_e) {}
    }

    _runCtl(arg) {
        try {
            Gio.Subprocess.new(['/usr/local/bin/pen-helper-ctl', arg], Gio.SubprocessFlags.NONE);
        } catch (_e) {}
    }

    disable() {
        this._oskDisable();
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
        } catch (_e) {}
    }
}
