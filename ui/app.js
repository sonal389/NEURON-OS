/* NeuroOS engine: brain graph model, renderer, timeline and command bar.
 * The AI workspace (chat, tabs, inspector, menus) lives in workspace.js and talks to this through window.Neuron.
 * Plain JS + Canvas 2D. The brain holds only what you put in it, or your Obsidian vault when .env names one.
 */
(async () => {
  'use strict';
  const TAU = Math.PI * 2;

  /* ───────────────────────── utils ───────────────────────── */
  let seed = 20261211;
  function rand() {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  const R = (a, b) => a + (b - a) * rand();
  const RI = (a, b) => Math.floor(R(a, b + 1));
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const easeOut = (x) => 1 - Math.pow(1 - x, 3);
  const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s) => document.querySelector(s);
  function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }

  /* ───────────────────────── server, .env config, vault ───────────────────────── */
  const SERVER = /^https?:$/.test(location.protocol);
  async function getJSON(url, ms = 3000) {
    try {
      const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
      const r = await fetch(url, { signal: c.signal }); clearTimeout(t);
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
  const NI = window.NeuroIntro;
  const gateStatus = (t, p) => { if (NI) NI.status(t, p); return new Promise((r) => setTimeout(r, NI ? 140 : 0)); };
  await gateStatus(SERVER ? 'Reading .env…' : 'Opening your brain…', 0.12);
  const TASKS = new URLSearchParams(location.search).get('space') === 'tasks';      // the Task Manager: its own map, never the one you open the app on
  const CONFIG = SERVER ? await getJSON('/api/config') : null;
  if (CONFIG && TASKS) CONFIG.app = 'Task Manager';
  if (CONFIG) { document.title = CONFIG.app; $('#app-name').textContent = CONFIG.app; }
  if (!TASKS && CONFIG && CONFIG.obsidian && CONFIG.obsidian.ready) await gateStatus(`Opening vault · ${CONFIG.obsidian.name}…`, 0.3);
  const VAULT = !TASKS && CONFIG && CONFIG.obsidian && CONFIG.obsidian.ready ? await getJSON('/api/vault', 30000) : null;
  await gateStatus(VAULT && VAULT.notes ? `Read ${VAULT.notes.length.toLocaleString()} notes from ${VAULT.name}` : 'Recalling memories…', 0.5);
  const MODE = TASKS ? 'tasks' : VAULT && VAULT.notes && VAULT.notes.length ? 'vault' : 'mine';
  const load = async (m) => (SERVER ? await getJSON('/api/brain?mode=' + m) : (() => { try { return JSON.parse(localStorage.getItem('neuro.edits.' + m)); } catch { return null; } })()) || {};
  const EDITS = await load(MODE);
  let FRESH = false;                  // first start without the example data: bring over only what you made yourself
  if (MODE === 'mine' && !EDITS.v) { const old = await load('sample'); if (old.v && ((old.nodes || []).length || (old.domains || []).length)) { Object.assign(EDITS, { v: 1, domains: old.domains || [], nodes: old.nodes || [], links: old.links || [], cut: [], patch: {} }); FRESH = true; } }
  let GH = null;
  if (!TASKS && CONFIG && CONFIG.github && CONFIG.github.configured && CONFIG.github.watch) { await gateStatus('Syncing GitHub…', 0.55); GH = await getJSON('/api/github', 20000); }

  /* ───────────────────────── time ───────────────────────── */
  let DAY0, NOW;
  {
    const d = new Date(), today = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    let first = today;
    if (MODE === 'vault') for (const n of VAULT.notes) first = Math.min(first, n.ctime, n.mtime);
    for (const n of (EDITS.nodes || []).concat(EDITS.domains || [])) if (n.born) first = Math.min(first, n.born);
    first = Math.max(first, today - 8 * 365 * 864e5);
    const f = new Date(first);
    DAY0 = Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 1);
    NOW = Math.round((today - DAY0) / 864e5);
    if (NOW < 30) { DAY0 -= (30 - NOW) * 864e5; NOW = 30; }
  }
  const TMAX = NOW + 1;
  const dayOf = (ms) => clamp(Math.round((ms - DAY0) / 864e5), 0, NOW);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dateOf = (d) => new Date(DAY0 + d * 864e5);
  const fmtDay = (d) => { const x = dateOf(Math.floor(d)); return `${MON[x.getUTCMonth()]} ${x.getUTCDate()}, ${x.getUTCFullYear()}`; };
  const fmtHour = (d) => { const h = Math.floor(((d % 1) + 1) % 1 * 24); return `${String(h).padStart(2, '0')}:00`; };
  const isoDay = (d) => dateOf(d).toISOString().slice(0, 10);
  function rel(fromDay, d) {
    const k = Math.round(fromDay - d);
    if (k <= 0) return 'today';
    if (k === 1) return 'yesterday';
    if (k < 14) return `${k} days ago`;
    if (k < 60) return `${Math.round(k / 7)} weeks ago`;
    if (k < 700) return `${Math.round(k / 30)} months ago`;
    return `${Math.round(k / 365)} years ago`;
  }

  /* ───────────────────────── kinds ───────────────────────── */
  const KIND = {
    me: { c: '#F5F5F7', l: 'You', g: 'Me' },
    domain: { c: '#E5E7EB', l: 'Domain', g: 'Domains' },
    concept: { c: '#A78BFA', l: 'Concept', g: 'Concepts' },
    note: { c: '#5B8CFF', l: 'Note', g: 'Notes' },
    section: { c: '#8FB0FF', l: 'Section', g: 'Notes' },
    document: { c: '#22D3EE', l: 'Document', g: 'Papers & documents' },
    journal: { c: '#FB7185', l: 'Journal', g: 'Journal' },
    person: { c: '#FBBF24', l: 'Person', g: 'People' },
    organization: { c: '#FB923C', l: 'Organization', g: 'Organizations' },
    project: { c: '#34D399', l: 'Project', g: 'Projects & goals' },
    goal: { c: '#A3E635', l: 'Goal', g: 'Projects & goals' },
    task: { c: '#D9F99D', l: 'Task', g: 'Tasks' },
    event: { c: '#2DD4BF', l: 'Event', g: 'Events' },
    repository: { c: '#818CF8', l: 'Repository', g: 'Code' },
    asset: { c: '#94A3B8', l: 'Asset', g: 'Assets & devices' },
    device: { c: '#64748B', l: 'Device', g: 'Assets & devices' },
    idea: { c: '#F472B6', l: 'Idea', g: 'Ideas' },
    chat: { c: '#E879F9', l: 'Chat', g: 'Chats' },
    file: { c: '#FDE68A', l: 'File', g: 'Files' },
  };
  const GROUP_ORDER = ['Domains', 'Concepts', 'Papers & documents', 'People', 'Projects & goals', 'Code', 'Ideas', 'Chats', 'Notes', 'Organizations', 'Events', 'Journal', 'Tasks', 'Files', 'Assets & devices'];
  const TYPE_COLOR = { 'Knows': '#FBBF24', 'Created': '#34D399', 'Inspired by': '#F472B6', 'Depends on': '#FB923C', 'Used': '#22D3EE', 'Mentions': '#7C9CFF', 'Related': '#A78BFA', 'Contradicts': '#FB7185', 'Part of': '#C7D2FE' };
  const HEAT = [['#FFFFFF', 'Current focus'], ['#F43F5E', 'Critical'], ['#FB923C', 'Frequently used'], ['#FACC15', 'Active'], ['#34D399', 'Healthy'], ['#A78BFA', 'Learning'], ['#3B82F6', 'Cold / unused']];
  const PALETTE = ['#7C9CFF', '#818CF8', '#4ADE80', '#FACC15', '#34D399', '#FBBF24', '#FB923C', '#94A3B8', '#A3E635', '#38BDF8', '#F472B6', '#FB7185', '#2DD4BF'];

  /* ───────────────────────── normalise sources into domains → clusters → items ───────────────────────── */
  function kindOfNote(n) {
    const s = (n.folder + ' ' + n.tags.join(' ') + ' ' + (n.type || '')).toLowerCase();
    if (n.daily) return 'journal';
    if (/people|person|contact|\bcrm\b/.test(s)) return 'person';
    if (/project/.test(s)) return 'project';
    if (/idea|fleeting|zettel/.test(s)) return 'idea';
    if (/paper|literature|research|reading|source|book|article|pdf/.test(s)) return 'document';
    if (/meeting|event|calendar/.test(s)) return 'event';
    if (/goal|okr/.test(s)) return 'goal';
    if (/compan|organi[sz]ation/.test(s)) return 'organization';
    if (/code|snippet|repo|dev\b/.test(s)) return 'repository';
    return 'note';
  }
  function normVault() {
    const notes = VAULT.notes.slice(0, 6000);
    const byName = new Map(notes.map((n) => [n.name.toLowerCase(), n]));
    const inbound = new Map();
    for (const n of notes) for (const l of n.links) { const t = byName.get(l.toLowerCase()); if (t && t !== n) inbound.set(t, (inbound.get(t) || 0) + 1); }
    const topOf = (n) => { const f = n.folder.split('/').filter(Boolean); if (f.length) return f[0]; if (n.daily) return 'Journal'; return n.tags[0] ? '#' + n.tags[0].split('/')[0] : 'Inbox'; };
    const groups = new Map();
    for (const n of notes) { const k = topOf(n); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); }
    let tops = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
    if (tops.length > 12) tops = tops.slice(0, 11).concat([['Other', tops.slice(11).flatMap((x) => x[1])]]);
    const impOf = (n) => clamp(0.12 + 0.16 * Math.log2(1 + (inbound.get(n) || 0)) + 0.08 * Math.log10(1 + n.words), 0.08, 1);
    const sortedImp = notes.map(impOf).sort((a, b) => b - a);
    const childCut = sortedImp[Math.min(sortedImp.length - 1, 1500)] || 0;
    return tops.map(([name, list], i) => {
      const cg = new Map();
      for (const n of list) {
        const f = n.folder.split('/').filter(Boolean);
        const k = f[1] || (n.tags[0] && !name.startsWith('#') ? '#' + n.tags[0].split('/')[0] : 'General');
        if (!cg.has(k)) cg.set(k, []); cg.get(k).push(n);
      }
      let cls = [...cg.entries()].sort((a, b) => b[1].length - a[1].length);
      if (cls.length > 7) cls = cls.slice(0, 6).concat([['More', cls.slice(6).flatMap((x) => x[1])]]);
      return {
        id: 'v' + i, name: name.replace(/^#/, ''), color: PALETTE[i % PALETTE.length], kind: 'note',
        clusters: cls.map(([cn, items]) => {
          const its = items.map((n) => {
            const imp = impOf(n);
            return {
              title: n.name, born: dayOf(Math.min(n.ctime, n.mtime)), peak: dayOf(n.mtime), named: (inbound.get(n) || 0) > 0 || n.words > 150,
              kind: kindOfNote(n), imp, amp: clamp(0.35 + 0.5 * Math.min(1, n.words / 800), 0.2, 1),
              links: n.links, path: n.path, tags: n.tags, words: n.words,
              children: imp >= childCut ? [...n.headings.slice(0, 4).map((h) => ({ kind: 'section', label: '§ ' + h })), ...n.tasks.slice(0, 3).map((t) => ({ kind: 'task', label: (t.done ? '☑ ' : '☐ ') + t.text }))] : [],
            };
          });
          return { name: cn, since: Math.min(...its.map((x) => x.born)), peak: Math.max(...its.map((x) => x.peak)), hot: its.some((x) => x.peak > NOW - 14), items: its };
        }),
      };
    });
  }
  function githubDomain() {
    const byLang = new Map(), ev = new Map();
    for (const r of GH.repos) { const k = r.language || 'Other'; if (!byLang.has(k)) byLang.set(k, []); byLang.get(k).push(r); }
    for (const e of GH.events) { const k = (e.repo || '').split('/').pop(); if (!ev.has(k)) ev.set(k, []); ev.get(k).push(e); }
    let cls = [...byLang.entries()].sort((a, b) => b[1].length - a[1].length);
    if (cls.length > 6) cls = cls.slice(0, 5).concat([['Other', cls.slice(5).flatMap((x) => x[1])]]);
    return {
      id: 'github', name: 'GitHub', color: '#A5B4FC', kind: 'repository',
      clusters: cls.map(([lang, list]) => {
        const its = list.map((r) => ({
          title: r.name, born: dayOf(r.created), peak: dayOf(r.pushed), named: true, kind: 'repository',
          imp: clamp(0.35 + 0.12 * Math.log2(1 + r.stars) + (ev.has(r.name) ? 0.15 : 0), 0.2, 1), amp: clamp(0.45 + 0.08 * (ev.get(r.name) || []).length, 0.45, 1),
          url: r.url, desc: r.description, stars: r.stars, tags: r.topics,
          children: (ev.get(r.name) || []).slice(0, 3).map((e) => ({ kind: 'section', label: '◆ ' + e.text.slice(0, 60) })),
        }));
        return { name: lang, since: Math.min(...its.map((x) => x.born)), peak: Math.max(...its.map((x) => x.peak)), hot: its.some((x) => x.peak > NOW - 14), items: its };
      }),
    };
  }
  const DOMAINS = (MODE === 'vault' ? normVault() : []).concat(GH && GH.repos && GH.repos.length ? [githubDomain()] : []);
  await gateStatus(`Mapping ${DOMAINS.length} domains…`, 0.62);

  /* ───────────────────────── build graph ───────────────────────── */
  const nodes = [], edges = [], adj = [], byTitle = new Map();
  function addNode(o) {
    o.id = nodes.length; o.phase = rand() * TAU; o.deg = 0;
    nodes.push(o); adj.push([]);
    if (!byTitle.has(o.title)) byTitle.set(o.title, o);
    return o;
  }
  const edgeKey = new Set();
  function addEdge(a, b, type, w, hier) {
    if (!a || !b || a === b) return null;
    const k = a.id < b.id ? a.id + ':' + b.id : b.id + ':' + a.id;
    if (edgeKey.has(k)) return null;
    edgeKey.add(k);
    const e = { a, b, type, w, hier: !!hier, born: Math.max(a.born, b.born), ph: rand() };
    edges.push(e); adj[a.id].push(e); adj[b.id].push(e); a.deg++; b.deg++;
    return e;
  }

  const me = addNode({ kind: 'me', title: 'You', label: 'You', x: 0, y: 0, r: 40, born: 0, imp: 1, amp: 0.9, peak: NOW, conf: 1, domain: null });
  const nd = DOMAINS.length;
  const maxItems = Math.max(1, ...DOMAINS.flatMap((d) => d.clusters.map((c) => c.items.length)));
  const SP = 24;
  const maxCR = SP * Math.sqrt(maxItems + 2) + 20;
  const CD = Math.max(430, 2.4 * maxCR);
  const DR = Math.max(1320, (nd * 2.2 * (CD + maxCR)) / TAU);
  const clusterNodes = [];

  DOMAINS.forEach((dm, i) => {
    const ang = (i / nd) * TAU - Math.PI / 2;
    const dx = Math.cos(ang) * DR, dy = Math.sin(ang) * DR;
    const dn = addNode({ kind: 'domain', title: dm.name, label: dm.name, x: dx, y: dy, r: 28, born: Math.min(i * 9, NOW), imp: 1, amp: 0.55, peak: NOW, conf: 1, domain: dm });
    dm.node = dn;
    addEdge(me, dn, 'Related', 1, true);
    const m = dm.clusters.length;
    const spread = m > 1 ? Math.min(0.9, 5.2 / (m - 1)) : 0;
    dm.clusters.forEach((cl, j) => {
      const ca = ang + (j - (m - 1) / 2) * spread;
      const cd = CD + R(-15, 25);
      const cx = dx + Math.cos(ca) * cd, cy = dy + Math.sin(ca) * cd;
      const since = clamp(cl.since != null ? cl.since : RI(10, 420), 0, NOW);
      const lo = Math.max(since + 30, 150), hi = NOW - 60;
      const peakC = cl.peak != null ? cl.peak : cl.hot ? NOW - RI(0, 25) : lo < hi ? RI(lo, hi) : NOW - 30;
      const cn = addNode({ kind: 'concept', title: dm.name + ' › ' + cl.name, label: cl.name, x: cx, y: cy, r: 11, born: since, imp: 0.8, amp: cl.hot ? 0.95 : R(0.35, 0.6), peak: peakC, conf: 0.92, domain: dm, isCluster: true, hot: !!cl.hot });
      if (!byTitle.has(cl.name)) byTitle.set(cl.name, cn);
      clusterNodes.push(cn);
      addEdge(dn, cn, 'Part of', 0.9, true);
      const off = R(0, TAU);
      cl.items.forEach((it, k) => {
        const rr = SP * Math.sqrt(k + 1.6), th = off + k * 2.39996;
        const x = cx + Math.cos(th) * rr + R(-4, 4), y = cy + Math.sin(th) * rr + R(-4, 4);
        const born = clamp(it.born != null ? it.born : Math.round(it.named ? R(since, since + (NOW - since) * 0.75) : R(since, NOW)), 0, NOW);
        const imp = it.imp != null ? it.imp : it.named ? R(0.4, 1) : R(0.05, 0.42);
        const peak = clamp(it.peak != null ? it.peak : peakC + R(-110, 110), born, NOW);
        const amp = it.amp != null ? it.amp : R(0.2, 1) * (cl.hot ? 1 : 0.7);
        const n = addNode({
          kind: it.kind, title: it.title, label: it.title, x, y, r: 2.6 + imp * 5.6, born, imp, amp, peak,
          conf: it.named ? R(0.82, 1) : R(0.55, 0.95), domain: dm, cluster: cn, named: it.named,
          path: it.path, tags: it.tags, words: it.words, links: it.links, url: it.url, desc: it.desc, stars: it.stars,
        });
        addEdge(cn, n, 'Part of', 0.5 + imp * 0.35, true);
        let kids = it.children;
        kids = kids || [];
        kids.forEach((kd, c) => {
          const a2 = (c / kids.length) * TAU + R(0, 1), cr = R(11, 17);
          const child = addNode({
            kind: kd.kind, title: `${it.title} › ${kd.label.slice(2)}`, label: kd.label,
            x: x + Math.cos(a2) * cr, y: y + Math.sin(a2) * cr, r: 1.7, born: Math.min(NOW, born + RI(0, 60)),
            imp: 0.05, amp: R(0, 0.45), peak, conf: 0.9, domain: dm, cluster: cn, parent: n, child: true,
          });
          addEdge(n, child, 'Part of', 0.5, true);
        });
      });
    });
  });

  const entities = nodes.filter((n) => !n.child && n.kind !== 'me' && n.kind !== 'domain' && !n.isCluster);
  await gateStatus(`Weaving ${nodes.length.toLocaleString()} memories…`, 0.78);
  if (MODE === 'vault') {
    const byLower = new Map(entities.map((n) => [n.title.toLowerCase(), n]));
    const bridge = new Map();
    for (const n of entities) {
      for (const l of n.links || []) {
        const t = byLower.get(l.toLowerCase());
        if (!t || t === n) continue;
        const e = addEdge(n, t, 'Mentions', 0.6, false);
        if (!e) { const ex = adj[n.id].find((x) => x.a === t || x.b === t); if (ex && !ex.hier) ex.w = 0.95; }
        if (n.cluster !== t.cluster) { const k = n.cluster.id < t.cluster.id ? n.cluster.id + ':' + t.cluster.id : t.cluster.id + ':' + n.cluster.id; bridge.set(k, (bridge.get(k) || 0) + 1); }
      }
    }
    for (const [k, c] of bridge) if (c >= 2) { const [a, b] = k.split(':').map(Number); addEdge(nodes[a], nodes[b], 'Related', Math.min(1, 0.3 + 0.1 * c), false); }
  }

  const labelOrder = entities.slice().sort((a, b) => b.imp - a.imp);
  const childOrder = nodes.filter((n) => n.child);
  let worldR = 0;
  for (const n of nodes) worldR = Math.max(worldR, Math.hypot(n.x, n.y));

  function act(n, day = T) {
    if (n.kind === 'me') return 0.85;
    const tt = Math.min(day, NOW);
    if (tt < n.born) return 0;
    const d = (tt - n.peak) / 75;
    return n.amp * Math.exp(-d * d) + (n.bump || 0);
  }

  /* ───────────────────────── daily activity (timeline) ───────────────────────── */
  const daily = new Float32Array(TMAX + 2);
  function countDays() {
    daily.fill(0);
    for (const n of nodes) if (n.kind !== 'me' && !n.removed) daily[clamp(Math.floor(n.born), 0, NOW)] += n.child ? 0.4 : 1;
    if (MODE === 'vault') for (const n of entities) { const lo = Math.max(n.born, Math.floor(n.peak - 225)), hi = Math.min(NOW, Math.ceil(n.peak + 225)); for (let d = lo; d <= hi; d++) { const z = (d - n.peak) / 75; daily[d] += n.amp * Math.exp(-z * z); } }
  }
  countDays();
  /* ───────────────────────── state ───────────────────────── */
  let T = 0, selected = null, hovered = null, focusSet = null, highlight = null;
  const multi = new Set();
  const lensOff = new Set();
  let colorMode = 'domain';
  const ripples = [], bursts = [];
  let playing = false;
  const cam = { x: 0, y: 0, s: 0.03 }, tgt = { x: 0, y: 0, s: 0.03 };
  let thinking = null;
  let entered = !window.NeuroIntro;
  let mouseX = -1e4, mouseY = -1e4;
  let insetRight = 0;
  const settings = Object.assign({ particles: true, energy: true }, JSON.parse(localStorage.getItem('neuro.settings') || '{}'));
  const listeners = {};
  const on = (e, f) => (listeners[e] || (listeners[e] = [])).push(f);
  const emit = (e, ...a) => (listeners[e] || []).forEach((f) => { try { f(...a); } catch (err) { console.error(err); } });

  const RANGES = { today: [NOW - 1, NOW + 1], week: [NOW - 7, NOW + 1], month: [NOW - 30, NOW + 1], year: [NOW - 365, NOW + 1], life: [0, TMAX] };
  let range = 'life', W0 = 0, W1 = TMAX;

  function heatColor(n) {
    if (n === selected) return L.strong;
    if (n.kind === 'task' && n.label.charAt(0) === '☐' && T - n.born > 45) return '#F43F5E';
    const a = n.a != null ? n.a : act(n);
    if (a > 0.85) return LT ? '#DB2777' : '#FFFFFF';
    if (n.domain && n.domain.id === 'learning' && a > 0.2) return '#A78BFA';
    if (a > 0.6) return '#FB923C';
    if (a > 0.38) return '#FACC15';
    if (a > 0.15) return '#34D399';
    return '#3B82F6';
  }
  const colorOf = (n) => (n.done ? '#4ADE80' : n.later ? '#FBBF24' : n.kind === 'me' ? '#F5F5F7' : n.kind === 'domain' ? n.domain.color : colorMode === 'heat' ? heatColor(n) : colorMode === 'domain' && n.domain !== FREE ? n.domain.color : KIND[n.kind].c);

  /* ───────────────────────── light or dark ───────────────────────── */
  const LOOKS = {
    dark: { ink: '#05060F', signal: '#A78BFA', add: 'lighter', halo: 'rgba(11,12,14,0.9)', strong: '#FFFFFF', label: '#D5D9E2', faint: '#A8AEBB', free: '#C9CED9', go: '#86EFAC', line: '226,231,242', tick: '#5F5F68', year: '#A1A1AA', motes: ['#FFFFFF', '#C4B5FD', '#93C5FD', '#F0ABFC'] },
    light: { ink: '#FFFFFF', signal: '#7C3AED', add: 'source-over', halo: 'rgba(246,246,255,0.95)', strong: '#15123A', label: '#3A3665', faint: '#6D6996', free: '#8480B4', go: '#16A34A', line: '70,58,150', tick: '#8884AE', year: '#4B4776', motes: ['#8B7CFF', '#A78BFA', '#60A5FA', '#E879F9'] },
  };
  const Look = window.NeuroLook; let LT = !!(Look && Look.light), L = LOOKS[LT ? 'light' : 'dark'], SIGNAL = L.signal;
  const wash = (a) => (LT ? `rgba(62,50,140,${Math.min(1, a * 1.5)})` : `rgba(255,255,255,${a})`);

  /* ───────────────────────── canvas ───────────────────────── */
  const stage = $('#stage'), cvs = $('#map'), ctx = cvs.getContext('2d');
  let W = 0, H = 0, DPR = 1, bg = null, rect = { left: 0, top: 0 };
  const lx = (e) => e.clientX - rect.left, ly = (e) => e.clientY - rect.top;

  function buildBg() {
    bg = document.createElement('canvas'); bg.width = W * DPR; bg.height = H * DPR;
    const g = bg.getContext('2d'); g.scale(DPR, DPR);
    g.fillStyle = LT ? '#F3F3FD' : '#05060F'; g.fillRect(0, 0, W, H);
    // a quiet nebula: soft clouds in two drifting bands
    let sd = 11; const rn = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; }, M = Math.max(W, H); g.globalCompositeOperation = L.add;
    const cloud = (x, y, q, hex, a) => { const c = g.createRadialGradient(x, y, 0, x, y, q); c.addColorStop(0, rgba(hex, a)); c.addColorStop(0.5, rgba(hex, a * 0.4)); c.addColorStop(1, rgba(hex, 0)); g.fillStyle = c; g.fillRect(x - q, y - q, q * 2, q * 2); };
    cloud(W * 0.5, H * 0.5, M * 0.6, LT ? '#C7C2FF' : '#1E1B6B', 0.42);
    for (let k = 0; k < 70; k++) { const t = rn(), left = rn() < 0.6, x = left ? -W * 0.05 + t * W * 0.42 : W * (0.72 + t * 0.34), y = left ? H * (0.55 + t * 0.45) + (rn() - 0.5) * H * 0.3 : H * (t * 0.5) + (rn() - 0.5) * H * 0.3; cloud(x, y, M * (0.05 + rn() * 0.13), ['#4F46E5', '#7C3AED', '#C026D3', '#2563EB', '#DB2777'][Math.floor(rn() * 5)], 0.028 + rn() * 0.04); }
    g.globalCompositeOperation = 'destination-in';
    for (const [x1, y1, a, b] of [[W, 0, 26, 46], [0, H, 34, 30]]) { const l = x1 || y1, f = g.createLinearGradient(0, 0, x1, y1); f.addColorStop(0, 'rgba(0,0,0,0)'); f.addColorStop(Math.min(0.5, a / l), '#000'); f.addColorStop(Math.max(0.5, 1 - b / l), '#000'); f.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = f; g.fillRect(0, 0, W, H); }
  }
  const glowCache = new Map();
  function glowSprite(hex) {
    let c = glowCache.get(hex);
    if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, rgba(hex, 0.9)); gr.addColorStop(0.18, rgba(hex, 0.42)); gr.addColorStop(0.5, rgba(hex, 0.1)); gr.addColorStop(1, rgba(hex, 0));
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    glowCache.set(hex, c);
    return c;
  }
  function resize() {
    const r = stage.getBoundingClientRect();
    rect = r;
    const nw = Math.max(50, r.width), nh = Math.max(50, r.height);
    DPR = Math.min(2, window.devicePixelRatio || 1);
    if (nw === W && nh === H && cvs.width === Math.round(nw * DPR)) return;
    W = nw; H = nh;
    cvs.width = Math.round(W * DPR); cvs.height = Math.round(H * DPR);
    buildBg();
    sizeTimeline(); sizeMini();
  }
  function fitScale() { return Math.min((W - 60) / (2 * worldR + 140), (H - 60) / (2 * worldR + 140)); }
  function fit() {
    const w = box.x1 - box.x0 + 170, h = box.y1 - box.y0 + 20;
    tgt.s = Math.min((W - 40 - insetRight) / w, (H - 120) / h, 1.5);          // leave room for the lens bar and the tool dock
    tgt.x = (box.x0 + box.x1) / 2 + insetRight / 2 / tgt.s; tgt.y = (box.y0 + box.y1) / 2 + 8 / tgt.s;
  }
  const lodName = (s) => (s < 0.1 ? 'Entire life' : s < 0.3 ? 'Domains' : s < 0.7 ? 'Constellations' : s < 2 ? 'Projects & notes' : s < 6 ? 'Documents' : 'Fragments');

  /* Stalk mode: every dot hides, and a domain's dots show only while the mouse is over that domain (or one of its dots) */
  let stalk = localStorage.getItem('neuro.stalk') === '1', stalkDm = null, stalkUntil = 0;
  function stalked(n) {
    if (!stalk || n.kind === 'me' || n.kind === 'domain' || n === selected || multi.has(n) || n === hovered) return false;
    if (thinking || highlight) return false;
    const h = hovered, dm = h ? (h.kind === 'me' ? FREE : h.domain) : null;
    if (dm && dm === n.domain) return false;
    return !(stalkDm === n.domain && performance.now() < stalkUntil);
  }
  function alphaOf(n) {
    if (stalked(n)) return 0;
    if ((n.done || n.later) && n !== selected && n !== hovered) return n.done ? 0.38 : 0.6;
    if (n.domain && lensOff.has(n.domain.id)) return 0.07;
    if (thinking) return thinking.set.has(n.id) || n === selected || multi.has(n) || n.kind === 'me' ? 1 : n.kind === 'domain' ? 0.65 : 0.35;
    if (highlight) return highlight.has(n.id) ? 1 : 0.1;
    if (focusSet && !focusSet.has(n.id)) return 0.28;
    if ((range === 'today' || range === 'week' || range === 'month') && !n.child && n.kind !== 'me' && n.kind !== 'domain' && !n.isCluster && n.peak < W0 - 0.5 && n.born < W0 - 0.5) return 0.22;
    return 1;
  }
  function wpos(n, time) {
    let x = n.x + (n.ox || 0), y = n.y + (n.oy || 0);
    if (n.kind !== 'domain' && n.kind !== 'me') { const a = n.child ? 0.8 : 1.8; x += Math.sin(time * 0.00045 + n.phase) * a; y += Math.cos(time * 0.0004 + n.phase * 1.3) * a; }
    return [x, y];
  }

  /* ───────────────────────── the look ─────────────────────────
   * A glowing map of your mind: You in the middle, every domain a glass orb with its icon and the number of dots in it,
   * every dot a light beside its domain. Colour says which domain, shape says what kind of thing it is. */
    const big = () => nodes.length > 900;
  const mixCache = new Map();
  function lift(hex, k, to = 255) {
    const key = hex + k + to; let v = mixCache.get(key); if (v) return v;
    const n = parseInt(hex.slice(1), 16), f = (c) => Math.round(c + (to - c) * k).toString(16).padStart(2, '0');
    v = '#' + f((n >> 16) & 255) + f((n >> 8) & 255) + f(n & 255); mixCache.set(key, v); return v;
  }
  const motes = Array.from({ length: 190 }, () => ({ x: Math.random(), y: Math.random(), z: 0.15 + Math.random() ** 2 * 0.85, tw: Math.random() * TAU, c: Math.floor(Math.random() * 4), vx: (Math.random() - 0.5) * 0.000008, vy: (Math.random() - 0.5) * 0.000006 }));
  function drawField(time) {
    if (!settings.particles) return;
    for (const m of motes) {
      const x = (((m.x + time * m.vx) * W - cam.x * cam.s * 0.1 * m.z) % W + W) % W, y = (((m.y + time * m.vy) * H - cam.y * cam.s * 0.1 * m.z) % H + H) % H;
      ctx.globalAlpha = (0.12 + 0.6 * m.z) * (0.6 + 0.4 * Math.sin(time * 0.0014 + m.tw));
      if (m.z > 0.72) { ctx.drawImage(glowSprite(L.motes[m.c]), x - 5, y - 5, 10, 10); } else { ctx.fillStyle = L.motes[m.c]; ctx.fillRect(x, y, 0.6 + m.z * 1.3, 0.6 + m.z * 1.3); }
    }
    ctx.globalAlpha = 1;
  }

  /* ── orbs ── */
  const iconPaths = new Map();                         // icons.js picks one from the name
  const iconFor = (name, kind = 'domain') => { const x = window.NeuroIcons.get(name, kind); let p = iconPaths.get(x.id); if (!p) { p = new Path2D(x.d); iconPaths.set(x.id, p); } return p; };
  const orbCache = new Map();
  /* a glass ball of one colour, drawn once and scaled after that */
  function orbSprite(hex, you) {
    const key = hex + you; let c = orbCache.get(key); if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = 640; const g = c.getContext('2d'), m = 320, r = 190; let q;
    g.globalCompositeOperation = 'lighter';
    q = g.createRadialGradient(m, m, r * 0.82, m, m, 318); q.addColorStop(0, rgba(hex, LT ? 0.5 : 0.62)); q.addColorStop(0.16, rgba(hex, LT ? 0.22 : 0.34)); q.addColorStop(0.5, rgba(hex, 0.1)); q.addColorStop(1, rgba(hex, 0)); g.fillStyle = q; g.fillRect(0, 0, 640, 640);
    g.globalCompositeOperation = 'source-over'; g.save(); g.beginPath(); g.arc(m, m, r, 0, TAU); g.clip();
    g.fillStyle = LT ? (you ? '#1B1145' : lift(hex, 0.42, 0)) : '#060815'; g.fillRect(0, 0, 640, 640);
    q = g.createRadialGradient(m, m, r * 0.1, m, m, r); q.addColorStop(0, rgba(hex, you ? 0.22 : 0.16)); q.addColorStop(0.62, rgba(hex, 0.16)); q.addColorStop(0.86, rgba(hex, 0.38)); q.addColorStop(1, rgba(hex, 0.85)); g.fillStyle = q; g.fillRect(0, 0, 640, 640);
    q = g.createRadialGradient(m - r * 0.1, m + r * 0.95, 0, m - r * 0.1, m + r * 0.95, r * 0.95); q.addColorStop(0, rgba(lift(hex, 0.25), 0.45)); q.addColorStop(1, rgba(hex, 0)); g.fillStyle = q; g.fillRect(0, 0, 640, 640);
    q = g.createLinearGradient(0, m - r, 0, m - r * 0.25); q.addColorStop(0, 'rgba(255,255,255,0.34)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.beginPath(); g.ellipse(m, m - r * 0.62, r * 0.66, r * 0.32, 0, 0, TAU); g.fill();
    g.restore();
    q = g.createLinearGradient(m - r, m - r, m + r, m + r);
    if (you) { q.addColorStop(0, '#7DD3FC'); q.addColorStop(0.35, '#818CF8'); q.addColorStop(0.65, '#C084FC'); q.addColorStop(1, '#F472B6'); } else { q.addColorStop(0, lift(hex, 0.7)); q.addColorStop(0.45, hex); q.addColorStop(1, lift(hex, 0.45)); }
    g.strokeStyle = q; g.lineWidth = you ? 7 : 5; g.shadowColor = hex; g.shadowBlur = 26; g.beginPath(); g.arc(m, m, r, 0, TAU); g.stroke(); g.shadowBlur = 0;
    g.globalAlpha = 0.5; g.strokeStyle = '#FFFFFF'; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.arc(m, m, r - 9, Math.PI * 1.12, Math.PI * 1.42); g.stroke(); g.beginPath(); g.arc(m, m, r - 9, Math.PI * 0.14, Math.PI * 0.3); g.stroke();
    orbCache.set(key, c); return c;
  }
  const drawOrb = (n, hex, you) => { const k = (n.sr / 190) * 320; ctx.drawImage(orbSprite(hex, you), n.sx - k, n.sy - k, k * 2, k * 2); };
  /* the brain inside You turns slowly: a few rendered views, blended */
  const VIEWS = 26, brainViews = []; let brainPts = null;
  function brainView(i) {
    if (brainViews[i]) return brainViews[i];
    if (!brainPts) brainPts = window.NeuroIntro && NeuroIntro.brain ? NeuroIntro.brain(7000) : [];
    const c = document.createElement('canvas'); c.width = c.height = 360; const g = c.getContext('2d'); g.globalCompositeOperation = 'lighter';
    const yaw = Math.PI / 2 + ((i / (VIEWS - 1)) * 2 - 1) * 0.62, cs = Math.cos(yaw), sn = Math.sin(yaw), LC = ['#818CF8', '#C084FC', '#F472B6', '#60A5FA', '#E879F9', '#A78BFA'].map(glowSprite);
    for (const q of brainPts) {
      const [x, y, z] = q.p, [nx, ny, nz] = q.n, face = nx * sn + nz * cs; if (face < -0.1) continue;
      const X = x * cs - z * sn, r = 1.9 + q.lit * 3.8; g.globalAlpha = clamp(face * 1.2 + 0.15, 0, 1) * (0.14 + 0.8 * q.lit); g.drawImage(LC[q.lobe], 180 + X * 158 - r, 172 - y * 158 - r, r * 2, r * 2);
    }
    return (brainViews[i] = c);
  }
  function drawBrain(time) {
    const t = (Math.sin(time * 0.00032) * 0.5 + 0.5) * (VIEWS - 1), i = Math.floor(t), f = t - i, r = me.sr * 0.8, y = me.sy - me.sr * 0.14;
    if (!brainViews[i] || !brainViews[Math.min(VIEWS - 1, i + 1)]) { brainView(i); if (time > 400) brainView(Math.min(VIEWS - 1, i + 1)); }
    ctx.globalCompositeOperation = 'lighter'; const al = 0.9 + 0.1 * Math.sin(time * 0.002);
    ctx.globalAlpha = al * (1 - f); ctx.drawImage(brainView(i), me.sx - r, y - r, r * 2, r * 2); if (f > 0.01) { ctx.globalAlpha = al * f; ctx.drawImage(brainView(Math.min(VIEWS - 1, i + 1)), me.sx - r, y - r, r * 2, r * 2); }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  const inkOn = (hex) => { const v = parseInt(hex.slice(1), 16); return ((v >> 16) & 255) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11 > 125 ? '#120E2C' : '#FFFFFF'; };
  const flatCache = new Map();
  function flatIcon(icon, color) {                     // plain, for inside a dot
    let m = flatCache.get(icon); if (!m) flatCache.set(icon, (m = new Map())); let c = m.get(color); if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d'); g.scale(4, 4); g.lineWidth = 2.3; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = color; g.stroke(icon); m.set(color, c); return c;
  }
  const iconCache = new Map();
  function iconSprite(icon, color) {
    let m = iconCache.get(icon); if (!m) iconCache.set(icon, (m = new Map())); let c = m.get(color); if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = 288; const g = c.getContext('2d'); g.scale(6, 6); g.translate(12, 12); g.lineWidth = 1.7; g.lineCap = 'round'; g.strokeStyle = lift(color, 0.72); g.shadowColor = color; g.shadowBlur = 20; g.stroke(icon); m.set(color, c); return c;
  }
  /* name, icon and count inside the orb; below it when the orb is small */
  function orbText(n, name, count, icon) {
    const r = n.sr, x = n.sx, y = n.sy; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const inside = r >= 34, al = Math.max(0.3, n.al), c = n.domain.color; ctx.globalAlpha = al;
    const ik = inside ? (r * 0.56) / 24 : (r * 1.1) / 24; ctx.drawImage(iconSprite(icon, c), x - 24 * ik, (inside ? y - r * 0.42 : y) - 24 * ik, 48 * ik, 48 * ik);
    let f = inside ? clamp(r * 0.27, 10, 26) : 13; const fits = (t) => ctx.measureText(t).width <= (inside ? r * 1.66 : 170);
    let lines;
    for (; ; f -= 0.8) {
      ctx.font = `700 ${f}px ${FONT}`; lines = [name]; if (fits(name)) break;
      const w = name.split(' '); let best = null; for (let i = 1; i < w.length; i++) { const l = [w.slice(0, i).join(' '), w.slice(i).join(' ')], m = Math.max(...l.map((t) => ctx.measureText(t).width)); if (!best || m < best[0]) best = [m, l]; }
      if (best && best[1].every(fits)) { lines = best[1]; break; } if (f <= 9.5) { lines = best ? best[1] : lines; break; }
    }
    let ty = inside ? y + r * (lines.length > 1 ? 0.06 : 0.14) : y + r + 13;
    const out = LT && !inside; for (const l of lines) { ctx.strokeStyle = out ? L.halo : 'rgba(5,6,15,0.75)'; ctx.lineWidth = 3; ctx.strokeText(l, x, ty); ctx.fillStyle = out ? L.strong : '#FFFFFF'; ctx.fillText(l, x, ty); ty += f * 1.1; }
    if (inside || r > 20) { ctx.font = `500 ${inside ? clamp(r * 0.17, 9.5, 16) : 11}px ${FONT}`; ctx.fillStyle = out ? L.faint : lift(c, 0.72); ctx.fillText(`${count.toLocaleString()} dot${count === 1 ? '' : 's'}`, x, ty + 1); }
    ctx.globalAlpha = 1;
  }
  let countAt = -1e9;
  function countDomains(time) { if (time - countAt < 300) return; countAt = time; for (const d of DOMAINS) d.count = 0; for (const n of nodes) if (n.domain && n.kind !== 'domain' && !n.removed && !n.child && !n.isCluster && n.born <= T) n.domain.count = (n.domain.count || 0) + 1; }
  const orbR = (d) => (big() ? 130 : 94 + Math.min(34, Math.sqrt(d.count || 0) * 8));

  function bezPt(a, b, curved, t) {
    if (!curved) return [a.sx + (b.sx - a.sx) * t, a.sy + (b.sy - a.sy) * t];
    const dx = b.sx - a.sx, dy = b.sy - a.sy, kc = Math.min(0.16, 60 / (Math.hypot(dx, dy) || 1));
    const cx = (a.sx + b.sx) / 2 - dy * kc, cy = (a.sy + b.sy) / 2 + dx * kc, u = 1 - t;
    return [u * u * a.sx + 2 * u * t * cx + t * t * b.sx, u * u * a.sy + 2 * u * t * cy + t * t * b.sy];
  }
  function trace(p, e) {
    const a = e.a, b = e.b; p.moveTo(a.sx, a.sy);
    if (e.hier) { p.lineTo(b.sx, b.sy); return; }
    const dx = b.sx - a.sx, dy = b.sy - a.sy, kc = Math.min(0.16, 60 / (Math.hypot(dx, dy) || 1));
    p.quadraticCurveTo((a.sx + b.sx) / 2 - dy * kc, (a.sy + b.sy) / 2 + dx * kc, b.sx, b.sy);
  }

  /* ───────────────────────── render ───────────────────────── */
  const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif';
  const TONE = { document: 0.42, file: 0.42, asset: 0.3, idea: 0.22, task: 0.1, person: 0.5, note: 0.12 };
  const fillOf = (n) => (n.done ? (LT ? '#16A34A' : '#4ADE80') : n.later ? (LT ? '#D97706' : '#FBBF24') : colorMode === 'domain' ? (LT ? lift(n.domain === FREE || !n.domain ? L.free : n.domain.color, 0.22 - (TONE[n.kind] || 0) * 0.3, 0) : lift(n.domain === FREE || !n.domain ? L.free : n.domain.color, TONE[n.kind] || 0)) : colorOf(n));
  const pics = new Map();
  function picOf(n) {
    if (!n.upload || !/^image\//.test(n.upload.type || '') || !SERVER) return null;
    let i = pics.get(n.upload.id); if (!i) { i = new Image(); i.src = '/api/uploads/file?id=' + n.upload.id; pics.set(n.upload.id, i); }
    return i.complete && i.naturalWidth ? i : null;
  }
  function shape(p, n, r) {
    const x = n.sx, y = n.sy;
    switch (n.kind) {
      case 'document': case 'file': case 'asset': case 'section': { const q = r * 0.92; p.roundRect(x - q, y - q, q * 2, q * 2, q * 0.45); break; }
      case 'idea': case 'goal': { const q = r * 1.22; p.moveTo(x, y - q); p.lineTo(x + q, y); p.lineTo(x, y + q); p.lineTo(x - q, y); p.closePath(); break; }
      case 'project': case 'repository': { const q = r * 1.12; for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + Math.PI / 6; i ? p.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q) : p.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } p.closePath(); break; }
      default: p.moveTo(x + r, y); p.arc(x, y, r, 0, TAU);
    }
  }
  let hoverSet = null, hoverFor = null;
  function draw(time) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H); ctx.drawImage(bg, 0, 0, W, H);
    drawField(time);
    const s = cam.s, many = big(), showChildren = !many || s > 0.75, pad = 80, zk = clamp(Math.pow(s / 0.55, 0.55), 0.62, 2.6);
    if (hovered !== hoverFor) { hoverFor = hovered; hoverSet = hovered && hovered.kind !== 'me' && !many ? neighbours(hovered) : null; }

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      n.vis = false;
      if (n.born > T || n.removed || (n.child && !showChildren)) continue;
      let grow = n.kind === 'me' ? 1 : clamp((T - n.born) / 10 + (n.vip ? 1 : 0), 0, 1);
      if (n.bornAt) { const q = clamp((time - n.bornAt) / 620, 0, 1); if (q <= 0) continue; grow = Math.min(grow, q) ; }
      if (grow <= 0) continue;
      const p = wpos(n, time), sx = (p[0] - cam.x) * s + W / 2, sy = (p[1] - cam.y) * s + H / 2;
      let sr;
      if (many) { sr = n.r * (s < 1 ? s : Math.pow(s, 0.5)); sr = n.kind === 'domain' ? Math.max(130 * s, 13) : n.kind === 'me' ? Math.max(190 * s, 20) : Math.max(sr, n.isCluster ? 2.6 : n.child ? 0.7 : 1.1); }
      else sr = zk * (n.kind === 'me' || n.kind === 'domain' ? 1 : n.isCluster ? 7 : n.child ? 3.4 : 7 + n.imp * 4 + Math.min(3, n.deg * 0.35));
      if (!many && n.kind === 'me') sr = clamp(150 * s, 30, 300); else if (!many && n.kind === 'domain') sr = clamp(orbR(n.domain) * s, 15, 220);
      sr *= grow < 1 ? 1 + 2.2 * Math.pow(grow - 1, 3) + 1.2 * Math.pow(grow - 1, 2) : 1;       // a small bounce when a dot arrives
      n.a = act(n);
      const orbish = n.kind === 'domain' || n.kind === 'me', want = orbish ? (n === hovered || n === selected ? 1.05 : 1) : n === hovered || n === selected || multi.has(n) ? 1.28 : (highlight && highlight.has(n.id)) || (thinking && thinking.set.has(n.id)) ? 1.2 : 1;
      n.hz = (n.hz || 1) + (want - (n.hz || 1)) * 0.2; sr = Math.max(0.1, sr * n.hz);
      n.sx = sx; n.sy = sy; n.sr = sr;
      n.off = sx < -pad - sr || sx > W + pad + sr || sy < -pad - sr || sy > H + pad + sr;
      n.vis = true;
      let al = alphaOf(n); if (hoverSet && !hoverSet.has(n.id) && !thinking && !highlight) al = Math.min(al, n.kind === 'me' || n === hovered.domain?.node ? 0.7 : 0.3);
      n.ae = n.ae == null ? al : n.ae + (al - n.ae) * 0.16; n.al = n.ae > 0.985 ? 1 : n.ae;
    }
    countDomains(time);

    // links
    const focusNode = hovered && hovered.kind !== 'me' ? hovered : selected, hl = [], buckets = {}, cross = [], spokes = [];
    const bucket = (k) => buckets[k] || (buckets[k] = new Path2D());
    for (const e of edges) {
      const a = e.a, b = e.b;
      if (!a.vis || !b.vis || (a.off && b.off)) continue;
      if (stalk && Math.min(a.al, b.al) < 0.06) continue;
      if (focusNode && (a === focusNode || b === focusNode)) { hl.push(e); continue; }
      const top = a.kind === 'me' || a.kind === 'domain';
      if (many && !top) { if (e.hier && a.isCluster && s < 0.22) continue; if (!e.hier && !a.isCluster && !a.vip && !b.vip && s < 0.3 && !(e.w > 0.8 && s > 0.15)) continue; }
      const dim = Math.min(a.al, b.al) < 0.5;
      if (a.kind === 'me') { if (b.kind === 'domain' && !dim) spokes.push(e); else trace(bucket(dim ? 'md' : 'm'), e); }
      else if (e.hier) trace(bucket((dim ? 'hd|' : 'h|') + (b.domain && b.domain.color ? b.domain.color : L.free)), e);
      else if (many || dim || cross.length > 260) trace(bucket(dim ? 'd' : 'c'), e);
      else cross.push(e);
    }
    for (const k in buckets) {
      const [t, c] = k.split('|');
      ctx.strokeStyle = t === 'm' ? `rgba(${L.line},${LT ? 0.34 : 0.2})` : t === 'md' ? `rgba(${L.line},0.07)` : t === 'h' ? rgba(c, many ? 0.22 : 0.42) : t === 'hd' ? rgba(c, 0.1) : t === 'c' ? `rgba(${L.line},0.16)` : `rgba(${L.line},0.05)`;
      ctx.lineWidth = t === 'h' ? 1.3 : 1; if (t === 'm' || t === 'md') { ctx.setLineDash([1.5, 6]); ctx.lineCap = 'round'; ctx.lineWidth = 1.6; ctx.lineDashOffset = -time * 0.006; }
      ctx.stroke(buckets[k]); ctx.setLineDash([]); ctx.lineCap = 'butt';
    }
    const ribbon = (e, w, al) => {
      const a = e.a, b = e.b, g = ctx.createLinearGradient(a.sx, a.sy, b.sx, b.sy); g.addColorStop(0, a.kind === 'me' ? SIGNAL : fillOf(a)); g.addColorStop(1, b.kind === 'me' ? SIGNAL : fillOf(b));
      const p = new Path2D(); trace(p, e); ctx.globalAlpha = al; ctx.strokeStyle = g; ctx.lineWidth = w; ctx.stroke(p);
    };
    ctx.globalCompositeOperation = L.add;
    for (const e of spokes) { ribbon(e, 4.5, 0.13); ribbon(e, 1.6, 0.75); }
    for (const e of cross) { ribbon(e, 4, 0.12); ribbon(e, 1.3, 0.6); }
    for (const e of hl) { ribbon(e, 6, 0.22); ribbon(e, 2, 1); }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (settings.energy) drawEnergy(time, spokes.concat(many ? [] : cross, hl), hl);

    // dots
    if (many) {
      const fills = new Map();
      for (const n of nodes) {
        if (!n.vis || n.off || n.kind === 'me' || n.kind === 'domain') continue;
        if (n.al < 0.02) continue;
        const key = fillOf(n) + '|' + (n.al >= 0.9 ? 1 : n.al >= 0.2 ? 0.3 : 0.1); let p = fills.get(key); if (!p) { p = new Path2D(); fills.set(key, p); }
        p.moveTo(n.sx + n.sr, n.sy); p.arc(n.sx, n.sy, n.sr, 0, TAU);
      }
      for (const [key, p] of fills) { const [c, al] = key.split('|'); ctx.globalAlpha = +al; ctx.fillStyle = c; ctx.fill(p); }
    } else {
      for (const n of nodes) {
        if (!n.vis || n.off || n.al < 0.02 || n.kind === 'me' || n.kind === 'domain') continue;
        const c = fillOf(n), pic = n.sr > 7 ? picOf(n) : null, p = new Path2D(); shape(p, n, pic ? n.sr * 1.7 : n.sr);
        const lit = n === hovered || n === selected || (thinking && thinking.set.has(n.id)) || (highlight && highlight.has(n.id));
        { const g = n.sr * (lit ? 5 : 3.3 + 0.35 * Math.sin(time * 0.0018 + n.phase)); ctx.globalAlpha = (lit ? 0.95 : 0.62) * n.al; ctx.drawImage(glowSprite(c), n.sx - g, n.sy - g, g * 2, g * 2); }
        ctx.globalAlpha = Math.min(1, n.al * 2.5); ctx.strokeStyle = L.ink; ctx.lineWidth = 2.5; ctx.stroke(p);
        ctx.globalAlpha = n.al;
        if (pic) { ctx.save(); ctx.clip(p); const q = n.sr * 1.7, k = Math.max((q * 2) / pic.naturalWidth, (q * 2) / pic.naturalHeight); ctx.drawImage(pic, n.sx - (pic.naturalWidth * k) / 2, n.sy - (pic.naturalHeight * k) / 2, pic.naturalWidth * k, pic.naturalHeight * k); ctx.restore(); ctx.strokeStyle = c; ctx.lineWidth = 1.6; ctx.stroke(p); continue; }
        if (n.kind === 'task') { ctx.fillStyle = L.ink; ctx.fill(p); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke(p); if (n.done || /^☑/.test(n.label)) { ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr * 0.45, 0, TAU); ctx.fillStyle = c; ctx.fill(); } else if (n.sr > 6.4) { const q = n.sr * 0.6; ctx.drawImage(flatIcon(iconFor(n.label, n.kind), c), n.sx - q, n.sy - q, q * 2, q * 2); } continue; }
        ctx.fillStyle = c; ctx.fill(p); const iconed = n.sr > 4.9 && !n.child;
        ctx.globalAlpha = n.al * 0.9; ctx.strokeStyle = lift(c, 0.65); ctx.lineWidth = 1.2; ctx.stroke(p);
        if (iconed) { const q = n.sr * (n.kind === 'idea' || n.kind === 'goal' ? 0.66 : 0.72); ctx.globalAlpha = n.al; ctx.drawImage(flatIcon(iconFor(n.label, n.kind), inkOn(c)), n.sx - q, n.sy - q, q * 2, q * 2); }
        else { ctx.globalAlpha = n.al * 0.75; ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(n.sx - n.sr * 0.22, n.sy - n.sr * 0.25, n.sr * 0.3, 0, TAU); ctx.fill(); }
        if (n.kind === 'person') { ctx.globalAlpha = n.al * 0.6; ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 3.5, 0, TAU); ctx.stroke(); }
        if (!iconed && (n.kind === 'document' || n.kind === 'file') && n.sr > 6) { ctx.globalAlpha = n.al * 0.7; ctx.strokeStyle = L.ink; ctx.lineWidth = 1.3; const q = n.sr * 0.42; ctx.beginPath(); for (const k of [-0.75, 0, 0.75]) { ctx.moveTo(n.sx - q, n.sy + k * q); ctx.lineTo(n.sx + (k > 0.5 ? q * 0.3 : q), n.sy + k * q); } ctx.stroke(); }
      }
    }
    ctx.globalAlpha = 1;
    if (many) for (const n of clusterNodes) if (n.vis && !n.off) { const g = Math.max(10, n.sr * 6); ctx.globalAlpha = 0.7 * n.al; ctx.drawImage(glowSprite(n.domain.color), n.sx - g, n.sy - g, g * 2, g * 2); }
    for (const dm of DOMAINS) { const n = dm.node; if (!n.vis || n.off) continue; ctx.globalAlpha = 1; ctx.fillStyle = L.ink; ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr * 0.99, 0, TAU); ctx.fill(); ctx.globalAlpha = Math.max(0.4, n.al); drawOrb(n, dm.color); if (n === hovered || n === selected) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.35; drawOrb(n, dm.color); ctx.globalCompositeOperation = 'source-over'; } ctx.globalAlpha = 1; }
    if (me.vis && !me.off) {
      for (let k = 0; k < 2; k++) { const ph = (time * 0.00022 + k / 2) % 1; ctx.strokeStyle = rgba(SIGNAL, 0.4 * (1 - ph)); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(me.sx, me.sy, me.sr * (1.04 + ph * 0.42), 0, TAU); ctx.stroke(); }
      drawOrb(me, '#8B5CF6', true); drawBrain(time);
      const f = clamp(me.sr * 0.23, 12, 34); ctx.font = `700 ${f}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(5,6,15,0.6)'; ctx.strokeText('You', me.sx, me.sy + me.sr * 0.62); ctx.fillStyle = '#FFFFFF'; ctx.fillText('You', me.sx, me.sy + me.sr * 0.62);
    }
    for (const dm of DOMAINS) { const n = dm.node; if (n.vis && !n.off && n.sr > 8) orbText(n, dm.name, dm.count || 0, iconFor(dm.name)); }
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i], n = rp.n; if (rp.start == null) rp.start = time;
      const p = clamp((time - rp.start) / 1500, 0, 1); if (p >= 1) { ripples.splice(i, 1); continue; } if (!n.vis) continue;
      ctx.strokeStyle = rgba(n.kind === 'me' ? SIGNAL : n.kind === 'domain' ? n.domain.color : fillOf(n), 0.85 * (1 - p)); ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 4 + easeOut(p) * 44, 0, TAU); ctx.stroke();
    }
    for (const n of multi) if (n.vis) { ctx.strokeStyle = SIGNAL; ctx.lineWidth = 1.6; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 6, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
    if (selected && selected.vis) { ctx.strokeStyle = LT ? SIGNAL : '#FFFFFF'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.arc(selected.sx, selected.sy, selected.sr + 7, 0, TAU); ctx.stroke(); }
    drawThinking(time);
    drawBursts(time);
    drawEditing(time);
    for (let i = fx.length - 1; i >= 0; i--) { ctx.save(); let keep = false; try { keep = fx[i](ctx, time, project); } catch (err) { console.error(err); } ctx.restore(); if (keep === false) fx.splice(i, 1); }
    drawLabels(s, many);
    ctx.globalCompositeOperation = 'destination-out'; for (const [y0, y1] of [[0, 30], [H, H - 22]]) { const f = ctx.createLinearGradient(0, y0, 0, y1); f.addColorStop(0, '#000'); f.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = f; ctx.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0)); }      // it fades out at the top and bottom
    ctx.globalCompositeOperation = 'source-over';
  }

  /* one small signal travels along each link */
  function drawEnergy(time, list, hl) {
    const on = new Set(hl); let budget = 300;
    for (const e of list) {
      if (budget-- < 0) break;
      const focus = on.has(e), t = (time * (focus ? 0.00042 : 0.00013) + e.ph) % 1.6; if (t > 1) continue;
      const col = fillOf(e.b.kind === 'me' ? e.a : e.b), q = bezPt(e.a, e.b, !e.hier, t), g = focus ? 11 : 8; ctx.globalCompositeOperation = L.add; ctx.globalAlpha = Math.sin(t * Math.PI); ctx.drawImage(glowSprite(col), q[0] - g, q[1] - g, g * 2, g * 2); ctx.fillStyle = LT ? col : '#FFFFFF'; ctx.beginPath(); ctx.arc(q[0], q[1], focus ? 2 : 1.5, 0, TAU); ctx.fill(); ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }
  function drawBursts(time) {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i]; if (b.t0 == null) b.t0 = time;
      const p = clamp((time - b.t0) / 800, 0, 1); if (p >= 1) { bursts.splice(i, 1); continue; }
      const e = easeOut(p); ctx.strokeStyle = b.c; ctx.lineCap = 'round'; ctx.lineWidth = 2 * (1 - p);
      for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU + b.r, d = 8 + e * 36, l = 7 * (1 - p); ctx.globalAlpha = 1 - p; ctx.beginPath(); ctx.moveTo(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d); ctx.lineTo(b.x + Math.cos(a) * (d + l), b.y + Math.sin(a) * (d + l)); ctx.stroke(); }
      ctx.globalAlpha = 1; ctx.lineCap = 'butt';
    }
  }
  /* the path your question takes through the map */
  function drawThinking(time) {
    if (!thinking) return;
    if (thinking.t0 == null) thinking.t0 = time;
    const el = time - thinking.t0, P = thinking.path;
    if (thinking.done && thinking.doneAt == null) thinking.doneAt = time;
    if (thinking.done && time - thinking.doneAt > 5000) { thinking = null; return; }
    ctx.lineCap = 'round';
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1]; if (!a.vis || !b.vis) continue;
      const st = i * 190, p = clamp((el - st) / 560, 0, 1); if (p <= 0) continue;
      ctx.strokeStyle = rgba(SIGNAL, thinking.done ? 0.35 : 0.75); ctx.lineWidth = 2; ctx.beginPath();
      for (let k = 0; k <= Math.floor(28 * p); k++) { const q = bezPt(a, b, true, k / 28); if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }
      ctx.stroke();
      if (!thinking.done) { const q = bezPt(a, b, true, p < 1 ? p : ((el - st) / 1000) % 1); ctx.fillStyle = LT ? SIGNAL : '#FFF3DC'; ctx.beginPath(); ctx.arc(q[0], q[1], 3.4, 0, TAU); ctx.fill(); }
    }
    ctx.lineCap = 'butt';
  }

  function drawLabels(s, many) {
    ctx.lineJoin = 'round';
    const placed = [];
    const hit = (r) => { for (const p of placed) if (r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y) return true; return false; };
    // where: c = centred below, u = above, l / r = beside
    function label(text, x, y, font, color, alpha, where = 'c', force = false, size = 12) {
      ctx.font = font; const w = ctx.measureText(text).width, h = size + 3;
      const r = { x: where === 'l' ? x - w - 2 : where === 'r' ? x - 2 : x - w / 2 - 2, y: where === 'l' || where === 'r' ? y - h / 2 : where === 'u' ? y - h : y, w: w + 4, h };
      if (!force && (r.x < 2 || r.x + r.w > W - 2 || r.y < 0 || r.y > H || hit(r))) return false;
      placed.push(r); ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.globalAlpha = alpha;
      ctx.strokeStyle = L.halo; ctx.lineWidth = 3.6; ctx.strokeText(text, r.x + 2, r.y + 1.5); ctx.fillStyle = color; ctx.fillText(text, r.x + 2, r.y + 1.5);
      return true;
    }
    for (const d of DOMAINS) if (d.node.vis && !d.node.off) { const q = d.node.sr; placed.push({ x: d.node.sx - q, y: d.node.sy - q, w: q * 2, h: q * 2 + (q < 34 ? 32 : 0) }); }
    if (me.vis) { placed.push({ x: me.sx - me.sr - 4, y: me.sy - me.sr - 4, w: me.sr * 2 + 8, h: me.sr * 2 + 8 }); }
    if (!many) for (const n of nodes) if (n.vis && !n.off && n.kind !== 'me' && n.kind !== 'domain') placed.push({ x: n.sx - n.sr, y: n.sy - n.sr, w: n.sr * 2, h: n.sr * 2 });
    const beside = (n) => { const h = n.domain && n.domain.node ? n.domain.node : me, dx = n.sx - h.sx, dy = n.sy - h.sy, d = Math.hypot(dx, dy) || 1; return Math.abs(dx / d) > 0.34 ? (dx > 0 ? 'r' : 'l') : dy > 0 ? 'c' : 'u'; };
    const put = (n, force, alpha, max) => {
      const t = n.label.length > max ? n.label.slice(0, max - 1).trimEnd() + '…' : n.label, size = clamp(11 + s * 1.6, 11.5, 14.5), font = `${force ? 600 : 500} ${size}px ${FONT}`, col = force ? L.strong : L.label, side = beside(n);
      const at = { r: [n.sx + n.sr + 6, n.sy], l: [n.sx - n.sr - 6, n.sy], c: [n.sx, n.sy + n.sr + 5], u: [n.sx, n.sy - n.sr - 4] };
      if (force) { label(t, ...at[side], font, col, alpha, side, true, size); return; }
      for (const w of [side, 'c', 'u', side === 'r' ? 'l' : 'r']) if (label(t, ...at[w], font, col, alpha, w, false, size)) return;
    };
    for (const n of new Set([hovered, selected])) if (n && n.vis && n.kind !== 'domain' && n.kind !== 'me') put(n, true, 1, 60);
    if (thinking) for (const n of thinking.mem) if (n.vis && !n.off && n.kind !== 'domain') put(n, false, 1, 34);
    if (many) {
      if (s > 0.12 && s < 2.4) for (const n of clusterNodes) if (n.vis && !n.off) label(n.label, n.sx, n.sy + n.sr + 6, `600 11px ${FONT}`, LT ? lift(n.domain.color, 0.45, 0) : lift(n.domain.color, 0.3), n.al < 0.5 ? 0.3 : 0.95);
      if (s > 0.42) { let c = 0; for (const n of labelOrder) { if (c > 150) break; if (!n.vis || n.off || n.al < 0.25 || n.sr < 2.2) continue; if (label(n.label.slice(0, 36), n.sx, n.sy + n.sr + 5, `500 11px ${FONT}`, L.label, clamp((s - 0.42) / 0.25, 0, 1) * n.al)) c++; } }
      if (s > 2) { let c = 0; for (const n of childOrder) { if (c > 90) break; if (n.vis && !n.off && n.al > 0.25 && label(n.label.slice(0, 36), n.sx, n.sy + n.sr + 4, `400 10px ${FONT}`, L.faint, 0.8)) c++; } }
    } else if (s > 0.2) {
      const max = s < 0.5 ? 20 : s < 0.9 ? 28 : 44;
      for (const n of labelOrder) if (n.vis && !n.off && n !== hovered && n !== selected && n.al > 0.2) put(n, false, n.al * clamp((s - 0.2) / 0.1, 0, 1), max);
    }
    ctx.globalAlpha = 1;
  }

  /* ───────────────────────── layout ─────────────────────────
   * Dots sit on rings round their domain; domains sit round You, each with room for its territory. */
  const RING = [[186, 8], [246, 12], [306, 16], [368, 20], [430, 25], [496, 30], [570, 36], [650, 42]];
  const SLOTS = RING.map(([r, n]) => Array.from({ length: n }, (_, k) => ((k + 0.5) / n) * TAU).map((a) => [a, Math.cos(a) * r, Math.sin(a) * r]).sort((p, q) => Math.round((Math.abs(Math.cos(q[0])) - Math.abs(Math.cos(p[0]))) * 100)));
  const taken = (x, y, gap, skip) => nodes.some((n) => !n.removed && !(skip && skip.has(n)) && Math.hypot(n.x - x, n.y - y) < gap);
  /* the next free place in a domain, or beside You when it has none */
  function slotFor(dn, near) {
    const c = dn || me, all = [];
    for (let i = 0; i < SLOTS.length; i++) {
      const free = SLOTS[i].filter(([, x, y]) => !taken(c.x + x * (dn ? 1 : 1.25), c.y + y * (dn ? 1 : 1.25), 54));
      for (const [, x, y] of free) all.push([c.x + x * (dn ? 1 : 1.25), c.y + y * (dn ? 1 : 1.25)]);
      if (all.length && !(near && i < 2)) break;
    }
    if (!all.length) { const a = Math.random() * TAU; return [c.x + Math.cos(a) * 680, c.y + Math.sin(a) * 680]; }
    return near ? all.sort((p, q) => Math.hypot(p[0] - near.x, p[1] - near.y) - Math.hypot(q[0] - near.x, q[1] - near.y))[0] : all[0];
  }
  const landOf = (dn) => { let r = 150; for (const n of nodes) if (n.domain === dn.domain && n !== dn && !n.removed) r = Math.max(r, Math.hypot(n.x - dn.x, n.y - dn.y) + 56); return r; };
  function domainSpot(room = 190, near) {
    const live = DOMAINS.filter((d) => d.node && !d.node.removed).map((d) => [d.node, landOf(d.node)]);
    let best = null;
    for (let r = room + 190; r < 4200 && !best; r += 70) for (let k = 0; k < 48; k++) {
      const a = (k / 48) * TAU - Math.PI / 2, x = Math.cos(a) * r, y = Math.sin(a) * r, gap = live.reduce((m, [n, q]) => Math.min(m, Math.hypot(n.x - x, n.y - y) - q - room), 900);
      if (gap < 60) continue;
      const sc = Math.min(gap, 500) - (near ? Math.hypot(near.x - x, near.y - y) * 0.4 : 0); if (!best || sc > best[2]) best = [x, y, sc];
    }
    return best || [0, -1400];
  }
  function plan() {
    const at = new Map(), doms = DOMAINS.filter((d) => d.node && !d.node.removed), kids = (d) => entities.filter((n) => n.domain === d && !n.removed && !n.isCluster);
    const ringed = (list, cx, cy, k = 1) => {
      const first = list.filter((n) => !n.parent || n.parent.removed), rest = list.filter((n) => !first.includes(n)), used = []; let far = 0;
      const slots = SLOTS.flatMap((l, i) => l.map(([, x, y]) => ({ x: x * k, y: y * k, r: RING[i][0] * k }))), take = (s, n) => { used.push(s); slots.splice(slots.indexOf(s), 1); at.set(n, [cx + s.x, cy + s.y]); far = Math.max(far, s.r); };
      for (const n of first) if (slots.length) take(slots[0], n);
      for (const n of rest) { const p = at.get(n.parent); if (slots.length) take(p ? slots.slice(0, 7).sort((a, b) => Math.hypot(cx + a.x - p[0], cy + a.y - p[1]) - Math.hypot(cx + b.x - p[0], cy + b.y - p[1]))[0] : slots[0], n); }
      return far;
    };
    const free = entities.filter((n) => n.domain === FREE && !n.removed), inner = Math.max(170, ringed(free, 0, 0, 1.25) + 60);
    const size = doms.map((d) => { const n = kids(d).length; let i = 0, c = 0; while (i < RING.length - 1 && c + RING[i][1] < n) c += RING[i++][1]; return n ? RING[i][0] + 62 : 150; });
    let R0 = Math.max(0, ...size) + inner + 50; const need = () => size.reduce((s, r) => s + 2 * Math.asin(Math.min(1, (r + 42) / R0)), 0);
    while (need() > TAU) R0 += 30;
    const slack = (TAU - need()) / Math.max(1, doms.length); let a = -Math.PI / 2 - (doms.length ? Math.asin(Math.min(1, (size[0] + 42) / R0)) : 0) + (doms.length === 2 ? -Math.PI / 2 : 0);
    doms.forEach((d, i) => { const h = Math.asin(Math.min(1, (size[i] + 42) / R0)); a += h; const x = Math.cos(a) * R0, y = Math.sin(a) * R0; at.set(d.node, [x, y]); ringed(kids(d), x, y); a += h + slack; });
    return at;
  }
  /* put everything back in order; undoable */
  function tidy(quiet) {
    if (MODE === 'vault') { if (!quiet) toast(SIGNAL, 'Your vault already lays itself out'); return; }
    const to = plan(), from = new Map([...to.keys()].map((n) => [n, [n.x, n.y]]));
    const go = (m) => { for (const [n, [x, y]] of m) { if (!quiet) { n.ox = (n.ox || 0) + n.x - x; n.oy = (n.oy || 0) + n.y - y; springs.add(n); } n.x = x; n.y = y; n.moved = true; } };
    go(to); if (!quiet) { commit('Tidy up', () => go(from), () => go(to)); recalcBounds(); fit(); }
  }

  /* ───────────────────────── minimap ───────────────────────── */
  const mini = $('#mini'), mctx = mini.getContext('2d');
  let MW = 0, MH = 0;
  let WB = worldR + 60;
  let box = null;
  function recalcBounds() {
    worldR = 220; box = { x0: -160, y0: -160, x1: 160, y1: 160 };
    for (const n of nodes) { if (n.removed) continue; const q = n.kind === 'domain' ? 150 : 62; worldR = Math.max(worldR, Math.hypot(n.x, n.y) + q); box.x0 = Math.min(box.x0, n.x - q); box.x1 = Math.max(box.x1, n.x + q); box.y0 = Math.min(box.y0, n.y - q); box.y1 = Math.max(box.y1, n.y + q); }
    WB = worldR + 60;
  }
  recalcBounds();
  function sizeMini() { const r = mini.getBoundingClientRect(); MW = r.width; MH = r.height; mini.width = Math.max(1, MW * DPR); mini.height = Math.max(1, MH * DPR); }
  function drawMini() {
    if (!MW) return;
    mctx.setTransform(DPR, 0, 0, DPR, 0, 0); mctx.clearRect(0, 0, MW, MH);
    const k = Math.min(MW, MH) / (WB * 2), ox = MW / 2, oy = MH / 2;
    for (const n of nodes) {
      if (n.born > T || n.child || n.removed) continue;
      mctx.fillStyle = n.kind === 'me' ? (LT ? SIGNAL : '#fff') : rgba((n.domain !== FREE && n.domain && n.domain.color) || L.free, n.kind === 'domain' ? 1 : 0.6);
      const r = n.kind === 'domain' ? 4 : n.kind === 'me' ? 4 : big() ? 0.8 : 2;
      mctx.fillRect(ox + n.x * k - r / 2, oy + n.y * k - r / 2, r, r);
    }
    const vw = (W / cam.s) * k, vh = (H / cam.s) * k;
    mctx.strokeStyle = wash(0.7); mctx.lineWidth = 1;
    mctx.strokeRect(ox + cam.x * k - vw / 2, oy + cam.y * k - vh / 2, vw, vh);
  }
  let miniDrag = false;
  const miniMove = (e) => { const r = mini.getBoundingClientRect(), k = Math.min(MW, MH) / (WB * 2); tgt.x = (e.clientX - r.left - MW / 2) / k; tgt.y = (e.clientY - r.top - MH / 2) / k; };
  mini.addEventListener('pointerdown', (e) => { miniDrag = true; mini.setPointerCapture(e.pointerId); miniMove(e); });
  mini.addEventListener('pointermove', (e) => { if (miniDrag) miniMove(e); });
  mini.addEventListener('pointerup', () => { miniDrag = false; });

  /* ───────────────────────── timeline ───────────────────────── */
  const tl = $('#tl'), tctx = tl.getContext('2d');
  let TW = 0, TH = 0, tlDirty = true, lastT = -1;
  let NBIN = 110, bins = new Float32Array(NBIN), maxBin = 1;
  const milestones = () => (big() ? [] : DOMAINS.filter((d) => !d.node.removed).map((d) => d.node));
  function binVal(a, b) {
    if (b - a <= 1.01) return daily[clamp(Math.floor((a + b) / 2), 0, TMAX)];
    let s = 0, c = 0;
    for (let d = Math.floor(a); d < Math.ceil(b); d++) { if (d < 0 || d > TMAX) continue; s += daily[d]; c++; }
    return c ? s / c : 0;
  }
  function computeBins() {
    NBIN = clamp(Math.round(W1 - W0), 7, 120); if (bins.length !== NBIN) bins = new Float32Array(NBIN);
    const bw = (W1 - W0) / NBIN;
    for (let i = 0; i < NBIN; i++) bins[i] = binVal(W0 + i * bw, W0 + (i + 1) * bw);
    maxBin = Math.max(0.001, ...bins);
    tlDirty = true;
  }
  function setRange(id) {
    if (!RANGES[id]) id = 'life';
    range = id;
    [W0, W1] = RANGES[id];
    W0 = Math.max(0, W0); W1 = Math.min(TMAX, W1);
    document.querySelectorAll('#tl-ranges button').forEach((b) => b.classList.toggle('on', b.dataset.range === id));
    computeBins();
    if (T < W0 || T > W1 || T > NOW) setT(NOW);
    emit('range', id);
  }
  $('#tl-ranges').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { setRange(b.dataset.range); } });
  function sizeTimeline() { const r = tl.getBoundingClientRect(); TW = r.width; TH = r.height; tl.width = Math.max(1, TW * DPR); tl.height = Math.max(1, TH * DPR); tlDirty = true; }
  const TL_L = 6, TL_R = 6;
  const tX = (d) => TL_L + ((d - W0) / (W1 - W0)) * (TW - TL_L - TL_R);
  function ticks() {
    const span = W1 - W0, out = [];
    if (span <= 2) { for (let d = Math.ceil(W0 * 8) / 8; d <= W1; d += 1 / 8) { const h = Math.round((d % 1) * 24); out.push({ d, major: h === 0, text: h === 0 ? fmtDay(d).replace(/, \d+$/, '') : h % 6 === 0 ? fmtHour(d) : null }); } }
    else if (span <= 10) { for (let d = Math.ceil(W0); d <= W1; d++) { const x = dateOf(d); out.push({ d, major: true, text: `${DOW[x.getUTCDay()]} ${x.getUTCDate()}` }); } }
    else if (span <= 45) { for (let d = Math.ceil(W0); d <= W1; d++) { const x = dateOf(d); out.push({ d, major: x.getUTCDay() === 1, text: x.getUTCDay() === 1 ? `${MON[x.getUTCMonth()]} ${x.getUTCDate()}` : null }); } }
    else {
      const y0 = dateOf(W0).getUTCFullYear(), y1 = dateOf(W1).getUTCFullYear() + 1, every = span > 500 ? 3 : 1;
      for (let y = y0; y <= y1; y++) for (let mo = 0; mo < 12; mo++) {
        const d = (Date.UTC(y, mo, 1) - DAY0) / 864e5;
        if (d < W0 || d > W1) continue;
        out.push({ d, major: mo % every === 0, text: mo % every === 0 ? (mo === 0 ? `Jan ${y}` : MON[mo]) : null, year: mo === 0 });
      }
    }
    return out;
  }
  function drawTimeline() {
    if (!TW) return;
    const c = tctx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0); c.clearRect(0, 0, TW, TH);
    const base = TH - 17, top = 12;
    const xn = clamp(tX(NOW), TL_L, TW - TL_R), xt = tX(Math.min(T + 0.5, W1));
    const bw = (TW - TL_L - TL_R) / NBIN, span = W1 - W0, grad = c.createLinearGradient(0, top, 0, base); grad.addColorStop(0, '#C084FC'); grad.addColorStop(1, '#4F6BFF');
    for (let i = 0; i < NBIN; i++) {
      const d = W0 + (i + 0.5) * (span / NBIN), h = Math.max(1.5, (bins[i] / maxBin) * (base - top));
      c.fillStyle = d > NOW + 1 ? 'transparent' : bins[i] <= 0 ? wash(0.07) : d <= T + 1 ? grad : wash(0.16);
      const bx = TL_L + i * bw + 1, w2 = Math.max(1, bw - Math.min(4, bw * 0.25)); c.beginPath(); c.roundRect(bx, base - h, w2, h, [Math.min(4, w2 / 2, h), Math.min(4, w2 / 2, h), 0, 0]); c.fill();
    }
    c.font = `500 10px ${FONT}`; c.textBaseline = 'top';
    for (const tk of ticks()) {
      const x = tX(tk.d);
      c.fillStyle = wash(0.12); c.fillRect(x, base + 2, 1, tk.major ? 5 : 3);
      if (tk.text) { c.fillStyle = tk.year ? L.year : L.tick; c.textAlign = x < 30 ? 'left' : 'center'; c.fillText(tk.text, x, base + 6); }
    }
    for (const n of milestones()) {
      if (n.born < W0 || n.born > W1) continue;
      c.fillStyle = n.domain.color; c.globalAlpha = n.born <= T ? 1 : 0.3;
      c.save(); c.translate(tX(n.born), 5); c.rotate(Math.PI / 4); c.fillRect(-2.5, -2.5, 5, 5); c.restore(); c.globalAlpha = 1;
    }
    if (NOW >= W0 && NOW <= W1) {
      c.setLineDash([2, 3]); c.strokeStyle = wash(0.5); c.lineWidth = 1;
      c.beginPath(); c.moveTo(xn + 0.5, top - 6); c.lineTo(xn + 0.5, base); c.stroke(); c.setLineDash([]);
    }
    if (T >= W0 && T <= W1) {
      c.fillStyle = SIGNAL; c.fillRect(xt - 1, 4, 2, base - 4); c.beginPath(); c.arc(xt, 6, 4.5, 0, TAU); c.fill();
    }
  }
  let tlDrag = false;
  function tlSet(e) {
    const r = tl.getBoundingClientRect();
    let d = W0 + ((e.clientX - r.left - TL_L) / (TW - TL_L - TL_R)) * (W1 - W0);
    d = clamp(d, W0, W1);
    if (Math.abs(tX(d) - tX(NOW)) < 5) d = NOW;
    setT(Math.min(NOW, d));
  }
  tl.addEventListener('pointerdown', (e) => { playing = false; tlDrag = true; tl.setPointerCapture(e.pointerId); tlSet(e); });
  tl.addEventListener('pointermove', (e) => { if (tlDrag) tlSet(e); });
  tl.addEventListener('pointerup', () => { tlDrag = false; });

  function setT(d) {
    T = d;
    document.body.classList.toggle('past', T < NOW - 0.01);
    $('#tl-mode').textContent = T < NOW - 0.01 ? 'Past' : 'Now';
    $('#tl-date').textContent = (W1 - W0 <= 2 ? fmtHour(T) + ' · ' : '') + fmtDay(T);
    updateStats();
    if (selected && selected.born > T) deselect();
    emit('time', T);
  }
  function updateStats() {
    let nn = 0, ne = 0;
    for (const n of nodes) if (n.born <= T && !n.removed) nn++;
    for (const e of edges) if (e.born <= T && !e.a.removed && !e.b.removed) ne++;
    $('#stats').textContent = `${Math.max(0, nn - 1).toLocaleString()} dots · ${ne.toLocaleString()} links`;
  }
  $('#play').addEventListener('click', () => { if (playing) { playing = false; return; } if (range !== 'life') setRange('life'); if (T >= NOW - 1) setT(0); playing = true; });
  $('#now-btn').addEventListener('click', () => { playing = false; setT(NOW); });

  /* ───────────────────────── camera + input ───────────────────────── */
  function zoomAt(mx, my, f) {
    const ns = clamp(tgt.s * f, 0.03, 24);
    const wx = (mx - W / 2) / tgt.s + tgt.x, wy = (my - H / 2) / tgt.s + tgt.y;
    tgt.s = ns; tgt.x = wx - (mx - W / 2) / ns; tgt.y = wy - (my - H / 2) / ns;
  }
  cvs.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(lx(e), ly(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0016))); }, { passive: false });

  /* Drag a dot to move it. Hold it over another dot to link them, over a domain to file it there,
   * or drop it on the workspace to add it to the chat. Connect tool (or ⌥-drag) draws links. ⇧-drag selects an area. */
  const ghost = $('#dragghost'), workspaceEl = $('#workspace');
  const HOLD = 380;
  let drag = null, tool = 'select', marquee = null, beam = null;
  const overWorkspace = (e) => { const o = document.elementFromPoint(e.clientX, e.clientY); return !!(o && o.closest('#workspace')); };
  const toWorld = (x, y) => [(x - W / 2) / cam.s + cam.x, (y - H / 2) / cam.s + cam.y];   // canvas px → world
  const project = (x, y) => [(x - cam.x) * cam.s + W / 2, (y - cam.y) * cam.s + H / 2];    // world → canvas px
  const setGhost = (color, html, e) => {
    ghost.innerHTML = `<i style="background:${color}"></i>${html}`;
    ghost.style.left = e.clientX + 16 + 'px'; ghost.style.top = e.clientY + 12 + 'px'; ghost.classList.add('show');
  };
  cvs.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    if (tool === 'memory' || tool === 'domain') { const [wx, wy] = toWorld(lx(e), ly(e)); emit('place', { tool, x: e.clientX, y: e.clientY, wx, wy }); return; }
    const n = pickNode(lx(e), ly(e));
    drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, node: n && n.kind !== 'me' ? n : null, from: n, mode: null, connect: tool === 'connect' || e.altKey, shift: e.shiftKey };
    cvs.setPointerCapture(e.pointerId);
  });
  window.addEventListener('pointermove', (e) => {
    if (e.target === cvs || drag) { mouseX = lx(e); mouseY = ly(e); }
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5) {
      drag.moved = true; hideHover();
      drag.mode = drag.from && drag.connect ? 'link' : drag.node ? 'node' : drag.shift ? 'marquee' : 'pan';
      if (drag.mode === 'node') {
        drag.list = multi.has(drag.node) ? [...multi] : [drag.node];
        drag.group = new Set(); for (const n of drag.list) for (const g of groupOf(n)) drag.group.add(g);
        drag.start = new Map([...drag.group].map((n) => [n, [n.x, n.y]]));
        cvs.classList.add('dragging');
      } else cvs.classList.add(drag.mode === 'pan' ? 'dragging' : 'crosshair');
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.mode === 'pan') { tgt.x -= dx / tgt.s; tgt.y -= dy / tgt.s; }
    else if (drag.mode === 'marquee') marquee = { x0: drag.sx - rect.left, y0: drag.sy - rect.top, x1: lx(e), y1: ly(e) };
    else if (drag.mode === 'link') { const t = pickNode(lx(e), ly(e)); beam = { from: drag.from, x: lx(e), y: ly(e), to: t && t !== drag.from ? t : null }; }
    else if (drag.mode === 'node') {
      const wx = dx / cam.s, wy = dy / cam.s;
      for (const n of drag.group) { n.x += wx; n.y += wy; }
      for (const n of drag.list) for (const e2 of adj[n.id]) { const o = e2.a === n ? e2.b : e2.a; if (!drag.group.has(o) && o.kind !== 'me' && !e2.hier) tug(o, wx * 0.16 * e2.w, wy * 0.16 * e2.w); }
      const inChat = overWorkspace(e);
      workspaceEl.classList.toggle('drop-hot', inChat);
      const t = inChat ? null : pickNode(lx(e), ly(e), drag.group);
      if (t !== drag.over) { drag.over = t; drag.since = performance.now(); }
      const first = drag.list[0], many = drag.list.length > 1 ? `${drag.list.length} memories` : esc(first.label);
      if (inChat) setGhost(colorOf(first), `${many} <span class="dim">→ chat</span>`, e); else if (!dropTarget()) ghost.classList.remove('show');
      drag.ev = { clientX: e.clientX, clientY: e.clientY };
    }
  });
  // a target only counts after you hold over it, so placing a dot in a crowd never links by accident
  function dropTarget() {
    if (!drag || drag.mode !== 'node' || !drag.over || performance.now() - drag.since < HOLD) return null;
    return drag.node.kind === 'domain' ? null : drag.over;
  }
  function cancelMove(d) { for (const [n, [x, y]] of d.start) { n.ox = (n.ox || 0) + n.x - x; n.oy = (n.oy || 0) + n.y - y; n.x = x; n.y = y; springs.add(n); } }
  window.addEventListener('pointercancel', () => { if (drag && drag.mode === 'node') cancelMove(drag); drag = null; marquee = beam = null; cvs.classList.remove('dragging', 'crosshair'); ghost.classList.remove('show'); workspaceEl.classList.remove('drop-hot'); });
  window.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const d = drag, target = dropTarget(), area = marquee, link = beam;
    drag = null; marquee = null; beam = null;
    cvs.classList.remove('dragging', 'crosshair'); ghost.classList.remove('show'); workspaceEl.classList.remove('drop-hot');
    if (d.mode === 'node') {
      if (overWorkspace(e)) { cancelMove(d); emit('attach', d.list); multi.clear(); }
      else if (target && target.kind === 'domain') rehome(d.list, target, d.start);
      else if (target && target.kind !== 'me') { cancelMove(d); batch(`Link ${d.list.length > 1 ? d.list.length + ' dots' : '“' + d.node.label + '”'}`, () => d.list.forEach((n) => addLink(n, target))); emit('linked', { from: d.node, to: target }); }
      else commitMove(d);
    } else if (d.mode === 'marquee' && area) {
      const x0 = Math.min(area.x0, area.x1), x1 = Math.max(area.x0, area.x1), y0 = Math.min(area.y0, area.y1), y1 = Math.max(area.y0, area.y1);
      multi.clear();
      for (const n of entities) if (n.vis && !n.off && n.sx >= x0 && n.sx <= x1 && n.sy >= y0 && n.sy <= y1) multi.add(n);
      emit('multi', [...multi]);
    } else if (d.mode === 'link' && link) {
      if (link.to && link.to.kind !== 'me') { addLink(d.from, link.to); emit('linked', { from: d.from, to: link.to }); }
      else if (!link.to) { const [wx, wy] = toWorld(link.x, link.y); emit('place', { tool: 'memory', x: e.clientX, y: e.clientY, wx, wy, linkTo: d.from.kind === 'me' ? null : d.from }); }
    } else if (!d.moved && e.target === cvs) {
      const n = pickNode(lx(e), ly(e));
      bursts.push({ x: lx(e), y: ly(e), c: n ? colorOf(n) : '#7C9CFF', r: Math.random() * TAU, t0: null });
      if (n && (e.shiftKey || e.metaKey || e.ctrlKey) && n.kind !== 'me' && n.kind !== 'domain') { multi.has(n) ? multi.delete(n) : multi.add(n); emit('multi', [...multi]); }
      else if (n) { multi.clear(); emit('multi', []); select(n, !(TASKS && n.kind === 'task')); if (n.kind !== 'domain') emit('nodeclick', n); }
      else { multi.clear(); emit('multi', []); deselect(); if (thinking && thinking.done) thinking = null; }
    }
  });
  cvs.addEventListener('pointermove', (e) => {
    if (drag) return;
    const n = pickNode(lx(e), ly(e));
    if (n !== hovered) { hovered = n; cvs.classList.toggle('pointer', !!n); }
    if (n && stalk) { stalkDm = n.kind === 'me' ? FREE : n.domain; stalkUntil = performance.now() + 1100; }     // a moment of grace, so crossing the gap doesn't hide them
    if (n) showHover(n, e.clientX, e.clientY); else hideHover();
  });
  cvs.addEventListener('pointerleave', () => { hovered = null; hideHover(); mouseX = mouseY = -1e4; });
  function dive(n, x, y) {
    if (x == null) { x = rect.left + n.sx; y = rect.top + n.sy; }
    if (NI) NI.warp(x, y, colorOf(n));
    if (selected !== n) select(n, false);
    flyTo(n, Math.min(24, zoomFor(n) * (n.kind === 'domain' ? 1.4 : 1.9)));
  }
  cvs.addEventListener('dblclick', (e) => { const n = pickNode(lx(e), ly(e)); if (n && n.kind !== 'me') dive(n, e.clientX, e.clientY); else if (!n) { const [wx, wy] = toWorld(lx(e), ly(e)); emit('place', { tool: 'memory', x: e.clientX, y: e.clientY, wx, wy }); } });
  cvs.addEventListener('contextmenu', (e) => {
    e.preventDefault(); hideHover();
    const n = pickNode(lx(e), ly(e)), [wx, wy] = toWorld(lx(e), ly(e)), at = { x: e.clientX, y: e.clientY, wx, wy };
    if (n && n.kind !== 'me') { emit('context', { node: n, ...at, multi: multi.has(n) ? [...multi] : null }); return; }
    const ed = n ? null : pickEdge(lx(e), ly(e));
    if (ed) emit('context-edge', { edge: ed, ...at }); else emit('context-empty', at);
  });
  function pickEdge(mx, my) {
    let best = null, bd = 7;
    for (const e of edges) {
      if (e.hier || !e.a.vis || !e.b.vis || (e.a.off && e.b.off) || e.a.al < 0.5 || e.b.al < 0.5) continue;
      if (!e.a.vip && !e.b.vip && !e.a.isCluster && cam.s < 0.3 && !(e.w > 0.8 && cam.s > 0.15)) continue;   // not drawn at this zoom
      for (let i = 1; i < 24; i++) { const q = bezPt(e.a, e.b, true, i / 24), d = Math.hypot(q[0] - mx, q[1] - my); if (d < bd) { bd = d; best = e; } }
    }
    return best;
  }
  function pickNode(mx, my, skip) {
    let best = null, bd = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.vis || n.off || n.al < 0.2 || (skip && skip.has(n))) continue;
      const d = Math.hypot(n.sx - mx, n.sy - my), th = Math.max(n.sr, 5) + 3;
      if (d < th && d - n.sr < bd) { bd = d - n.sr; best = n; }
    }
    return best;
  }
  $('#zin').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.6));
  $('#zout').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.6));
  $('#zfit').addEventListener('click', fit);

  /* hover card */
  const hov = $('#hover');
  function where(n) { return n.kind === 'me' ? 'You' : n.cluster ? n.cluster.label : n.domain ? n.domain.name : ''; }
  function pathOf(n) {
    if (n.kind === 'me') return 'The centre of your brain';
    if (n.kind === 'domain') { const c = countIn(n) - 1; return c ? `${c.toLocaleString()} dot${c === 1 ? '' : 's'}` : 'Empty domain'; }
    const parts = [n.domain && n.domain.node ? n.domain.name : 'No domain'];
    if (n.cluster) parts.push(n.cluster.label);
    if (n.parent) parts.push(n.parent.label);
    return parts.join(' ▸ ');
  }
  function countIn(dn) { let c = 0; for (const n of nodes) if (n.domain === dn.domain && n.born <= T && !n.removed) c++; return c; }
  function showHover(n, x, y) {
    hov.innerHTML = `<div class="hc-title"><i style="background:${n.kind === 'me' ? SIGNAL : n.kind === 'domain' ? n.domain.color : fillOf(n)}"></i>${esc(n.label)}</div>
      <div class="hc-sub">${n.kind === 'domain' || n.kind === 'me' ? esc(pathOf(n)) : `${KIND[n.kind].l} · ${esc(pathOf(n).split(' ▸ ')[0])} · ${n.deg} link${n.deg === 1 ? '' : 's'}`}</div>${n.note ? `<div class="hc-note">${esc(n.note.slice(0, 150))}${n.note.length > 150 ? '…' : ''}</div>` : ''}`;
    const w = hov.offsetWidth, h = hov.offsetHeight;
    hov.style.left = Math.min(x + 16, innerWidth - w - 10) + 'px';
    hov.style.top = Math.min(y + 16, innerHeight - h - 10) + 'px';
    hov.classList.add('show');
  }
  function hideHover() { hov.classList.remove('show'); }

  /* selection */
  function neighbours(n) {
    const set = new Set([n.id]);
    for (const e of adj[n.id]) set.add(e.a === n ? e.b.id : e.a.id);
    if (n.kind === 'domain') for (const m of nodes) if (m.domain === n.domain) set.add(m.id);
    return set;
  }
  const zoomFor = (n) => (n.kind === 'me' ? fitScale() : n.kind === 'domain' ? (big() ? 0.5 : 1.15) : n.isCluster ? 1.15 : n.child ? 4 : big() ? 2.4 : 1.35);
  function flyTo(n, s) { tgt.s = s || zoomFor(n); tgt.x = n.x + insetRight / 2 / tgt.s; tgt.y = n.y; }
  function select(n, fly) {
    if (!n) return;
    if (n.kind === 'me') { emit('me'); return; }
    selected = n; focusSet = neighbours(n);
    renderCrumbs();
    if (fly) flyTo(n, Math.max(cam.s, zoomFor(n) * 0.8));
    emit('select', n);
  }
  function deselect() { if (!selected) return; selected = null; focusSet = null; renderCrumbs(); emit('deselect'); }

  /* crumbs */
  const crumbs = $('#crumbs');
  function renderCrumbs() {
    const chain = [];
    if (selected) {
      const n = selected, list = [n];
      if (n.parent) list.unshift(n.parent);
      if (n.cluster && n !== n.cluster) list.unshift(n.cluster);
      if (n.domain && n.kind !== 'domain' && n.domain.node) list.unshift(n.domain.node);
      chain.push(...list);
    }
    crumbs.innerHTML = `<button data-id="${me.id}">Brain</button>` + chain.map((n) => `<span class="sep">▸</span><button data-id="${n.id}">${esc(n.label)}</button>`).join('');
  }
  crumbs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const n = nodes[+b.dataset.id]; if (n.kind === 'me') { deselect(); fit(); } else select(n, true); });

  /* lenses */
  const renderLens = () => emit('domains');
  function toggleLens(id, solo) {
    if (solo) { const on = lensOff.size === DOMAINS.length - 1 && !lensOff.has(id); lensOff.clear(); if (!on) DOMAINS.forEach((d) => { if (d.id !== id) lensOff.add(d.id); }); }
    else if (lensOff.has(id)) lensOff.delete(id); else lensOff.add(id);
    emit('domains');
  }
  const legend = $('#legend');
  const KIND_LEGEND = ['concept', 'note', 'document', 'person', 'organization', 'project', 'goal', 'task', 'event', 'repository', 'idea', 'journal', 'chat', 'section', 'asset'].map((k) => `<div><i style="background:${KIND[k].c}"></i>${KIND[k].l}</div>`).join('');
  function renderLegend() {
    legend.classList.toggle('show', colorMode !== 'domain');
    legend.innerHTML = colorMode === 'heat' ? HEAT.map(([c, l]) => `<div><i style="background:${c};box-shadow:0 0 6px ${c}"></i>${l}</div>`).join('') : KIND_LEGEND;
  }
  $('#colormode').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    colorMode = b.dataset.color;
    document.querySelectorAll('#colormode button').forEach((x) => x.classList.toggle('on', x === b));
    renderLegend(); emit('colors');
  });

  /* ───────────────────────── search + recall ───────────────────────── */
  function search(q) {
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
    const scores = new Map(), direct = [];
    for (const n of nodes) {
      if (n.kind === 'me' || n.born > T || n.removed) continue;
      const t = n.title.toLowerCase();
      if (!toks.every((k) => t.includes(k))) continue;
      const sc = 1 + (t.startsWith(toks[0]) ? 0.4 : 0) + n.imp * 0.6 + (n.isCluster || n.kind === 'domain' ? 0.8 : 0) - (n.child ? 0.5 : 0);
      direct.push(n); scores.set(n.id, { n, sc, how: 'match' });
    }
    direct.sort((a, b) => scores.get(b.id).sc - scores.get(a.id).sc);
    for (const d of direct.slice(0, 30)) {
      const base = scores.get(d.id).sc;
      for (const e of adj[d.id]) {
        const o = e.a === d ? e.b : e.a;
        if (o.kind === 'me' || o.kind === 'domain' || o.born > T || o.removed) continue;
        const sc = base * 0.55 * e.w, cur = scores.get(o.id);
        if (!cur || cur.sc < sc) scores.set(o.id, { n: o, sc: cur && cur.how === 'match' ? cur.sc : sc, how: cur ? cur.how : 'related' });
      }
    }
    return [...scores.values()].sort((a, b) => b.sc - a.sc);
  }
  const STOP = new Set('the a an and or of to in on for with about what whats is are am was were be been my me i you your it its this that those these do does did have has had how who whom which when where why should could would can will everything anything something related lately recently currently thing things tell show give find any all some most more there their them please continue write draft make create explain summarize summary into using use from'.split(' '));
  function recall(q, k = 12) {
    const ql = q.toLowerCase();
    const toks = ql.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));
    const alive = entities.filter((n) => n.born <= T && !n.removed);
    const sc = new Map();
    const add = (n, v, why) => { const c = sc.get(n) || { s: 0, why: new Set() }; c.s += v; c.why.add(why); sc.set(n, c); };
    for (const n of nodes) {
      if (n.kind === 'me' || n.born > T || n.child || n.removed) continue;
      const t = n.title.toLowerCase();
      let hit = 0;
      for (const kk of toks) if (t.includes(kk)) hit++;
      if (hit) add(n, hit * (n.isCluster || n.kind === 'domain' ? 2 : 1) + n.imp * 0.5, 'match');
    }
    const intent = (re, fn, w = 1, why) => { if (re.test(ql)) alive.filter(fn).forEach((n) => add(n, w * (0.5 + act(n)), why)); };
    intent(/work|lately|recent|\bnow\b|busy|focus|week/, (n) => n.named && act(n) > 0.45, 1, 'active now');
    intent(/who|people|talk|person|collab/, (n) => n.kind === 'person', 1.4, 'person');
    intent(/forget|forgot|task|todo|overdue|miss|slip/, (n) => n.kind === 'goal' || (n.named && act(n) < 0.15), 1, 'slipping');
    intent(/idea|next project|build|start/, (n) => n.kind === 'idea' || n.kind === 'project', 1, 'idea');
    intent(/paper|research|cite|literature/, (n) => n.kind === 'document', 0.7, 'paper');
    intent(/code|script|python|function|implement/, (n) => n.kind === 'repository', 0.7, 'code');
    const top = [...sc.entries()].sort((a, b) => b[1].s - a[1].s).slice(0, 8);
    for (const [n, v] of top) for (const e of adj[n.id]) {
      const o = e.a === n ? e.b : e.a;
      if (o.kind === 'me' || o.kind === 'domain' || o.child || o.born > T || o.removed) continue;
      add(o, v.s * 0.35 * e.w, 'linked to ' + n.label);
    }
    let res = [...sc.entries()].sort((a, b) => b[1].s - a[1].s).map(([n, v]) => ({ n, score: v.s, why: [...v.why].slice(0, 2).join(' · ') }));
    return res.slice(0, k);
  }

  /* gravity: pull the camera toward what matters */
  function gravity(list, screenY = 0.5, heightFrac = 0.74, max = big() ? 1.6 : 0.85, pad = big() ? 180 : 420) {
    if (!list.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of list) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const s = clamp(Math.min((W - 120 - insetRight) / (x1 - x0 + pad), (H * heightFrac) / (y1 - y0 + pad)), 0.07, max);
    tgt.s = s; tgt.x = (x0 + x1) / 2 + insetRight / 2 / s; tgt.y = (y0 + y1) / 2 + (H / 2 - H * screenY) / s;
  }
  function orderPath(mem) {
    const left = mem.slice(), path = [me];
    let cur = me;
    while (left.length) {
      let bi = 0, bd = Infinity;
      left.forEach((n, i) => { const d = Math.hypot(n.x - cur.x, n.y - cur.y); if (d < bd) { bd = d; bi = i; } });
      cur = left.splice(bi, 1)[0]; path.push(cur);
    }
    return path;
  }
  function think(mem, colors) {
    const path = orderPath(mem), idx = new Map(path.map((n, i) => [n.id, i]));
    thinking = { mem, path, colors, t0: null, done: false, set: new Set(path.map((n) => n.id)), colorOf: (n) => colors[Math.max(0, (idx.get(n.id) || 1) - 1) % colors.length] };
    if (T !== NOW) setT(NOW);
    gravity([me, ...mem]);
  }

  /* ───────────────────────── command bar (toolbar) ───────────────────────── */
  const cmdIn = $('#cmd-input'), cmdDrop = $('#cmd-drop');
  let rows = [], sel = 0, preSearchCam = null, gravTimer = 0;
  const ACTIONS = [
    { ic: '⤢', label: 'Fit whole brain', run: () => { deselect(); fit(); } },
    { ic: '●', label: 'Jump to now', run: () => { setRange('life'); setT(NOW); } },
    { ic: '▶', label: 'Replay how it grew', run: () => $('#play').click() },
    { ic: '◑', label: 'Heat map colours', run: () => document.querySelector('#colormode [data-color="heat"]').click() },
    { ic: '›', label: 'Open terminal', run: () => emit('nav', 'tab:terminal') },
    { ic: '✦', label: 'AI models', run: () => emit('nav', 'models') },
    { ic: '⊹', label: 'Tidy up the map', run: () => tidy() },
  ];
  function hiTitle(t, toks) { let s = esc(t); for (const k of toks) if (k) s = s.replace(new RegExp('(' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<em>$1</em>'); return s; }
  function openCmd() { if (!preSearchCam) preSearchCam = { ...tgt }; cmdDrop.classList.add('show'); renderCmd(); }
  function closeCmd(restore = true) {
    cmdDrop.classList.remove('show'); highlight = null; clearTimeout(gravTimer);
    if (restore && preSearchCam) Object.assign(tgt, preSearchCam);
    preSearchCam = null;
  }
  function renderCmd() {
    const q = cmdIn.value.trim();
    rows = []; let html = '';
    if (!q) {
      highlight = null;
      html += '<div class="pgroup">Actions</div>';
      ACTIONS.forEach((a) => { rows.push({ action: a }); html += `<div class="prow" data-i="${rows.length - 1}"><span class="ic">${a.ic}</span><span class="pt">${a.label}</span></div>`; });
      html += '<div class="pgroup">Active in your brain</div>';
      entities.filter((n) => n.born <= T && !n.removed).sort((a, b) => act(b) - act(a)).slice(0, 6).forEach((n) => { rows.push({ n }); html += `<div class="prow" data-i="${rows.length - 1}"><i style="background:${colorOf(n)}"></i><span class="pt">${esc(n.label)}</span><span class="pm">${esc(where(n))} · ▲ ${Math.round(act(n) * 100)}</span></div>`; });
    } else {
      const toks = q.toLowerCase().split(/\s+/).filter(Boolean), res = search(q);
      highlight = new Set(res.map((r) => r.n.id));
      clearTimeout(gravTimer);
      gravTimer = setTimeout(() => gravity(res.slice(0, 24).map((r) => r.n), 0.5, 0.6), 220);
      const groups = new Map();
      for (const r of res) { const g = KIND[r.n.kind].g; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
      const order = [...groups.keys()].sort((x, y) => groups.get(y)[0].sc - groups.get(x)[0].sc || GROUP_ORDER.indexOf(x) - GROUP_ORDER.indexOf(y));
      if (!order.length) html = `<div class="pempty">Nothing in your brain matches “${esc(q)}”.<br>Press ↵ to ask the AI instead.</div>`;
      for (const g of order) {
        const list = groups.get(g);
        html += `<div class="pgroup">${g}<span>${list.length}</span></div>`;
        list.slice(0, 4).forEach((r) => { rows.push({ n: r.n }); html += `<div class="prow" data-i="${rows.length - 1}"><i style="background:${colorOf(r.n)}"></i><span class="pt">${hiTitle(r.n.child ? r.n.title : r.n.label, toks)}</span>${r.how === 'related' ? '<span class="tag">related</span>' : ''}<span class="pm">${esc(where(r.n))}</span></div>`; });
      }
      rows.push({ ask: q }); html += `<div class="pgroup">AI</div><div class="prow" data-i="${rows.length - 1}"><span class="ic">✦</span><span class="pt">Ask the workspace: “${esc(q)}”</span></div>`;
    }
    cmdDrop.innerHTML = html; sel = 0; markSel();
  }
  function markSel() { cmdDrop.querySelectorAll('.prow').forEach((r) => r.classList.toggle('sel', +r.dataset.i === sel)); const el = cmdDrop.querySelector('.prow.sel'); if (el) el.scrollIntoView({ block: 'nearest' }); }
  function runRow(r) {
    if (!r) return;
    closeCmd(false); cmdIn.value = ''; cmdIn.blur();
    if (r.action) r.action.run();
    else if (r.ask) emit('ask', r.ask);
    else { select(r.n, false); flyTo(r.n); }
  }
  cmdIn.addEventListener('focus', openCmd);
  cmdIn.addEventListener('input', renderCmd);
  cmdIn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(rows.length - 1, sel + 1); markSel(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); markSel(); e.preventDefault(); }
    else if (e.key === 'Enter') { const q = cmdIn.value.trim(); runRow(rows[sel] || (q ? { ask: q } : null)); e.preventDefault(); }
    else if (e.key === 'Escape') { cmdIn.value = ''; closeCmd(); cmdIn.blur(); e.preventDefault(); e.stopPropagation(); }
  });
  cmdDrop.addEventListener('mousedown', (e) => e.preventDefault());
  cmdDrop.addEventListener('mousemove', (e) => { const r = e.target.closest('.prow'); if (r && +r.dataset.i !== sel) { sel = +r.dataset.i; markSel(); } });
  cmdDrop.addEventListener('click', (e) => { const r = e.target.closest('.prow'); if (r) runRow(rows[+r.dataset.i]); });
  cmdIn.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== cmdIn && cmdDrop.classList.contains('show')) closeCmd(); }, 120));

  /* ───────────────────────── toasts ───────────────────────── */
  function toast(color, html, action) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<i style="background:${color};box-shadow:0 0 8px ${color}"></i><span>${html}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
    if (action) el.querySelector('button').onclick = () => { action.run(); el.remove(); };
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, action ? 6000 : 3400);
  }

  /* ───────────────────────── live updates ───────────────────────── */
  if (MODE === 'vault' && CONFIG.watch.OBSIDIAN && window.EventSource) {
    const byPath = new Map(entities.filter((n) => n.path).map((n) => [n.path, n]));
    const es = new EventSource('/api/events');
    es.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      const n = byPath.get(m.path);
      if (n && m.type === 'change') { n.bump = 0.7; n.peak = NOW; ripples.push({ n, start: null }); toast(colorOf(n), `<b>Obsidian</b> · ${esc(m.path)} updated`); setTimeout(() => { n.bump = 0; }, 9000); emit('vault-change', n); }
      else if (!n && m.type === 'change') toast('#A78BFA', `<b>New note</b> · ${esc(m.path)}`, { label: 'Reload', run: () => location.reload() });
      else if (n && m.type === 'delete') toast('#FB7185', `<b>Obsidian</b> · ${esc(m.path)} deleted`);
    };
  }

  /* ───────────────────────── memory mutations (chat, files, edits) ───────────────────────── */
  function removeNode(n) { deleteNodes([n]); }
  function restoreNode(n) { show(n); changed(); }
  function renameNode(n, title) { editNode(n, { label: title }); }
  function mergeNodes(a, into) {
    batch(`Merge “${a.label}” into “${into.label}”`, () => {
      for (const e of adj[a.id].slice()) { const o = e.a === a ? e.b : e.a; if (o !== into && !e.hier) addLink(into, o, e.type); }
      deleteNodes([a]);
    });
  }
  function similar(n, k = 8) {
    const mine = new Set(adj[n.id].map((e) => (e.a === n ? e.b : e.a)));
    const toks = new Set(n.title.toLowerCase().split(/\W+/).filter((t) => t.length > 3));
    return entities.filter((o) => o !== n && !o.removed && o.born <= T).map((o) => {
      let s = 0;
      if (o.cluster && o.cluster === n.cluster) s += 1.2;
      if (o.domain === n.domain) s += 0.3;
      if (o.kind === n.kind) s += 0.4;
      for (const e of adj[o.id]) if (mine.has(e.a === o ? e.b : e.a)) s += 0.5;
      for (const t of o.title.toLowerCase().split(/\W+/)) if (toks.has(t)) s += 0.8;
      return { n: o, s };
    }).filter((x) => x.s > 0.5).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.n);
  }
  function linksOf(n) { return adj[n.id].map((e) => ({ n: e.a === n ? e.b : e.a, e })).filter((x) => x.n.kind !== 'me' && !x.n.removed && x.n.born <= T).sort((a, b) => b.e.w - a.e.w); }
  function connections(n) {
    const g = { Notes: [], Chats: [], Code: [], PDFs: [], People: [], Projects: [], Ideas: [] };
    for (const { n: o } of linksOf(n)) {
      if (o.kind === 'chat') g.Chats.push(o);
      else if (o.kind === 'repository' || (o.kind === 'file' && /\.(js|ts|py|rs|go|java|tsx|jsx|json|sh)$/i.test(o.title))) g.Code.push(o);
      else if (o.kind === 'document' || (o.kind === 'asset' && /\.pdf/i.test(o.label))) g.PDFs.push(o);
      else if (o.kind === 'person') g.People.push(o);
      else if (o.kind === 'project' || o.kind === 'goal') g.Projects.push(o);
      else if (o.kind === 'idea') g.Ideas.push(o);
      else if (o.kind !== 'domain' && !o.isCluster) g.Notes.push(o);
    }
    return g;
  }
  function summary(n) {
    if (n.note) return n.note;
    const top = linksOf(n).filter((x) => !x.e.hier).slice(0, 2).map((x) => `[[${x.n.title}]]`).join(' and ');
        switch (n.kind) {
      case 'domain': return `**${n.label}** is one of your ${DOMAINS.filter((d) => !d.node.removed).length} domains, with ${countIn(n) === 1 ? 'nothing in it yet. Drop dots or files on it' : countIn(n) - 1 + ' dots'}.`;
      default: return `${KIND[n.kind].l} in **${where(n)}**.${top ? ` Linked to ${top}.` : ''}${n.words ? ` ${n.words.toLocaleString()} words.` : ''} Added ${rel(NOW, n.born)}.`;
    }
  }
  function spark(n, w = 300, h = 40) {
    const pts = []; for (let i = 0; i < 30; i++) pts.push(act(n, T - (29 - i) * 7));
    const mx = Math.max(0.05, ...pts), c = colorOf(n), id = 'sg' + n.id;
    const d = pts.map((v, i) => (i ? 'L' : 'M') + ((i / 29) * w).toFixed(1) + ' ' + (h - 3 - (v / mx) * (h - 8)).toFixed(1)).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs><path d="${d} L ${w} ${h} L 0 ${h} Z" fill="url(#${id})" stroke="none"/><path d="${d}" fill="none" stroke="${c}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const openTasks = (n) => adj[n.id].map((e) => (e.a === n ? e.b : e.a)).filter((o) => o.kind === 'task' && o.label.charAt(0) === '☐');

  /* ───────────────────────── editing the graph ─────────────────────────
   * Every change goes through commit(): it can be undone, and it is saved. */
  let lastFrame = 0, clock = 1, lastClock = 1;
  const fx = [], springs = new Set(), undoS = [], redoS = [];
  const FREE = { id: 'files', name: 'Files', color: '#FDE68A' };
  let batching = null;
  function commit(label, undoFn, redoFn) {
    if (batching) { batching.push([undoFn, redoFn]); return; }
    undoS.push({ label, undoFn, redoFn }); if (undoS.length > 200) undoS.shift();
    redoS.length = 0; changed();
  }
  function batch(label, fn) {
    if (batching) { fn(); return; }
    batching = []; let steps;
    try { fn(); } finally { steps = batching; batching = null; }
    if (steps.length) commit(label, () => steps.slice().reverse().forEach((s) => s[0]()), () => steps.forEach((s) => s[1]()));
  }
  function changed() { recalcBounds(); countDays(); computeBins(); updateStats(); renderLens(); renderCrumbs(); emit('edited', snapshot()); }
  function undo() { const h = undoS.pop(); if (!h) return; h.undoFn(); redoS.push(h); changed(); emit('undone', h.label); }
  function redo() { const h = redoS.pop(); if (!h) return; h.redoFn(); undoS.push(h); changed(); emit('redone', h.label); }

  /* springs: linked dots get tugged, new dots fly out of the file they came from */
  function tug(n, dx, dy) { n.ox = clamp((n.ox || 0) + dx, -90, 90); n.oy = clamp((n.oy || 0) + dy, -90, 90); springs.add(n); }
  function stepSprings(dt) {
    const f = Math.min(2, dt / 16.7);
    for (const n of springs) {
      if (n.bornAt && clock < n.bornAt) continue;
      n.vx = ((n.vx || 0) - (n.ox || 0) * 0.055 * f) * Math.pow(0.84, f); n.vy = ((n.vy || 0) - (n.oy || 0) * 0.055 * f) * Math.pow(0.84, f);
      n.ox += n.vx * f; n.oy += n.vy * f;
      if (Math.abs(n.ox) + Math.abs(n.oy) + Math.abs(n.vx) + Math.abs(n.vy) < 0.05) { n.ox = n.oy = n.vx = n.vy = 0; springs.delete(n); }
    }
  }
  function drawEditing(time) {
    const ring = (n, text) => {
      ctx.strokeStyle = L.go; ctx.lineWidth = 1.8; ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 9 + Math.sin(time * 0.008) * 2, 0, TAU); ctx.stroke();
      ctx.font = `600 11.5px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      const w = ctx.measureText(text).width + 18, y = n.sy - n.sr - 16;
      ctx.fillStyle = 'rgba(10,14,22,0.92)'; ctx.beginPath(); ctx.roundRect(n.sx - w / 2, y - 18, w, 22, 11); ctx.fill();
      ctx.fillStyle = '#BBF7D0'; ctx.fillText(text, n.sx, y);
    };
    if (drag && drag.mode === 'node') {
      const t = dropTarget();
      if (drag.over && !t && drag.node.kind !== 'domain') {           // hold progress
        const q = clamp((performance.now() - drag.since) / HOLD, 0, 1);
        ctx.strokeStyle = 'rgba(134,239,172,0.75)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(drag.over.sx, drag.over.sy, drag.over.sr + 9, -Math.PI / 2, -Math.PI / 2 + q * TAU); ctx.stroke();
      }
      if (t) ring(t, t.kind === 'domain' ? `Release to file in ${t.label}` : t.kind === 'me' ? 'This is you' : 'Release to link');
    }
    if (beam) {
      const f = beam.from, x = beam.to ? beam.to.sx : beam.x, y = beam.to ? beam.to.sy : beam.y;
      const g = ctx.createLinearGradient(f.sx, f.sy, x, y); g.addColorStop(0, colorOf(f)); g.addColorStop(1, L.go);
      ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.setLineDash([7, 6]); ctx.lineDashOffset = -time * 0.04;
      ctx.beginPath(); ctx.moveTo(f.sx, f.sy); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
      if (beam.to) ring(beam.to, 'Release to link');
      else { ctx.fillStyle = L.go; ctx.beginPath(); ctx.arc(x, y, 4, 0, TAU); ctx.fill(); ctx.font = `500 11px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText('release for a new dot', x + 10, y + 4); }
    }
    if (marquee) {
      const x = Math.min(marquee.x0, marquee.x1), y = Math.min(marquee.y0, marquee.y1), w = Math.abs(marquee.x1 - marquee.x0), h = Math.abs(marquee.y1 - marquee.y0);
      ctx.fillStyle = 'rgba(124,156,255,0.10)'; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(124,156,255,0.9)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
    }
  }

  /* stable keys, so edits find their dot again after a reload */
  const keys = new Map(), patches = EDITS.patch || {};
  function setKey(n, key) { let k = key, i = 2; while (keys.has(k)) k = `${key}#${i++}`; n.key = k; keys.set(k, n); n.k0 = n.kind; }
  for (const n of nodes) setKey(n, n.kind === 'me' ? 'me' : n.kind === 'domain' ? 'd|' + n.label : n.isCluster ? `c|${n.domain.name}|${n.label}` : n.parent ? `${n.parent.key}>${n.label}` : n.path ? 'p|' + n.path : `n|${n.domain.name}|${n.title}`);

  function groupOf(n) {
    if (n.kind === 'domain') return nodes.filter((m) => m.domain === n.domain);
    if (n.isCluster) return nodes.filter((m) => m === n || m.cluster === n);
    const under = (m) => { for (let p = m, i = 0; p && i < 8; p = p.parent, i++) if (p === n) return true; return false; };
    return nodes.filter(under);
  }
  function shift(n, x, y) { const dx = x - n.x, dy = y - n.y; if (dx || dy) for (const m of groupOf(n)) { m.x += dx; m.y += dy; } }
  function commitMove(d) {
    const end = new Map([...d.start.keys()].map((n) => [n, [n.x, n.y]])), list = d.list;
    const set = (m) => { for (const [n, [x, y]] of m) { n.ox = (n.ox || 0) + n.x - x; n.oy = (n.oy || 0) + n.y - y; n.x = x; n.y = y; springs.add(n); } };
    list.forEach((n) => { n.moved = true; });
    commit(`Move ${list.length > 1 ? list.length + ' dots' : '“' + list[0].label + '”'}`, () => set(d.start), () => set(end));
  }
  function moveTo(n, x, y) { const x0 = n.x, y0 = n.y; shift(n, x, y); n.moved = true; commit(`Move “${n.label}”`, () => shift(n, x0, y0), () => shift(n, x, y)); }

  function detach(e) { for (const l of [edges, adj[e.a.id], adj[e.b.id]]) { const i = l.indexOf(e); if (i >= 0) l.splice(i, 1); } e.a.deg--; e.b.deg--; edgeKey.delete(Math.min(e.a.id, e.b.id) + ':' + Math.max(e.a.id, e.b.id)); }
  function attach(e) { edges.push(e); adj[e.a.id].push(e); adj[e.b.id].push(e); e.a.deg++; e.b.deg++; edgeKey.add(Math.min(e.a.id, e.b.id) + ':' + Math.max(e.a.id, e.b.id)); }
  const cut = [];
  function addLink(a, b, type = 'Related') {
    const e = addEdge(a, b, type, 0.9, false);
    if (!e) return null;
    e.user = true; e.born = 0; ripples.push({ n: a, start: null }, { n: b, start: null });
    commit(`Link “${a.label}” to “${b.label}”`, () => detach(e), () => attach(e));
    return e;
  }
  function removeLink(e) {
    const un = () => { attach(e); if (!e.user) cut.splice(cut.indexOf(e), 1); }, re = () => { detach(e); if (!e.user) cut.push(e); };
    re(); commit('Remove link', un, re);
  }

  function addDomain({ name, color, x, y, key, born }) {
    if (x == null) [x, y] = domainSpot();
    const dm = { id: 'u' + Math.random().toString(36).slice(2, 9), name, color, kind: 'note', clusters: [], user: true };
    const n = addNode({ kind: 'domain', title: name, label: name, x, y, r: 28, born: born != null ? born : NOW, imp: 1, amp: 0.55, peak: NOW, conf: 1, domain: dm, user: true, vip: true, named: true, bornAt: lastClock || null });
    dm.node = n; setKey(n, key || 'd|u|' + dm.id); DOMAINS.push(dm);
    const e = addEdge(me, n, 'Related', 1, true); if (e) e.born = 0;
    ripples.push({ n, start: null });
    commit(`Add domain “${name}”`, () => hide(n), () => show(n));
    return n;
  }
  function addEntity({ title, kind = 'note', x, y, domain, parent, note, upload, imp = 0.5, key, born, from, delay = 0, done, later, due }) {
    const dm = domain ? domain.domain || domain : parent ? parent.domain : FREE;
    if (x == null) [x, y] = slotFor(dm.node && !dm.node.removed ? dm.node : null, parent && parent.kind !== 'domain' ? parent : null);
    let t = title, i = 2; while (byTitle.has(t)) t = `${title} (${i++})`;
    const n = addNode({ kind, title: t, label: title, x, y, r: 2.6 + imp * 5.6, born: born != null ? born : NOW, imp, amp: 0.6, peak: NOW, conf: 1, domain: dm, cluster: parent && parent.isCluster ? parent : null, parent: parent && !parent.isCluster && parent.kind !== 'domain' ? parent : null, named: true, user: true, vip: true, note, upload, bornAt: lastClock ? lastClock + delay : null });
    if (done) n.done = true; if (later) n.later = true; if (due) n.due = due;
    n.underKey = parent ? parent.key : null;
    setKey(n, key || 'u|' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    const e = addEdge(parent || dm.node || me, n, 'Part of', 0.75, true); if (e) e.born = 0;
    entities.push(n); labelOrder.unshift(n);
    if (from) { n.ox = from.x - x; n.oy = from.y - y; springs.add(n); }
    commit(`Add “${title}”`, () => hide(n), () => show(n));
    return n;
  }
  function hide(n) { const g = groupOf(n).filter((m) => !m.removed); g.forEach((m) => { m.removed = true; m.hidBy = n; multi.delete(m); if (selected === m) deselect(); }); return g; }
  function show(n) { for (const m of nodes) if (m.hidBy === n) { m.removed = false; m.hidBy = null; } n.removed = false; }
  function deleteNodes(list) {
    list = list.filter((n) => n.kind !== 'me' && !n.removed);
    if (!list.length) return;
    const label = list.length > 1 ? `Delete ${list.length} dots` : `Delete “${list[0].label}”`;
    list.forEach((n) => { if (n.vis) bursts.push({ x: n.sx, y: n.sy, c: colorOf(n), r: 0, t0: null }); });
    const doIt = () => list.forEach(hide), un = () => list.forEach(show);
    doIt(); commit(label, un, doIt);
    if (multi.size || list.length > 1) { multi.clear(); emit('multi', []); }
    emit('deleted', { list, label });
  }
  function rename(n, title) { if (byTitle.get(n.title) === n) byTitle.delete(n.title); let t = title, i = 2; while (byTitle.has(t)) t = `${title} (${i++})`; n.title = t; n.label = title; byTitle.set(t, n); if (n.kind === 'domain') n.domain.name = title; }
  function editNode(n, c) {
    const before = { label: n.label, kind: n.kind, note: n.note };
    const set = (v) => { if (v.label !== n.label) { rename(n, v.label); n.renamed = true; } n.kind = v.kind; n.note = v.note; };
    const after = { label: c.label != null && c.label.trim() ? c.label.trim() : before.label, kind: c.kind || before.kind, note: c.note !== undefined ? c.note : before.note };
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    set(after); ripples.push({ n, start: null });
    commit(`Edit “${after.label}”`, () => set(before), () => set(after));
  }
  function recolor(n, color) { const old = n.domain.color; const set = (c) => { n.domain.color = c; n.recolored = true; }; set(color); commit(`Recolour “${n.label}”`, () => set(old), () => set(color)); }

  /* file dots under another domain */
  function rehomeOne(n, dn) {
    const g = groupOf(n), old = { domain: n.domain, cluster: n.cluster, parent: n.parent, underKey: n.underKey, homeKey: n.homeKey };
    const up = adj[n.id].filter((e) => e.hier && e.b === n);
    let fresh = null;
    const go = () => {
      up.forEach(detach); if (fresh) attach(fresh); else { fresh = addEdge(dn, n, 'Part of', 0.75, true); if (fresh) fresh.born = 0; }
      g.forEach((m) => { m.domain = dn.domain; m.cluster = null; }); n.parent = null; n.underKey = null; n.homeKey = dn.key;
    };
    const back = () => { if (fresh) detach(fresh); up.forEach(attach); g.forEach((m) => { m.domain = old.domain; m.cluster = old.cluster; }); n.parent = old.parent; n.underKey = old.underKey; n.homeKey = old.homeKey; };
    go(); commit('File', back, go);
  }
  function rehome(list, dn, start) {
    list = list.filter((n) => n.kind !== 'domain' && !n.isCluster);
    if (!list.length) return;
    batch(`File ${list.length > 1 ? list.length + ' dots' : '“' + list[0].label + '”'} in ${dn.label}`, () => {
      list.forEach((n, i) => {
        if (start) { const [x0, y0] = start.get(n) || [n.x, n.y]; const dx = n.x, dy = n.y; shift(n, x0, y0); n.ox = dx - x0; n.oy = dy - y0; }
        rehomeOne(n, dn);
        const taken = edges.filter((e) => e.hier && e.a === dn).length, a = taken * 2.39996, r = 130 + 14 * Math.sqrt(taken) + groupOf(n).reduce((m, o) => Math.max(m, Math.hypot(o.x - n.x, o.y - n.y)), 0);
        const g0 = new Set(groupOf(n)), fx0 = n.x + (n.ox || 0), fy0 = n.y + (n.oy || 0);
        { const [x, y] = g0.size > 1 ? [dn.x + Math.cos(a + i) * r, dn.y + Math.sin(a + i) * r] : slotFor(dn); moveTo(n, x, y); }
        n.ox = fx0 - n.x; n.oy = fy0 - n.y; springs.add(n);
      });
    });
    emit('rehomed', { list, domain: dn });
  }

  /* save + restore */
  const msOf = (d) => DAY0 + d * 864e5;
  function snapshot() {
    const out = { v: 1, domains: [], nodes: [], links: [], cut: cut.map((e) => [e.a.key, e.b.key]), patch: { ...patches } };
    const r1 = (v) => Math.round(v * 10) / 10;
    for (const n of nodes) {
      if (n === me || !n.key) continue;
      if (n.user) {
        if (n.removed) continue;
        const b = { key: n.key, title: n.label, x: r1(n.x), y: r1(n.y), born: msOf(n.born) };
        if (n.kind === 'domain') out.domains.push({ ...b, color: n.domain.color, note: n.note });
        else out.nodes.push({ ...b, kind: n.kind, imp: n.imp, note: n.note, upload: n.upload, done: n.done ? 1 : undefined, later: n.later ? 1 : undefined, due: n.due || undefined, domain: n.domain.node ? n.domain.node.key : null, parent: n.underKey });
        continue;
      }
      const c = {};
      if (n.moved) { c.x = r1(n.x); c.y = r1(n.y); }
      if (n.renamed) c.title = n.label;
      if (n.kind !== n.k0) c.kind = n.kind;
      if (n.note !== undefined) c.note = n.note;
      if (n.recolored) c.color = n.domain.color;
      if (n.homeKey) c.home = n.homeKey;
      if (n.removed) c.removed = 1;
      if (Object.keys(c).length) out.patch[n.key] = c; else delete out.patch[n.key];
    }
    for (const e of edges) if (e.user && !e.a.removed && !e.b.removed) out.links.push([e.a.key, e.b.key, e.type]);
    return out;
  }
  function applyPatch(n) {
    const c = patches[n.key]; if (!c) return;
    const was = batching; batching = [];
    if (c.home && keys.has(c.home)) rehomeOne(n, keys.get(c.home));
    if (c.x != null) { shift(n, c.x, c.y); n.moved = true; }
    if (c.title) { rename(n, c.title); n.renamed = true; }
    if (c.kind && KIND[c.kind]) n.kind = c.kind;
    if (c.note !== undefined) n.note = c.note;
    if (c.color) { n.domain.color = c.color; n.recolored = true; }
    if (c.removed) n.removed = true;
    batching = was;
  }
  let UNPLACED = false;                                  // dots that arrived while the app was closed have no place yet
  /* something another assistant added: show it arriving, as one undo step */
  function receive(ops) {
    const got = [], label = [];
    batch('Added by an assistant', () => {
      for (const op of ops) {
        for (const d of op.domains) if (!keys.has(d.key)) { const n = addDomain({ name: d.title, color: d.color, key: d.key, born: NOW }); n.note = d.note; got.push(n); label.push(d.title); }
        op.nodes.forEach((x, i) => { if (keys.has(x.key)) return; const p = x.parent ? keys.get(x.parent) : null, n = addEntity({ title: x.title, kind: KIND[x.kind] ? x.kind : 'note', imp: x.imp, note: x.note, key: x.key, born: NOW, parent: p && !p.removed ? p : null, domain: x.domain && keys.get(x.domain) ? keys.get(x.domain) : undefined, from: p || me, delay: i * 130 }); got.push(n); label.push(x.title); });
        for (const [a, b, t] of op.links) { const x = keys.get(a), y = keys.get(b); if (x && y) addLink(x, y, t); }
        for (const e of op.edits) { const n = keys.get(e.key); if (n) { editNode(n, { label: e.title, note: e.note }); got.push(n); label.push(n.label); } }
      }
    });
    if (got.length) { thinking = null; gravity([...new Set(got.flatMap((n) => [n, n.domain && n.domain.node].filter(Boolean)))]); }
    emit('edited', snapshot());
    return label;
  }
  function applyEdits(ed) {
    if (!ed || !ed.v) return;
    batching = [];                                    // restoring is not undoable
    try {
      for (const d of ed.domains || []) { if (d.x == null) UNPLACED = true; addDomain({ name: d.title, color: d.color, x: d.x, y: d.y, key: d.key, born: dayOf(d.born) }).note = d.note; }
      const level = (n) => (n.kind === 'domain' ? 0 : n.isCluster ? 1 : n.parent ? 3 : 2);
      nodes.filter((n) => patches[n.key] && !n.user).sort((a, b) => level(a) - level(b)).forEach(applyPatch);
      for (const n of ed.nodes || []) if (n.x == null) UNPLACED = true;
      for (const n of (ed.nodes || []).slice().sort((a, b) => (a.x == null) - (b.x == null))) addEntity({ title: n.title, kind: KIND[n.kind] ? n.kind : 'note', x: n.x, y: n.y, imp: n.imp, note: n.note, upload: n.upload, key: n.key, born: dayOf(n.born), parent: n.parent ? keys.get(n.parent) : null, domain: n.domain ? keys.get(n.domain) : FREE, done: !!n.done, later: !!n.later, due: n.due });
      for (const [a, b, type] of ed.links || []) { const x = keys.get(a), y = keys.get(b); if (x && y) { const e = addEdge(x, y, type, 0.9, false); if (e) { e.user = true; e.born = 0; } } }
      for (const [a, b] of ed.cut || []) { const x = keys.get(a), y = keys.get(b), e = x && y && adj[x.id].find((z) => z.a === y || z.b === y); if (e) { detach(e); cut.push(e); } }
    } finally { batching = null; ripples.length = 0; springs.clear(); }
    recalcBounds(); renderLens();
  }

  /* ───────────────────────── keyboard ───────────────────────── */
  window.addEventListener('keydown', (e) => {
    if (!entered) return;
    const inField = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); cmdIn.focus(); cmdIn.select(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); emit('nav', 'toggle-workspace'); return; }
    if (inField) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'u') { e.preventDefault(); emit('tool', 'upload'); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Backspace' || e.key === 'Delete') { const l = multi.size ? [...multi] : selected ? [selected] : []; if (l.length) { e.preventDefault(); deleteNodes(l); } return; }
    if ({ v: 1, m: 1, d: 1, c: 1, u: 1 }[e.key]) { emit('tool', { v: 'select', m: 'memory', d: 'domain', c: 'connect', u: 'upload' }[e.key]); return; }
    if (e.key === 'Escape') { if (tool !== 'select') emit('tool', 'select'); else if (multi.size) { multi.clear(); emit('multi', []); } else if (thinking) thinking = null; else if (selected) deselect(); emit('escape'); return; }
    if (e.key === '/') { e.preventDefault(); cmdIn.focus(); }
    else if (e.key === 'f') fit();
    else if (e.key === 'n') setT(NOW);
    else if (e.key === 'Enter' && selected) { e.preventDefault(); dive(selected); }
    else if (e.key === 'a' || e.key === 'Enter') { e.preventDefault(); emit('nav', 'focus-chat'); }
    else if (e.key === '+' || e.key === '=') zoomAt(W / 2, H / 2, 1.5);
    else if (e.key === '-') zoomAt(W / 2, H / 2, 1 / 1.5);
    else if (e.key === 'ArrowLeft') setT(clamp(T - (W1 - W0) / (e.shiftKey ? 10 : 50), W0, W1));
    else if (e.key === 'ArrowRight') setT(clamp(T + (W1 - W0) / (e.shiftKey ? 10 : 50), W0, W1));
  });

  /* ───────────────────────── intro + loop ───────────────────────── */
  try { applyEdits(EDITS); } catch (err) { console.error('Could not restore your edits', err); }
  if (FRESH) tidy(true);
  countDays();
  recalcBounds();
  let stirred = 0; const stir = () => { stirred = performance.now(); };
  for (const k of ['pointermove', 'pointerdown', 'wheel']) cvs.addEventListener(k, stir, { passive: true }); addEventListener('keydown', stir, { passive: true });
  function frame(time) {
    requestAnimationFrame(frame);
    const since = time - (lastFrame || 0), covered = document.hidden || (window.NeuroLaunch && NeuroLaunch.playing) || document.body.classList.contains('tasks-folders');
    if (covered) { lastFrame = time; return; }
    const lively = drag || playing || fx.length || busyLook() || time - stirred < 900 || Math.abs(tgt.s / cam.s - 1) > 0.002 || Math.hypot(tgt.x - cam.x, tgt.y - cam.y) * cam.s > 0.6;
    if (!lively && since < (document.hasFocus() ? (time - stirred < 4000 ? 31 : 62) : 120)) return;        // at rest the dots only drift, so fewer pictures a second look the same
    const dt = Math.min(64, time - (lastFrame || time));
    lastFrame = time; clock += dt; lastClock = clock;
    if (playing) { setT(Math.min(NOW, T + (dt / 6000) * TMAX)); if (T >= NOW) playing = false; }
    const k = 1 - Math.pow(1 - 0.14, dt / 16.7);
    cam.x += (tgt.x - cam.x) * k; cam.y += (tgt.y - cam.y) * k; cam.s *= Math.pow(tgt.s / cam.s, k);
    stepSprings(dt);
    draw(clock);
    if (T !== lastT || tlDirty) { drawTimeline(); lastT = T; tlDirty = false; }
    const far = big() || tgt.s > 1.2; if (far !== frame.far) { frame.far = far; document.body.classList.toggle('show-mini', far); if (far) requestAnimationFrame(sizeMini); }
    if (far) drawMini();
  }
  const busyLook = () => thinking || springs.size || ripples.length || bursts.length;
  /* every dot arrives in turn: domains first, then what belongs to them */
  function arrive() {
    let i = 0; const t0 = clock + 120;
    for (const d of DOMAINS) { const n = d.node; if (n.removed) continue; n.bornAt = t0 + i * 130; ripples.push({ n, start: n.bornAt }); let k = 0; for (const m of nodes) if (m.domain === d && m !== n && !m.removed && k < 400) { m.bornAt = n.bornAt + 260 + k * (big() ? 4 : 55); if (!big()) { m.ox = n.x - m.x; m.oy = n.y - m.y; springs.add(m); } k++; } i++; }
    for (const n of entities) if (n.domain === FREE && !n.removed) { n.bornAt = t0 + 300 + i++ * 70; }
  }
  /* where every dot is on the screen, for the last shot of the intro */
  function mapPoints() {
    resize(); fit(); Object.assign(cam, tgt); countDomains(0); countAt = -1e9;
    const r = stage.getBoundingClientRect(), out = [[r.left + (me.x - cam.x) * cam.s + W / 2, r.top + (me.y - cam.y) * cam.s + H / 2, clamp(150 * cam.s, 30, 300), '#A78BFA', 3]];
    for (const n of nodes) if (n !== me && !n.removed && !n.child) out.push([r.left + (n.x - cam.x) * cam.s + W / 2, r.top + (n.y - cam.y) * cam.s + H / 2, n.kind === 'domain' ? clamp(orbR(n.domain) * cam.s, 15, 220) : 5, n.domain && n.domain.color ? n.domain.color : '#C9CED9', n.kind === 'domain' ? 5 : 1]);
    return out;
  }

  /* ───────────────────────── public API for the workspace ───────────────────────── */
  const api = {
    GITHUB: GH, MODE, CONFIG, SERVER, VAULT_INFO: VAULT ? { name: VAULT.name, notes: VAULT.notes.length, attachments: VAULT.attachments } : null,
    KIND, TYPE_COLOR, FREE, nodes, edges, adj, entities, byTitle, me, NOW, DAY0, settings,
    get T() { return T; }, get selected() { return selected; }, get thinking() { return thinking; },
    on, emit, act, colorOf, where, pathOf, rel, fmtDay, recall, search, select, deselect, flyTo, fit, setT, setRange, toast,
    think, thinkDone: () => { if (thinking) thinking.done = true; }, clearThink: () => { thinking = null; },
    focusOn: (list) => gravity(list), frameUp: (list) => gravity(list, 0.4, 0.6),
    highlight: (list) => { highlight = list ? new Set(list.map((n) => n.id)) : null; },
    removeNode, restoreNode, renameNode, mergeNodes, similar, connections, linksOf, summary, spark, openTasks,
    get stalk() { return stalk; }, setStalk: (v) => { stalk = !!v; localStorage.setItem('neuro.stalk', stalk ? '1' : '0'); emit('stalk', stalk); },
    TASKS, ripple: (n) => ripples.push({ n, start: null }),
    burst: (x, y, c = '#7C9CFF') => bursts.push({ x, y, c, r: Math.random() * TAU, t0: null }), fx: (f) => fx.push(f),
    DOMAINS, toWorld, project, addDomain, addEntity, addLink, removeLink, moveTo, rehome, editNode, recolor, deleteNodes, groupOf, commit, undo, redo, batch,
    history: () => ({ undo: undoS.length, redo: redoS.length, label: undoS.length ? undoS[undoS.length - 1].label : '' }),
    setTool: (t) => { tool = t; cvs.dataset.tool = t; }, get tool() { return tool; }, get clock() { return lastClock; }, get scale() { return cam.s; },
    clearMulti: () => multi.clear(), get stageRect() { return stage.getBoundingClientRect(); }, slotFor, domainSpot, receive, tidy, toggleLens, lensOff, fillOf, SIGNAL, reload: load,
    setInsetRight: (px) => { insetRight = px; },
    setSetting: (k, v) => { settings[k] = v; localStorage.setItem('neuro.settings', JSON.stringify(settings)); },
  };
  window.Neuron = api;

  /* ───────────────────────── boot ───────────────────────── */
  new ResizeObserver(() => resize()).observe(stage);
  if (Look) Look.on(() => { LT = Look.light; L = LOOKS[LT ? 'light' : 'dark']; SIGNAL = L.signal; orbCache.clear(); buildBg(); drawTimeline(); drawMini(); });
  window.addEventListener('resize', resize);
  resize();
  renderCrumbs(); renderLegend(); computeBins();
  setT(NOW); fit(); Object.assign(cam, tgt);
  if (window.NeuronWorkspace) window.NeuronWorkspace.init(api);
  if (window.NeuroTasks) window.NeuroTasks.init(api);
  if (NI) { NI.ready(mapPoints); await NI.entered; }
  entered = true;
  document.body.classList.remove('intro'); document.body.classList.add('entering'); setTimeout(() => document.body.classList.remove('entering'), 2600);
  resize(); fit(); Object.assign(cam, tgt);
  arrive();
  requestAnimationFrame(frame);
  emit('ready');
  if (FRESH || UNPLACED) emit('edited', snapshot());
})();
