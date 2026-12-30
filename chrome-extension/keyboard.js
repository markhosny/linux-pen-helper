(function (ns) {
  const state = ns.state;

  ns.kbLoadPrefs = function () {
    try {
      state.kbFloating = localStorage.getItem('pen-kb-layout') === 'float';
      state.kbMinimized = localStorage.getItem('pen-kb-compact') === '1';
      const raw = localStorage.getItem('pen-kb-pos');
      if (raw) {
        const pos = JSON.parse(raw);
        if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') state.kbPos = pos;
      }
    } catch (_e) {
      // Private mode or blocked storage keeps the default docked layout.
    }
  };

  ns.kbSavePrefs = function () {
    try {
      localStorage.setItem('pen-kb-layout', state.kbFloating ? 'float' : 'dock');
      localStorage.setItem('pen-kb-compact', state.kbMinimized ? '1' : '0');
      if (state.kbPos) localStorage.setItem('pen-kb-pos', JSON.stringify(state.kbPos));
    } catch (_e) {
      // Preference writes are optional.
    }
  };

  ns.ensureKeyboard = function () {
    if (state.kbHost) return;
    state.kbHost = document.createElement('div');
    state.kbHost.id = 'pen-chrome-osk-host';
    state.kbHost.style.cssText =
      'position:fixed;left:0;right:0;bottom:0;z-index:2147483646;display:none;';
    state.kbShadow = state.kbHost.attachShadow({ mode: 'open' });
    ns.injectShadowCss(state.kbShadow, 'keyboard.css');

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.addEventListener('pointerdown', (e) => e.preventDefault());
    wrap.addEventListener('mousedown', (e) => e.preventDefault());
    state.kbShadow.appendChild(wrap);

    document.documentElement.appendChild(state.kbHost);
    ns.renderKeyboard();
  };

  ns.renderKeyboard = function () {
    if (!state.kbShadow) return;
    const wrap = state.kbShadow.querySelector('.wrap');
    wrap.innerHTML = '';

    const bar = document.createElement('div');
    bar.className = 'bar';
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = state.kbLang === 'ar' ? 'Pen Keyboard · عربي' : 'Pen Keyboard · EN';
    bar.appendChild(title);

    const mkTop = (label, fn) => {
      const b = document.createElement('button');
      b.className = 'topbtn';
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };

    bar.appendChild(
      mkTop(state.kbLang === 'en' ? 'عربي' : 'EN', () => {
        state.kbLang = state.kbLang === 'en' ? 'ar' : 'en';
        state.kbMode = 'alpha';
        state.kbShift = false;
        ns.renderKeyboard();
      }),
    );

    bar.appendChild(
      mkTop('Paste', () => {
        if (state.activeEditable) {
          ns.doNativePaste(state.activeEditable, window.innerWidth / 2, window.innerHeight - 240);
        }
      }),
    );

    bar.appendChild(
      mkTop('✍ Pad', () => {
        ns.hideKeyboard();
        chrome.runtime.sendMessage({ type: 'open_pad' }, () => void chrome.runtime.lastError);
      }),
    );

    const floatBtn = mkTop(state.kbFloating ? 'Dock' : 'Float', () => {
      state.kbFloating = !state.kbFloating;
      floatBtn.textContent = state.kbFloating ? 'Dock' : 'Float';
      ns.kbSavePrefs();
      ns.applyKeyboardLayout();
    });
    bar.appendChild(floatBtn);
    const minBtn = mkTop(state.kbMinimized ? 'Maximize' : 'Minimize', () => {
      state.kbMinimized = !state.kbMinimized;
      minBtn.textContent = state.kbMinimized ? 'Maximize' : 'Minimize';
      ns.kbSavePrefs();
      ns.applyKeyboardLayout();
    });
    bar.appendChild(minBtn);
    bar.appendChild(mkTop('✕', ns.hideKeyboard));
    wrap.appendChild(bar);
    ns.bindKeyboardDrag(bar);

    const keys = document.createElement('div');
    keys.className = 'keys';
    let rows;
    if (state.kbMode === 'sym') rows = ns.LAYOUTS.sym;
    else if (state.kbLang === 'ar') rows = state.kbShift ? ns.LAYOUTS.arShift : ns.LAYOUTS.ar;
    else rows = ns.LAYOUTS.en;

    for (const row of rows) {
      const rdiv = document.createElement('div');
      rdiv.className = 'row';
      rdiv.dir = 'ltr';
      for (const k of row) {
        const btn = document.createElement('button');
        if (k === 'SHIFT') {
          btn.className = 'fn' + (state.kbShift ? ' active' : '');
          btn.textContent = '⇧';
          btn.addEventListener('click', () => {
            state.kbShift = !state.kbShift;
            ns.renderKeyboard();
          });
        } else if (k === 'BS') {
          btn.className = 'fn';
          btn.textContent = '⌫';
          btn.addEventListener('click', () => ns.backspaceIn(state.activeEditable));
        } else {
          const ch =
            state.kbLang === 'en' && state.kbMode === 'alpha' && state.kbShift
              ? k.toUpperCase()
              : k;
          btn.textContent = ch;
          btn.addEventListener('click', () => {
            ns.insertTextInto(state.activeEditable, ch);
            if (state.kbShift) {
              state.kbShift = false;
              ns.renderKeyboard();
            }
          });
        }
        rdiv.appendChild(btn);
      }
      keys.appendChild(rdiv);
    }

    const brow = document.createElement('div');
    brow.className = 'row';
    brow.dir = 'ltr';
    const bSym = document.createElement('button');
    bSym.className = 'fn' + (state.kbMode === 'sym' ? ' active' : '');
    bSym.textContent = state.kbMode === 'sym' ? (state.kbLang === 'ar' ? 'أ ب' : 'ABC') : '123';
    bSym.addEventListener('click', () => {
      state.kbMode = state.kbMode === 'sym' ? 'alpha' : 'sym';
      state.kbShift = false;
      ns.renderKeyboard();
    });
    brow.appendChild(bSym);

    const bLang = document.createElement('button');
    bLang.className = 'fn';
    bLang.textContent = state.kbLang === 'en' ? 'عربي' : 'EN';
    bLang.addEventListener('click', () => {
      state.kbLang = state.kbLang === 'en' ? 'ar' : 'en';
      state.kbMode = 'alpha';
      state.kbShift = false;
      ns.renderKeyboard();
    });
    brow.appendChild(bLang);

    const bSpace = document.createElement('button');
    bSpace.className = 'space';
    bSpace.textContent = state.kbLang === 'ar' ? 'مسافة' : 'Space';
    bSpace.addEventListener('click', () => ns.insertTextInto(state.activeEditable, ' '));
    brow.appendChild(bSpace);

    const bDot = document.createElement('button');
    bDot.className = 'fn';
    bDot.textContent = '.';
    bDot.addEventListener('click', () => ns.insertTextInto(state.activeEditable, '.'));
    brow.appendChild(bDot);

    const bEnter = document.createElement('button');
    bEnter.className = 'enter';
    bEnter.textContent = 'Enter ↵';
    bEnter.addEventListener('click', () => {
      try {
        ns.pressEnterIn(state.activeEditable);
      } finally {
        ns.hideKeyboard();
        state.lastPointerTime = 0;
      }
    });
    brow.appendChild(bEnter);

    keys.appendChild(brow);
    wrap.appendChild(keys);
    ns.applyKeyboardLayout();
  };

  ns.keyHeightPx = function () {
    const cap = Math.floor(window.innerHeight * ns.KEYBOARD_MAX_HEIGHT_RATIO);
    const h = Math.floor((cap - ns.KEYBOARD_BAR_PX - ns.KEYBOARD_GAPS_PX) / 4);
    const maxKey = state.kbFloating ? ns.KEYBOARD_KEY_MAX_FLOAT_PX : ns.KEYBOARD_KEY_MAX_DOCKED_PX;
    return Math.max(ns.KEYBOARD_KEY_MIN_PX, Math.min(maxKey, h));
  };

  ns.clampFloatPos = function (x, y, w, h) {
    const maxX = Math.max(0, window.innerWidth - w);
    const maxY = Math.max(0, window.innerHeight - h);
    return { x: Math.min(maxX, Math.max(0, x)), y: Math.min(maxY, Math.max(0, y)) };
  };

  ns.applyKeyboardLayout = function () {
    if (!state.kbHost || !state.kbShadow) return;
    ns.clearPageLift();
    const wrap = state.kbShadow.querySelector('.wrap');
    if (!wrap) return;
    wrap.classList.toggle('floating', state.kbFloating);
    wrap.classList.toggle('compact', state.kbMinimized);
    wrap.style.setProperty('--pen-key-h', ns.keyHeightPx() + 'px');
    if (state.kbFloating) {
      state.kbHost.style.right = 'auto';
      state.kbHost.style.bottom = 'auto';
      state.kbHost.style.width = 'auto';
      const w = state.kbHost.offsetWidth || ns.FLOAT_DEFAULT_WIDTH;
      const h = state.kbHost.offsetHeight || ns.FLOAT_DEFAULT_HEIGHT;
      if (!state.kbPos) {
        state.kbPos = {
          x: Math.max(8, window.innerWidth - w - ns.FLOAT_MARGIN_PX),
          y: Math.max(8, window.innerHeight - h - ns.FLOAT_MARGIN_PX),
        };
      }
      state.kbPos = ns.clampFloatPos(state.kbPos.x, state.kbPos.y, w, h);
      state.kbHost.style.left = state.kbPos.x + 'px';
      state.kbHost.style.top = state.kbPos.y + 'px';
    } else {
      state.kbHost.style.left = '0px';
      state.kbHost.style.right = '0px';
      state.kbHost.style.top = 'auto';
      state.kbHost.style.bottom = '0px';
      state.kbHost.style.width = 'auto';
    }
    if (state.kbVisible) {
      ns.updatePagePad();
      ns.revealEditable();
    }
  };

  ns.updatePagePad = function () {
    if (!document.body) return;
    const docked = state.kbVisible && !state.kbFloating && !state.kbMinimized;
    if (!docked) {
      if (state.kbPadOn) {
        document.body.style.paddingBottom = state.kbPadPrev || '';
        state.kbPadOn = false;
        state.kbPadPrev = null;
      }
      return;
    }
    const h = Math.ceil(state.kbHost.getBoundingClientRect().height);
    if (!state.kbPadOn) {
      state.kbPadPrev = document.body.style.paddingBottom;
      state.kbPadOn = true;
    }
    document.body.style.paddingBottom = h + ns.PAGE_PAD_EXTRA_PX + 'px';
  };

  ns.clearPageLift = function () {
    if (!state.pageLift) return;
    const { el, value, priority } = state.pageLift;
    state.pageLift = null;
    if (value) el.style.setProperty('translate', value, priority);
    else el.style.removeProperty('translate');
  };

  ns.liftEditableAbove = function (ed, kbTop) {
    if (state.kbFloating || state.kbMinimized || !document.body) return;
    const r = ed.getBoundingClientRect();
    const target = kbTop - ns.REVEAL_GAP_PX;
    if (r.bottom <= target) return;
    const delta = Math.min(r.bottom - target, Math.max(0, r.top - ns.LIFT_TOP_PX));
    if (delta < 1) return;
    let el = document.body;
    for (
      let p = ed;
      p && p !== document.body && p !== document.documentElement;
      p = p.parentElement || (p.getRootNode && p.getRootNode().host)
    ) {
      const pos = getComputedStyle(p).position;
      if (pos === 'fixed' || pos === 'sticky') {
        el = p;
        break;
      }
    }
    state.pageLift = {
      el,
      value: el.style.getPropertyValue('translate'),
      priority: el.style.getPropertyPriority('translate'),
    };
    el.style.setProperty('translate', `0 ${-Math.ceil(delta)}px`, 'important');
  };

  ns.revealEditable = function () {
    const ed = state.activeEditable;
    if (!ed || !state.kbVisible || !state.kbHost) return;
    const place = () => {
      if (!state.kbVisible || !state.activeEditable) return;
      const kbRect = state.kbHost.getBoundingClientRect();
      const r = ed.getBoundingClientRect();
      const overlaps = !(
        r.right < kbRect.left ||
        r.left > kbRect.right ||
        r.bottom < kbRect.top ||
        r.top > kbRect.bottom
      );
      const covered = state.kbFloating ? overlaps : r.bottom > kbRect.top - ns.REVEAL_TOP_PX;
      if (!covered && r.top >= 0) return;
      if (state.pageLift) return;
      const targetBottom = kbRect.top - ns.REVEAL_GAP_PX;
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
      } else if (r.top < ns.REVEAL_TOP_PX) {
        try {
          ed.scrollIntoView({ block: 'center', inline: 'nearest' });
        } catch (_e) {
          // scrollIntoView is missing in some embedded documents.
        }
      }
      ns.liftEditableAbove(ed, kbRect.top);
    };
    requestAnimationFrame(() => requestAnimationFrame(place));
  };

  ns.bindKeyboardDrag = function (bar) {
    if (bar._penDragBound) return;
    bar._penDragBound = true;
    const start = (e) => {
      if (!state.kbFloating || !state.kbVisible) return;
      state.kbDrag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        left: state.kbPos ? state.kbPos.x : state.kbHost.offsetLeft,
        top: state.kbPos ? state.kbPos.y : state.kbHost.offsetTop,
        moved: false,
      };
    };
    const move = (e) => {
      if (
        !state.kbDrag ||
        (e.pointerId != null && state.kbDrag.id != null && e.pointerId !== state.kbDrag.id)
      )
        return;
      const dx = e.clientX - state.kbDrag.x;
      const dy = e.clientY - state.kbDrag.y;
      if (!state.kbDrag.moved && Math.hypot(dx, dy) < ns.DRAG_START_PX) return;
      if (!state.kbDrag.moved) {
        try {
          bar.setPointerCapture(state.kbDrag.id);
        } catch (_e) {
          // Pointer capture is optional.
        }
      }
      state.kbDrag.moved = true;
      e.preventDefault();
      e.stopPropagation();
      const w = state.kbHost.offsetWidth || ns.FLOAT_DEFAULT_WIDTH;
      const h = state.kbHost.offsetHeight || ns.FLOAT_DEFAULT_HEIGHT;
      state.kbPos = ns.clampFloatPos(state.kbDrag.left + dx, state.kbDrag.top + dy, w, h);
      state.kbHost.style.left = state.kbPos.x + 'px';
      state.kbHost.style.top = state.kbPos.y + 'px';
    };
    const end = () => {
      if (!state.kbDrag) return;
      const moved = state.kbDrag.moved;
      try {
        bar.releasePointerCapture(state.kbDrag.id);
      } catch (_e) {
        // Capture may already have been released.
      }
      state.kbDrag = null;
      if (moved) {
        bar._penDragMoved = true;
        ns.kbSavePrefs();
      }
    };
    bar.addEventListener('pointerdown', start);
    bar.addEventListener(
      'click',
      (e) => {
        if (bar._penDragMoved) {
          bar._penDragMoved = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true,
    );
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    bar.addEventListener(
      'touchstart',
      (e) => {
        if (!state.kbFloating || !e.touches || !e.touches[0]) return;
        const t = e.touches[0];
        state.kbDrag = {
          id: null,
          x: t.clientX,
          y: t.clientY,
          left: state.kbPos ? state.kbPos.x : state.kbHost.offsetLeft,
          top: state.kbPos ? state.kbPos.y : state.kbHost.offsetTop,
          moved: false,
        };
      },
      { passive: true },
    );
    bar.addEventListener(
      'touchmove',
      (e) => {
        if (!state.kbDrag || !e.touches || !e.touches[0]) return;
        const t = e.touches[0];
        const dx = t.clientX - state.kbDrag.x;
        const dy = t.clientY - state.kbDrag.y;
        if (!state.kbDrag.moved && Math.hypot(dx, dy) < ns.DRAG_START_PX) return;
        state.kbDrag.moved = true;
        e.preventDefault();
        e.stopPropagation();
        const w = state.kbHost.offsetWidth || ns.FLOAT_DEFAULT_WIDTH;
        const h = state.kbHost.offsetHeight || ns.FLOAT_DEFAULT_HEIGHT;
        state.kbPos = ns.clampFloatPos(state.kbDrag.left + dx, state.kbDrag.top + dy, w, h);
        state.kbHost.style.left = state.kbPos.x + 'px';
        state.kbHost.style.top = state.kbPos.y + 'px';
      },
      { passive: false },
    );
    bar.addEventListener('touchend', () => {
      if (state.kbDrag && state.kbDrag.moved) ns.kbSavePrefs();
      state.kbDrag = null;
    });
  };

  ns.showKeyboard = function (ed) {
    if (window !== window.top) return;
    state.activeEditable = ed;
    state.kbSession++;
    ns.ensureKeyboard();
    state.kbHost.style.display = 'block';
    state.kbVisible = true;
    ns.applyKeyboardLayout();
  };

  ns.hideKeyboard = function () {
    if (state.kbHost && state.kbVisible) {
      state.kbHost.style.display = 'none';
      state.kbVisible = false;
      state.kbDrag = null;
      ns.clearPageLift();
      ns.updatePagePad();
    }
  };

  ns.kbLoadPrefs();
})(globalThis.PenChrome);
