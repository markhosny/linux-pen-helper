(function (ns) {
  ns.getSelectedText = function (ed) {
    if (ed && (ed.tagName === 'INPUT' || ed.tagName === 'TEXTAREA')) {
      const s = ed.selectionStart;
      const e = ed.selectionEnd;
      if (typeof s === 'number' && typeof e === 'number' && e > s) {
        return ed.value.slice(s, e);
      }
    }
    const sel = window.getSelection();
    return sel ? sel.toString() : '';
  };

  ns.getSelectionPoint = function (fallbackX, fallbackY) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const r = sel.getRangeAt(0).getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        return { x: r.left + r.width / 2, y: r.top };
      }
    }
    return { x: fallbackX, y: fallbackY };
  };

  ns.selectWordAtPoint = function (x, y) {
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
      return '';
    }
    const text = range.startContainer.textContent || '';
    let s = range.startOffset;
    let e = range.startOffset;
    const isWordChar = (ch) => /[\p{L}\p{N}\u0600-\u06FF'_-]/u.test(ch);
    while (s > 0 && isWordChar(text[s - 1])) s--;
    while (e < text.length && isWordChar(text[e])) e++;
    if (e <= s) return '';
    range.setStart(range.startContainer, s);
    range.setEnd(range.startContainer, e);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return text.slice(s, e);
  };

  ns.getEditableText = function (ed) {
    if (!ed) return '';
    if (ed.tagName === 'INPUT' || ed.tagName === 'TEXTAREA') return ed.value || '';
    return ed.innerText || ed.textContent || '';
  };

  ns.selectAllIn = function (ed) {
    ed.focus();
    if (ed.tagName === 'INPUT' || ed.tagName === 'TEXTAREA') {
      ed.select();
      return;
    }
    const sel = window.getSelection();
    if (!sel) return;
    const r = document.createRange();
    r.selectNodeContents(ed);
    sel.removeAllRanges();
    sel.addRange(r);
  };

  ns.copyWithFallback = async function (txt) {
    try {
      await navigator.clipboard.writeText(txt);
      return true;
    } catch (_e) {
      const ok = document.execCommand('copy');
      if (!ok) {
        chrome.runtime.sendMessage({ type: 'kbd_copy' }, () => void chrome.runtime.lastError);
      }
      return ok;
    }
  };

  ns.doCopySelection = async function (ed, x, y) {
    const txt = ns.getSelectedText(ed);
    if (!txt) return;
    await ns.copyWithFallback(txt);
    ns.showToast('Copied ✓', x, y);
  };

  ns.doCopyAll = async function (ed, x, y) {
    const txt = ns.getEditableText(ed);
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      ns.showToast('Copied ✓', x, y);
    } catch (_e) {
      ns.selectAllIn(ed);
      if (!document.execCommand('copy')) {
        chrome.runtime.sendMessage({ type: 'kbd_copy' }, () => void chrome.runtime.lastError);
      }
      ns.showToast('Copied ✓', x, y);
    }
  };

  ns.doCutSelection = function (ed, x, y) {
    if (ed) ed.focus();
    const ok = document.execCommand('cut');
    if (!ok) {
      ns.doCopySelection(ed, x, y);
      document.execCommand('delete');
    } else {
      ns.showToast('Cut ✓', x, y);
    }
  };

  ns.doNativePaste = function (ed, x, y) {
    if (ed) ed.focus();
    // Prefer native Ctrl+V via the local bridge so Chrome does not show a clipboard prompt.
    chrome.runtime.sendMessage({ type: 'kbd_paste' }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok) {
        document.execCommand('paste');
      }
      ns.showToast('Pasted ✓', x, y);
    });
  };
})(globalThis.PenChrome);
