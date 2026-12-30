(() => {
  const ns = globalThis.PenChrome;
  if (!ns || ns.loaded) return;
  ns.loaded = true;
  const state = ns.state;

  function pingActive(force = false) {
    const now = Date.now();
    if (!force && now - state.lastPing < ns.PING_INTERVAL_MS) return;
    state.lastPing = now;
    try {
      chrome.runtime.sendMessage({ type: 'chrome_active' }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.active) {
          state.bridgeActive = false;
          ns.hideKeyboard();
          ns.hideActionBar();
          return;
        }
        state.bridgeActive = true;
      });
    } catch (_e) {
      state.bridgeActive = false;
    }
  }

  function trackPoint(e) {
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    if (state.dragTracking) {
      state.dragMinX = Math.min(state.dragMinX, e.clientX);
      state.dragMaxX = Math.max(state.dragMaxX, e.clientX);
      state.dragMinY = Math.min(state.dragMinY, e.clientY);
      state.dragMaxY = Math.max(state.dragMaxY, e.clientY);
    }
  }

  document.addEventListener(
    'pointermove',
    (e) => {
      trackPoint(e);
      pingActive();
    },
    true,
  );

  document.addEventListener('mousemove', (e) => trackPoint(e), true);

  document.addEventListener(
    'pointerdown',
    (e) => {
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      state.lastPointerType = e.pointerType || 'mouse';
      state.lastPointerTime = Date.now();
      pingActive();

      if (e.button === 0) {
        state.dragTracking = true;
        state.dragMinX = state.dragMaxX = e.clientX;
        state.dragMinY = state.dragMaxY = e.clientY;
      }

      if (state.kbHost && (e.target === state.kbHost || state.kbHost.contains(e.target))) return;
      if (state.barHost && (e.target === state.barHost || state.barHost.contains(e.target))) return;

      ns.hideActionBar();
      if (!state.bridgeActive) return;

      const ed = ns.findEditableDeep(e.clientX, e.clientY);
      if (ed) {
        state.activeEditable = ed;
        if (state.lastPointerType === 'touch' || state.lastPointerType === 'pen')
          ns.showKeyboard(ed);
        else ns.hideKeyboard();
      } else if (state.lastPointerType === 'mouse') {
        ns.hideKeyboard();
      }
    },
    true,
  );

  document.addEventListener(
    'pointerup',
    () => {
      state.dragTracking = false;
    },
    true,
  );

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'pen' && e.pointerType !== 'touch') {
        state.dtDown = null;
        return;
      }
      state.dtDown = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
    },
    true,
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      if (
        state.dtDown &&
        Math.hypot(e.clientX - state.dtDown.x, e.clientY - state.dtDown.y) > ns.DOUBLE_TAP_MOVE_PX
      ) {
        state.dtDown.moved = true;
      }
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      const d = state.dtDown;
      state.dtDown = null;
      if (!d || d.moved || Date.now() - d.t > ns.DOUBLE_TAP_MAX_MS) {
        state.dtLast = null;
        return;
      }
      if (e.pointerType !== 'pen' && e.pointerType !== 'touch') {
        state.dtLast = null;
        return;
      }
      const now = Date.now();
      const x = e.clientX;
      const y = e.clientY;
      if (
        state.dtLast &&
        now - state.dtLast.t <= ns.DOUBLE_TAP_GAP_MS &&
        Math.hypot(x - state.dtLast.x, y - state.dtLast.y) <= ns.DOUBLE_TAP_SLOP_PX
      ) {
        state.dtLast = null;
        setTimeout(() => ns.showPasteForDoubleTap(x, y), ns.DOUBLE_TAP_SHOW_DELAY_MS);
        return;
      }
      state.dtLast = { x, y, t: now };
    },
    true,
  );
  document.addEventListener(
    'pointercancel',
    () => {
      state.dtDown = null;
      state.dtLast = null;
    },
    true,
  );

  document.addEventListener(
    'focusin',
    (e) => {
      const ed = ns.findEditableAncestor(e.target);
      if (!ed) return;
      state.activeEditable = ed;
      pingActive();
      if (!state.bridgeActive) return;
      if (
        (state.lastPointerType === 'touch' || state.lastPointerType === 'pen') &&
        Date.now() - state.lastPointerTime < ns.FOCUS_KEYBOARD_WINDOW_MS
      ) {
        ns.showKeyboard(ed);
      }
    },
    true,
  );

  window.addEventListener('focus', () => pingActive(true));
  pingActive(true);

  for (const type of ['pointermove', 'pointerdown', 'mousemove', 'mousedown', 'pointerup']) {
    window.addEventListener(
      type,
      (e) => {
        state.lastX = e.clientX;
        state.lastY = e.clientY;
        state.lastPointerSeen = Date.now();
      },
      true,
    );
  }

  chrome.runtime.onMessage.addListener((msg) => ns.onBridgeGesture(msg));

  document.addEventListener(
    'keydown',
    (e) => {
      if (!state.bridgeActive) return;
      if (e.key === 'Escape') {
        ns.hideKeyboard();
        ns.hideActionBar();
      }
    },
    true,
  );

  window.addEventListener(
    'focusout',
    (e) => {
      if (!state.kbVisible || !state.activeEditable) return;
      const ed = state.activeEditable;
      const t = e.composedPath()[0] || e.target;
      if (t !== ed && !ed.contains(t)) return;
      const session = state.kbSession;
      setTimeout(() => {
        if (!state.kbVisible || session !== state.kbSession) return;
        if (state.kbShadow && state.kbShadow.activeElement) return;
        let f = document.activeElement;
        while (f && f.shadowRoot && f.shadowRoot.activeElement) f = f.shadowRoot.activeElement;
        if (f && (f === ed || ed.contains(f))) return;
        ns.hideKeyboard();
      }, 0);
    },
    true,
  );
})();
