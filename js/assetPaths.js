(function (global) {
  global.normalizeAssetPath = function (path) {
    return String(path || '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  };
})(window);
