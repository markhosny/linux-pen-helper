// Chrome content-script tests (jsdom): double-tap Paste and gesture regressions.
import fs from 'fs';
import assert from 'assert';
import { JSDOM } from 'jsdom';

const file = process.argv[2] || new URL('../chrome-extension/content.js', import.meta.url);
const src = fs.readFileSync(file, 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function setup() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <input id="inp" value="hello world">
    <p id="txt">selectable words here</p>
    <div id="blank"></div>
  </body></html>`, { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const sent = [];
  w.chrome = {
    runtime: {
      lastError: null,
      sendMessage: (msg, cb) => { sent.push(msg); if (cb) setTimeout(() => cb({ active: true, ok: true }), 0); },
      onMessage: { addListener: fn => { w.__onMsg = fn; } },
    },
  };
  // jsdom lacks layout hit-testing: map coordinates to elements by test convention.
  const pick = (x, y) => y < 100 ? w.document.getElementById('inp') : (y < 300 ? w.document.getElementById('txt') : w.document.getElementById('blank'));
  w.document.elementFromPoint = pick;
  w.document.elementsFromPoint = (x, y) => [pick(x, y)];
  w.eval(src);
  const pev = (type, x, y) => {
    const el = pick(x, y);
    el.dispatchEvent(Object.assign(new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerType: 'touch' }));
  };
  const tap = async (x, y) => { pev('pointerdown', x, y); await sleep(30); pev('pointerup', x, y); };
  const bar = () => {
    const h = w.document.getElementById('pen-chrome-actionbar-host');
    if (!h || h.style.display === 'none') return null;
    return [...h.shadowRoot.querySelectorAll('button')].map(b => b.textContent).join(',');
  };
  return { w, tap, bar, sent };
}

{
  const t = setup();
  await sleep(50);
  await t.tap(120, 70); await sleep(100); await t.tap(122, 71); await sleep(150);
  assert.strictEqual(t.bar(), 'Paste', 'double tap in input shows Paste');

  await t.tap(200, 450); await sleep(50);
  assert.strictEqual(t.bar(), null, 'tap elsewhere hides the bar');

  await t.tap(120, 70); await sleep(200);
  assert.strictEqual(t.bar(), null, 'single tap in input shows nothing');
  await sleep(600);

  await t.tap(80, 208); await sleep(100); await t.tap(80, 208); await sleep(150);
  assert.strictEqual(t.bar(), null, 'double tap on plain text shows no Paste bar');

  await t.tap(120, 70); await sleep(800); await t.tap(120, 70); await sleep(150);
  assert.strictEqual(t.bar(), null, 'two slow taps show nothing');

  // long press gesture regression: pointer recently seen at input
  await sleep(600);
  await t.tap(120, 70); await sleep(50);
  t.w.__onMsg({ type: 'pen_gesture', gesture: { id: 'g1', type: 'long_press', ts: Date.now() / 1000 } });
  await sleep(20);
  assert.strictEqual(t.bar(), 'Copy,Cut,Paste', 'long press in filled input shows Copy, Cut, Paste');
  const inp = t.w.document.getElementById('inp');
  assert.strictEqual(inp.selectionStart, inp.selectionEnd, 'long press does not select the text');
  let copied = null;
  Object.defineProperty(t.w.navigator, 'clipboard', { value: { writeText: async (v) => { copied = v; } }, configurable: true });
  const barHost = t.w.document.getElementById('pen-chrome-actionbar-host');
  barHost.shadowRoot.querySelector('button').click();
  await sleep(20);
  assert.strictEqual(copied, 'hello world', 'Copy copies the whole text');
  inp.value = '';
  t.w.__onMsg({ type: 'pen_gesture', gesture: { id: 'g2', type: 'long_press', ts: Date.now() / 1000 } });
  await sleep(20);
  assert.strictEqual(t.bar(), 'Paste', 'empty input shows only Paste');
  inp.value = 'hello world';

  const kb = t.w.document.getElementById('pen-chrome-osk-host');
  const top = (label) => [...kb.shadowRoot.querySelectorAll('.topbtn')].find(b => b.textContent === label);
  top('Minimize').click();
  assert(top('Maximize') && !top('Minimize'), 'Minimize becomes Maximize');
  top('Maximize').click();
  assert(top('Minimize'), 'Maximize becomes Minimize');
  top('Float').click();
  assert(top('Dock'), 'Float becomes Dock');
  top('Dock').click();

  // double tap does not swallow events: pointer events still reach listeners
  let downs = 0;
  t.w.document.addEventListener('pointerdown', () => downs++);
  await t.tap(120, 70);
  assert.strictEqual(downs, 1, 'taps still propagate');
}
console.log('ALL CHROME CONTENT TESTS PASSED');
