/* 主题切换 —— 三个窗口（桌宠 / 控制面板 / 输入条）共用。
   localStorage['whale.theme'] = 'pink' | 'blue'，默认 blue。
   写法：在 <head> 里同步执行，先于样式表渲染，避免闪一下粉色再变蓝。 */
(() => {
  const KEY = 'whale.theme';

  function read() {
    try {
      return localStorage.getItem(KEY) === 'pink' ? 'pink' : 'blue';
    } catch {
      return 'blue';
    }
  }

  function apply(name) {
    const root = document.documentElement;
    if (name === 'pink') root.dataset.theme = 'pink';
    else delete root.dataset.theme;
    // 兼容旧样式：面板里还有 body.pink 的选择器
    if (document.body) document.body.classList.toggle('pink', name === 'pink');
    document.dispatchEvent(new CustomEvent('whale:theme', { detail: name }));
  }

  window.whaleTheme = {
    get: read,
    set(name) {
      const v = name === 'pink' ? 'pink' : 'blue';
      try {
        localStorage.setItem(KEY, v);
      } catch {}
      apply(v);
      return v;
    },
    toggle() {
      return window.whaleTheme.set(read() === 'pink' ? 'blue' : 'pink');
    },
  };

  apply(read());
})();
