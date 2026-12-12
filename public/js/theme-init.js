// 在样式加载前应用主题，避免页面闪烁
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('lingxi.settings') || '{}');
    var theme = s.theme || 'system';
    var dark = theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.accent = s.accent || 'violet';
    root.dataset.fontsize = s.fontSize || 'md';
  } catch (e) {
    /* localStorage 不可用时使用默认主题 */
  }
})();
