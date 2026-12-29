(() => {
  if (window.__penChromeHelperLoaded) return;
  window.__penChromeHelperLoaded = true;

  let lastX = 0;
  let lastY = 0;
  let lastPointerType = "mouse";
  let lastPointerTime = 0;
  let activeEditable = null;
  let lastPing = 0;
  let bridgeActive = false;

  // Track pointer drag bounding box for scratch-to-erase
  let dragTracking = false;
  let dragMinX = 0, dragMaxX = 0, dragMinY = 0, dragMaxY = 0;

  function pingActive(force = false) {
    const now = Date.now();
    if (!force && now - lastPing < 2500) return;
    lastPing = now;
    try {
      chrome.runtime.sendMessage({ type: "chrome_active" }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.active) {
          bridgeActive = false;
          hideKeyboard();
          hideActionBar();
          return;
        }
        bridgeActive = true;
      });
    } catch (_e) {
      bridgeActive = false;
    }
  }

  function isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === "TEXTAREA") return !el.readOnly && !el.disabled;
    if (tag === "INPUT") {
      const t = (el.type || "text").toLowerCase();
      const textTypes = ["text", "search", "email", "url", "tel", "password", "number", ""];
      return textTypes.includes(t) && !el.readOnly && !el.disabled;
    }
    const role = (el.getAttribute && el.getAttribute("role")) || "";
    if ((role === "textbox" || role === "searchbox") && el.getAttribute("aria-readonly") !== "true") {
      return true;
    }
    return false;
  }

  function findEditableAncestor(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (isEditable(cur)) return cur;
      if (cur.tagName === "LABEL" && cur.control && isEditable(cur.control)) return cur.control;
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return null;
  }

  function elementsAtPointDeep(root, x, y, out) {
    const list = root.elementsFromPoint ? root.elementsFromPoint(x, y) : [];
    for (const el of list) {
      if (el === kbHost || el === barHost) continue;
      out.push(el);
      if (el.shadowRoot) {
        elementsAtPointDeep(el.shadowRoot, x, y, out);
      }
    }
  }

  function findEditableDeep(x, y) {
    const els = [];
    elementsAtPointDeep(document, x, y, els);
    for (const el of els) {
      const ed = findEditableAncestor(el);
      if (ed) return ed;
    }
    // Also check if currently focused activeElement contains (x, y)
    const ae = document.activeElement;
    if (ae && isEditable(ae)) {
      const r = ae.getBoundingClientRect();
      if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) {
        return ae;
      }
    }
    return null;
  }

  document.addEventListener("pointermove", (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    if (dragTracking) {
      dragMinX = Math.min(dragMinX, e.clientX);
      dragMaxX = Math.max(dragMaxX, e.clientX);
      dragMinY = Math.min(dragMinY, e.clientY);
      dragMaxY = Math.max(dragMaxY, e.clientY);
    }
    pingActive();
  }, true);

  document.addEventListener("mousemove", (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    if (dragTracking) {
      dragMinX = Math.min(dragMinX, e.clientX);
      dragMaxX = Math.max(dragMaxX, e.clientX);
      dragMinY = Math.min(dragMinY, e.clientY);
      dragMaxY = Math.max(dragMaxY, e.clientY);
    }
  }, true);

  document.addEventListener("pointerdown", (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    lastPointerType = e.pointerType || "mouse";
    lastPointerTime = Date.now();
    pingActive();

    if (e.button === 0) {
      dragTracking = true;
      dragMinX = dragMaxX = e.clientX;
      dragMinY = dragMaxY = e.clientY;
    }

    if (kbHost && (e.target === kbHost || kbHost.contains(e.target))) return;
    if (barHost && (e.target === barHost || barHost.contains(e.target))) return;

    hideActionBar();
    if (!bridgeActive) return;

    const ed = findEditableDeep(e.clientX, e.clientY);
    if (ed) {
      activeEditable = ed;
      if (lastPointerType === "touch" || lastPointerType === "pen") {
        showKeyboard(ed);
      } else {
        hideKeyboard();
      }
    } else if (lastPointerType === "mouse") {
      hideKeyboard();
    }
  }, true);

  document.addEventListener("pointerup", () => {
    dragTracking = false;
  }, true);

  // --- Double-tap with the pen inside an editable field shows Paste ---
  // Both taps still reach the page unchanged, so double-tap word selection
  // keeps working; the small Paste bar simply appears next to the selection.
  let dtDown = null;
  let dtLast = null;
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "pen" && e.pointerType !== "touch") { dtDown = null; return; }
    dtDown = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
  }, true);
  document.addEventListener("pointermove", (e) => {
    if (dtDown && Math.hypot(e.clientX - dtDown.x, e.clientY - dtDown.y) > 12) dtDown.moved = true;
  }, true);
  document.addEventListener("pointerup", (e) => {
    const d = dtDown;
    dtDown = null;
    if (!d || d.moved || Date.now() - d.t > 400) { dtLast = null; return; }
    if (e.pointerType !== "pen" && e.pointerType !== "touch") { dtLast = null; return; }
    const now = Date.now();
    const x = e.clientX, y = e.clientY;
    if (dtLast && now - dtLast.t <= 450 && Math.hypot(x - dtLast.x, y - dtLast.y) <= 30) {
      dtLast = null;
      setTimeout(() => showPasteForDoubleTap(x, y), 60);
      return;
    }
    dtLast = { x, y, t: now };
  }, true);
  document.addEventListener("pointercancel", () => { dtDown = null; dtLast = null; }, true);

  function showPasteForDoubleTap(x, y) {
    if (!bridgeActive) return;
    if (kbHost && kbHost.style.display !== "none") {
      // ignore taps that land on our own keyboard
      const r = kbHost.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom && x >= r.left && x <= r.right) return;
    }
    const ed = findEditableDeep(x, y);
    if (!ed) return;
    activeEditable = ed;
    showActionBar([{ label: "Paste", primary: true, action: () => doNativePaste(ed, x, y) }], x, y);
  }

  document.addEventListener("focusin", (e) => {
    const ed = findEditableAncestor(e.target);
    if (!ed) return;
    activeEditable = ed;
    pingActive();
    if (!bridgeActive) return;
    if (
      (lastPointerType === "touch" || lastPointerType === "pen") &&
      Date.now() - lastPointerTime < 900
    ) {
      showKeyboard(ed);
    }
  }, true);

  window.addEventListener("focus", () => pingActive(true));
  pingActive(true);

  // --- Lightweight non-focus-stealing toast ---
  let toastEl = null;
  let toastTimer = null;

  function showToast(text, x, y) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.style.cssText = [
        "position:fixed",
        "z-index:2147483647",
        "pointer-events:none",
        "padding:6px 14px",
        "border-radius:999px",
        "background:rgba(17,24,39,0.92)",
        "color:#fff",
        "font:600 13px/1.2 system-ui,-apple-system,sans-serif",
        "box-shadow:0 6px 20px rgba(0,0,0,0.28)",
        "transition:opacity 0.18s ease",
        "opacity:0",
      ].join(";");
      document.documentElement.appendChild(toastEl);
    }
    toastEl.textContent = text;
    const tx = Math.max(16, Math.min(window.innerWidth - 110, (x || window.innerWidth / 2) - 40));
    const ty = Math.max(16, Math.min(window.innerHeight - 50, (y || window.innerHeight / 2) - 48));
    toastEl.style.left = tx + "px";
    toastEl.style.top = ty + "px";
    toastEl.style.opacity = "1";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.opacity = "0";
    }, 1100);
  }

  // --- Floating Action Bar (Copy / Cut / Paste, never steals focus) ---
  let barHost = null;
  let barShadow = null;

  function ensureActionBar() {
    if (barHost) return;
    barHost = document.createElement("div");
    barHost.id = "pen-chrome-actionbar-host";
    barHost.style.cssText = "position:fixed;z-index:2147483647;display:none;";
    barShadow = barHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .bar {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 5px 6px;
        border-radius: 10px;
        background: rgba(24, 26, 32, 0.96);
        backdrop-filter: blur(10px);
        box-shadow: 0 8px 26px rgba(0,0,0,0.36);
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        user-select: none;
      }
      button {
        border: none;
        border-radius: 7px;
        background: #333949;
        color: #fff;
        font-size: 14px;
        font-weight: 600;
        padding: 8px 14px;
        cursor: pointer;
      }
      button:active {
        background: #2563eb;
      }
      button.primary {
        background: #2563eb;
      }
    `;
    barShadow.appendChild(style);

    const wrap = document.createElement("div");
    wrap.className = "bar";
    wrap.addEventListener("pointerdown", (e) => e.preventDefault());
    wrap.addEventListener("mousedown", (e) => e.preventDefault());
    barShadow.appendChild(wrap);
    document.documentElement.appendChild(barHost);
  }

  function hideActionBar() {
    if (barHost) barHost.style.display = "none";
  }

  function showActionBar(buttons, x, y) {
    if (window !== window.top && !document.hasFocus()) return;
    if (!buttons.length) return;
    ensureActionBar();
    const wrap = barShadow.querySelector(".bar");
    wrap.innerHTML = "";
    for (const spec of buttons) {
      const b = document.createElement("button");
      b.textContent = spec.label;
      if (spec.primary) b.className = "primary";
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        hideActionBar();
        spec.action();
      });
      wrap.appendChild(b);
    }
    barHost.style.display = "block";
    const rect = barHost.getBoundingClientRect();
    const bx = Math.max(10, Math.min(window.innerWidth - rect.width - 10, x - rect.width / 2));
    const by = Math.max(10, y - rect.height - 16);
    barHost.style.left = bx + "px";
    barHost.style.top = by + "px";
  }

  // --- Selection & Clipboard helpers ---
  function getSelectedText(ed) {
    if (ed && (ed.tagName === "INPUT" || ed.tagName === "TEXTAREA")) {
      const s = ed.selectionStart;
      const e = ed.selectionEnd;
      if (typeof s === "number" && typeof e === "number" && e > s) {
        return ed.value.slice(s, e);
      }
    }
    const sel = window.getSelection();
    return sel ? sel.toString() : "";
  }

  function getSelectionPoint(fallbackX, fallbackY) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const r = sel.getRangeAt(0).getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        return { x: r.left + r.width / 2, y: r.top };
      }
    }
    return { x: fallbackX, y: fallbackY };
  }

  function selectWordAtPoint(x, y) {
    const sel = window.getSelection();
    let range = null;
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
    if (!range || !range.startContainer || range.startContainer.nodeType !== Node.TEXT_NODE) {
      return "";
    }
    const text = range.startContainer.textContent || "";
    let s = range.startOffset;
    let e = range.startOffset;
    const isWordChar = (ch) => /[\p{L}\p{N}\u0600-\u06FF'_-]/u.test(ch);
    while (s > 0 && isWordChar(text[s - 1])) s--;
    while (e < text.length && isWordChar(text[e])) e++;
    if (e <= s) return "";
    range.setStart(range.startContainer, s);
    range.setEnd(range.startContainer, e);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return text.slice(s, e);
  }

  async function doCopySelection(ed, x, y) {
    const txt = getSelectedText(ed);
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Copied ✓", x, y);
    } catch (_e) {
      const ok = document.execCommand("copy");
      if (!ok) {
        chrome.runtime.sendMessage({ type: "kbd_copy" }, () => void chrome.runtime.lastError);
      }
      showToast("Copied ✓", x, y);
    }
  }

  function getEditableText(ed) {
    if (!ed) return "";
    if (ed.tagName === "INPUT" || ed.tagName === "TEXTAREA") return ed.value || "";
    return ed.innerText || ed.textContent || "";
  }

  function selectAllIn(ed) {
    ed.focus();
    if (ed.tagName === "INPUT" || ed.tagName === "TEXTAREA") {
      ed.select();
      return;
    }
    const sel = window.getSelection();
    if (!sel) return;
    const r = document.createRange();
    r.selectNodeContents(ed);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  async function doCopyAll(ed, x, y) {
    const txt = getEditableText(ed);
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Copied ✓", x, y);
    } catch (_e) {
      selectAllIn(ed);
      if (!document.execCommand("copy")) {
        chrome.runtime.sendMessage({ type: "kbd_copy" }, () => void chrome.runtime.lastError);
      }
      showToast("Copied ✓", x, y);
    }
  }

  function doCutSelection(ed, x, y) {
    if (ed) ed.focus();
    const ok = document.execCommand("cut");
    if (!ok) {
      doCopySelection(ed, x, y);
      document.execCommand("delete");
    } else {
      showToast("Cut ✓", x, y);
    }
  }

  function doNativePaste(ed, x, y) {
    if (ed) ed.focus();
    // Prefer native Ctrl+V via hardened bridge so Chrome NEVER shows a clipboard permission prompt
    chrome.runtime.sendMessage({ type: "kbd_paste" }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok) {
        document.execCommand("paste");
      }
      showToast("Pasted ✓", x, y);
    });
  }

  // --- Scratch-to-Erase over editable text (supports native Ctrl+Z Undo!) ---
  function doScratchErase() {
    const midX = (dragMinX + dragMaxX) / 2 || lastX;
    const midY = (dragMinY + dragMaxY) / 2 || lastY;
    const ed = findEditableDeep(midX, midY) || (isEditable(document.activeElement) ? document.activeElement : null);
    if (!ed) return;
    ed.focus();

    if (ed.tagName === "INPUT" || ed.tagName === "TEXTAREA") {
      let s = ed.selectionStart;
      let e = ed.selectionEnd;
      if (typeof s === "number" && typeof e === "number" && e > s) {
        // Expand partial selection to full words covered by the scratch
        const val = ed.value;
        const isWord = (ch) => /[\p{L}\p{N}\u0600-\u06FF'_-]/u.test(ch);
        while (s > 0 && isWord(val[s - 1])) s--;
        while (e < val.length && isWord(val[e])) e++;
        ed.setSelectionRange(s, e);
        if (!document.execCommand("delete")) {
          ed.setRangeText("", s, e, "start");
          ed.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
        }
        showToast("Erased ⌫", midX, midY);
      }
      return;
    }

    if (ed.isContentEditable) {
      const sel = window.getSelection();
      if (document.caretRangeFromPoint && dragMaxX > dragMinX) {
        const r1 = document.caretRangeFromPoint(dragMinX, midY);
        const r2 = document.caretRangeFromPoint(dragMaxX, midY);
        if (r1 && r2 && ed.contains(r1.startContainer) && ed.contains(r2.startContainer)) {
          const range = document.createRange();
          try {
            range.setStart(r1.startContainer, r1.startOffset);
            range.setEnd(r2.startContainer, r2.startOffset);
            if (sel) {
              sel.removeAllRanges();
              sel.addRange(range);
            }
          } catch (_e) {}
        }
      }
      if (sel && !sel.isCollapsed) {
        document.execCommand("delete");
        showToast("Erased ⌫", midX, midY);
      }
    }
  }

  // --- Local bridge gestures: no keyboard events ---
  let lastPointerSeen = 0;
  let lastHandledGesture = "";
  for (const type of ["pointermove", "pointerdown", "mousemove", "mousedown", "pointerup"]) {
    window.addEventListener(type, (e) => {
      lastX = e.clientX;
      lastY = e.clientY;
      lastPointerSeen = Date.now();
    }, true);
  }

  function mappedGesturePoint(g) {
    const zoom = typeof g.zoom === "number" && g.zoom > 0 ? g.zoom : 1;
    const screenX = g.x * window.screen.width;
    const screenY = g.y * window.screen.height;
    const vv = window.visualViewport;
    const border = Math.max(0, (window.outerWidth - window.innerWidth * zoom) / 2);
    const side = border < 20 ? border : 0;
    const toolbar = Math.max(0, window.outerHeight - window.innerHeight * zoom - side);
    let x = (screenX - window.screenX - side) / zoom;
    let y = (screenY - window.screenY - toolbar) / zoom;
    if (vv && vv.scale && vv.scale !== 1) {
      x = x / vv.scale + vv.offsetLeft;
      y = y / vv.scale + vv.offsetTop;
    }
    return { x, y };
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "pen_gesture" || !msg.gesture) return;
    const g = msg.gesture;
    if (g.id && g.id === lastHandledGesture) return;
    lastHandledGesture = g.id || "";
    if (typeof g.ts === "number" && Date.now() / 1000 - g.ts > 3) return;

    const recent = lastPointerSeen > 0 && Date.now() - lastPointerSeen < 1500;
    if (window !== window.top && !recent) return;
    let point;
    if (recent) {
      point = { x: lastX, y: lastY };
    } else {
      point = mappedGesturePoint(g);
    }
    if (point.x < 0 || point.y < 0 || point.x >= window.innerWidth || point.y >= window.innerHeight) return;

    const hit = document.elementFromPoint(point.x, point.y);
    if (hit && (hit.tagName === "IFRAME" || hit.tagName === "FRAME")) return;

    lastX = point.x;
    lastY = point.y;
    bridgeActive = true;
    handlePenGesture(g.type);
  });

  function handlePenGesture(sig) {
    if (sig === "long_press") {
      // Long-press: NEVER auto-copy or auto-paste; show a floating toolbar with Copy, Cut, and Paste actions
      const ed = findEditableDeep(lastX, lastY);
      if (ed) {
        activeEditable = ed;
        ed.focus();
        const selTxt = getSelectedText(ed).trim();
        const btns = [{ label: "Paste", primary: true, action: () => doNativePaste(ed, lastX, lastY) }];
        if (selTxt) {
          btns.unshift(
            { label: "Copy", action: () => doCopySelection(ed, lastX, lastY) },
            { label: "Cut", action: () => doCutSelection(ed, lastX, lastY) }
          );
        } else if (getEditableText(ed).trim() && (ed.type || "").toLowerCase() !== "password") {
          // Nothing selected: offer to copy or cut the whole text in the box.
          // Selection only happens when Copy or Cut is pressed, so Paste stays safe.
          btns.unshift(
            { label: "Copy", action: () => doCopyAll(ed, lastX, lastY) },
            { label: "Cut", action: () => { selectAllIn(ed); doCutSelection(ed, lastX, lastY); } }
          );
        }
        showActionBar(btns, lastX, lastY);
      } else {
        const word = selectWordAtPoint(lastX, lastY);
        if (word.trim()) {
          const pt = getSelectionPoint(lastX, lastY);
          showActionBar([{ label: "Copy", primary: true, action: () => doCopySelection(null, pt.x, pt.y) }], pt.x, pt.y);
        }
      }
    } else if (sig === "select") {
      // Horizontal drag-to-select finished: show Copy (and Cut if editable) floating bar
      const ed = findEditableDeep(lastX, lastY) || (isEditable(document.activeElement) ? document.activeElement : null);
      const selTxt = getSelectedText(ed).trim();
      if (!selTxt) return;
      const pt = getSelectionPoint(lastX, lastY);
      const btns = [{ label: "Copy", primary: true, action: () => doCopySelection(ed, pt.x, pt.y) }];
      if (ed) {
        btns.push({ label: "Cut", action: () => doCutSelection(ed, pt.x, pt.y) });
      }
      showActionBar(btns, pt.x, pt.y);
    } else if (sig === "erase") {
      // Scratch-to-erase over editable text
      hideActionBar();
      doScratchErase();
    }
  }

  document.addEventListener("keydown", (e) => {
    if (!bridgeActive) return;
    if (e.key === "Escape") {
      hideKeyboard();
      hideActionBar();
    }
  }, true);

  // --- Text insertion helpers for On-Screen Keyboard ---
  function insertTextInto(el, text) {
    if (!el || !text) return false;
    el.focus();
    if (el.isContentEditable) {
      const ok = document.execCommand("insertText", false, text);
      if (!ok) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const r = sel.getRangeAt(0);
          r.deleteContents();
          const node = document.createTextNode(text);
          r.insertNode(node);
          r.setStartAfter(node);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      return true;
    }

    const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
    const nextVal = el.value.slice(0, start) + text + el.value.slice(end);
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, nextVal);
    else el.value = nextVal;
    const pos = start + text.length;
    try { el.setSelectionRange(pos, pos); } catch (_e) {}
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function backspaceIn(el) {
    if (!el) return;
    el.focus();
    if (el.isContentEditable) {
      document.execCommand("delete", false, null);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
      return;
    }
    const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
    if (start === 0 && end === 0) return;
    const delStart = start === end ? Math.max(0, start - 1) : start;
    const nextVal = el.value.slice(0, delStart) + el.value.slice(end);
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, nextVal);
    else el.value = nextVal;
    try { el.setSelectionRange(delStart, delStart); } catch (_e) {}
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
  }

  function pressEnterIn(el) {
    if (!el) return;
    el.focus();
    if (el.tagName === "TEXTAREA" || el.isContentEditable) {
      insertTextInto(el, "\n");
      return;
    }
    const kd = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true });
    const kp = new KeyboardEvent("keypress", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true });
    const ku = new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true });
    el.dispatchEvent(kd);
    el.dispatchEvent(kp);
    el.dispatchEvent(ku);
    if (el.form && typeof el.form.requestSubmit === "function") {
      try { el.form.requestSubmit(); } catch (_e) {}
    }
  }

  // --- Pen-Friendly On-Screen Keyboard (Shadow DOM, EN / عربي / 123) ---
  let kbHost = null;
  let kbShadow = null;
  let kbVisible = false;
  let kbSession = 0;
  let kbLang = "en";
  let kbMode = "alpha";
  let kbShift = false;
  let kbFloating = false;
  let kbMinimized = false;
  let kbPos = null;
  let kbPadPrev = null;
  let kbPadOn = false;
  let kbDrag = null;

  function kbLoadPrefs() {
    try {
      kbFloating = localStorage.getItem("pen-kb-layout") === "float";
      kbMinimized = localStorage.getItem("pen-kb-compact") === "1";
      const raw = localStorage.getItem("pen-kb-pos");
      if (raw) {
        const pos = JSON.parse(raw);
        if (pos && typeof pos.x === "number" && typeof pos.y === "number") kbPos = pos;
      }
    } catch (_e) {}
  }
  function kbSavePrefs() {
    try {
      localStorage.setItem("pen-kb-layout", kbFloating ? "float" : "dock");
      localStorage.setItem("pen-kb-compact", kbMinimized ? "1" : "0");
      if (kbPos) localStorage.setItem("pen-kb-pos", JSON.stringify(kbPos));
    } catch (_e) {}
  }
  kbLoadPrefs();

  const LAYOUTS = {
    en: [
      ["q","w","e","r","t","y","u","i","o","p"],
      ["a","s","d","f","g","h","j","k","l"],
      ["SHIFT","z","x","c","v","b","n","m","BS"],
    ],
    ar: [
      ["ض","ص","ث","ق","ف","غ","ع","ه","خ","ح","ج","د"],
      ["ش","س","ي","ب","ل","ا","ت","ن","م","ك","ط"],
      ["SHIFT","ئ","ء","ؤ","ر","لا","ى","ة","و","ز","ظ","BS"],
    ],
    arShift: [
      ["َ","ً","ُ","ٌ","لإ","إ","‘","÷","×","؛","<",">"],
      ["ِ","ٍ","]","[","لأ","أ","ـ","،","/",":","\""],
      ["SHIFT","~","ْ","}","{","لآ","آ","’",",",".","؟","BS"],
    ],
    sym: [
      ["1","2","3","4","5","6","7","8","9","0"],
      ["@","#","$","%","&","*","-","+","(",")"],
      ["/","\\",":",";","\"","'","?","!",",",".","BS"],
    ],
  };

  function ensureKeyboard() {
    if (kbHost) return;
    kbHost = document.createElement("div");
    kbHost.id = "pen-chrome-osk-host";
    kbHost.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483646;display:none;";
    kbShadow = kbHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .wrap {
        box-sizing: border-box;
        max-height: 40vh;
        overflow: hidden;
        background: rgba(24, 26, 32, 0.96);
        backdrop-filter: blur(10px);
        color: #f3f4f6;
        padding: 8px 10px 10px;
        box-shadow: 0 -6px 28px rgba(0,0,0,0.38);
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        user-select: none;
        touch-action: manipulation;
      }
      .wrap, .bar, .row { direction: ltr !important; }
      .bar { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; touch-action: none; }
      .wrap.floating .bar { cursor: grab; }
      .keys { display: flex; flex-direction: column; min-height: 0; }
      .wrap.compact .keys { display: none; }
      .wrap.floating {
        width: min(560px, 92vw);
        border-radius: 14px;
        box-shadow: 0 8px 28px rgba(0,0,0,0.45);
      }
      .title { font-size: 17px; color: #9ca3af; margin-right: auto; }
      .row { display: flex; justify-content: center; gap: 5px; margin-bottom: 5px; }
      button {
        border: none; border-radius: 8px; background: #2f3340; color: #fff;
        font-size: 26px; font-weight: 500; height: var(--pen-key-h, 56px); min-width: 0;
        flex: 1 1 0; max-width: 120px; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; padding: 0 6px;
      }
      button:active { background: #4b5563; transform: scale(0.97); }
      button.fn { background: #3b4254; font-size: 21px; flex: 1.4 1 0; max-width: 165px; }
      button.fn.active { background: #2563eb; }
      button.space { flex: 4.5 1 0; max-width: 540px; font-size: 21px; }
      button.enter { background: #2563eb; flex: 1.8 1 0; max-width: 195px; font-size: 21px; }
      button.topbtn { height: 42px; flex: 0 0 auto; max-width: none; font-size: 17px; padding: 0 10px; background: #374151; }
    `;
    kbShadow.appendChild(style);

    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.addEventListener("pointerdown", (e) => e.preventDefault());
    wrap.addEventListener("mousedown", (e) => e.preventDefault());
    kbShadow.appendChild(wrap);

    document.documentElement.appendChild(kbHost);
    renderKeyboard();
  }

  function renderKeyboard() {
    if (!kbShadow) return;
    const wrap = kbShadow.querySelector(".wrap");
    wrap.innerHTML = "";

    const bar = document.createElement("div");
    bar.className = "bar";
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = kbLang === "ar" ? "Pen Keyboard · عربي" : "Pen Keyboard · EN";
    bar.appendChild(title);

    const mkTop = (label, fn) => {
      const b = document.createElement("button");
      b.className = "topbtn";
      b.textContent = label;
      b.addEventListener("click", fn);
      return b;
    };

    bar.appendChild(mkTop(kbLang === "en" ? "عربي" : "EN", () => {
      kbLang = kbLang === "en" ? "ar" : "en";
      kbMode = "alpha";
      kbShift = false;
      renderKeyboard();
    }));

    bar.appendChild(mkTop("Paste", () => {
      if (activeEditable) doNativePaste(activeEditable, window.innerWidth / 2, window.innerHeight - 240);
    }));

    bar.appendChild(mkTop("✍ Pad", () => {
      hideKeyboard();
      chrome.runtime.sendMessage({ type: "open_pad" }, () => void chrome.runtime.lastError);
    }));

    const floatBtn = mkTop(kbFloating ? "Dock" : "Float", () => {
      kbFloating = !kbFloating;
      floatBtn.textContent = kbFloating ? "Dock" : "Float";
      kbSavePrefs();
      applyKeyboardLayout();
    });
    bar.appendChild(floatBtn);
    const minBtn = mkTop(kbMinimized ? "Maximize" : "Minimize", () => {
      kbMinimized = !kbMinimized;
      minBtn.textContent = kbMinimized ? "Maximize" : "Minimize";
      kbSavePrefs();
      applyKeyboardLayout();
    });
    bar.appendChild(minBtn);
    bar.appendChild(mkTop("✕", hideKeyboard));
    wrap.appendChild(bar);
    bindKeyboardDrag(bar);

    const keys = document.createElement("div");
    keys.className = "keys";
    let rows;
    if (kbMode === "sym") rows = LAYOUTS.sym;
    else if (kbLang === "ar") rows = kbShift ? LAYOUTS.arShift : LAYOUTS.ar;
    else rows = LAYOUTS.en;

    for (const row of rows) {
      const rdiv = document.createElement("div");
      rdiv.className = "row";
      rdiv.dir = "ltr";
      for (const k of row) {
        const btn = document.createElement("button");
        if (k === "SHIFT") {
          btn.className = "fn" + (kbShift ? " active" : "");
          btn.textContent = "⇧";
          btn.addEventListener("click", () => { kbShift = !kbShift; renderKeyboard(); });
        } else if (k === "BS") {
          btn.className = "fn";
          btn.textContent = "⌫";
          btn.addEventListener("click", () => backspaceIn(activeEditable));
        } else {
          const ch = kbLang === "en" && kbMode === "alpha" && kbShift ? k.toUpperCase() : k;
          btn.textContent = ch;
          btn.addEventListener("click", () => {
            insertTextInto(activeEditable, ch);
            if (kbShift) { kbShift = false; renderKeyboard(); }
          });
        }
        rdiv.appendChild(btn);
      }
      keys.appendChild(rdiv);
    }

    const brow = document.createElement("div");
    brow.className = "row";
    brow.dir = "ltr";
    const bSym = document.createElement("button");
    bSym.className = "fn" + (kbMode === "sym" ? " active" : "");
    bSym.textContent = kbMode === "sym" ? (kbLang === "ar" ? "أ ب" : "ABC") : "123";
    bSym.addEventListener("click", () => { kbMode = kbMode === "sym" ? "alpha" : "sym"; kbShift = false; renderKeyboard(); });
    brow.appendChild(bSym);

    const bLang = document.createElement("button");
    bLang.className = "fn";
    bLang.textContent = kbLang === "en" ? "عربي" : "EN";
    bLang.addEventListener("click", () => { kbLang = kbLang === "en" ? "ar" : "en"; kbMode = "alpha"; kbShift = false; renderKeyboard(); });
    brow.appendChild(bLang);

    const bSpace = document.createElement("button");
    bSpace.className = "space";
    bSpace.textContent = kbLang === "ar" ? "مسافة" : "Space";
    bSpace.addEventListener("click", () => insertTextInto(activeEditable, " "));
    brow.appendChild(bSpace);

    const bDot = document.createElement("button");
    bDot.className = "fn";
    bDot.textContent = ".";
    bDot.addEventListener("click", () => insertTextInto(activeEditable, "."));
    brow.appendChild(bDot);

    const bEnter = document.createElement("button");
    bEnter.className = "enter";
    bEnter.textContent = "Enter ↵";
    bEnter.addEventListener("click", () => {
      try { pressEnterIn(activeEditable); }
      finally { hideKeyboard(); lastPointerTime = 0; }
    });
    brow.appendChild(bEnter);

    keys.appendChild(brow);
    wrap.appendChild(keys);
    applyKeyboardLayout();
  }

  function keyHeightPx() {
    const cap = Math.floor(window.innerHeight * 0.40);
    const bar = 74;
    const gaps = 24;
    const h = Math.floor((cap - bar - gaps) / 4);
    const maxKey = kbFloating ? 52 : 64;
    return Math.max(34, Math.min(maxKey, h));
  }

  function clampFloatPos(x, y, w, h) {
    const maxX = Math.max(0, window.innerWidth - w);
    const maxY = Math.max(0, window.innerHeight - h);
    return { x: Math.min(maxX, Math.max(0, x)), y: Math.min(maxY, Math.max(0, y)) };
  }

  function applyKeyboardLayout() {
    if (!kbHost || !kbShadow) return;
    clearPageLift();
    const wrap = kbShadow.querySelector(".wrap");
    if (!wrap) return;
    wrap.classList.toggle("floating", kbFloating);
    wrap.classList.toggle("compact", kbMinimized);
    wrap.style.setProperty("--pen-key-h", keyHeightPx() + "px");
    if (kbFloating) {
      kbHost.style.right = "auto";
      kbHost.style.bottom = "auto";
      kbHost.style.width = "auto";
      const w = kbHost.offsetWidth || 560;
      const h = kbHost.offsetHeight || 220;
      if (!kbPos) kbPos = { x: Math.max(8, window.innerWidth - w - 16), y: Math.max(8, window.innerHeight - h - 16) };
      kbPos = clampFloatPos(kbPos.x, kbPos.y, w, h);
      kbHost.style.left = kbPos.x + "px";
      kbHost.style.top = kbPos.y + "px";
    } else {
      kbHost.style.left = "0px";
      kbHost.style.right = "0px";
      kbHost.style.top = "auto";
      kbHost.style.bottom = "0px";
      kbHost.style.width = "auto";
    }
    if (kbVisible) {
      updatePagePad();
      revealEditable();
    }
  }

  function updatePagePad() {
    if (!document.body) return;
    const docked = kbVisible && !kbFloating && !kbMinimized;
    if (!docked) {
      if (kbPadOn) {
        document.body.style.paddingBottom = kbPadPrev || "";
        kbPadOn = false;
        kbPadPrev = null;
      }
      return;
    }
    const h = Math.ceil(kbHost.getBoundingClientRect().height);
    if (!kbPadOn) {
      kbPadPrev = document.body.style.paddingBottom;
      kbPadOn = true;
    }
    document.body.style.paddingBottom = (h + 12) + "px";
  }

  // Fallback for pages that cannot scroll the field above the keyboard
  // (chat boxes fixed to the bottom, app-style layouts).
  let pageLift = null;
  function clearPageLift() {
    if (!pageLift) return;
    const { el, value, priority } = pageLift;
    pageLift = null;
    if (value) el.style.setProperty("translate", value, priority);
    else el.style.removeProperty("translate");
  }

  function liftEditableAbove(ed, kbTop) {
    if (kbFloating || kbMinimized || !document.body) return;
    const r = ed.getBoundingClientRect();
    const target = kbTop - 12;
    if (r.bottom <= target) return;
    // Never push the top of the field off screen.
    const delta = Math.min(r.bottom - target, Math.max(0, r.top - 8));
    if (delta < 1) return;
    let el = document.body;
    for (let p = ed; p && p !== document.body && p !== document.documentElement; p = p.parentElement || (p.getRootNode && p.getRootNode().host)) {
      const pos = getComputedStyle(p).position;
      if (pos === "fixed" || pos === "sticky") { el = p; break; }
    }
    pageLift = {
      el,
      value: el.style.getPropertyValue("translate"),
      priority: el.style.getPropertyPriority("translate"),
    };
    el.style.setProperty("translate", `0 ${-Math.ceil(delta)}px`, "important");
  }

  function revealEditable() {
    const ed = activeEditable;
    if (!ed || !kbVisible || !kbHost) return;
    const place = () => {
      if (!kbVisible || !activeEditable) return;
      const kbRect = kbHost.getBoundingClientRect();
      const r = ed.getBoundingClientRect();
      const overlaps = !(r.right < kbRect.left || r.left > kbRect.right || r.bottom < kbRect.top || r.top > kbRect.bottom);
      const covered = kbFloating ? overlaps : r.bottom > kbRect.top - 8;
      if (!covered && r.top >= 0) return;
      if (pageLift) return;
      const targetBottom = kbRect.top - 12;
      if (r.bottom > targetBottom) {
        const delta = r.bottom - targetBottom;
        window.scrollBy(0, delta);
        let p = ed.parentElement;
        while (p && p !== document.documentElement) {
          const st = getComputedStyle(p);
          if (/(auto|scroll|overlay)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 2) {
            p.scrollTop += delta;
          }
          p = p.parentElement;
        }
      } else if (r.top < 8) {
        try { ed.scrollIntoView({ block: "center", inline: "nearest" }); } catch (_e) {}
      }
      liftEditableAbove(ed, kbRect.top);
    };
    requestAnimationFrame(() => requestAnimationFrame(place));
  }

  function bindKeyboardDrag(bar) {
    if (bar._penDragBound) return;
    bar._penDragBound = true;
    const start = (e) => {
      if (!kbFloating || !kbVisible) return;
      kbDrag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        left: kbPos ? kbPos.x : kbHost.offsetLeft,
        top: kbPos ? kbPos.y : kbHost.offsetTop,
        moved: false,
      };
    };
    const move = (e) => {
      if (!kbDrag || (e.pointerId != null && kbDrag.id != null && e.pointerId !== kbDrag.id)) return;
      const dx = e.clientX - kbDrag.x;
      const dy = e.clientY - kbDrag.y;
      if (!kbDrag.moved && Math.hypot(dx, dy) < 6) return;
      if (!kbDrag.moved) {
        try { bar.setPointerCapture(kbDrag.id); } catch (_e) {}
      }
      kbDrag.moved = true;
      e.preventDefault();
      e.stopPropagation();
      const w = kbHost.offsetWidth || 560;
      const h = kbHost.offsetHeight || 220;
      kbPos = clampFloatPos(kbDrag.left + dx, kbDrag.top + dy, w, h);
      kbHost.style.left = kbPos.x + "px";
      kbHost.style.top = kbPos.y + "px";
    };
    const end = () => {
      if (!kbDrag) return;
      const moved = kbDrag.moved;
      try { bar.releasePointerCapture(kbDrag.id); } catch (_e) {}
      kbDrag = null;
      if (moved) {
        bar._penDragMoved = true;
        kbSavePrefs();
      }
    };
    bar.addEventListener("pointerdown", start);
    bar.addEventListener("click", (e) => {
      if (bar._penDragMoved) {
        bar._penDragMoved = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
    bar.addEventListener("touchstart", (e) => {
      if (!kbFloating || !e.touches || !e.touches[0]) return;
      const t = e.touches[0];
      kbDrag = {
        id: null,
        x: t.clientX,
        y: t.clientY,
        left: kbPos ? kbPos.x : kbHost.offsetLeft,
        top: kbPos ? kbPos.y : kbHost.offsetTop,
        moved: false,
      };
    }, { passive: true });
    bar.addEventListener("touchmove", (e) => {
      if (!kbDrag || !e.touches || !e.touches[0]) return;
      const t = e.touches[0];
      const dx = t.clientX - kbDrag.x;
      const dy = t.clientY - kbDrag.y;
      if (!kbDrag.moved && Math.hypot(dx, dy) < 6) return;
      kbDrag.moved = true;
      e.preventDefault();
      e.stopPropagation();
      const w = kbHost.offsetWidth || 560;
      const h = kbHost.offsetHeight || 220;
      kbPos = clampFloatPos(kbDrag.left + dx, kbDrag.top + dy, w, h);
      kbHost.style.left = kbPos.x + "px";
      kbHost.style.top = kbPos.y + "px";
    }, { passive: false });
    bar.addEventListener("touchend", () => {
      if (kbDrag && kbDrag.moved) kbSavePrefs();
      kbDrag = null;
    });
  }

  function showKeyboard(ed) {
    if (window !== window.top) return;
    activeEditable = ed;
    kbSession++;
    ensureKeyboard();
    kbHost.style.display = "block";
    kbVisible = true;
    applyKeyboardLayout();
  }

  function hideKeyboard() {
    if (kbHost && kbVisible) {
      kbHost.style.display = "none";
      kbVisible = false;
      kbDrag = null;
      clearPageLift();
      updatePagePad();
    }
  }

  window.addEventListener("focusout", (e) => {
    if (!kbVisible || !activeEditable) return;
    const ed = activeEditable;
    const t = e.composedPath()[0] || e.target;
    if (t !== ed && !ed.contains(t)) return;
    const session = kbSession;
    setTimeout(() => {
      if (!kbVisible || session !== kbSession) return;
      if (kbShadow && kbShadow.activeElement) return;
      let f = document.activeElement;
      while (f && f.shadowRoot && f.shadowRoot.activeElement) f = f.shadowRoot.activeElement;
      if (f && (f === ed || ed.contains(f))) return;
      hideKeyboard();
    }, 0);
  }, true);
})();
