/* NeuroOS 2.8: the Task Manager.
 * Its own workspace (?space=tasks, saved in its own file). The app always opens on your main brain.
 * It shows one thing at a time: the chart, where every task is a dot, or three 3D folders with the tasks in order.
 * Both show the same tasks, so what you change in one is changed in the other.
 */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const FOLDERS = [['todo', 'To do', 'Nothing to do'], ['later', 'Do later', 'Nothing put off'], ['done', 'Done', 'Nothing finished yet']];

  /* ───────── folders or chart ───────── */
  const KEY = 'neuro.taskfolders', subs = [];
  const foldersOn = () => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } };
  const setFolders = (on) => { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* for now only */ } subs.forEach((f) => f(on)); };

  /* ───────── moving between your brain and the Task Manager ───────── */
  function go(toTasks) {
    try { sessionStorage.setItem('neuro.switch', '1'); } catch { /* private mode: the intro just plays */ }
    const u = new URL(location.href); u.hash = '';
    if (toTasks) u.searchParams.set('space', 'tasks'); else u.searchParams.delete('space');
    location.href = u.toString();
  }

  /* ───────── "open shop at 3:30 pm" → that time today, or tomorrow when it has passed ───────── */
  function when(text) {
    const m = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(text) || /\bat\s+(\d{1,2}):(\d{2})\b/i.exec(text) || /\bat\s+(\d{1,2})\b/i.exec(text);
    if (!m) return 0;
    let h = +m[1]; const min = +(m[2] || 0), ap = (m[3] || '').toLowerCase();
    if (h > 23 || min > 59) return 0;
    if (ap.startsWith('p') && h < 12) h += 12;
    if (ap.startsWith('a') && h === 12) h = 0;
    const d = new Date(); d.setHours(h, min, 0, 0);
    if (d.getTime() < Date.now() - 60000) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  /* ═════════════ the little menu that opens when you click a task ═════════════ */
  let current = null;
  function actionMenu(rect, title, state, run) {
    if (current) current.close();
    const b = (a, ic, label, cls) => `<button type="button" data-a="${a}" class="${cls || ''}${state === a ? ' now' : ''}"><i>${ic}</i><span>${label}</span></button>`;
    const m = document.createElement('div'); m.className = 'td-menu';
    m.innerHTML = `<div class="tm-h">${esc(title)}</div>` + b('done', '✓', 'Done', 'ok') + b('later', '◔', 'Do later', 'lat') + (state !== 'todo' ? b('todo', '↺', 'Back to to-do') : '') + '<div class="tm-sep"></div>' + b('edit', '✎', 'Edit') + b('del', '✕', 'Delete', 'del');
    document.body.appendChild(m);
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = clamp(rect.left + rect.width / 2 - w / 2, 8, innerWidth - w - 8) + 'px';
    m.style.top = clamp(rect.bottom + 8 + h < innerHeight ? rect.bottom + 8 : rect.top - h - 8, 8, innerHeight - h - 8) + 'px';
    requestAnimationFrame(() => m.classList.add('in'));
    let shut = false;
    const down = (e) => { if (!m.contains(e.target)) close(); }, key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    m.addEventListener('click', (e) => { const x = e.target.closest('button'); if (x) { close(); run(x.dataset.a); } });
    setTimeout(() => { if (!shut) addEventListener('pointerdown', down, true); }, 0); addEventListener('keydown', key, true);
    function close() { if (shut) return; shut = true; if (current === api) current = null; removeEventListener('pointerdown', down, true); removeEventListener('keydown', key, true); m.classList.remove('in'); setTimeout(() => m.remove(), 180); }
    const api = { close }; current = api;
  }

  /* ═════════════ the Task Manager ═════════════ */
  function init(N) {
    if (!N.TASKS) return;
    document.body.classList.add('space-tasks');
    const bar = document.createElement('div'); bar.className = 'tb-bar';
    bar.innerHTML = `<div class="seg tb-seg"><button data-v="chart">Chart</button><button data-v="folders">Folders</button></div>
      <form class="tb-add" autocomplete="off"><input placeholder="Add a task, like: open shop at 3:00 pm" maxlength="140" spellcheck="false" aria-label="New task"><button title="Add" aria-label="Add the task"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></form>
      <span class="tb-sum"></span>`;
    document.body.appendChild(bar);
    const board = document.createElement('section'); board.className = 'tb'; board.setAttribute('aria-label', 'Tasks in folders');
    board.innerHTML = `<div class="tb-in">${FOLDERS.map(([id, name, none]) => `<article class="tf tf-${id}" data-f="${id}"><div class="tf-back"></div><div class="tf-list" role="list"></div><p class="tf-none">${none}</p><div class="tf-front"><b>${name}</b><span></span></div></article>`).join('')}</div>`;
    document.body.appendChild(board);

    const input = $('input', bar), notified = new Set(), stateOf = (n) => (n.done ? 'done' : n.later ? 'later' : 'todo');
    const tasks = () => N.nodes.filter((n) => n.kind === 'task' && n.user && !n.removed).sort((a, b) => ((a.due || 9e15) - (b.due || 9e15)) || a.born - b.born || a.id - b.id);

    /* ── the cards ── */
    const cards = new Map(); let first = true;
    function card(n) {
      const c = document.createElement('div'); c.className = 'tc'; c.dataset.id = n.id; c.setAttribute('role', 'listitem');
      c.innerHTML = '<button class="tc-tick" aria-label="Done"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button><button class="tc-t"></button><em hidden></em>';
      return c;
    }
    function refresh() {
      const all = tasks(), was = new Map(), seen = new Set(); cards.forEach((c, id) => { if (c.isConnected) was.set(id, c.getBoundingClientRect()); });
      for (const [id] of FOLDERS) {
        const f = $(`[data-f="${id}"]`, board), list = $('.tf-list', f), mine = all.filter((n) => stateOf(n) === id);
        mine.forEach((n, i) => {
          let c = cards.get(n.id); if (!c) { c = card(n); cards.set(n.id, c); if (!first) c.classList.add('new'); }
          seen.add(n.id); c.n = n; const t = $('.tc-t', c); if (t && t.textContent !== n.label) t.textContent = n.label;
          const e = $('em', c); e.hidden = !n.due; e.textContent = n.due ? clock(n.due) : ''; c.classList.toggle('past', id === 'todo' && !!n.due && n.due < Date.now()); $('.tc-tick', c).setAttribute('aria-pressed', String(!!n.done));
          if (list.children[i] !== c) list.insertBefore(c, list.children[i] || null);
        });
        $('.tf-front span', f).textContent = `${mine.length} task${mine.length === 1 ? '' : 's'}`; f.classList.toggle('empty', !mine.length);
      }
      cards.forEach((c, id) => { if (!seen.has(id)) { c.remove(); cards.delete(id); } });
      // a card that changed folder flies over to it
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) cards.forEach((c, id) => { const a = was.get(id), b = c.getBoundingClientRect(); if (!a || !a.width || (Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2)) return; c.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) translateZ(60px) rotate(${a.left < b.left ? 4 : -4}deg)`, zIndex: 5 }, { transform: 'none', zIndex: 5 }], { duration: 460, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
      const k = (s) => all.filter((n) => stateOf(n) === s).length; $('.tb-sum', bar).textContent = all.length ? `${k('done')} of ${all.length} done` : '';
      first = false;
    }
    function setState(n, s) {
      const old = stateOf(n), put = (v) => { n.done = v === 'done'; n.later = v === 'later'; }; if (old === s) return; put(s);
      N.commit(`${s === 'done' ? 'Finish' : s === 'later' ? 'Put off' : 'Reopen'} “${n.label}”`, () => put(old), () => put(s));
      if (s === 'done') N.ripple(n);
      N.toast(s === 'done' ? '#4ADE80' : s === 'later' ? '#FBBF24' : '#A78BFA', `<b>${s === 'done' ? 'Done' : s === 'later' ? 'Do later' : 'Back to to-do'}</b> · ${esc(n.label)}`, { label: 'Undo', run: () => N.undo() });
    }
    /* change the words (and the time in them), on a card or beside a dot */
    function edit(n, at) {
      const c = cards.get(n.id), t = c && foldersOn() ? $('.tc-t', c) : null, box = document.createElement('input'); box.className = 'tc-edit'; box.value = n.label; box.maxLength = 140; box.setAttribute('aria-label', 'Edit the task');
      if (t) t.replaceWith(box); else { box.classList.add('loose'); document.body.appendChild(box); box.style.left = clamp(at.left + at.width / 2 - 130, 8, innerWidth - 268) + 'px'; box.style.top = clamp(at.bottom + 6, 8, innerHeight - 50) + 'px'; }
      box.focus(); box.select(); let over = false;
      const end = (save) => {
        if (over) return; over = true; const v = box.value.trim(); if (t) box.replaceWith(t); else box.remove();
        if (save && v && v !== n.label) { const old = n.due || 0, due = when(v) || old; N.batch('Edit task', () => { N.editNode(n, { label: v }); n.due = due; N.commit('Edit the time', () => { n.due = old; }, () => { n.due = due; }); }); }
        refresh();
      };
      box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); }); box.addEventListener('blur', () => end(true));
    }
    const menuFor = (n, rect) => actionMenu(rect, n.label, stateOf(n), (a) => (a === 'edit' ? edit(n, rect) : a === 'del' ? N.deleteNodes([n]) : setState(n, a)));

    /* ── click a card for the menu, its circle to finish it, or drag it to another folder ── */
    let drag = null; const folderAt = (e) => { const o = document.elementFromPoint(e.clientX, e.clientY); return o && o.closest('.tf'); };
    board.addEventListener('pointerdown', (e) => { const c = e.target.closest('.tc'); if (!c || e.button || e.target.closest('input')) return; drag = { c, tick: !!e.target.closest('.tc-tick'), x: e.clientX, y: e.clientY, id: e.pointerId, on: false }; });
    addEventListener('pointermove', (e) => {
      if (drag && e.pointerId === drag.id) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.on && Math.hypot(dx, dy) > 6) { drag.on = true; const r = drag.c.getBoundingClientRect(), g = drag.g = drag.c.cloneNode(true); g.classList.add('ghost'); g.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px`; document.body.appendChild(g); drag.c.classList.add('held'); }
        if (drag.on) { drag.g.style.transform = `translate(${dx}px, ${dy}px) rotate(${clamp(dx / 40, -5, 5)}deg) scale(1.03)`; const f = folderAt(e); $$('.tf', board).forEach((x) => x.classList.toggle('over', x === f)); }
      }
      if (!drag && document.body.classList.contains('tasks-folders') && !(e.target.closest && e.target.closest('.tc, .td-menu'))) { board.style.setProperty('--ry', ((e.clientX / innerWidth - 0.4) * 7).toFixed(2) + 'deg'); board.style.setProperty('--rx', ((0.5 - e.clientY / innerHeight) * 5).toFixed(2) + 'deg'); }      // it holds still under a task, so a click always lands
    }, { passive: true });
    const press = (c, tick) => { if (tick) setState(c.n, c.n.done ? 'todo' : 'done'); else menuFor(c.n, c.getBoundingClientRect()); };
    const drop = (e) => { const d = drag; if (!d || e.pointerId !== d.id) return; drag = null; if (!d.on) { if (e.type === 'pointerup') press(d.c, d.tick); return; } const f = e.type === 'pointerup' && folderAt(e); d.g.remove(); d.c.classList.remove('held'); $$('.tf', board).forEach((x) => x.classList.remove('over')); if (f) setState(d.c.n, f.dataset.f); };
    addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
    board.addEventListener('click', (e) => { const c = e.detail === 0 && e.target.closest('.tc'); if (c && !e.target.closest('input')) press(c, !!e.target.closest('.tc-tick')); });      // Enter and Space
    board.addEventListener('dblclick', (e) => { const c = e.target.closest('.tc'); if (c && e.target.closest('.tc-t')) { if (current) current.close(); edit(c.n); } });

    /* ── on the chart, a click on a task opens the same menu ── */
    N.on('nodeclick', (n) => { if (n.kind !== 'task') return; const s = N.stageRect, r = n.sr + 4; $('#map').dispatchEvent(new PointerEvent('pointerleave')); setTimeout(() => menuFor(n, { left: s.left + n.sx - r, top: s.top + n.sy - r, bottom: s.top + n.sy + r, width: r * 2 }), 30); });

    $('form', bar).addEventListener('submit', (e) => {
      e.preventDefault(); const text = input.value.trim(); if (!text) return; const due = when(text);
      N.addEntity({ title: text, kind: 'task', imp: 0.62, due }); input.value = '';
      if (due) N.toast('#A78BFA', `<b>Added</b> · I’ll remind you at ${clock(due)} while NeuroOS is open`, { label: 'Undo', run: () => N.undo() });
    });
    function view(on) { document.body.classList.toggle('tasks-folders', on); $$('.tb-seg button', bar).forEach((b) => { const me = (b.dataset.v === 'folders') === on; b.classList.toggle('on', me); b.setAttribute('aria-pressed', String(me)); }); if (current) current.close(); if (on) { N.deselect(); refresh(); } else requestAnimationFrame(() => { dispatchEvent(new Event('resize')); N.fit(); }); }
    $('.tb-seg', bar).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setFolders(b.dataset.v === 'folders'); });
    subs.push(view);
    let queued = 0; N.on('edited', () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; refresh(); }); });
    refresh(); view(foldersOn());

    setInterval(() => {                                  // a nudge when a task's time comes
      for (const n of tasks()) if (stateOf(n) === 'todo' && n.due && n.due <= Date.now() && n.due > Date.now() - 6 * 3600e3 && !notified.has(n.id)) { notified.add(n.id); N.toast('#FBBF24', `<b>Time for</b> · ${esc(n.label)}`, { label: 'Done', run: () => setState(n, 'done') }); refresh(); }
    }, 15000);
  }

  window.NeuroTasks = { go, when, init, get folders() { return foldersOn(); }, setFolders, onFolders: (f) => subs.push(f), introduce: (o) => window.NeuroLaunch && window.NeuroLaunch.play(o) };
})();
