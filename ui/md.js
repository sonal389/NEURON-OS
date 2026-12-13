/* NeuroOS markdown: GFM-ish markdown, tables, task lists, code highlighting,
 * [[memory]] chips, Mermaid and LaTeX (both loaded lazily, only when a message contains them). */
(() => {
  'use strict';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

  /* ───────── syntax highlighting ───────── */
  const KW = new Set(('const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of this super yield ' +
    'def lambda pass None True False and or not is elif with as global nonlocal raise print self ' +
    'fn mut pub struct enum impl trait use mod match loop where Self crate dyn move ref ' +
    'interface type public private protected static void int float double bool string char long package func go defer chan map range select ' +
    'echo then fi done esac local export null undefined true false nil SELECT FROM WHERE JOIN INSERT UPDATE DELETE CREATE TABLE INTO VALUES AND OR NOT AS ON GROUP BY ORDER LIMIT').split(' '));
  const HASH = /^(py|python|bash|sh|shell|zsh|yaml|yml|toml|r|ruby|rb|env|dotenv|conf|ini|make|makefile|dockerfile|perl)$/i;
  function highlight(code, lang) {
    const hash = HASH.test(lang || '');
    const re = new RegExp([
      hash ? '#[^\\n]*' : '\\/\\/[^\\n]*',
      '\\/\\*[\\s\\S]*?\\*\\/',
      '"""[\\s\\S]*?"""',
      '"(?:[^"\\\\\\n]|\\\\.)*"', "'(?:[^'\\\\\\n]|\\\\.)*'", '`(?:[^`\\\\]|\\\\.)*`',
      '\\b\\d+(?:\\.\\d+)?\\b',
      '\\b[A-Za-z_$][\\w$]*\\b',
    ].join('|'), 'g');
    let out = '', last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      const t = m[0], c0 = t[0];
      let cls = null;
      if (t.startsWith('//') || t.startsWith('/*') || (hash && c0 === '#')) cls = 'c';
      else if (c0 === '"' || c0 === "'" || c0 === '`') cls = 's';
      else if (/^\d/.test(t)) cls = 'n';
      else if (KW.has(t)) cls = 'k';
      else if (code[re.lastIndex] === '(') cls = 'f';
      else if (/^[A-Z][a-z]/.test(t)) cls = 't';
      out += cls ? `<span class="tk-${cls}">${esc(t)}</span>` : esc(t);
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  /* ───────── inline ───────── */
  let OPTS = {};
  const safeUrl = (u) => (/^(https?:|mailto:|blob:|data:image\/|\/|#|\.\/)/i.test(unesc(u)) ? u : '#');
  function inline(s) {
    const stash = [];
    const keep = (h) => `\u0000${stash.push(h) - 1}\u0000`;
    s = s.replace(/`([^`\n]+)`/g, (m, c) => keep(`<code>${esc(c)}</code>`));
    s = s.replace(/\$(?=\S)([^$\n]+?)(?<=\S)\$(?!\d)/g, (m, t) => keep(`<span class="math" data-tex="${esc(t)}">${esc(t)}</span>`));
    s = esc(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => keep(`<img src="${safeUrl(url)}" alt="${alt}">`));
    s = s.replace(/\[\[([^\]]+)\]\]/g, (m, t) => keep(OPTS.cite ? OPTS.cite(unesc(t)) : `<b>${t}</b>`));
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, url) => `<a href="${safeUrl(url)}" target="_blank" rel="noopener">${t}</a>`);
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>').replace(/==([^=]+)==/g, '<mark>$1</mark>');
    return s.replace(/\u0000(\d+)\u0000/g, (m, k) => stash[+k]);
  }

  /* ───────── blocks ───────── */
  const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const isFence = (l) => /^\s*(```|~~~)/.test(l);
  const blockStart = (l, next) => isFence(l) || /^#{1,6}\s/.test(l) || /^\s*>/.test(l) || LIST.test(l) || /^\s*\$\$/.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l) || (l.includes('|') && next !== undefined && SEP.test(next));
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  let bi = 0, depth = 0;   // chart/mermaid blocks are numbered in order so edits can be written back
  function codeBlock(code, lang, closed) {
    if (lang === 'chart') return `<div class="chart-block${closed ? '' : ' pending'}" data-bi="${bi++}" data-spec="${esc(code)}"></div>`;
    if (lang === 'mermaid') return `<div class="mermaid-wrap${closed ? '' : ' pending'}" data-bi="${bi++}" data-src="${esc(code)}"><pre class="mermaid-src">${esc(code)}</pre></div>`;
    if (lang === 'math' || lang === 'latex' || lang === 'tex') return `<div class="math block" data-tex="${esc(code)}">${esc(code)}</div>`;
    const lines = code.split('\n').length;
    return `<div class="code" data-lang="${esc(lang || 'text')}" data-code="${esc(code)}"><div class="code-h"><span>${esc(lang || 'text')}</span><em>${lines} line${lines > 1 ? 's' : ''}</em>` +
      `<button data-code-act="copy">Copy</button><button data-code-act="open">Open in Code</button></div><pre><code>${highlight(code, lang)}</code></pre></div>`;
  }

  function buildList(items, start) {
    const base = items[start].indent, ordered = items[start].ordered;
    let html = ordered ? '<ol>' : '<ul>', i = start;
    while (i < items.length && items[i].indent >= base) {
      if (items[i].indent > base) {
        const [sub, ni] = buildList(items, i);
        html = html.replace(/<\/li>$/, sub + '</li>');
        i = ni; continue;
      }
      const it = items[i];
      const task = it.text.match(/^\[([ xX])\]\s+(.*)$/);
      html += task ? `<li class="task"><span class="chk${task[1] !== ' ' ? ' on' : ''}"></span>${inline(task[2])}</li>` : `<li>${inline(it.text)}</li>`;
      i++;
    }
    return [html + (ordered ? '</ol>' : '</ul>'), i];
  }

  function render(src, opts) {
    if (depth === 0) bi = 0;
    depth++;
    try { return renderInner(src, opts); } finally { depth--; }
  }
  function renderInner(src, opts) {
    OPTS = opts || {};
    const L = String(src || '').replace(/\r\n/g, '\n').split('\n');
    let out = '', i = 0, m;
    while (i < L.length) {
      const line = L[i];
      if ((m = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)/))) {
        const fence = m[1], lang = (m[2] || '').toLowerCase(), buf = [];
        i++;
        while (i < L.length && !L[i].trim().startsWith(fence)) buf.push(L[i++]);
        const closed = i < L.length; i++;
        out += codeBlock(buf.join('\n'), lang, closed); continue;
      }
      if (/^\s*\$\$/.test(line)) {
        let tex = line.trim().slice(2);
        if (tex.endsWith('$$') && tex.length > 2) { out += codeBlock(tex.slice(0, -2), 'math', true); i++; continue; }
        const buf = [tex]; i++;
        while (i < L.length && !L[i].includes('$$')) buf.push(L[i++]);
        if (i < L.length) buf.push(L[i].replace(/\$\$.*/, ''));
        i++;
        out += codeBlock(buf.join('\n').trim(), 'math', true); continue;
      }
      if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { out += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out += '<hr>'; i++; continue; }
      if (line.includes('|') && i + 1 < L.length && SEP.test(L[i + 1])) {
        const head = cells(line), al = cells(L[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
        i += 2;
        let t = '<div class="tbl"><table><thead><tr>' + head.map((h, k) => `<th${al[k] ? ` style="text-align:${al[k]}"` : ''}>${inline(h)}</th>`).join('') + '</tr></thead><tbody>';
        while (i < L.length && L[i].includes('|') && L[i].trim()) { t += '<tr>' + cells(L[i]).map((c, k) => `<td${al[k] ? ` style="text-align:${al[k]}"` : ''}>${inline(c)}</td>`).join('') + '</tr>'; i++; }
        out += t + '</tbody></table></div>'; continue;
      }
      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < L.length && /^\s*>/.test(L[i])) buf.push(L[i++].replace(/^\s*>\s?/, ''));
        const call = buf[0] && buf[0].match(/^\[!(\w+)\]\s*(.*)$/);
        if (call) out += `<div class="callout ${call[1].toLowerCase()}"><b>${esc(call[2] || call[1])}</b>${render(buf.slice(1).join('\n'), OPTS)}</div>`;
        else out += `<blockquote>${render(buf.join('\n'), OPTS)}</blockquote>`;
        OPTS = opts || {};
        continue;
      }
      if (LIST.test(line)) {
        const items = [];
        while (i < L.length && (LIST.test(L[i]) || (/^\s{2,}\S/.test(L[i]) && items.length))) {
          const lm = L[i].match(LIST);
          if (lm) items.push({ indent: lm[1].replace(/\t/g, '  ').length, ordered: /\d/.test(lm[2]), text: lm[3] });
          else items[items.length - 1].text += ' ' + L[i].trim();
          i++;
        }
        out += buildList(items, 0)[0]; continue;
      }
      if (!line.trim()) { i++; continue; }
      const buf = [line]; i++;
      while (i < L.length && L[i].trim() && !blockStart(L[i], L[i + 1])) buf.push(L[i++]);
      out += `<p>${inline(buf.join('\n')).replace(/\n/g, '<br>')}</p>`;
    }
    return out;
  }

  /* ───────── lazy enhancements: KaTeX + Mermaid ───────── */
  const loaded = {};
  const loadScript = (src) => loaded[src] || (loaded[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }));
  const loadCss = (href) => { if (loaded[href]) return; loaded[href] = 1; const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); };
  let mermaidReady = null, mid = 0;
  async function enhance(root) {
    if (!root) return;
    const maths = root.querySelectorAll('.math:not(.done)');
    if (maths.length) {
      try {
        loadCss('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css');
        await loadScript('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js');
        maths.forEach((el) => { try { window.katex.render(el.dataset.tex, el, { throwOnError: false, displayMode: el.classList.contains('block') }); el.classList.add('done'); } catch { /* keep source */ } });
      } catch { maths.forEach((el) => el.classList.add('done', 'offline')); }
    }
    root.querySelectorAll('.chart-block:not(.done):not(.pending)').forEach((el) => { if (window.Charts) window.Charts.mount(el, el.dataset.spec, { animate: !el.classList.contains('noanim'), editable: true }); });
    const charts = root.querySelectorAll('.mermaid-wrap:not(.done):not(.pending)');
    if (charts.length) {
      try {
        if (!mermaidReady) mermaidReady = loadScript('https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js').then(() => window.mermaid.initialize({
          startOnLoad: false, theme: 'dark', securityLevel: 'strict',
          themeVariables: { background: 'transparent', primaryColor: '#1B2033', primaryBorderColor: '#7C9CFF', primaryTextColor: '#E5E7EB', lineColor: '#A78BFA', fontFamily: '-apple-system, Inter, system-ui', fontSize: '13px' },
        }));
        await mermaidReady;
        for (const el of charts) {
          try { const { svg } = await window.mermaid.render('mm' + ++mid, el.dataset.src); el.innerHTML = svg; el.classList.add('done'); }
          catch { el.classList.add('done', 'failed'); }
          el.insertAdjacentHTML('beforeend', '<div class="mm-tools"><button data-chart-act="edit">Edit diagram</button></div>');
        }
      } catch { charts.forEach((el) => { el.classList.add('done', 'offline'); el.insertAdjacentHTML('beforeend', '<div class="mm-tools"><button data-chart-act="edit">Edit diagram</button></div>'); }); }
    }
  }

  window.MD = { render, highlight, enhance, esc };
})();
