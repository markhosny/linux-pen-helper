import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EXT = path.join(ROOT, 'chrome-extension');

export function contentScriptFiles() {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  return manifest.content_scripts[0].js;
}

export function setupChromePage() {
  const dom = new JSDOM(
    `<!doctype html><html><body>
    <input id="inp" value="hello world">
    <p id="txt">selectable words here</p>
    <div id="blank"></div>
  </body></html>`,
    { runScripts: 'outside-only', pretendToBeVisual: true },
  );
  const w = dom.window;
  w.scrollBy = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const sent = [];
  w.chrome = {
    runtime: {
      lastError: null,
      getURL: (name) => name,
      sendMessage: (msg, cb) => {
        sent.push(msg);
        if (cb) setTimeout(() => cb({ active: true, ok: true }), 0);
      },
      onMessage: {
        addListener: (fn) => {
          w.__onMsg = fn;
        },
      },
    },
  };
  w.__penHelperCss = {
    'action-bar.css': fs.readFileSync(path.join(EXT, 'action-bar.css'), 'utf8'),
    'keyboard.css': fs.readFileSync(path.join(EXT, 'keyboard.css'), 'utf8'),
    'toast.css': fs.readFileSync(path.join(EXT, 'toast.css'), 'utf8'),
  };

  const pick = (x, y) =>
    y < 100
      ? w.document.getElementById('inp')
      : y < 300
        ? w.document.getElementById('txt')
        : w.document.getElementById('blank');
  w.document.elementFromPoint = pick;
  w.document.elementsFromPoint = (x, y) => [pick(x, y)];

  for (const file of contentScriptFiles()) {
    w.eval(fs.readFileSync(path.join(EXT, file), 'utf8'));
  }

  const pev = (type, x, y) => {
    const el = pick(x, y);
    el.dispatchEvent(
      Object.assign(new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), {
        pointerType: 'touch',
      }),
    );
  };
  const tap = async (x, y) => {
    pev('pointerdown', x, y);
    await sleep(30);
    pev('pointerup', x, y);
  };
  const bar = () => {
    const h = w.document.getElementById('pen-chrome-actionbar-host');
    if (!h || h.style.display === 'none') return null;
    return [...h.shadowRoot.querySelectorAll('button')].map((b) => b.textContent).join(',');
  };
  return { w, tap, bar, sent };
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
