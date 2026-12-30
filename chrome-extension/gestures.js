(function (ns) {
  const state = ns.state;

  ns.showPasteForDoubleTap = function (x, y) {
    if (!state.bridgeActive) return;
    if (state.kbHost && state.kbHost.style.display !== 'none') {
      const r = state.kbHost.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom && x >= r.left && x <= r.right) return;
    }
    const ed = ns.findEditableDeep(x, y);
    if (!ed) return;
    state.activeEditable = ed;
    ns.showActionBar(
      [{ label: 'Paste', primary: true, action: () => ns.doNativePaste(ed, x, y) }],
      x,
      y,
    );
  };

  ns.mappedGesturePoint = function (g) {
    const zoom = typeof g.zoom === 'number' && g.zoom > 0 ? g.zoom : 1;
    const screenX = g.x * window.screen.width;
    const screenY = g.y * window.screen.height;
    const vv = window.visualViewport;
    const border = Math.max(0, (window.outerWidth - window.innerWidth * zoom) / 2);
    const side = border < ns.BORDER_SIDE_MAX_PX ? border : 0;
    const toolbar = Math.max(0, window.outerHeight - window.innerHeight * zoom - side);
    let x = (screenX - window.screenX - side) / zoom;
    let y = (screenY - window.screenY - toolbar) / zoom;
    if (vv && vv.scale && vv.scale !== 1) {
      x = x / vv.scale + vv.offsetLeft;
      y = y / vv.scale + vv.offsetTop;
    }
    return { x, y };
  };

  ns.handlePenGesture = function (sig) {
    if (sig === 'long_press') {
      const ed = ns.findEditableDeep(state.lastX, state.lastY);
      if (ed) {
        state.activeEditable = ed;
        ed.focus();
        const selTxt = ns.getSelectedText(ed).trim();
        const btns = [
          {
            label: 'Paste',
            primary: true,
            action: () => ns.doNativePaste(ed, state.lastX, state.lastY),
          },
        ];
        if (selTxt) {
          btns.unshift(
            { label: 'Copy', action: () => ns.doCopySelection(ed, state.lastX, state.lastY) },
            { label: 'Cut', action: () => ns.doCutSelection(ed, state.lastX, state.lastY) },
          );
        } else if (ns.getEditableText(ed).trim() && (ed.type || '').toLowerCase() !== 'password') {
          btns.unshift(
            { label: 'Copy', action: () => ns.doCopyAll(ed, state.lastX, state.lastY) },
            {
              label: 'Cut',
              action: () => {
                ns.selectAllIn(ed);
                ns.doCutSelection(ed, state.lastX, state.lastY);
              },
            },
          );
        }
        ns.showActionBar(btns, state.lastX, state.lastY);
      } else {
        const word = ns.selectWordAtPoint(state.lastX, state.lastY);
        if (word.trim()) {
          const pt = ns.getSelectionPoint(state.lastX, state.lastY);
          ns.showActionBar(
            [{ label: 'Copy', primary: true, action: () => ns.doCopySelection(null, pt.x, pt.y) }],
            pt.x,
            pt.y,
          );
        }
      }
    } else if (sig === 'select') {
      const ed =
        ns.findEditableDeep(state.lastX, state.lastY) ||
        (ns.isEditable(document.activeElement) ? document.activeElement : null);
      const selTxt = ns.getSelectedText(ed).trim();
      if (!selTxt) return;
      const pt = ns.getSelectionPoint(state.lastX, state.lastY);
      const btns = [
        { label: 'Copy', primary: true, action: () => ns.doCopySelection(ed, pt.x, pt.y) },
      ];
      if (ed) btns.push({ label: 'Cut', action: () => ns.doCutSelection(ed, pt.x, pt.y) });
      ns.showActionBar(btns, pt.x, pt.y);
    } else if (sig === 'erase') {
      ns.hideActionBar();
      ns.doScratchErase();
    }
  };

  ns.onBridgeGesture = function (msg) {
    if (!msg || msg.type !== 'pen_gesture' || !msg.gesture) return;
    const g = msg.gesture;
    if (g.id && g.id === state.lastHandledGesture) return;
    state.lastHandledGesture = g.id || '';
    if (typeof g.ts === 'number' && Date.now() / 1000 - g.ts > ns.GESTURE_MAX_AGE_SEC) return;

    const recent =
      state.lastPointerSeen > 0 && Date.now() - state.lastPointerSeen < ns.RECENT_POINTER_MS;
    if (window !== window.top && !recent) return;
    let point;
    if (recent) point = { x: state.lastX, y: state.lastY };
    else point = ns.mappedGesturePoint(g);
    if (point.x < 0 || point.y < 0 || point.x >= window.innerWidth || point.y >= window.innerHeight)
      return;

    const hit = document.elementFromPoint(point.x, point.y);
    if (hit && (hit.tagName === 'IFRAME' || hit.tagName === 'FRAME')) return;

    state.lastX = point.x;
    state.lastY = point.y;
    state.bridgeActive = true;
    ns.handlePenGesture(g.type);
  };
})(globalThis.PenChrome);
