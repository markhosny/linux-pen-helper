import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EXT_DIR = path.join(ROOT, 'gnome-extension');

export function createGnomeHarness() {
  let now = 0;
  let id = 1;
  const timers = new Map();
  const add = (ms, fn) => {
    const i = id++;
    timers.set(i, { at: now + ms, ms, fn });
    return i;
  };
  const advance = (t) => {
    const end = now + t;
    while (true) {
      let best = null;
      for (const [i, x] of timers) {
        if (x.at <= end && (!best || x.at < best[1].at)) best = [i, x];
      }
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
    build_filenamev: (a) => a.join('/'),
    get_user_runtime_dir: () => '/run',
    get_monotonic_time: () => now * 1000,
    file_get_contents: (p) =>
      p in files ? [true, new TextEncoder().encode(files[p])] : [false, new Uint8Array()],
    file_set_contents: (p, c) => {
      files[p] = c;
    },
    unlink: (p) => {
      delete files[p];
    },
    timeout_add: (_, ms, fn) => add(ms, fn),
    idle_add: (_, fn) => add(1, fn),
    source_remove: (i) => timers.delete(i),
  };

  const spawned = [];
  const Gio = {
    File: { new_for_path: () => ({ monitor_file: () => ({ connect() {}, cancel() {} }) }) },
    FileMonitorFlags: { NONE: 0 },
    SubprocessFlags: { NONE: 0 },
    Subprocess: {
      new: (argv) => {
        spawned.push(argv);
      },
    },
  };

  class Widget {
    constructor(props = {}) {
      Object.assign(this, props);
      this._children = [];
      this._signals = {};
      this._parent = null;
      this._styleClasses = new Set(props.style_class ? [props.style_class] : []);
      if (!Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), 'visible'))
        this.visible = true;
    }
    add_child(c) {
      this._children.push(c);
      c._parent = this;
    }
    insert_child_at_index(c, idx) {
      this._children.splice(idx, 0, c);
      c._parent = this;
    }
    remove_child(c) {
      const i = this._children.indexOf(c);
      if (i >= 0) this._children.splice(i, 1);
      c._parent = null;
    }
    get_parent() {
      return this._parent;
    }
    contains(a) {
      return this._children.includes(a) || this._children.some((c) => c.contains && c.contains(a));
    }
    connect(sig, fn) {
      (this._signals[sig] ??= []).push(fn);
      return 1;
    }
    emit(sig, ...args) {
      let r;
      for (const f of this._signals[sig] || []) r = f(this, ...args);
      return r;
    }
    set_position(x, y) {
      this.x = x;
      this.y = y;
    }
    get_transformed_position() {
      return [this.x || 0, this.y || 0];
    }
    get_transformed_size() {
      return [this.width || 120, this.height || 36];
    }
    add_style_class_name(name) {
      this._styleClasses.add(name);
    }
    remove_style_class_name(name) {
      this._styleClasses.delete(name);
    }
    destroy() {
      this._destroyed = true;
    }
  }
  class StButton extends Widget {}
  class StBoxLayout extends Widget {}
  class StLabel extends Widget {
    set_text(t) {
      this.text = t;
    }
  }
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
    EventType: {
      KEY_PRESS: 1,
      BUTTON_PRESS: 2,
      BUTTON_RELEASE: 3,
      TOUCH_BEGIN: 4,
      TOUCH_END: 5,
      TOUCH_CANCEL: 6,
      TOUCH_UPDATE: 7,
      MOTION: 8,
    },
    InputDeviceType: { TABLET_DEVICE: 9 },
  };

  const chromeWin = {
    get_monitor: () => 0,
    get_frame_rect: () => ({ x: 0, y: 0, width: 1366, height: 716 }),
    is_fullscreen: () => false,
    get_wm_class: () => 'google-chrome',
    get_wm_class_instance: () => 'google-chrome',
  };
  const grokWin = {
    ...chromeWin,
    get_wm_class: () => 'grok-bot',
    get_wm_class_instance: () => 'grok-bot',
  };
  const editorWin = {
    ...chromeWin,
    get_wm_class: () => 'org.gnome.TextEditor',
    get_wm_class_instance: () => 'gnome-text-editor',
  };

  const sigs = {};
  const globalObj = {
    stage: { connect: () => 1, disconnect() {}, get_event_actor: () => null, key_focus: null },
    display: {
      focus_window: chromeWin,
      connect: (n, f) => {
        (sigs[n] ??= []).push(f);
        return 1;
      },
      disconnect() {},
    },
    get_window_actors: () => [
      { meta_window: chromeWin },
      { meta_window: grokWin },
      { meta_window: editorWin },
    ],
  };

  const sources = {
    0: {
      index: 0,
      id: 'us',
      xkbId: 'us',
      activate() {
        ism.currentSource = sources[0];
      },
    },
    1: {
      index: 1,
      id: 'eg',
      xkbId: 'eg',
      activate() {
        ism.currentSource = sources[1];
      },
    },
  };
  const ism = { inputSources: sources, currentSource: sources[0] };
  const InputSourceManager = { getInputSourceManager: () => ism };

  let vis;
  const pressedKeys = [];
  class Ctrl {
    keyvalPress(k) {
      pressedKeys.push(['press', k]);
    }
    keyvalRelease(k) {
      pressedKeys.push(['release', k]);
    }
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
    get visible() {
      return this._keyboardVisible;
    }
    clear() {
      if (this.r) {
        timers.delete(this.r);
        this.r = 0;
      }
    }
    _relayout() {
      this.width = 1366;
      this.height = Math.round(768 / 3);
    }
    _animateShowComplete() {
      this.translation_y = -this.height;
    }
    open(imm = false) {
      this.req = true;
      if (this._keyboardVisible) return;
      this.clear();
      if (imm) {
        this._open();
        return;
      }
      this.r = add(300, () => {
        this.r = 0;
        this._open();
        return false;
      });
    }
    _open() {
      if (!this.req) return;
      this._relayout();
      this._keyboardVisible = true;
      this._animateShowComplete();
      vis && vis();
    }
    close(imm = false) {
      this.req = false;
      if (!this._keyboardVisible) return;
      this.clear();
      if (imm) {
        this._close();
        return;
      }
      this.r = add(300, () => {
        this.r = 0;
        this._close();
        return false;
      });
    }
    _close() {
      if (this.req) return;
      this._keyboardVisible = false;
      vis && vis();
    }
  }

  const kb = new KB();
  const mon = { x: 0, y: 0, width: 1366, height: 768 };
  const chromeActors = new Set();
  const Main = {
    inputMethod: { currentFocus: null },
    layoutManager: {
      monitors: [mon],
      primaryMonitor: mon,
      keyboardMonitor: mon,
      primaryIndex: 0,
      keyboardBox: null,
      addChrome: (a) => chromeActors.add(a),
      removeChrome: (a) => chromeActors.delete(a),
    },
    keyboard: {
      get keyboardActor() {
        return kb;
      },
      get visible() {
        return kb.visible;
      },
      open() {
        kb.open();
      },
      close() {
        kb.close();
      },
      connect: (_, f) => {
        vis = f;
        return 1;
      },
      disconnect() {},
    },
    panel: { addToStatusArea() {} },
  };

  return {
    GLib,
    Gio,
    St,
    Clutter,
    Main,
    InputSourceManager,
    global: globalObj,
    kb,
    files,
    advance,
    chromeWin,
    grokWin,
    editorWin,
    ism,
    pressedKeys,
    spawned,
    chromeActors,
    timers,
    sigs,
  };
}

