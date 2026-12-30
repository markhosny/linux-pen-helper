import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createGnomeHarness, loadExtension, mkActor, tapAt } from './gnome_harness.mjs';

async function harness() {
  return loadExtension(createGnomeHarness());
}

describe('GNOME system keyboard', { concurrency: false }, () => {
  test('Chrome address bar opens the docked keyboard and stays open while typing', async () => {
    const h = await harness();
    h.focus(h.chromeWin);
    h.doTap(500, 60, 'google-chrome');
    h.advance(1000);
    assert.equal(h.kb.visible, true);
    assert.equal(h.kb.height, Math.round(768 * 0.38));
    for (let i = 0; i < 5; i++) {
      h.doTap(300 + i * 50, 650, 'google-chrome');
      h.kb._keyboardController.commit('a');
      h.kb.close(true);
      h.advance(400);
      assert.equal(h.kb.visible, true);
    }
    h.kb._keyboardController.keyvalPress(65293);
    h.advance(500);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('Chrome page taps do not open the GNOME keyboard', async () => {
    const h = await harness();
    h.focus(h.chromeWin);
    h.doTap(500, 400, 'google-chrome');
    h.advance(600);
    assert.equal(h.kb.visible, false);
    h.kb.open(true);
    h.advance(50);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('Wayland IME editable fields open and survive a spurious close', async () => {
    const h = await harness();
    h.focus(h.editorWin);
    h.Main.inputMethod.currentFocus = { id: 'editor-entry' };
    h.doTap(400, 300, 'org.gnome.TextEditor');
    h.advance(500);
    assert.equal(h.kb.visible, true);
    assert.equal(h.keyboard._oskMode, 'app');
    h.kb.close(true);
    h.advance(300);
    assert.equal(h.kb.visible, true);
    h.kb._keyboardController.keyvalPress(65307);
    h.advance(300);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('non-editable taps do not open the keyboard', async () => {
    const h = await harness();
    h.focus(h.editorWin);
    h.Main.inputMethod.currentFocus = null;
    const seq = h.doTap(400, 100, 'org.gnome.TextEditor');
    h.files['/run/pen-helper-editable'] = `${seq} 0 org.gnome.TextEditor\n`;
    h.advance(800);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('AT-SPI fallback opens the keyboard and ignores a stale sequence', async () => {
    const h = await harness();
    h.focus(h.grokWin);
    h.Main.inputMethod.currentFocus = null;
    const seq = h.doTap(600, 700, 'grok-bot');
    h.advance(150);
    h.files['/run/pen-helper-editable'] = `${seq} 1 grok-bot\n`;
    h.advance(600);
    assert.equal(h.kb.visible, true);
    h.kb._keyboardController.keyvalPress(65293);
    h.advance(300);
    assert.equal(h.kb.visible, false);
    h.doTap(600, 200, 'grok-bot');
    h.advance(800);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('write mode suppresses the keyboard', async () => {
    const h = await harness();
    h.files['/run/pen-helper-mode'] = 'write\n';
    h.Main.inputMethod.currentFocus = { id: 'xournal-text' };
    h.doTap(500, 500, 'xournalpp');
    h.advance(800);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('toolbar language, float, paste, pad, minimize, and focus changes', async () => {
    const h = await harness();
    h.focus(h.grokWin);
    h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
    h.doTap(500, 700, 'grok-bot');
    h.advance(500);
    assert.equal(h.kb.visible, true);
    assert.ok(h.keyboard._oskToolbar);

    h.keyboard._oskLangBtn.emit('clicked');
    assert.equal(h.ism.currentSource.id, 'eg');
    h.keyboard._oskLangBtn.emit('clicked');
    assert.equal(h.ism.currentSource.id, 'us');

    h.keyboard._oskFloatBtn.emit('clicked');
    assert.equal(h.keyboard._oskFloating, true);
    assert.equal(h.kb.width, Math.round(1366 * 0.72));
    assert.ok(h.kb.translation_x > 0);
    h.keyboard._oskFloatBtn.emit('clicked');
    assert.equal(h.keyboard._oskFloating, false);
    assert.equal(h.kb.width, 1366);

    h.pressedKeys.length = 0;
    h.keyboard._oskPasteClipboard();
    assert.deepEqual(h.pressedKeys, [
      ['press', 65507],
      ['press', 118],
      ['release', 118],
      ['release', 65507],
    ]);

    h.keyboard._host.openHandwritingPad();
    assert.ok(h.spawned.some((a) => a[0] === '/usr/local/bin/pen-handwriting-pad'));

    h.keyboard._oskMinimize();
    h.advance(200);
    assert.equal(h.kb.visible, false);
    assert.ok(h.keyboard._oskMinPill && h.chromeActors.has(h.keyboard._oskMinPill));
    h.keyboard._oskMinPill.emit('clicked');
    h.advance(200);
    assert.equal(h.kb.visible, true);
    assert.equal(h.keyboard._oskMinPill, null);

    h.focus(null);
    h.advance(300);
    assert.equal(h.kb.visible, true);
    h.focus(h.editorWin);
    h.advance(300);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });

  test('disable unwraps the keyboard and removes the toolbar', async () => {
    const h = await harness();
    h.focus(h.grokWin);
    h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
    h.doTap(500, 700, 'grok-bot');
    h.advance(500);
    h.ext.disable();
    assert.equal(h.kb._penOskWrapped, false);
    assert.equal(h.keyboard._oskToolbar, null);
  });

  test('daemon tap then touch release still opens through AT-SPI', async () => {
    const h = await harness();
    h.focus(h.grokWin);
    const actor = { meta_window: h.grokWin, get_parent: () => null };
    h.global.stage.get_event_actor = () => actor;
    const ev = (t, x, y, time = 0) => ({
      type: () => t,
      get_source_device: () => null,
      get_coords: () => [x, y],
      get_time: () => time,
      get_button: () => 1,
    });
    const E = h.Clutter.EventType;
    const sq = h.doTap(600, 300, 'grok-bot');
    h.keyboard._oskOnDaemonTap();
    h.keyboard._oskHandle(ev(E.TOUCH_BEGIN, 600, 300, 0));
    h.advance(20);
    h.keyboard._oskHandle(ev(E.TOUCH_END, 600, 300, 20));
    h.advance(500);
    h.files['/run/pen-helper-editable'] = `${sq} 1 grok-bot\n`;
    h.advance(300);
    assert.equal(h.kb.visible, true);
    h.keyboard._oskToggleFloat();
    const x0 = h.keyboard._oskFloatX;
    h.keyboard._oskToolbar.emit('touch-event', ev(E.TOUCH_BEGIN, 400, 500));
    h.keyboard._oskHandle(ev(E.TOUCH_UPDATE, 450, 400));
    h.keyboard._oskHandle(ev(E.TOUCH_END, 450, 400));
    assert.equal(h.keyboard._oskFloatX, x0 + 50);
    assert.equal(h.keyboard._oskDrag, null);
    h.ext.disable();
  });

  test('hide key closes the held keyboard and letter keys do not', async () => {
    const h = await harness();
    h.focus(h.chromeWin);
    h.doTap(500, 60, 'google-chrome');
    h.advance(1000);
    assert.equal(h.kb.visible, true);
    h.kb.x = 0;
    h.kb.y = 470;
    h.kb.width = 1366;
    h.kb.height = 298;
    h.Main.layoutManager.keyboardBox = h.kb;
    const icon = mkActor({ icon_name: 'keyboard-hide-symbolic' });
    const button = mkActor({ classes: ['keyboard-key'] });
    icon.get_parent = () => button;
    const keyContainer = mkActor({ classes: ['key-container'] });
    button.get_parent = () => keyContainer;
    tapAt(h, 1300, 740, icon);
    h.advance(300);
    assert.equal(h.kb.visible, false);
    assert.equal(h.keyboard._oskMode, null);
    h.advance(1000);
    assert.equal(h.kb.visible, false);

    h.doTap(500, 60, 'google-chrome');
    h.advance(1000);
    assert.equal(h.kb.visible, true);
    const letter = mkActor({ classes: ['keyboard-key'] });
    tapAt(h, 300, 600, letter);
    h.kb.close(true);
    h.advance(300);
    assert.equal(h.kb.visible, true);
    h.ext.disable();
  });

  test('outside taps close only after leaving the text field', async () => {
    const h = await harness();
    h.focus(h.grokWin);
    h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
    h.doTap(500, 700, 'grok-bot');
    h.advance(500);
    assert.equal(h.kb.visible, true);
    h.kb.x = 0;
    h.kb.y = 470;
    h.kb.width = 1366;
    h.kb.height = 298;
    h.Main.layoutManager.keyboardBox = h.kb;
    const appActor = { meta_window: h.grokWin, get_parent: () => null };

    h.doTap(300, 600, 'grok-bot');
    tapAt(h, 300, 600, mkActor({}, h.kb));
    h.advance(1500);
    assert.equal(h.kb.visible, true);

    tapAt(h, 500, 250, appActor);
    let sq = h.doTap(500, 250, 'grok-bot');
    tapAt(h, 500, 250, appActor);
    h.files['/run/pen-helper-editable'] = `${sq} 0 grok-bot\n`;
    h.advance(1200);
    assert.equal(h.kb.visible, true);

    h.doTap(200, 150, 'grok-bot');
    tapAt(h, 200, 150, appActor);
    h.Main.inputMethod.currentFocus = null;
    h.advance(1200);
    assert.equal(h.kb.visible, false);

    sq = h.doTap(500, 300, 'grok-bot');
    h.files['/run/pen-helper-editable'] = `${sq} 1 grok-bot\n`;
    h.advance(600);
    assert.equal(h.kb.visible, true);
    sq = h.doTap(210, 160, 'grok-bot');
    tapAt(h, 210, 160, appActor);
    h.advance(100);
    h.files['/run/pen-helper-editable'] = `${sq} 0 grok-bot\n`;
    h.advance(1200);
    assert.equal(h.kb.visible, false);

    h.Main.inputMethod.currentFocus = { id: 'grok-chat' };
    h.doTap(500, 300, 'grok-bot');
    h.advance(500);
    tapAt(h, 300, 300, mkActor({}));
    h.Main.inputMethod.currentFocus = null;
    h.advance(1200);
    assert.equal(h.kb.visible, true);
    h.ext.disable();
  });

  test('Chrome page tap closes the address-bar keyboard', async () => {
    const h = await harness();
    h.focus(h.chromeWin);
    h.doTap(500, 60, 'google-chrome');
    h.advance(1000);
    assert.equal(h.kb.visible, true);
    h.kb.x = 0;
    h.kb.y = 470;
    h.kb.width = 1366;
    h.kb.height = 298;
    h.Main.layoutManager.keyboardBox = h.kb;
    const chromeActor = { meta_window: h.chromeWin, get_parent: () => null };
    tapAt(h, 520, 62, chromeActor);
    h.advance(500);
    assert.equal(h.kb.visible, true);
    tapAt(h, 600, 350, chromeActor);
    h.advance(500);
    assert.equal(h.kb.visible, false);
    h.ext.disable();
  });
});
