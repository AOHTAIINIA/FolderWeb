'use strict';
(function () {
  try {
    var t = localStorage.getItem('fw_theme');
    if (t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)) {
      document.documentElement.dataset.theme = 'dark';
    }
  } catch (e) {}
})();
