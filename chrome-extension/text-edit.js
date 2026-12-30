(function (ns) {
  const state = ns.state;

  ns.doScratchErase = function () {
    const midX = (state.dragMinX + state.dragMaxX) / 2 || state.lastX;
    const midY = (state.dragMinY + state.dragMaxY) / 2 || state.lastY;
    const ed =
      ns.findEditableDeep(midX, midY) ||
      (ns.isEditable(document.activeElement) ? document.activeElement : null);
    if (!ed) return;
    ed.focus();

    if (ed.tagName === 'INPUT' || ed.tagName === 'TEXTAREA') {
      let s = ed.selectionStart;
      let e = ed.selectionEnd;
      if (typeof s === 'number' && typeof e === 'number' && e > s) {
        const val = ed.value;
        const isWord = (ch) => /[\p{L}\p{N}\u0600-\u06FF'_-]/u.test(ch);
        while (s > 0 && isWord(val[s - 1])) s--;
        while (e < val.length && isWord(val[e])) e++;
        ed.setSelectionRange(s, e);
        if (!document.execCommand('delete')) {
          ed.setRangeText('', s, e, 'start');
          ed.dispatchEvent(
            new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }),
          );
        }
        ns.showToast('Erased ⌫', midX, midY);
      }
      return;
    }

    if (ed.isContentEditable) {
      const sel = window.getSelection();
      if (document.caretRangeFromPoint && state.dragMaxX > state.dragMinX) {
        const r1 = document.caretRangeFromPoint(state.dragMinX, midY);
        const r2 = document.caretRangeFromPoint(state.dragMaxX, midY);
        if (r1 && r2 && ed.contains(r1.startContainer) && ed.contains(r2.startContainer)) {
          const range = document.createRange();
          try {
            range.setStart(r1.startContainer, r1.startOffset);
            range.setEnd(r2.startContainer, r2.startOffset);
            if (sel) {
              sel.removeAllRanges();
              sel.addRange(range);
            }
          } catch (_e) {
            // Invalid range endpoints leave the current selection unchanged.
          }
        }
      }
      if (sel && !sel.isCollapsed) {
        document.execCommand('delete');
        ns.showToast('Erased ⌫', midX, midY);
      }
    }
  };

  ns.insertTextInto = function (el, text) {
    if (!el || !text) return false;
    el.focus();
    if (el.isContentEditable) {
      const ok = document.execCommand('insertText', false, text);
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
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
      );
      return true;
    }

    const start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length;
    const nextVal = el.value.slice(0, start) + text + el.value.slice(end);
    const proto =
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, nextVal);
    else el.value = nextVal;
    const pos = start + text.length;
    try {
      el.setSelectionRange(pos, pos);
    } catch (_e) {
      // Some input types reject setSelectionRange.
    }
    el.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
    );
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  ns.backspaceIn = function (el) {
    if (!el) return;
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('delete', false, null);
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }),
      );
      return;
    }
    const start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length;
    if (start === 0 && end === 0) return;
    const delStart = start === end ? Math.max(0, start - 1) : start;
    const nextVal = el.value.slice(0, delStart) + el.value.slice(end);
    const proto =
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, nextVal);
    else el.value = nextVal;
    try {
      el.setSelectionRange(delStart, delStart);
    } catch (_e) {
      // Some input types reject setSelectionRange.
    }
    el.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }),
    );
  };

  ns.pressEnterIn = function (el) {
    if (!el) return;
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.isContentEditable) {
      ns.insertTextInto(el, '\n');
      return;
    }
    const kd = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    });
    const kp = new KeyboardEvent('keypress', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    });
    const ku = new KeyboardEvent('keyup', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(kd);
    el.dispatchEvent(kp);
    el.dispatchEvent(ku);
    if (el.form && typeof el.form.requestSubmit === 'function') {
      try {
        el.form.requestSubmit();
      } catch (_e) {
        // Form submit can throw if the field is detached.
      }
    }
  };
})(globalThis.PenChrome);