export async function loadExtension(harness) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pen-gnome-'));
  const mockDir = path.join(tmp, 'mocks');
  fs.mkdirSync(mockDir);
  const writeMock = (name, valueExpr) => {
    fs.writeFileSync(
      path.join(mockDir, name),
      `const value = ${valueExpr};\nexport default value;\n`,
    );
  };

  globalThis.__penGnomeHarness = harness;
  writeMock('glib.js', 'globalThis.__penGnomeHarness.GLib');
  writeMock('gio.js', 'globalThis.__penGnomeHarness.Gio');
  writeMock('st.js', 'globalThis.__penGnomeHarness.St');
  writeMock('clutter.js', 'globalThis.__penGnomeHarness.Clutter');
  fs.writeFileSync(
    path.join(mockDir, 'main.js'),
    [
      'const Main = globalThis.__penGnomeHarness.Main;',
      'export const inputMethod = Main.inputMethod;',
      'export const layoutManager = Main.layoutManager;',
      'export const keyboard = Main.keyboard;',
      'export const panel = Main.panel;',
      'export default Main;',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(mockDir, 'keyboard.js'),
    'export function getInputSourceManager() { return globalThis.__penGnomeHarness.InputSourceManager.getInputSourceManager(); }\n',
  );
  fs.writeFileSync(
    path.join(mockDir, 'panelMenu.js'),
    [
      'export class Button {',
      '  constructor() {',
      '    this.menu = { addMenuItem() {} };',
      '  }',
      '  add_child() {}',
      '  destroy() {}',
      '}',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(mockDir, 'popupMenu.js'),
    [
      'export class PopupMenuItem {',
      '  constructor() { this.connect = () => 1; }',
      '}',
      'export class PopupSeparatorMenuItem {}',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(mockDir, 'extension.js'),
    'export class Extension { constructor() { this.uuid = "pen-helper-focus@pen-helper"; } }\n',
  );

  const rewrite = (src) =>
    src
      .replaceAll("from 'gi://GLib'", `from '${pathToFileURL(path.join(mockDir, 'glib.js')).href}'`)
      .replaceAll("from 'gi://Gio'", `from '${pathToFileURL(path.join(mockDir, 'gio.js')).href}'`)
      .replaceAll("from 'gi://St'", `from '${pathToFileURL(path.join(mockDir, 'st.js')).href}'`)
      .replaceAll(
        "from 'gi://Clutter'",
        `from '${pathToFileURL(path.join(mockDir, 'clutter.js')).href}'`,
      )
      .replaceAll(
        "from 'resource:///org/gnome/shell/ui/main.js'",
        `from '${pathToFileURL(path.join(mockDir, 'main.js')).href}'`,
      )
      .replaceAll(
        "from 'resource:///org/gnome/shell/ui/status/keyboard.js'",
        `from '${pathToFileURL(path.join(mockDir, 'keyboard.js')).href}'`,
      )
      .replaceAll(
        "from 'resource:///org/gnome/shell/ui/panelMenu.js'",
        `from '${pathToFileURL(path.join(mockDir, 'panelMenu.js')).href}'`,
      )
      .replaceAll(
        "from 'resource:///org/gnome/shell/ui/popupMenu.js'",
        `from '${pathToFileURL(path.join(mockDir, 'popupMenu.js')).href}'`,
      )
      .replaceAll(
        "from 'resource:///org/gnome/shell/extensions/extension.js'",
        `from '${pathToFileURL(path.join(mockDir, 'extension.js')).href}'`,
      );

  for (const name of fs.readdirSync(EXT_DIR)) {
    if (!name.endsWith('.js')) continue;
    fs.writeFileSync(
      path.join(tmp, name),
      rewrite(fs.readFileSync(path.join(EXT_DIR, name), 'utf8')),
    );
  }

  globalThis.global = harness.global;
  globalThis.logError = (e) => {
    throw e;
  };

  const mod = await import(
    `${pathToFileURL(path.join(tmp, 'extension.js')).href}?h=${Date.now()}-${Math.random()}`
  );
  const ext = new mod.default();
  ext.enable();

  let seq = 0;
  const doTap = (x, y, app = 'google-chrome') => {
    seq += 1;
    harness.files['/run/pen-helper-tap'] = `tap ${x / 1366} ${y / 768} 1 ${seq} ${app}`;
    return seq;
  };
  const focus = (w) => {
    harness.global.display.focus_window = w;
    (harness.sigs['notify::focus-window'] || []).forEach((f) => f());
  };

  return {
    ...harness,
    ext,
    keyboard: ext._keyboard,
    doTap,
    focus,
    tmp,
  };
}

export function mkActor(props = {}, parent = null) {
  return {
    ...props,
    get_parent: () => parent,
    has_style_class_name: (c) => (props.classes || []).includes(c),
    get_child: () => props.child || null,
  };
}

export function touch(h, type, x, y, time, actor) {
  h.global.stage.get_event_actor = () => actor;
  h.keyboard._oskHandle({
    type: () => type,
    get_source_device: () => null,
    get_coords: () => [x, y],
    get_time: () => time,
    get_button: () => 1,
  });
}

export function tapAt(h, x, y, actor, t0 = 0) {
  const E = h.Clutter.EventType;
  touch(h, E.TOUCH_BEGIN, x, y, t0, actor);
  h.advance(30);
  touch(h, E.TOUCH_END, x, y, t0 + 30, actor);
}
