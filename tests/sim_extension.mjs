import fs from 'fs';
import assert from 'assert';

function makeHarness(file) {
  let now = 0, id = 1;
  const timers = new Map();
  const add = (ms, fn) => { const i = id++; timers.set(i, {at: now + ms, ms, fn}); return i; };
  const advance = (t) => {
    const end = now + t;
    while (true) {
      let best = null;
      for (const [i, x] of timers) if (x.at <= end && (!best || x.at < best[1].at)) best = [i, x];
      if (!best) break;
      const [i, x] = best;
      now = x.at;
      const r = x.fn();
      if (timers.has(i)) {
        if (r) x.at = now + x.ms;
        else timers.delete(i);
      }
    }
    now = end;
  };

  const files = {
    '/run/pen-helper-tap': '',
    '/run/pen-helper-mode': 'browse\n',
    '/run/pen-helper-editable': '',
  };

  const GLib = {
    PRIORITY_DEFAULT: 0,
    SOURCE_CONTINUE: true,
    SOURCE_REMOVE: false,
    build_filenamev: a => a.join('/'),
    get_user_runtime_dir: () => '/run',
    get_monotonic_time: () => now * 1000,
    file_get_contents: p => (p in files ? [true, new TextEncoder().encode(files[p])] : [false, new Uint8Array()]),
    file_set_contents: (p, c) => { files[p] = c; },
    unlink: p => { delete files[p]; },
    timeout_add: (_, ms, fn) => add(ms, fn),
    idle_add: (_, fn) => add(1, fn),
    source_remove: i => timers.delete(i),
  };

  const spawned = [];
  const Gio = {
    File: { new_for_path: () => ({ monitor_file: () => ({ connect() {}, cancel() {} }) }) },
    FileMonitorFlags: { NONE: 0 },
    SubprocessFlags: { NONE: 0 },
    Subprocess: { new: (argv) => { spawned.push(argv); } },
  };

  class Widget {
    constructor(props = {}) {
      Object.assign(this, props);
      this._children = [];
      this._signals = {};
      this._parent = null;
      if (!Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), 'visible')) this.visible = true;
    }
    add_child(c) { this._children.push(c); c._parent = this; }
    insert_child_at_index(c, idx) { this._children.splice(idx, 0, c); c._parent = this; }
    remove_child(c) { const i = this._children.indexOf(c); if (i >= 0) this._children.splice(i, 1); c._parent = null; }
    get_parent() { return this._parent; }
    contains(a) { return this._children.includes(a) || this._children.some(c => c.contains && c.contains(a)); }
    connect(sig, fn) { (this._signals[sig] ??= []).push(fn); return 1; }
    emit(sig, ...args) { let r; for (const f of (this._signals[sig] || [])) r = f(this, ...args); return r; }
    set_position(x, y) { this.x = x; this.y = y; }
    get_transformed_position() { return [this.x || 0, this.y || 0]; }
    get_transformed_size() { return [this.width || 120, this.height || 36]; }
    destroy() { this._destroyed = true; }
  }
  class StButton extends Widget {}
  class StBoxLayout extends Widget {}
  class StLabel extends Widget { set_text(t) { this.text = t; } }
  const St = { Button: StButton, BoxLayout: StBoxLayout, Label: StLabel };

  class ClutterText {}
  const Clutter = {
    EVENT_PROPAGATE: 0,
    EVENT_STOP: 1,
    ActorAlign: { CENTER: 1 },
    KEY_Return: 65293,
    KEY_KP_Enter: 65421,
    KEY_Escape: 65307,
    KEY_Control_L: 65507,
    KEY_v: 118,
    Text: ClutterText,
    EventType: { KEY_PRESS: 1, BUTTON_PRESS: 2, BUTTON_RELEASE: 3, TOUCH_BEGIN: 4, TOUCH_END: 5, TOUCH_CANCEL: 6, TOUCH_UPDATE: 7 },
    InputDeviceType: { TABLET_DEVICE: 9 },
  };

  const chromeWin = { get_monitor: () => 0, get_frame_rect: () => ({ x: 0, y: 0, width: 1366, height: 716 }), is_fullscreen: () => false, get_wm_class: () => 'google-chrome', get_wm_class_instance: () => 'google-chrome' };
  const grokWin = { ...chromeWin, get_wm_class: () => 'grok-bot', get_wm_class_instance: () => 'grok-bot' };
  const editorWin = { ...chromeWin, get_wm_class: () => 'org.gnome.TextEditor', get_wm_class_instance: () => 'gnome-text-editor' };

  const sigs = {};
  const global = {
    stage: { connect: () => 1, disconnect() {}, get_event_actor: () => null, key_focus: null },
    display: { focus_window: chromeWin, connect: (n, f) => { (sigs[n] ??= []).push(f); return 1; }, disconnect() {} },
    get_window_actors: () => [{ meta_window: chromeWin }, { meta_window: grokWin }, { meta_window: editorWin }],
  };

  const sources = {
    0: { index: 0, id: 'us', xkbId: 'us', activate() { ism.currentSource = sources[0]; } },
    1: { index: 1, id: 'eg', xkbId: 'eg', activate() { ism.currentSource = sources[1]; } },
  };
  const ism = { inputSources: sources, currentSource: sources[0] };
  const InputSourceManager = { getInputSourceManager: () => ism };

  let vis;
  const pressedKeys = [];
  class Ctrl {
    keyvalPress(k) { pressedKeys.push(['press', k]); }
    keyvalRelease(k) { pressedKeys.push(['release', k]); }
    async commit() {}
  }
  class KB extends Widget {
    constructor() {
      super();
      this._keyboardVisible = false;
      this._keyboardController = new Ctrl();
      this.r = 0;
      this.width = 1366;
      this.height = 256;
      this.translation_x = 0;
      this.translation_y = 0;
      this.style = '';
    }
    get visible() { return this._keyboardVisible; }
    clear() { if (this.r) { timers.delete(this.r); this.r = 0; } }
    _relayout() { this.width = 1366; this.height = Math.round(768 / 3); }
    _animateShowComplete() { this.translation_y = -this.height; }
    open(imm = false) {
      this.req = true;
      if (this._keyboardVisible) return;
      this.clear();
      if (imm) { this._open(); return; }
      this.r = add(300, () => { this.r = 0; this._open(); return false; });
    }
    _open() { if (!this.req) return; this._relayout(); this._keyboardVisible = true; this._animateShowComplete(); vis && vis(); }
    close(imm = false) {
      this.req = false;
      if (!this._keyboardVisible) return;
      this.clear();
      if (imm) { this._close(); return; }
      this.r = add(300, () => { this.r = 0; this._close(); return false; });
    }
    _close() { if (this.req) return; this._keyboardVisible = false; vis && vis(); }
  }

  const kb = new KB();
  const mon = { x: 0, y: 0, width: 1366, height: 768 };
  const chromeActors = new Set();
  const Main = {
    inputMethod: { currentFocus: null },
    layoutManager: {
      monitors: [mon], primaryMonitor: mon, keyboardMonitor: mon, primaryIndex: 0, keyboardBox: null,
      addChrome: a => chromeActors.add(a),
      removeChrome: a => chromeActors.delete(a),
    },
    keyboard: {
      get keyboardActor() { return kb; },
      get visible() { return kb.visible; },
      open() { kb.open(); },
      close() { kb.close(); },
      connect: (_, f) => { vis = f; return 1; },
      disconnect() {},
    },
  };

  const src = fs.readFileSync(file, 'utf8')
    .replace(/^import .*$/mg, '')
    .replace('export default class', 'return class');
  const C = new Function('GLib', 'Gio', 'St', 'Clutter', 'Main', 'PanelMenu', 'PopupMenu', 'InputSourceManager', 'Extension', 'global', 'logError', src)(
    GLib, Gio, St, Clutter, Main, {}, {}, InputSourceManager, class {}, global, (e) => { throw e; }
  );
  const ext = new C();
  ext._modePath = '/run/pen-helper-mode';
  ext._editablePath = '/run/pen-helper-editable';
  ext._penOverride = 'auto';
  ext._oskEnable();

  let seq = 0;
  const doTap = (x, y, app = 'google-chrome') => {
    seq += 1;
    files['/run/pen-helper-tap'] = `tap ${x / 1366} ${y / 768} 1 ${seq} ${app}`;
    return seq;
  };
  const focus = (w) => { global.display.focus_window = w; (sigs['notify::focus-window'] || []).forEach(f => f()); };

  return { global, Clutter, ext, kb, Main, files, advance, doTap, focus, chromeWin, grokWin, editorWin, ism, pressedKeys, spawned, chromeActors, timers };
}

