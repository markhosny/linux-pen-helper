import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { contentScriptFiles, setupChromePage, sleep } from './chrome_harness.mjs';

describe('Chrome content scripts', { concurrency: false }, () => {
  test('manifest lists classic scripts in dependency order', () => {
    const files = contentScriptFiles();
    assert.equal(files[0], 'namespace.js');
    assert.equal(files.at(-1), 'content.js');
    assert.ok(files.includes('keyboard.js'));
    assert.ok(!files.some((name) => name.endsWith('.mjs')));
  });

  test('double tap in an input shows Paste', async () => {
    const t = setupChromePage();
    await sleep(50);
    await t.tap(120, 70);
    await sleep(100);
    await t.tap(122, 71);
    await sleep(150);
    assert.equal(t.bar(), 'Paste');
  });

  test('tap elsewhere hides the action bar', async () => {
    const t = setupChromePage();
    await sleep(50);
    await t.tap(120, 70);
    await sleep(100);
    await t.tap(122, 71);
    await sleep(150);
    await t.tap(200, 450);
    await sleep(50);
    assert.equal(t.bar(), null);
  });

  test('single tap, plain-text double tap, and slow taps show nothing', async () => {
    const t = setupChromePage();
    await sleep(50);
    await t.tap(120, 70);
    await sleep(200);
    assert.equal(t.bar(), null);
    await sleep(600);
    await t.tap(80, 208);
    await sleep(100);
    await t.tap(80, 208);
    await sleep(150);
    assert.equal(t.bar(), null);
    await t.tap(120, 70);
    await sleep(800);
    await t.tap(120, 70);
    await sleep(150);
    assert.equal(t.bar(), null);
  });

  test('long press in a filled input shows Copy, Cut, Paste without selecting', async () => {
    const t = setupChromePage();
    await sleep(50);
    await t.tap(120, 70);
    await sleep(50);
    t.w.__onMsg({
      type: 'pen_gesture',
      gesture: { id: 'g1', type: 'long_press', ts: Date.now() / 1000 },
    });
    await sleep(20);
    assert.equal(t.bar(), 'Copy,Cut,Paste');
    const inp = t.w.document.getElementById('inp');
    assert.equal(inp.selectionStart, inp.selectionEnd);
    let copied = null;
    Object.defineProperty(t.w.navigator, 'clipboard', {
      value: {
        writeText: async (v) => {
          copied = v;
        },
      },
      configurable: true,
    });
    const barHost = t.w.document.getElementById('pen-chrome-actionbar-host');
    barHost.shadowRoot.querySelector('button').click();
    await sleep(20);
    assert.equal(copied, 'hello world');
    inp.value = '';
    t.w.__onMsg({
      type: 'pen_gesture',
      gesture: { id: 'g2', type: 'long_press', ts: Date.now() / 1000 },
    });
    await sleep(20);
    assert.equal(t.bar(), 'Paste');
  });

  test('keyboard minimize and float toggles keep working', async () => {
    const t = setupChromePage();
    await sleep(50);
    await t.tap(120, 70);
    await sleep(50);
    const kb = t.w.document.getElementById('pen-chrome-osk-host');
    assert.ok(kb);
    const top = (label) =>
      [...kb.shadowRoot.querySelectorAll('.topbtn')].find((b) => b.textContent === label);
    top('Minimize').click();
    assert.ok(top('Maximize') && !top('Minimize'));
    top('Maximize').click();
    assert.ok(top('Minimize'));
    top('Float').click();
    assert.ok(top('Dock'));
    top('Dock').click();
  });

  test('double tap does not swallow pointer events', async () => {
    const t = setupChromePage();
    await sleep(50);
    let downs = 0;
    t.w.document.addEventListener('pointerdown', () => downs++);
    await t.tap(120, 70);
    assert.equal(downs, 1);
  });
});
