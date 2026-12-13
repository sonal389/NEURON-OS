/* NeuroOS MCP server: lets ChatGPT, Claude, Codex and other assistants add to your brain.
 *
 *   over HTTP   http://127.0.0.1:5757/mcp        (while NeuroOS is open; server.mjs uses the code below)
 *   over stdio  node mcp.mjs                     (for apps that start it themselves; works with NeuroOS closed too)
 *
 * It can read names, notes and links, and it can add and change dots. It cannot delete anything and it never
 * hands out the contents of your files. No dependencies.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const KINDS = ['note', 'idea', 'task', 'goal', 'project', 'person', 'event', 'document', 'concept'];
const COLORS = ['#38BDF8', '#A78BFA', '#34D399', '#FBBF24', '#F472B6', '#FB923C', '#A3E635', '#2DD4BF', '#FB7185', '#818CF8', '#E879F9', '#60A5FA'];
const INSTRUCTIONS = 'NeuroOS is the user\'s second brain: a map of domains (big topics such as Health or Work) that hold dots (notes, ideas, tasks, people). ' +
  'When the user says "add this to my brain" or "add this to Health", call add_dots with short titles of 2 to 6 words and the details in note. If you are unsure which domain fits, call get_brain first and reuse an existing domain; only make a new one when nothing fits. ' +
  'Use add_project for something with steps, and connect for "link A to B". Nothing can be deleted from here.';

const str = (d, max = 120) => ({ type: 'string', description: d, maxLength: max });
const dotProps = { title: str('Short name, 2 to 6 words', 90), note: str('The details, in plain text or Markdown', 8000), kind: { type: 'string', enum: KINDS, description: 'What it is. Leave out for a plain note' } };
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const TOOLS = [
  { name: 'get_brain', title: 'See the brain', annotations: READ, description: 'Use this to see every domain and the titles of the dots in it, before deciding where something belongs or when the user asks what is in their brain.', inputSchema: { type: 'object', properties: { domain: str('Only this domain') }, additionalProperties: false } },
  { name: 'find_dots', title: 'Find dots', annotations: READ, description: 'Use this to look for dots by words in their title or note.', inputSchema: { type: 'object', properties: { query: str('Words to look for', 200) }, required: ['query'], additionalProperties: false } },
  { name: 'read_dot', title: 'Read a dot', annotations: READ, description: 'Use this to read the full note of one dot or domain and what it is connected to.', inputSchema: { type: 'object', properties: { name: str('Title of the dot or domain') }, required: ['name'], additionalProperties: false } },
  { name: 'add_domain', title: 'Make a domain', annotations: ADD, description: 'Use this when the user asks for a new domain (a big topic that holds dots). If it already exists nothing changes.', inputSchema: { type: 'object', properties: { name: str('Name of the domain, 1 to 3 words', 40), note: str('What it is for', 2000) }, required: ['name'], additionalProperties: false } },
  { name: 'add_dots', title: 'Add dots', annotations: ADD, description: 'Use this when the user says "add this to my brain" or "add this to <domain>". Splits into one dot per separate fact, idea or task, at most 30 at once.', inputSchema: { type: 'object', properties: { domain: str('Domain to put them in. It is made if it does not exist. Leave out to keep them beside You', 40), dots: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'object', properties: { ...dotProps, connect_to: { type: 'array', maxItems: 6, items: { type: 'string' }, description: 'Titles of dots or domains to connect it to' } }, required: ['title'], additionalProperties: false } } }, required: ['dots'], additionalProperties: false } },
  { name: 'add_project', title: 'Make a project', annotations: ADD, description: 'Use this for something with a goal and steps. Makes a project dot and one task dot for each step, connected to it.', inputSchema: { type: 'object', properties: { name: str('Name of the project', 90), goal: str('What finished looks like', 2000), domain: str('Domain to put it in. Leave out for "Projects"', 40), tasks: { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 90 }, description: 'The steps, each a short action' } }, required: ['name'], additionalProperties: false } },
  { name: 'connect', title: 'Connect two dots', annotations: ADD, description: 'Use this to connect two dots or domains that already exist.', inputSchema: { type: 'object', properties: { from: str('Title of the first one'), to: str('Title of the second one') }, required: ['from', 'to'], additionalProperties: false } },
  { name: 'update_dot', title: 'Change a dot', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, description: 'Use this to rename a dot or domain, or to add text to its note. It adds to the note; it never removes what is there.', inputSchema: { type: 'object', properties: { name: str('Title of the dot or domain'), new_title: str('New title', 90), add_note: str('Text to add at the end of its note', 8000) }, required: ['name'], additionalProperties: false } },
];

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
class Say extends Error {}

/* root: the project folder. onChange(op) is told about every change, so an open window can show it at once. */
export function createBrain({ root = ROOT, mode = () => 'mine', onChange = () => {} } = {}) {
  const file = () => path.join(root, 'database', `brain-edits.${mode()}.json`);
  let queue = Promise.resolve();
  async function load() {
    let d = null; try { d = JSON.parse(await fsp.readFile(file(), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Say('The brain file could not be read'); }
    return { v: 1, patch: {}, cut: [], ...(d || {}), domains: (d && d.domains) || [], nodes: (d && d.nodes) || [], links: (d && d.links) || [] };
  }
  async function store(d) { const f = file(), tmp = `${f}.${uid('')}.tmp`; await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(tmp, JSON.stringify(d)); for (let i = 0; ; i++) { try { await fsp.rename(tmp, f); return; } catch (e) { if (i > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; await new Promise((ok) => setTimeout(ok, 50)); } } }
  /* one change at a time: read, change, write, tell */
  const change = (fn) => { const run = queue.then(async () => { const d = await load(), op = { id: uid('op'), domains: [], nodes: [], links: [], edits: [] }; const out = fn(d, op); if (op.domains.length + op.nodes.length + op.links.length + op.edits.length) { await store(d); onChange(op); } return out; }); queue = run.catch(() => {}); return run; };

  const domainOf = (d, n) => d.domains.find((x) => x.key === n.domain);
  function find(d, name, only) {
    const q = norm(name); if (!q) throw new Say('That name is empty');
    const pool = only === 'domain' ? d.domains : d.domains.concat(d.nodes), hit = (f) => pool.filter((x) => f(norm(x.title)));
    for (const f of [(t) => t === q, (t) => t.startsWith(q + ' '), (t) => (' ' + t + ' ').includes(' ' + q + ' '), (t) => q.length > 3 && t.includes(q)]) {
      const l = hit(f); if (l.length === 1) return l[0];
      if (l.length > 1) { const dom = l.filter((x) => d.domains.includes(x)); if (dom.length === 1 && norm(dom[0].title) === q) return dom[0]; throw new Say(`More than one dot matches “${clean(name, 60)}”: ${l.slice(0, 6).map((x) => `“${x.title}”`).join(', ')}. Use the full title.`); }
    }
    return null;
  }
  const must = (d, name) => { const x = find(d, name); if (!x) throw new Say(`There is no dot or domain called “${clean(name, 60)}”. Call get_brain or find_dots to see the names.`); return x; };
  function domain(d, op, name, note) {
    const t = clean(name, 40); if (!t) throw new Say('The domain needs a name');
    const old = d.domains.find((x) => norm(x.title) === norm(t)); if (old) return old;
    const used = new Set(d.domains.map((x) => String(x.color).toUpperCase())), n = { key: uid('d|u|u'), title: t.replace(/^./, (c) => c.toUpperCase()), born: today(), color: COLORS.find((c) => !used.has(c)) || COLORS[d.domains.length % COLORS.length] };
    if (note) n.note = String(note).slice(0, 2000);
    d.domains.push(n); op.domains.push(n); return n;
  }
  function dot(d, op, { title, note, kind }, dom) {
    const t = clean(title, 90); if (!t) throw new Say('Every dot needs a title');
    const old = d.nodes.find((x) => norm(x.title) === norm(t) && (x.domain || null) === (dom ? dom.key : null)); if (old) return [old, false];
    const n = { key: uid('u|'), title: t, born: today(), kind: KINDS.includes(kind) ? kind : 'note', imp: kind === 'project' ? 0.85 : 0.5, domain: dom ? dom.key : null, parent: dom ? dom.key : null };
    if (note) n.note = String(note).slice(0, 8000);
    d.nodes.push(n); op.nodes.push(n); return [n, true];
  }
  function link(d, op, a, b) { if (a === b || d.links.some(([x, y]) => (x === a.key && y === b.key) || (x === b.key && y === a.key))) return false; if (a.domain === b.key || b.domain === a.key) return false; const l = [a.key, b.key, 'Related']; d.links.push(l); op.links.push(l); return true; }
  const brief = (d, n) => ({ title: n.title, type: d.domains.includes(n) ? 'domain' : n.kind, ...(d.domains.includes(n) ? {} : { domain: (domainOf(d, n) || {}).title || null }) });

  const run = {
    get_brain: async ({ domain: only }) => {
      const d = await load(), doms = only ? [find(d, only, 'domain')].filter(Boolean) : d.domains; if (only && !doms.length) throw new Say(`There is no domain called “${clean(only, 60)}”. Domains: ${d.domains.map((x) => x.title).join(', ') || 'none yet'}.`);
      const list = (k) => d.nodes.filter((n) => (n.domain || null) === k).map((n) => ({ title: n.title, kind: n.kind })), free = only ? [] : list(null);
      const data = { domains: doms.map((x) => ({ name: x.title, dots: list(x.key).slice(0, 200) })), without_domain: free.slice(0, 200) };
      return [data, doms.map((x) => `${x.title}: ${list(x.key).map((n) => n.title).join('; ') || 'empty'}`).concat(free.length ? [`No domain: ${free.map((n) => n.title).join('; ')}`] : []).join('\n') || 'The brain is empty.'];
    },
    find_dots: async ({ query }) => {
      const d = await load(), w = norm(query).split(' ').filter((x) => x.length > 1), l = d.domains.concat(d.nodes).map((n) => { const t = norm(n.title), b = norm(n.note); return [w.reduce((s, x) => s + (t.includes(x) ? 3 : b.includes(x) ? 1 : 0), 0), n]; }).filter((x) => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 20);
      const data = { results: l.map(([, n]) => ({ ...brief(d, n), preview: clean(n.note, 160) })) }; return [data, data.results.map((r) => `${r.title}${r.domain ? ` (${r.domain})` : ''}${r.preview ? `: ${r.preview}` : ''}`).join('\n') || 'Nothing matches.'];
    },
    read_dot: async ({ name }) => {
      const d = await load(), n = must(d, name), all = new Map(d.domains.concat(d.nodes).map((x) => [x.key, x])), near = d.links.filter((l) => l[0] === n.key || l[1] === n.key).map((l) => all.get(l[0] === n.key ? l[1] : l[0])).filter(Boolean).map((x) => x.title);
      const data = { ...brief(d, n), note: n.note || '', connected_to: near, ...(n.upload ? { file: n.upload.name, about_file: 'The contents of files are not shared through this connection.' } : {}) };
      return [data, `${n.title}${data.domain ? ` (${data.domain})` : ''}\n${n.note || 'No note.'}${near.length ? `\nConnected to: ${near.join(', ')}` : ''}${n.upload ? `\n${data.about_file}` : ''}`];
    },
    add_domain: ({ name, note }) => change((d, op) => { const x = domain(d, op, name, note), made = op.domains.length > 0; return [{ domain: x.title, created: made }, made ? `Made the domain ${x.title}.` : `The domain ${x.title} already exists.`]; }),
    add_dots: ({ domain: dom, dots }) => change((d, op) => {
      if (!Array.isArray(dots) || !dots.length || dots.length > 30) throw new Say('Send between 1 and 30 dots');
      const where = dom ? domain(d, op, dom) : null, made = [], had = [], missing = [];
      const list = dots.map((x) => { const [n, fresh] = dot(d, op, x || {}, where); (fresh ? made : had).push(n.title); return [n, x]; });
      for (const [n, x] of list) for (const t of (Array.isArray(x.connect_to) ? x.connect_to : []).slice(0, 6)) { let o = null; try { o = find(d, t); } catch { /* unclear name */ } if (o) link(d, op, n, o); else missing.push(clean(t, 60)); }
      const place = where ? where.title : null;
      return [{ added: made, already_there: had, domain: place, domain_created: op.domains.length > 0, links_made: op.links.length, not_found: missing }, `${made.length ? `Added ${made.join(', ')}${place ? ` to ${place}` : ''}.` : ''}${had.length ? ` Already there: ${had.join(', ')}.` : ''}${missing.length ? ` Could not find, so not connected: ${missing.join(', ')}.` : ''}`.trim()];
    }),
    add_project: ({ name, goal, domain: dom, tasks = [] }) => change((d, op) => {
      if (!Array.isArray(tasks) || tasks.length > 30) throw new Say('Send at most 30 tasks');
      const where = domain(d, op, dom || 'Projects'), [p, fresh] = dot(d, op, { title: name, note: goal, kind: 'project' }, where), made = [];
      for (const t of tasks) { const [n, f] = dot(d, op, { title: t, kind: 'task' }, where); if (f) made.push(n.title); link(d, op, p, n); }
      return [{ project: p.title, created: fresh, domain: where.title, tasks_added: made }, `${fresh ? 'Made' : 'Found'} the project ${p.title} in ${where.title}${made.length ? ` with ${made.length} task${made.length === 1 ? '' : 's'}: ${made.join(', ')}` : ''}.`];
    }),
    connect: ({ from, to }) => change((d, op) => { const a = must(d, from), b = must(d, to); if (a === b) throw new Say('A dot cannot be connected to itself'); const made = link(d, op, a, b); return [{ from: a.title, to: b.title, created: made }, made ? `Connected ${a.title} to ${b.title}.` : `${a.title} and ${b.title} already belong together.`]; }),
    update_dot: ({ name, new_title: t, add_note: add }) => change((d, op) => {
      const n = must(d, name), was = n.title, e = { key: n.key }; if (!t && !add) throw new Say('Send new_title or add_note');
      if (t) { n.title = clean(t, 90) || n.title; e.title = n.title; }
      if (add) { n.note = `${n.note ? n.note + '\n\n' : ''}${String(add)}`.slice(0, 20000); e.note = n.note; }
      op.edits.push(e); return [{ title: n.title, renamed_from: t ? was : undefined, note_added: !!add }, t ? `Renamed ${was} to ${n.title}${add ? ' and added to its note' : ''}.` : `Added to the note of ${n.title}.`];
    }),
  };
  return { run, load };
}

/* one JSON-RPC message in, one answer out (null for notifications) */
export function createMcp(brain, { onCall = () => {} } = {}) {
  return async function handle(m) {
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result }), bad = (code, message) => ({ jsonrpc: '2.0', id: m && m.id !== undefined ? m.id : null, error: { code, message } });
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return bad(-32600, 'Invalid request');
    if (m.id === undefined) return null;
    const p = m.params || {};
    switch (m.method) {
      case 'initialize': return ok({ protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'neuroos', title: 'NeuroOS', version: '1.0.0' }, instructions: INSTRUCTIONS });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS });
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      case 'tools/call': {
        if (!Object.hasOwn(brain.run, p.name)) return bad(-32602, `Unknown tool: ${clean(p.name, 60)}`);
        try { const [data, text] = await brain.run[p.name](p.arguments && typeof p.arguments === 'object' ? p.arguments : {}); onCall(p.name, text); return ok({ content: [{ type: 'text', text }], structuredContent: data }); }
        catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e instanceof Say ? e.message : 'NeuroOS could not do that' }] }); }
      }
      default: return bad(-32601, `Method not found: ${clean(m.method, 60)}`);
    }
  };
}

/* started on its own: speak over stdin and stdout. Uses the open NeuroOS when there is one, so you see dots arrive. */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = await fsp.readFile(path.join(ROOT, '.env'), 'utf8').catch(() => ''), port = (env.match(/^PORT=(\d+)/m) || [])[1] || 5757, own = createMcp(createBrain());
  const ask = async (m) => { try { const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(m), signal: AbortSignal.timeout(60000) }); if (r.status === 202) return null; if (r.ok) return await r.json(); } catch { /* NeuroOS is closed */ } return own(m); };
  let buf = '', chain = Promise.resolve(); process.stdin.setEncoding('utf8');
  const take = (l) => { if (!l.trim()) return; let m; try { m = JSON.parse(l); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); return; } chain = chain.then(() => ask(m)).then((r) => { if (r) process.stdout.write(JSON.stringify(r) + '\n'); }); };
  process.stdin.on('data', (t) => { buf += t; let i; while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  process.stdin.on('end', () => { take(buf); chain.then(() => process.exit(0)); });
}
