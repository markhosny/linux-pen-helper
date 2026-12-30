// Shared isolated-world namespace. MV3 content scripts cannot use ES modules,
// so each file attaches helpers here in manifest order.
(function (root) {
  if (root.PenChrome && root.PenChrome.loaded) return;
  root.PenChrome = root.PenChrome || {};
})(typeof globalThis !== 'undefined' ? globalThis : window);
