// Before the first paint. A file of its own, because the page's policy allows no inline script.
(function () {
  // A frame-ancestors rule needs a header, which GitHub Pages cannot send: inside another site's frame nothing is shown.
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    return;
  }
  var saved = null;
  try {
    saved = localStorage.getItem('servie_theme');
  } catch (blocked) {
    // the device decides
  }
  if (saved !== 'light' && saved !== 'dark') saved = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  if (saved === 'light') document.documentElement.dataset.theme = 'light';
})();
