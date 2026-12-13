/* Commands you type in the chat: /make, /domain, /connect and friends. They can follow each other in one line:
 *   /domain Space /make Saturn, Jupiter /connect Saturn to Jupiter
 * Every command is one undo step. Only /make asks the AI, and only when you describe something instead of naming it.
 */
(() => {
  'use strict';
  const LIST = [
    ['make', 'anything', '/make ', 'Say what you want, like “a plan for my bakery”. The AI works it out, then makes the domains and dots. Names with commas are made as they are'],
    ['domain', 'a domain', '/domain ', 'Make a domain'],
    ['connect', 'A to B', '/connect ', 'Connect a dot or domain to another one'],
    ['delete', 'a dot', '/delete ', `Delete a dot or domain. ${MOD}Z brings it back`],
    ['rename', 'A to B', '/rename ', 'Give a dot or domain a new name'],
    ['find', 'words', '/find ', 'Show a dot on the map'],
    ['tidy', '', '/tidy', 'Put everything back in order'],
    ['image', 'what to paint', '/image ', 'Make a picture'],
    ['play', 'a song', '/play ', 'Play a song'],
    ['remember', 'a fact', '/remember ', 'Keep a fact about you for every answer'],
  ];
  const ALIAS = { dot: 'make', dots: 'make', add: 'make', new: 'make', domains: 'domain', link: 'connect', join: 'connect', remove: 'delete', clean: 'tidy', help: 'help' };
  const NAMES = LIST.map((x) => x[0]).concat(Object.keys(ALIAS));
  const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function near(a, b) {                                             // how alike two names are, 0 to 1
    if (a === b) return 1; const m = a.length, n = b.length; if (!m || !n) return 0;
    let p = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) { const q = [i]; for (let j = 1; j <= n; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
    return 1 - p[n] / Math.max(m, n);
  }
  const strip = (s) => s.trim().replace(/^["“'‘]+|["”'’]+$/g, '').replace(/[.!]+$/, '').trim();

  function init(N, WS) {
    let last = null;                                                // the dot made most recently, for “/connect Gym” on its own
    const alive = (n) => n && !n.removed;
    const all = () => N.nodes.filter((n) => n.kind !== 'me' && !n.child && !n.removed);
    function score(n, q) {
      const t = norm(n.label); if (!t) return 0; if (t === q) return n.kind === 'domain' ? 1 : 0.99;
      if (q.length > 1 && t.startsWith(q)) return 0.9 - (t.length - q.length) * 0.001; if (q.length > 2 && (' ' + t).includes(' ' + q)) return 0.84;
      if (q.length > 3 && t.includes(q)) return 0.78; const w = q.split(' '); if (w.length > 1 && w.every((x) => t.includes(x))) return 0.8;
      const k = near(t, q); return k > 0.72 ? k * 0.85 : 0;
    }
    function match(text, only) {
      const raw = strip(text).replace(/^(?:the )?(dot|domain)\s+(?=\S)/i, (m, k) => { only = only || (k.toLowerCase() === 'domain' ? 'domain' : null); return ''; }).replace(/\s+(dot|domain)$/i, ''), q = norm(raw); if (!q) return null;
      if (/^(me|you|myself)$/.test(q)) return { n: N.me, s: 1 };
      let best = null; for (const n of all()) { if (only === 'domain' && n.kind !== 'domain') continue; const s = score(n, q); if (s > 0.6 && (!best || s > best.s)) best = { n, s }; }
      return best;
    }
    const closest = (text) => { const q = norm(strip(text)), l = all().map((n) => [near(norm(n.label), q), n]).sort((a, b) => b[0] - a[0]); return l.length && l[0][0] > 0.34 ? ` Did you mean [[${l[0][1].title}]]?` : ''; };
    const domainOf = (n) => (n.domain && n.domain.node && !n.domain.node.removed ? n.domain.node : null);
    const current = () => (alive(N.selected) && N.selected.kind !== 'me' ? N.selected : alive(last) ? last : null);

    function makeDomain(name) {
      const same = N.DOMAINS.find((d) => alive(d.node) && norm(d.name) === norm(name)); if (same) return { n: same.node, old: true };
      const used = new Set(N.DOMAINS.filter((d) => alive(d.node)).map((d) => d.color.toUpperCase())), COLORS = ['#38BDF8', '#A78BFA', '#34D399', '#FBBF24', '#F472B6', '#FB923C', '#A3E635', '#2DD4BF', '#FB7185', '#818CF8', '#E879F9', '#60A5FA'];
      return { n: N.addDomain({ name: name.replace(/^./, (c) => c.toUpperCase()).slice(0, 40), color: COLORS.find((c) => !used.has(c)) || COLORS[used.size % COLORS.length] }) };
    }
    const KIND_WORD = [[/^(?:task|to-?do)\s*:?\s+/i, 'task'], [/^idea\s*:\s*/i, 'idea'], [/^person\s*:\s*/i, 'person'], [/^project\s*:\s*/i, 'project'], [/^goal\s*:\s*/i, 'goal'], [/^event\s*:\s*/i, 'event']];
    function makeDots(text, dn, out) {
      let t = text.trim(), where = dn;
      const at = [...t.matchAll(/\s+(?:in|inside|into|under|to)\s+(?:the\s+)?/gi)].reverse();
      for (const m of at) { const d = match(t.slice(m.index + m[0].length), 'domain'); if (d && (d.s > 0.75 || /domain\s*$/i.test(t))) { where = d.n; t = t.slice(0, m.index); break; } }
      const parts = /["“]/.test(t) ? [t] : t.split(/\s*[,;\n]\s*/), made = [];
      for (let p of parts) {
        p = strip(p); if (!p) continue; let kind = 'note', note; for (const [re, k] of KIND_WORD) if (re.test(p)) { p = p.replace(re, ''); kind = k; break; }
        const c = p.match(/^(.{2,48}?):\s+(.+)$/s); if (c) { p = c[1]; note = c[2]; }
        const title = p.replace(/^./, (x) => x.toUpperCase()).slice(0, 90), have = all().find((n) => n.kind !== 'domain' && norm(n.label) === norm(title) && (!where || domainOf(n) === where));
        if (have) { out.push([true, `[[${have.title}]] is already there`]); made.push(have); continue; }
        made.push(N.addEntity({ title, kind, note, parent: where || undefined, from: where || N.me, delay: made.length * 110 }));
      }
      const fresh = made.filter((n) => n.born >= N.NOW && !out.some(([, s]) => s.includes(`[[${n.title}]]`)));
      if (fresh.length) out.push([true, `Made ${fresh.map((n) => `[[${n.title}]]`).join(', ')}${where ? ` in [[${where.title}]]` : ''}`]);
      return { made, where };
    }
    /* “A to B”: try every place it could be split, and keep the one where both names exist */
    function pair(text) {
      let best = null;
      for (const m of text.matchAll(/\s*(?:->|→|—|=>|,)\s*|\s+(?:to|with|and|&)\s+/gi)) {
        const a = text.slice(0, m.index), b = text.slice(m.index + m[0].length); if (!a.trim() || !b.trim()) continue;
        const x = match(a), y = match(b), s = (x ? x.s : 0) + (y ? y.s : 0) + (x && y ? 1 : 0); if (!best || s > best.s) best = { a, b, x: x && x.n, y: y && y.n, s };
      }
      return best;
    }
    function join(a, b, out) {
      if (a === b) { out.push([false, 'A dot can’t connect to itself']); return; }
      const t = (n) => (n.kind === 'me' ? '**You**' : `[[${n.title}]]`);
      if (N.adj[a.id].some((e) => e.a === b || e.b === b)) { out.push([true, `${t(a)} and ${t(b)} are already connected`]); return; }
      const dot = a.kind === 'domain' ? b : a, dom = a.kind === 'domain' ? a : b;
      if (dom.kind === 'domain' && dot.kind !== 'domain' && dot.kind !== 'me' && !domainOf(dot)) { N.rehome([dot], dom); out.push([true, `${t(dot)} now lives in ${t(dom)}`]); return; }
      if (N.addLink(a, b)) out.push([true, `Connected ${t(a)} to ${t(b)}`]);
    }
    function connect(text, fresh, out) {
      const whole = match(text), p = pair(text), from = fresh.length ? fresh : current() ? [current()] : [];
      if (whole && whole.s > 0.95 && from.length && !(p && p.x && p.y)) { for (const f of from) join(f, whole.n, out); return [whole.n, ...from]; }
      if (p && p.x && p.y) { join(p.x, p.y, out); return [p.x, p.y]; }
      if (p && (p.x || p.y) && !(whole && from.length)) { const bad = p.x ? p.b : p.a; out.push([false, `I can’t find “${strip(bad)}”.${closest(bad)}`]); return []; }
      const solo = text.replace(/^\s*(?:it\s+)?(?:to|with)\s+/i, ''), one = match(solo);
      if (!one) { out.push([false, `I can’t find “${strip(solo)}”.${closest(solo)}`]); return []; }
      if (!from.length) { out.push([false, `Connect [[${one.n.title}]] to what? Write **/connect ${one.n.label} to** and a name, or click a dot first`]); return []; }
      for (const f of from) join(f, one.n, out); return [one.n, ...from];
    }

    /* ── /make a plan for my bakery: first understand it, then make it ── */
    const PLANS = /\b(plan|project|app|website|site|business|shop|startup|trip|travel|holiday|course|lesson|roadmap|schedule|routine|study|learn|prepare|launch|event|party|wedding|campaign|everything|all|about|for|with|how|ideas?|steps?|list|topics?|syllabus|exam|book|game|system|team|budget)\b/i;
    function described(arg) {                                        // a description, not a name or a list of names
      const t = arg.trim(); if (!t || /^["“']/.test(t) || KIND_WORD.some(([re]) => re.test(t)) || /^.{2,48}?:\s+\S/.test(t)) return false;
      const parts = t.split(/\s*[,;\n]\s*/).filter(Boolean), short = (x) => x.split(/\s+/).length <= 4;
      if (parts.length > 1 && parts.every((x) => short(x.replace(/\s+in\s+.+$/i, '')))) return false;
      const m = t.match(/^(.+?)\s+(?:in|inside|into|under)\s+(?:the\s+)?(.+)$/i); if (m && short(m[1]) && (match(m[2], 'domain') || { s: 0 }).s > 0.75) return false;
      return t.split(/\s+/).length > 4 || (t.split(/\s+/).length > 1 && PLANS.test(t));
    }
    const KINDS = ['note', 'task', 'idea', 'person', 'project', 'goal', 'event', 'document'];
    function readPlan(text) {
      const a = text.indexOf('{'), b = text.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('no plan'); const j = JSON.parse(text.slice(a, b + 1));
      const clean = (v, n) => String(v == null ? '' : v).replace(/[\[\]{}|]/g, '').replace(/\s+/g, ' ').trim().slice(0, n); let left = 40;
      const domains = (Array.isArray(j.domains) ? j.domains : []).slice(0, 6).map((d) => ({ name: clean(d && d.name, 40), dots: (Array.isArray(d && d.dots) ? d.dots : []).map((x) => (typeof x === 'string' ? { title: x } : x || {})).map((x) => ({ title: clean(x.title, 70), kind: KINDS.includes(x.kind) ? x.kind : 'note', note: clean(x.note, 300) })).filter((x) => x.title && left-- > 0) })).filter((d) => d.dots.length || d.name);
      if (!domains.some((d) => d.dots.length || d.name)) throw new Error('empty plan');
      return { what: clean(j.understood, 240), domains, links: (Array.isArray(j.links) ? j.links : []).slice(0, 20).filter((l) => Array.isArray(l) && l.length > 1).map((l) => [clean(l[0], 70), clean(l[1], 70)]) };
    }
    async function plan(arg, tell) {
      const p = WS.provider && WS.provider(); if (!p || !WS.canReal(p)) return null;
      tell('Understanding what to make…');
      const have = N.DOMAINS.filter((d) => alive(d.node)).map((d) => `${d.name}: ${all().filter((n) => n.kind !== 'domain' && domainOf(n) === d.node).slice(0, 12).map((n) => n.label).join(', ') || 'empty'}`).join('\n').slice(0, 5000);
      const system = `You plan what to add to a mind map. A domain is a big topic. A dot is one thing inside a domain, with a short title. First understand what the person really wants and what they will need for it, then plan it.
Answer with JSON only: {"understood":"one sentence that says what they want","domains":[{"name":"...","dots":[{"title":"2 to 6 words","kind":"note|task|idea|person|project|goal|event|document","note":"one helpful sentence"}]}],"links":[["dot title","dot title"]]}
${N.TASKS ? 'This map is a to-do list. Use exactly one domain with an empty name "", and only dots of the kind "task": small steps that can each be finished, in the order to do them. Put a time in the title only if the person gave one.' : 'For a plan, a project or a whole subject use 2 to 4 domains, one for each big part, with 3 to 7 dots in each. When a domain below already fits, use its exact name instead of a new one, and do not repeat dots it already has. If the person only wants one thing, make only that one dot.'}
Be specific to the request. Never use vague titles such as "Research" or "Planning" alone. Link only dots that really depend on each other. Do not invent facts about the person.
${have && !N.TASKS ? `The map now:\n${have}` : ''}`;
      return readPlan(await WS.complete({ provider: p, system, user: `The request: ${arg}\n\nWrite every word of your answer, titles and notes too, in the language of the request${/^[\x00-\x7f]*$/.test(arg) && /\b(a|an|the|to|for|my|of|and|with|in|plan|about)\b/i.test(arg) ? ': English' : ''}.`, json: true, onWait: (s) => tell(s > 1 ? `Understanding what to make… the free AI answers in ${s}s` : 'Understanding what to make…') }));
    }
    function build(pl, out) {
      const made = [], touched = [], named = new Map();
      for (const d of pl.domains) {
        let dn = null; if (d.name && !N.TASKS) { const m = match(d.name, 'domain'), r = m && m.s > 0.95 ? { n: m.n, old: true } : makeDomain(d.name); dn = r.n; touched.push(dn); d.old = r.old; }
        const fresh = [];
        for (const x of d.dots) {
          const old = all().find((n) => n.kind !== 'domain' && norm(n.label) === norm(x.title) && (!dn || domainOf(n) === dn)); if (old) { named.set(norm(x.title), old); continue; }
          const n = N.addEntity({ title: x.title.replace(/^./, (c) => c.toUpperCase()), kind: N.TASKS ? 'task' : x.kind, note: x.note || undefined, parent: dn || undefined, from: dn || N.me, delay: made.length * 110, due: N.TASKS && window.NeuroTasks ? NeuroTasks.when(x.title) || undefined : undefined });
          named.set(norm(x.title), n); made.push(n); fresh.push(n);
        }
        const l = fresh.map((n) => `[[${n.title}]]`).join(', ');
        out.push([true, dn ? `${d.old ? 'Added to' : 'Made the domain'} [[${dn.title}]]${l ? `: ${l}` : ''}` : `Made ${l}`]);
      }
      let links = 0; for (const [a, b] of pl.links) { const x = named.get(norm(a)), y = named.get(norm(b)); if (x && y && x !== y && !N.adj[x.id].some((e) => e.a === y || e.b === y) && N.addLink(x, y)) links++; }
      if (links) out.push([true, `Connected ${links} pair${links > 1 ? 's' : ''} that belong together`]);
      if (made.length) last = made[made.length - 1]; touched.push(...made); return touched;
    }

    function parse(raw) {
      const t = raw.trim(); if (!t.startsWith('/')) return null;
      const re = new RegExp(`(?:^|\\s)/(${NAMES.join('|')})\\b[ \\t]*:?`, 'gi'), at = [...t.matchAll(re)]; if (!at.length || at[0].index !== 0) return null;
      return at.map((m, i) => ({ cmd: ALIAS[m[1].toLowerCase()] || m[1].toLowerCase(), arg: t.slice(m.index + m[0].length, at[i + 1] ? at[i + 1].index : t.length).trim() }));
    }
    /* plain words for the same things */
    function natural(raw) {
      const t = raw.trim().replace(/^(?:please |can you |could you |hey |ok |now )+/i, '').replace(/[.!?]+$/, ''); if (t.length > 200 || /\n/.test(t)) return null; let m;
      if ((m = t.match(/^(?:make|create|add|new)\s+(?:me\s+)?(?:a |an |the )?(?:new )?dots?\s+(?:called |named |for |about )?(.+)$/i))) return [{ cmd: 'make', arg: m[1] }];
      if ((m = t.match(/^(?:make|create|add|new)\s+(?:me\s+)?(?:a |the )?(?:new )?domains?\s+(?:called |named |for )?(.+)$/i))) return [{ cmd: 'domain', arg: m[1] }];
      if ((m = t.match(/^(?:connect|link)\s+(.+)$/i))) { const p = pair(m[1]); if (p && p.x && p.y) return [{ cmd: 'connect', arg: m[1] }]; }
      return null;
    }

    const focus = (list) => { const show = [...new Set(list)].filter(alive); if (show.length) { N.clearThink(); setTimeout(() => { N.focusOn(show.concat(show.map(domainOf).filter(Boolean))); show.forEach((n) => N.ripple(n)); }, 60); } };
    /* returns { lines: [[ok, text]], actions } */
    async function run(steps, tell) {
      const out = [], touched = []; let fresh = [], dn = null, extra = '';
      if (tell && steps.length === 1 && steps[0].cmd === 'make' && described(steps[0].arg)) {
        let pl = null, why = ''; try { pl = await plan(steps[0].arg, tell); } catch (e) { why = /no plan|empty plan|JSON/i.test(e.message) ? 'the AI gave no clear plan' : e.message; }
        if (pl) {
          const n = pl.domains.reduce((s, d) => s + d.dots.length, 0); tell(`${pl.what || 'Understood.'} Making ${n} ${N.TASKS ? 'task' : 'dot'}${n === 1 ? '' : 's'}…`); await new Promise((ok) => setTimeout(ok, 1100));      // first what it understood, then the dots
          N.batch(`/make ${steps[0].arg}`.slice(0, 60), () => touched.push(...build(pl, out)));
          focus(touched); return { lines: pl.what ? [[true, `Understood: ${pl.what}`], ...out] : out, text: `${MOD}Z on the map takes all of it back.` };
        }
        extra = why ? `I made it as one dot, because ${why}. Try again, or choose another model in **AI Models**.` : 'I made it as one dot. Connect an AI in **AI Models** and /make can plan the whole thing for you.';
      }
      const local = steps.filter((s) => ['make', 'domain', 'connect', 'rename'].includes(s.cmd)), names = (a) => a.split(/\s*[,;\n]\s*/).map(strip).filter(Boolean);
      const need = { make: 'What should the dot be called? Try **/make Morning run**', domain: 'What should the domain be called? Try **/domain Health**', connect: 'Connect what? Try **/connect Morning run to Health**', delete: 'Delete what? Try **/delete Morning run**', find: 'Find what?', image: 'What should I paint?', play: 'Which song?', remember: 'Remember what?', rename: 'Try **/rename Old name to New name**' };
      const doIt = (s) => {
        if (s.cmd === 'domain') for (const x of names(s.arg)) { const r = makeDomain(x); dn = r.n; touched.push(dn); out.push([true, r.old ? `[[${dn.title}]] already exists` : `Made the domain [[${dn.title}]]`]); if (fresh.some((n) => !domainOf(n))) { const l = fresh.filter((n) => !domainOf(n)); N.rehome(l, dn); out.push([true, `Put ${l.map((n) => `[[${n.title}]]`).join(', ')} in it`]); } }
        if (s.cmd === 'make') { const r = makeDots(s.arg, dn, out); fresh = r.made; if (r.where) touched.push(r.where); touched.push(...r.made); if (r.made.length) last = r.made[r.made.length - 1]; }
        if (s.cmd === 'connect') touched.push(...connect(s.arg, fresh, out));
        if (s.cmd === 'rename') { const p = s.arg.match(/^(.+?)\s+(?:to|->|→)\s+(.+)$/i), x = p && match(p[1]); if (!x || x.n === N.me) out.push([false, p ? `I can’t find “${strip(p[1])}”.${closest(p[1])}` : need.rename]); else { const was = x.n.label; N.editNode(x.n, { label: strip(p[2]) }); out.push([true, `Renamed ${was} to [[${x.n.title}]]`]); touched.push(x.n); } }
      };
      const ready = steps.filter((s) => s.arg || !need[s.cmd]); for (const s of steps) if (!ready.includes(s)) out.push([false, need[s.cmd]]);
      const own = ready.filter((s) => local.includes(s)); if (own.length) N.batch(own.map((s) => `/${s.cmd} ${s.arg}`).join(' ').slice(0, 60), () => own.forEach(doIt));
      for (const s of ready) {
        if (s.cmd === 'delete') { const x = match(s.arg); if (!x || x.n === N.me || x.s < 0.75) out.push([false, `I can’t find “${strip(s.arg)}”.${closest(s.arg)}`]); else { const k = x.n.kind === 'domain' ? N.groupOf(x.n).filter(alive).length - 1 : 0; N.deleteNodes([x.n]); out.push([true, `Deleted **${x.n.label}**${k > 0 ? ` and the ${k} dot${k > 1 ? 's' : ''} in it` : ''}. Press ${MOD}Z on the map to bring it back`]); } }
        if (s.cmd === 'tidy') { N.tidy(); out.push([true, 'Everything is back in order']); }
        if (s.cmd === 'find') { const x = match(s.arg); if (!x) out.push([false, `I can’t find “${strip(s.arg)}”.${closest(s.arg)}`]); else { if (x.n !== N.me) N.select(x.n, false); N.flyTo(x.n); out.push([true, `Here is [[${x.n.title}]]`]); } }
        if (['image', 'play', 'remember'].includes(s.cmd)) { if (tell) tell(s.cmd === 'image' ? 'Painting…' : s.cmd === 'play' ? 'Finding the song…' : 'Saving…'); extra += (extra ? '\n\n' : '') + (await WS.act(s.cmd, s.arg)); }
        if (s.cmd === 'help') extra = LIST.map(([c, a, , d]) => `- \`/${c}${a ? ' ' + a : ''}\` ${d}`).join('\n');
      }
      focus(touched);
      return { lines: out, text: extra };
    }

    /* what to suggest while typing */
    function suggest(value) {
      const m = value.match(/(?:^|\s)\/([a-z]*)$/i);
      if (m) { const q = m[1].toLowerCase(), l = LIST.filter(([c]) => c.startsWith(q)); return l.map(([c, a, ins, d]) => ({ code: '/' + c, arg: a, hint: d, value: value.slice(0, value.length - m[1].length - 1) + ins, run: !a })); }
      const s = parse(value), cur = s && s[s.length - 1]; if (!cur || !['connect', 'delete', 'rename', 'find', 'make'].includes(cur.cmd)) return [];
      const k = cur.cmd === 'make' ? cur.arg.match(/\sin\s+([^,]*)$/i) : cur.cmd === 'connect' ? cur.arg.match(/\s(?:to|with)\s+([^,]*)$/i) || [0, cur.arg] : [0, cur.arg]; if (!k) return [];
      const q = norm(k[1]), pool = all().filter((n) => cur.cmd !== 'make' || n.kind === 'domain'); if (cur.cmd === 'rename' && /\sto\s/i.test(cur.arg)) return [];
      if (pool.some((n) => norm(n.label) === q)) return [];
      const l = (q ? pool.map((n) => [score(n, q), n]).filter((x) => x[0] > 0.55).sort((a, b) => b[0] - a[0]).map((x) => x[1]) : pool.slice().sort((a, b) => (b.kind === 'domain') - (a.kind === 'domain') || b.id - a.id)).slice(0, 7);
      const tail = k[1].length, first = cur.cmd === 'connect' && !/\s(?:to|with)\s/i.test(cur.arg);
      return l.map((n) => ({ node: n, hint: N.pathOf(n), value: value.replace(/\s+$/, (x) => (tail ? '' : x)).slice(0, tail ? value.replace(/\s+$/, '').length - k[1].trim().length : undefined).replace(/([^\s])$/, tail ? '$1' : '$1 ') + n.label + (first && !current() ? ' to ' : '') }));
    }
    return { LIST, parse, natural, run, suggest, match };
  }
  window.NeuronCommands = { init };
})();