const h = makeHarness(new URL('../gnome-extension/extension.js', import.meta.url));

// 1. Chrome address bar regression
h.focus(h.chromeWin);
h.doTap(500, 60, 'google-chrome');
h.advance(1000);
assert(h.kb.visible, '1a: Chrome address bar opens');
assert.strictEqual(h.kb.height, Math.round(768 * 0.38), '1b: Docked height is 38%');
for (let i = 0; i < 5; i++) {
  h.doTap(300 + i * 50, 650, 'google-chrome');
  h.kb._keyboardController.commit('a');
  h.kb.close(true);
  h.advance(400);
  assert(h.kb.visible, '1c: Stays open while typing in Chrome address bar');
}
h.kb._keyboardController.keyvalPress(65293); // Enter
h.advance(500);
assert(!h.kb.visible, '1d: Closes on Enter');

// 2. Chrome web page (no double-open)
h.doTap(500, 400, 'google-chrome');
h.advance(600);
assert(!h.kb.visible, '2a: Chrome page tap does not open GNOME OSK');
h.kb.open(true);
h.advance(50);
assert(!h.kb.visible, '2b: GNOME OSK suppressed on Chrome page');

// 3. System-wide native Wayland IME app (Text Editor)
h.focus(h.editorWin);
h.Main.inputMethod.currentFocus = { id: 'editor-entry' };
h.doTap(400, 300, 'org.gnome.TextEditor');
h.advance(500);
assert(h.kb.visible, '3a: Opens on Wayland IME editable field');
assert.strictEqual(h.ext._oskMode, 'app', '3b: Enters app mode');
h.kb.close(true);
h.advance(300);
assert(h.kb.visible, '3c: Stays open against spurious close in app mode');
h.kb._keyboardController.keyvalPress(65307); // Escape
h.advance(300);
assert(!h.kb.visible, '3d: Closes on Escape in app mode');

