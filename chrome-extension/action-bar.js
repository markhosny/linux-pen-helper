(function (ns) {
  const state = ns.state;

  ns.showToast = function (text, x, y) {
    if (!state.toastEl) {
      state.toastEl = document.createElement('div');
      state.toastEl.className = 'pen-helper-toast';
      const css = ns.readExtensionCss('toast.css');
      if (css) {
        const style = document.createElement('style');
        style.textContent = css;
        document.documentElement.appendChild(style);
      } else {
        // Keep the toast visible even if the stylesheet cannot be read.
        state.toastEl.style.cssText = [
          'position:fixed',
          'z-index:2147483647',
          'pointer-events:none',
          'padding:6px 14px',
          'border-radius:999px',
          'background:rgba(17,24,39,0.92)',
          'color:#fff',
          'font:600 13px/1.2 system-ui,-apple-system,sans-serif',
          'box-shadow:0 6px 20px rgba(0,0,0,0.28)',
          'transition:opacity 0.18s ease',
          'opacity:0',
        ].join(';');
      }
      document.documentElement.appendChild(state.toastEl);
    }
    state.toastEl.textContent = text;
    const tx = Math.max(16, Math.min(window.innerWidth - 110, (x || window.innerWidth / 2) - 40));
    const ty = Math.max(16, Math.min(window.innerHeight - 50, (y || window.innerHeight / 2) - 48));
    state.toastEl.style.left = tx + 'px';
    state.toastEl.style.top = ty + 'px';
    state.toastEl.style.opacity = '1';
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      if (state.toastEl) state.toastEl.style.opacity = '0';
    }, ns.TOAST_MS);
  };

  ns.ensureActionBar = function () {
    if (state.barHost) return;
    state.barHost = document.createElement('div');
    state.barHost.id = 'pen-chrome-actionbar-host';
    state.barHost.style.cssText = 'position:fixed;z-index:2147483647;display:none;';
    state.barShadow = state.barHost.attachShadow({ mode: 'open' });
    ns.injectShadowCss(state.barShadow, 'action-bar.css');

    const wrap = document.createElement('div');
    wrap.className = 'bar';
    wrap.addEventListener('pointerdown', (e) => e.preventDefault());
    wrap.addEventListener('mousedown', (e) => e.preventDefault());
    state.barShadow.appendChild(wrap);
    document.documentElement.appendChild(state.barHost);
  };

  ns.hideActionBar = function () {
    if (state.barHost) state.barHost.style.display = 'none';
  };

  ns.showActionBar = function (buttons, x, y) {
    if (window !== window.top && !document.hasFocus()) return;
    if (!buttons.length) return;
    ns.ensureActionBar();
    const wrap = state.barShadow.querySelector('.bar');
    wrap.innerHTML = '';
    for (const spec of buttons) {
      const b = document.createElement('button');
      b.textContent = spec.label;
      if (spec.primary) b.className = 'primary';
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ns.hideActionBar();
        spec.action();
      });
      wrap.appendChild(b);
    }
    state.barHost.style.display = 'block';
    const rect = state.barHost.getBoundingClientRect();
    const bx = Math.max(10, Math.min(window.innerWidth - rect.width - 10, x - rect.width / 2));
    const by = Math.max(10, y - rect.height - 16);
    state.barHost.style.left = bx + 'px';
    state.barHost.style.top = by + 'px';
  };
})(globalThis.PenChrome);
