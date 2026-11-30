/* global window, document */
// Pre-paint theme bootstrap (UI §1.3, TRD §16 D-13). External file because the MV3 CSP blocks
// inline scripts. Reads the cached resolved theme; the React app confirms it from settings.
(function () {
  var theme;
  try {
    theme = window.localStorage.getItem('sv.theme');
  } catch {
    theme = null;
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
