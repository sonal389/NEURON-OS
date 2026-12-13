/* NeuroOS look: dark or light. Loaded first, so the window never flashes in the other one. */
(() => {
  'use strict';
  const KEY = 'neuro.theme', root = document.documentElement, subs = [];
  const read = () => { try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } };
  let theme = root.dataset.theme = read(), timer = 0;
  window.NeuroLook = {
    get theme() { return theme; }, get light() { return theme === 'light'; }, on: (f) => subs.push(f),
    set(t) {
      t = t === 'light' ? 'light' : 'dark'; if (t === theme) return;
      theme = t; try { localStorage.setItem(KEY, t); } catch { /* it still changes for now */ }
      root.classList.add('turning'); clearTimeout(timer); timer = setTimeout(() => root.classList.remove('turning'), 500);
      root.dataset.theme = t; subs.forEach((f) => f(t));
    },
  };
})();
