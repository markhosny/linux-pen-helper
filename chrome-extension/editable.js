(function (ns) {
  const state = ns.state;

  ns.isEditable = function (el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (tag === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return ns.TEXT_INPUT_TYPES.includes(t) && !el.readOnly && !el.disabled;
    }
    const role = (el.getAttribute && el.getAttribute('role')) || '';
    if (
      (role === 'textbox' || role === 'searchbox') &&
      el.getAttribute('aria-readonly') !== 'true'
    ) {
      return true;
    }
    return false;
  };

  ns.findEditableAncestor = function (el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (ns.isEditable(cur)) return cur;
      if (cur.tagName === 'LABEL' && cur.control && ns.isEditable(cur.control)) return cur.control;
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return null;
  };

  ns.elementsAtPointDeep = function (root, x, y, out) {
    const list = root.elementsFromPoint ? root.elementsFromPoint(x, y) : [];
    for (const el of list) {
      if (el === state.kbHost || el === state.barHost) continue;
      out.push(el);
      if (el.shadowRoot) ns.elementsAtPointDeep(el.shadowRoot, x, y, out);
    }
  };

  ns.findEditableDeep = function (x, y) {
    const els = [];
    ns.elementsAtPointDeep(document, x, y, els);
    for (const el of els) {
      const ed = ns.findEditableAncestor(el);
      if (ed) return ed;
    }
    const ae = document.activeElement;
    if (ae && ns.isEditable(ae)) {
      const r = ae.getBoundingClientRect();
      const slop = ns.EDITABLE_HIT_SLOP_PX;
      if (x >= r.left - slop && x <= r.right + slop && y >= r.top - slop && y <= r.bottom + slop) {
        return ae;
      }
    }
    return null;
  };
})(globalThis.PenChrome);
