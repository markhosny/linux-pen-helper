(function (ns) {
  ns.cssCache = ns.cssCache || {};

  ns.readExtensionCss = function (filename) {
    if (ns.cssCache[filename]) return ns.cssCache[filename];
    if (typeof window !== 'undefined' && window.__penHelperCss && window.__penHelperCss[filename]) {
      ns.cssCache[filename] = window.__penHelperCss[filename];
      return ns.cssCache[filename];
    }
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', chrome.runtime.getURL(filename), false);
      xhr.send(null);
      if (xhr.responseText) {
        ns.cssCache[filename] = xhr.responseText;
        return xhr.responseText;
      }
    } catch (err) {
      console.warn('Pen Helper: could not load', filename, err);
    }
    return '';
  };

  ns.injectShadowCss = function (shadow, filename) {
    const style = document.createElement('style');
    style.textContent = ns.readExtensionCss(filename);
    shadow.appendChild(style);
  };
})(globalThis.PenChrome);