// 4. Non-editable area does not open
h.Main.inputMethod.currentFocus = null;
const s4 = h.doTap(400, 100, 'org.gnome.TextEditor');
h.files['/run/pen-helper-editable'] = `${s4} 0 org.gnome.TextEditor\n`;
h.advance(800);
assert(!h.kb.visible, '4: Non-editable tap does not open OSK');

// 5. System-wide AT-SPI fallback (Grok Bot before Wayland IME restart)
h.focus(h.grokWin);
h.Main.inputMethod.currentFocus = null;
const s5 = h.doTap(600, 700, 'grok-bot');
h.advance(150);
// Simulate watcher finishing AT-SPI check at +200ms (caught by retry!)
h.files['/run/pen-helper-editable'] = `${s5} 1 grok-bot\n`;
h.advance(600);
assert(h.kb.visible, '5a: Opens in Grok Bot via AT-SPI fallback');
// Stale seq check after closing
h.kb._keyboardController.keyvalPress(65293); // Enter
h.advance(300);
assert(!h.kb.visible, '5b: Closes in Grok Bot on Enter');
h.doTap(600, 200, 'grok-bot'); // seq increments, editable file still has old s5
h.advance(800);
assert(!h.kb.visible, '5c: Stale AT-SPI seq does not falsely open OSK');

// 6. Write mode suppression
h.files['/run/pen-helper-mode'] = 'write\n';
h.Main.inputMethod.currentFocus = { id: 'xournal-text' };
h.doTap(500, 500, 'xournalpp');
h.advance(800);
assert(!h.kb.visible, '6: Write mode suppresses OSK');
h.files['/run/pen-helper-mode'] = 'browse\n';

// 7. Toolbar features: EN/AR switch, Float/Dock, Minimize/Restore, Paste, Pad
h.focus(h.grokWin);
h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
h.doTap(500, 700, 'grok-bot');
h.advance(500);
assert(h.kb.visible, '7a: Open for toolbar tests');
assert(h.ext._oskToolbar, '7b: Toolbar attached');

// EN <-> AR
h.ext._oskLangBtn.emit('clicked');
assert.strictEqual(h.ism.currentSource.id, 'eg', '7c: Switched to Arabic (eg)');
h.ext._oskLangBtn.emit('clicked');
assert.strictEqual(h.ism.currentSource.id, 'us', '7d: Switched back to English (us)');

// Float / Dock
h.ext._oskFloatBtn.emit('clicked');
assert(h.ext._oskFloating, '7e: Floating enabled');
assert.strictEqual(h.kb.width, Math.round(1366 * 0.72), '7f: Floating width 72%');
assert(h.kb.translation_x > 0, '7g: Floating centered horizontally');
h.ext._oskFloatBtn.emit('clicked');
assert(!h.ext._oskFloating, '7h: Docked restored');
assert.strictEqual(h.kb.width, 1366, '7i: Docked full width');

// Paste
h.pressedKeys.length = 0;
h.ext._oskPasteClipboard();
assert.deepStrictEqual(h.pressedKeys, [['press', 65507], ['press', 118], ['release', 118], ['release', 65507]], '7j: Paste sends Ctrl+V');

// Pad
h.ext._openHandwritingPad();
assert(h.spawned.some(a => a[0] === '/usr/local/bin/pen-handwriting-pad'), '7k: Pad button launches handwriting pad');

// Minimize / Restore
h.ext._oskMinimize();
h.advance(200);
assert(!h.kb.visible, '7l: Minimized hides keyboard');
assert(h.ext._oskMinPill && h.chromeActors.has(h.ext._oskMinPill), '7m: Minimized shows pill');
h.ext._oskMinPill.emit('clicked');
h.advance(200);
assert(h.kb.visible, '7n: Clicking pill restores keyboard');
assert(!h.ext._oskMinPill, '7o: Pill removed on restore');

// Null focus keeps open, window switch closes
h.focus(null);
h.advance(300);
assert(h.kb.visible, '7p: Null focus keeps keyboard open');
h.focus(h.editorWin);
h.advance(300);
assert(!h.kb.visible, '7q: Switching window closes keyboard');

// 8. Clean disable
h.ext._oskDisable();
assert(!h.kb._penOskWrapped, '8a: Unwrapped keyboard');
assert(!h.ext._oskToolbar, '8b: Toolbar removed');


// 9. Real tap order: daemon file first, then touch release, then late AT-SPI result
{
  const g = makeHarness(new URL('../gnome-extension/extension.js', import.meta.url));
  g.focus(g.grokWin);
  const actor = { meta_window: g.grokWin, get_parent: () => null };
  g.global.stage.get_event_actor = () => actor;
  const ev = (t, x, y, time=0) => ({ type: () => t, get_source_device: () => null, get_coords: () => [x, y], get_time: () => time, get_button: () => 1 });
  const E = g.Clutter.EventType;
  const sq = g.doTap(600, 300, 'grok-bot');
  g.ext._oskOnDaemonTap();
  g.ext._oskHandle(ev(E.TOUCH_BEGIN, 600, 300, 0));
  g.advance(20);
  g.ext._oskHandle(ev(E.TOUCH_END, 600, 300, 20));
  g.advance(500);
  g.files['/run/pen-helper-editable'] = `${sq} 1 grok-bot\n`;
  g.advance(300);
  assert(g.kb.visible, '9a: AT-SPI fallback survives touch release');
  g.ext._oskToggleFloat();
  const x0 = g.ext._oskFloatX;
  g.ext._oskToolbar.emit('touch-event', ev(E.TOUCH_BEGIN, 400, 500));
  g.ext._oskHandle(ev(E.TOUCH_UPDATE, 450, 400));
  g.ext._oskHandle(ev(E.TOUCH_END, 450, 400));
  assert.strictEqual(g.ext._oskFloatX, x0 + 50, '9b: Floating keyboard drags');
  assert.strictEqual(g.ext._oskDrag, null, '9c: Drag ends');
  g.ext._oskDisable();
}

console.log('ALL SYSTEM-OSK-V7 SIMULATION TESTS PASSED');


// ---- v8 tests ----
function mkActor(props = {}, parent = null) {
  return {
    ...props,
    get_parent: () => parent,
    has_style_class_name: (c) => (props.classes || []).includes(c),
    get_child: () => props.child || null,
  };
}
function touch(h, type, x, y, time, actor) {
  h.global.stage.get_event_actor = () => actor;
  h.ext._oskHandle({ type: () => type, get_source_device: () => null, get_coords: () => [x, y], get_time: () => time, get_button: () => 1 });
}
function tapAt(h, x, y, actor, t0 = 0) {
  const E = h.Clutter.EventType;
  touch(h, E.TOUCH_BEGIN, x, y, t0, actor);
  h.advance(30);
  touch(h, E.TOUCH_END, x, y, t0 + 30, actor);
}

// 10. Zorin's own hide (down arrow) key closes the held keyboard
{
  const h = makeHarness(new URL('../gnome-extension/extension.js', import.meta.url));
  h.focus(h.chromeWin);
  h.doTap(500, 60, 'google-chrome');
  h.advance(1000);
  assert(h.kb.visible, '10a: keyboard open');
  h.kb.x = 0; h.kb.y = 470; h.kb.width = 1366; h.kb.height = 298;
  h.Main.layoutManager.keyboardBox = h.kb;
  const icon = mkActor({ icon_name: 'keyboard-hide-symbolic' });
  const button = mkActor({ classes: ['keyboard-key'] });
  icon.get_parent = () => button;
  const keyContainer = mkActor({ classes: ['key-container'] });
  button.get_parent = () => keyContainer;
  tapAt(h, 1300, 740, icon);
  h.advance(300);
  assert(!h.kb.visible, '10b: hide key closes keyboard');
  assert.strictEqual(h.ext._oskMode, null, '10c: held mode cleared');
  h.advance(1000);
  assert(!h.kb.visible, '10d: watchdog does not reopen after hide key');

  h.doTap(500, 60, 'google-chrome');
  h.advance(1000);
  assert(h.kb.visible, '10e: reopened');
  const letter = mkActor({ classes: ['keyboard-key'] });
  tapAt(h, 300, 600, letter);
  h.kb.close(true);
  h.advance(300);
  assert(h.kb.visible, '10f: letter key keeps keyboard open');
  h.ext._oskDisable();
}

// 11. Tap outside on a non-editable area closes; tap on editable keeps; keys never close
{
  const h = makeHarness(new URL('../gnome-extension/extension.js', import.meta.url));
  h.focus(h.grokWin);
  h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
  h.doTap(500, 700, 'grok-bot');
  h.advance(500);
  assert(h.kb.visible, '11a: open in Grok Bot');
  h.kb.x = 0; h.kb.y = 470; h.kb.width = 1366; h.kb.height = 298;
  h.Main.layoutManager.keyboardBox = h.kb;
  const appActor = { meta_window: h.grokWin, get_parent: () => null };

  h.doTap(300, 600, 'grok-bot');
  tapAt(h, 300, 600, mkActor({}, h.kb));
  h.advance(1500);
  assert(h.kb.visible, '11b: tapping keys never closes');

  tapAt(h, 500, 250, appActor);
  let sq = h.doTap(500, 250, 'grok-bot');
  tapAt(h, 500, 250, appActor);
  h.files['/run/pen-helper-editable'] = sq + ' 0 grok-bot\n';
  h.advance(1200);
  assert(h.kb.visible, '11c: still-focused text field keeps keyboard even if AT-SPI says no');

  sq = h.doTap(200, 150, 'grok-bot');
  tapAt(h, 200, 150, appActor);
  h.Main.inputMethod.currentFocus = null;
  h.advance(1200);
  assert(!h.kb.visible, '11d: leaving the text field closes keyboard');

  sq = h.doTap(500, 300, 'grok-bot');
  h.files['/run/pen-helper-editable'] = sq + ' 1 grok-bot\n';
  h.advance(600);
  assert(h.kb.visible, '11e: opened via AT-SPI');
  sq = h.doTap(210, 160, 'grok-bot');
  tapAt(h, 210, 160, appActor);
  h.advance(100);
  h.files['/run/pen-helper-editable'] = sq + ' 0 grok-bot\n';
  h.advance(1200);
  assert(!h.kb.visible, '11f: AT-SPI outside tap closes with real ordering');

  h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
  h.doTap(500, 300, 'grok-bot');
  h.advance(500);
  tapAt(h, 300, 300, mkActor({}));
  h.Main.inputMethod.currentFocus = null;
  h.advance(1200);
  assert(h.kb.visible, '11g: taps on shell popups do not close');
  h.ext._oskDisable();
}

// 12. Chrome: tapping the page outside the keyboard closes the address-bar keyboard
{
  const h = makeHarness(new URL('../gnome-extension/extension.js', import.meta.url));
  h.focus(h.chromeWin);
  h.doTap(500, 60, 'google-chrome');
  h.advance(1000);
  assert(h.kb.visible, '12a: open');
  h.kb.x = 0; h.kb.y = 470; h.kb.width = 1366; h.kb.height = 298;
  h.Main.layoutManager.keyboardBox = h.kb;
  const chromeActor = { meta_window: h.chromeWin, get_parent: () => null };
  tapAt(h, 520, 62, chromeActor);
  h.advance(500);
  assert(h.kb.visible, '12b: tap in address bar keeps keyboard');
  tapAt(h, 600, 350, chromeActor);
  h.advance(500);
  assert(!h.kb.visible, '12c: tap on web page closes keyboard');
  h.ext._oskDisable();
}

console.log('ALL SYSTEM-OSK-V9 SIMULATION TESTS PASSED');
