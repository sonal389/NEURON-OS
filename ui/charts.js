/* NeuroOS charts: small, editable SVG charts.
 * Spec (what AI answers put in a ```chart block, and what the editor edits):
 *   { "type": "bar|line|area|pie|donut", "title": "…", "subtitle": "…", "unit": "…", "stacked": false,
 *     "labels": ["Jan", "Feb"], "series": [{ "name": "Research", "data": [3, 5] }] }
 * Colour: the validated dark categorical palette, assigned in fixed order by series (never cycled, max 8).
 */
(() => {
  'use strict';
  const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
  const SURFACE = '#0E1019', TEXT1 = '#E4E4E7', TEXT2 = '#A1A1AA', TEXT3 = '#6B6B76', GRID = 'rgba(255,255,255,0.07)', AXIS = 'rgba(255,255,255,0.16)';
  const TYPES = ['bar', 'line', 'area', 'pie', 'donut'];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function fmt(v, unit = '') {
    const a = Math.abs(v);
    const n = a >= 1e9 ? (v / 1e9).toFixed(1).replace(/\.0$/, '') + 'B' : a >= 1e6 ? (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : a >= 1e4 ? (v / 1e3).toFixed(0) + 'k' : a >= 100 || Number.isInteger(v) ? Math.round(v).toLocaleString() : v.toFixed(1);
    return unit === '%' ? n + '%' : unit ? `${n} ${unit}` : n;
  }
  function niceMax(m) {
    if (m <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }

  function normalize(raw) {
    const s = typeof raw === 'string' ? JSON.parse(raw) : JSON.parse(JSON.stringify(raw || {}));
    let { labels, series } = s;
    if (!series && Array.isArray(s.data) && s.data.length && typeof s.data[0] === 'object') {
      const rows = s.data;
      labels = rows.map((d) => d.label ?? d.name ?? d.x ?? '');
      const keys = Object.keys(rows[0]).filter((k) => !['label', 'name', 'x'].includes(k) && typeof rows[0][k] === 'number');
      series = keys.map((k) => ({ name: k, data: rows.map((d) => +d[k] || 0) }));
    }
    if (!series && Array.isArray(s.values)) series = [{ name: s.title || 'Value', data: s.values }];
    if (!Array.isArray(labels) || !Array.isArray(series) || !series.length) throw new Error('A chart needs "labels" and at least one "series".');
    return {
      type: TYPES.includes(s.type) ? s.type : 'bar',
      title: String(s.title || ''), subtitle: String(s.subtitle || ''), unit: String(s.unit || ''), stacked: !!s.stacked,
      labels: labels.map((l) => String(l)),
      series: series.slice(0, 8).map((x, i) => ({ name: String(x.name ?? `Series ${i + 1}`), data: labels.map((_, k) => { const v = Number(x.data && x.data[k]); return Number.isFinite(v) ? v : 0; }) })),
    };
  }
  const toJSON = (spec) => JSON.stringify(spec, null, 2);

  /* pie: one series across labels, largest first, five slices then “Other” */
  function slices(spec) {
    let s = spec.labels.map((l, i) => ({ label: l, v: Math.max(0, spec.series[0].data[i] || 0), i })).sort((a, b) => b.v - a.v);
    if (s.length > 6) { const rest = s.slice(5); s = s.slice(0, 5).concat([{ label: 'Other', v: rest.reduce((t, x) => t + x.v, 0), i: -1 }]); }
    return s.filter((x) => x.v > 0);
  }

  const VW = 600, VH = 270;
  function cartesian(spec, animate) {
    const { labels, series, type, unit } = spec;
    const n = labels.length, stacked = spec.stacked && (type === 'bar' || type === 'area') && series.length > 1;
    const direct = (type === 'line' || type === 'area') && series.length > 1 && series.length <= 4;
    const m = { l: 48, r: direct ? 104 : 16, t: 12, b: 30 }, pw = VW - m.l - m.r, ph = VH - m.t - m.b;
    let lo = 0, hi = 0;
    for (let k = 0; k < n; k++) {
      if (stacked) { let p = 0, q = 0; for (const s of series) { const v = s.data[k]; if (v >= 0) p += v; else q += v; } hi = Math.max(hi, p); lo = Math.min(lo, q); }
      else for (const s of series) { hi = Math.max(hi, s.data[k]); lo = Math.min(lo, s.data[k]); }
    }
    hi = niceMax(hi); lo = lo < 0 ? -niceMax(-lo) : 0;
    const y = (v) => m.t + ((hi - v) / (hi - lo || 1)) * ph;
    const band = pw / Math.max(1, n);
    const xc = (k) => (type === 'bar' ? m.l + band * (k + 0.5) : n === 1 ? m.l + pw / 2 : m.l + (pw * k) / (n - 1));
    let g = '';
    // recessive grid + y ticks
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4, yy = y(v).toFixed(1);
      g += `<line x1="${m.l}" x2="${VW - m.r}" y1="${yy}" y2="${yy}" stroke="${v === 0 ? AXIS : GRID}" stroke-width="1"/>`;
      g += `<text x="${m.l - 8}" y="${yy}" fill="${TEXT3}" font-size="11" text-anchor="end" dominant-baseline="middle">${esc(fmt(v, unit === '%' ? '%' : ''))}</text>`;
    }
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 54))));
    labels.forEach((l, k) => { if (k % every === 0 || k === n - 1 && n <= 12) g += `<text x="${xc(k).toFixed(1)}" y="${VH - 10}" fill="${TEXT3}" font-size="11" text-anchor="middle">${esc(l.length > 10 ? l.slice(0, 9) + '…' : l)}</text>`; });
    let marks = '';
    const anim = (k) => (animate ? ` style="--k:${k}"` : '');
    if (type === 'bar') {
      const s = stacked ? 1 : series.length, groupW = band * 0.72, gap = 2;
      const bw = Math.max(3, Math.min(34, (groupW - (s - 1) * gap) / s));
      const barPath = (x, w, v0, v1, roundTop) => {
        const ya = y(v0), yb = y(v1), top = Math.min(ya, yb), bot = Math.max(ya, yb), h = bot - top;
        if (h < 0.5) return '';
        const r = roundTop ? Math.min(4, w / 2, h) : 0, up = v1 >= v0;
        return up ? `M${x},${bot}L${x},${top + r}Q${x},${top} ${x + r},${top}L${x + w - r},${top}Q${x + w},${top} ${x + w},${top + r}L${x + w},${bot}Z`
          : `M${x},${top}L${x},${bot - r}Q${x},${bot} ${x + r},${bot}L${x + w - r},${bot}Q${x + w},${bot} ${x + w},${bot - r}L${x + w},${top}Z`;
      };
      for (let k = 0; k < n; k++) {
        if (stacked) {
          let pos = 0, neg = 0;
          const last = series.reduce((li, s2, j) => (s2.data[k] !== 0 ? j : li), -1);
          series.forEach((s2, j) => {
            const v = s2.data[k]; if (!v) return;
            const base = v >= 0 ? pos : neg, end = base + v;
            if (v >= 0) pos = end; else neg = end;
            // 2px surface gap between stacked segments
            const inset = j > 0 ? (v >= 0 ? -1 : 1) * ((hi - lo) / ph) * 2 : 0;
            marks += `<path class="bar"${anim(k)} d="${barPath(xc(k) - bw / 2, bw, base + (j > 0 ? -inset : 0) * 0, end, j === last)}" fill="${PALETTE[j]}"${j > 0 ? ` transform="translate(0,${v >= 0 ? -2 * 0 : 0})"` : ''}/>`;
            if (j > 0) marks += `<line x1="${xc(k) - bw / 2}" x2="${xc(k) + bw / 2}" y1="${y(base)}" y2="${y(base)}" stroke="${SURFACE}" stroke-width="2"/>`;
          });
        } else {
          const start = xc(k) - (series.length * bw + (series.length - 1) * gap) / 2;
          series.forEach((s2, j) => { marks += `<path class="bar"${anim(k)} d="${barPath(start + j * (bw + gap), bw, 0, s2.data[k], true)}" fill="${PALETTE[j]}"/>`; });
        }
      }
    } else {
      const pts = series.map((s2) => s2.data.map((v, k) => [xc(k), y(v)]));
      if (stacked) {
        const acc = new Array(n).fill(0);
        series.forEach((s2, j) => {
          const top = s2.data.map((v, k) => [xc(k), y((acc[k] += v))]);
          const bottom = top.map((p, k) => [p[0], y(acc[k] - s2.data[k])]);
          pts[j] = top;
          marks += `<path class="area"${anim(j)} d="M${top.map((p) => p.join(',')).join('L')}L${bottom.reverse().map((p) => p.join(',')).join('L')}Z" fill="${PALETTE[j]}" fill-opacity="0.55"/>`;
        });
      } else if (type === 'area') {
        series.forEach((s2, j) => { const p = pts[j]; marks += `<path class="area"${anim(j)} d="M${p[0][0]},${y(Math.max(lo, 0))}L${p.map((q) => q.join(',')).join('L')}L${p[p.length - 1][0]},${y(Math.max(lo, 0))}Z" fill="${PALETTE[j]}" fill-opacity="${series.length > 1 ? 0.12 : 0.2}"/>`; });
      }
      series.forEach((s2, j) => {
        const p = pts[j];
        if (n === 1) marks += `<circle cx="${p[0][0]}" cy="${p[0][1]}" r="4" fill="${PALETTE[j]}" stroke="${SURFACE}" stroke-width="2"/>`;
        else marks += `<path class="ln"${anim(j)} pathLength="1" d="M${p.map((q) => q.map((v) => v.toFixed(1)).join(',')).join('L')}" fill="none" stroke="${PALETTE[j]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      });
      if (direct) {
        const ends = series.map((s2, j) => ({ j, y: pts[j][n - 1][1], name: s2.name })).sort((a, b) => a.y - b.y);
        for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
        ends.forEach((e) => { marks += `<circle cx="${VW - m.r + 8}" cy="${e.y}" r="3.5" fill="${PALETTE[e.j]}"/><text x="${VW - m.r + 16}" y="${e.y}" fill="${TEXT2}" font-size="11" dominant-baseline="middle">${esc(e.name.length > 14 ? e.name.slice(0, 13) + '…' : e.name)}</text>`; });
      }
    }
    // hit targets: whole-height bands, bigger than any mark
    let hits = '';
    for (let k = 0; k < n; k++) {
      const w = type === 'bar' ? band : n === 1 ? pw : pw / (n - 1);
      hits += `<rect data-k="${k}" x="${(xc(k) - w / 2).toFixed(1)}" y="${m.t}" width="${w.toFixed(1)}" height="${ph}" fill="transparent"/>`;
    }
    return { body: g + marks + `<g class="ch-hover"></g>` + hits, geom: { m, y, xc, type, ph } };
  }

  function pie(spec, animate) {
    const sl = slices(spec), total = sl.reduce((t, x) => t + x.v, 0) || 1;
    const cx = 120, cy = 120, R = 104, r0 = spec.type === 'donut' ? 64 : 0;
    let a = -Math.PI / 2, body = '';
    sl.forEach((s, i) => {
      const a1 = a + (s.v / total) * Math.PI * 2, big = a1 - a > Math.PI ? 1 : 0;
      const p = (rad, ang) => `${(cx + Math.cos(ang) * rad).toFixed(2)},${(cy + Math.sin(ang) * rad).toFixed(2)}`;
      const d = sl.length === 1 ? (r0 ? `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}M${cx - r0},${cy}A${r0},${r0} 0 1 0 ${cx + r0},${cy}A${r0},${r0} 0 1 0 ${cx - r0},${cy}Z` : `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}Z`)
        : r0 ? `M${p(R, a)}A${R},${R} 0 ${big} 1 ${p(R, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${big} 0 ${p(r0, a)}Z` : `M${cx},${cy}L${p(R, a)}A${R},${R} 0 ${big} 1 ${p(R, a1)}Z`;
      body += `<path class="slice" data-k="${i}"${animate ? ` style="--k:${i}"` : ''} d="${d}" fill="${PALETTE[i]}" stroke="${SURFACE}" stroke-width="2" fill-rule="evenodd"/>`;
      a = a1;
    });
    if (r0) body += `<text x="${cx}" y="${cy - 6}" fill="${TEXT1}" font-size="20" font-weight="600" text-anchor="middle">${esc(fmt(total, spec.unit))}</text><text x="${cx}" y="${cy + 14}" fill="${TEXT3}" font-size="11" text-anchor="middle">total</text>`;
    return { body, sl, total };
  }

  function svgString(spec, { animate = false, standalone = false } = {}) {
    if (spec.type === 'pie' || spec.type === 'donut') {
      const { body } = pie(spec, animate);
      return `<svg ${standalone ? 'xmlns="http://www.w3.org/2000/svg" ' : ''}viewBox="0 0 240 240" role="img" aria-label="${esc(spec.title || 'chart')}">${standalone ? `<rect width="240" height="240" fill="${SURFACE}"/>` : ''}${body}</svg>`;
    }
    const { body } = cartesian(spec, animate);
    return `<svg ${standalone ? 'xmlns="http://www.w3.org/2000/svg" ' : ''}viewBox="0 0 ${VW} ${VH}" role="img" aria-label="${esc(spec.title || 'chart')}" font-family="-apple-system, Inter, system-ui, sans-serif">${standalone ? `<rect width="${VW}" height="${VH}" fill="${SURFACE}"/>` : ''}${body}</svg>`;
  }
  function tableHTML(spec) {
    return `<div class="tbl"><table><thead><tr><th></th>${spec.series.map((s) => `<th style="text-align:right">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${spec.labels.map((l, k) => `<tr><td>${esc(l)}</td>${spec.series.map((s) => `<td style="text-align:right;font-variant-numeric:tabular-nums">${esc(fmt(s.data[k], spec.unit))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  /* mount a live chart into an element: header, legend, plot, tooltip, table view */
  function mount(el, raw, opts = {}) {
    const { editable = true, animate = true, note = '' } = opts;
    let spec;
    try { spec = raw && raw.series && raw.labels && raw.type ? raw : normalize(raw); }
    catch (err) {
      el.classList.add('done', 'bad');
      el.innerHTML = `<div class="ch-head"><div><div class="ch-title">Chart couldn’t be read</div><div class="ch-sub chart-err">${esc(err.message)}</div></div><div class="ch-tools">${editable ? '<button data-chart-act="edit">Fix in editor</button>' : ''}</div></div>`;
      return null;
    }
    const isPie = spec.type === 'pie' || spec.type === 'donut';
    const legendItems = isPie ? slices(spec).map((s, i) => ({ c: PALETTE[i], name: s.label, v: s.v })) : spec.series.length > 1 ? spec.series.map((s, i) => ({ c: PALETTE[i], name: s.name })) : [];
    const total = isPie ? legendItems.reduce((t, x) => t + x.v, 0) || 1 : 0;
    el.classList.add('done'); el.classList.remove('bad', 'pending');
    el.classList.toggle('anim', !!animate);
    el.innerHTML = `<div class="ch-head"><div class="ch-titles">${spec.title ? `<div class="ch-title">${esc(spec.title)}</div>` : ''}${spec.subtitle || note ? `<div class="ch-sub">${esc(spec.subtitle || note)}</div>` : ''}</div>
      <div class="ch-tools"><button data-chart-act="table" title="Show the numbers">Table</button>${editable ? '<button data-chart-act="edit" title="Edit this chart">Edit</button>' : ''}<button data-chart-act="svg" title="Download SVG">SVG</button></div></div>
      ${!isPie && legendItems.length ? `<div class="ch-legend">${legendItems.map((x) => `<span><i style="background:${x.c}"></i>${esc(x.name)}</span>`).join('')}</div>` : ''}
      <div class="ch-plot ${isPie ? 'pie' : ''}">${svgString(spec, { animate })}${isPie ? `<div class="ch-pielegend">${legendItems.map((x) => `<div><i style="background:${x.c}"></i><span>${esc(x.name)}</span><b>${esc(fmt(x.v, spec.unit))}</b><em>${Math.round((x.v / total) * 100)}%</em></div>`).join('')}</div>` : ''}<div class="ch-tip"></div></div>
      <div class="ch-table">${tableHTML(spec)}</div>`;
    const plot = el.querySelector('.ch-plot'), tip = el.querySelector('.ch-tip'), svg = plot.querySelector('svg');
    const geom = isPie ? null : cartesian(spec, false).geom;
    const hover = svg.querySelector('.ch-hover');
    plot.addEventListener('pointermove', (e) => {
      const t = e.target.closest('[data-k]');
      if (!t) { tip.style.opacity = 0; if (hover) hover.innerHTML = ''; return; }
      const k = +t.dataset.k;
      let html;
      if (isPie) {
        const s = slices(spec)[k];
        html = `<b>${esc(s.label)}</b><div><i style="background:${PALETTE[k]}"></i>${esc(fmt(s.v, spec.unit))} · ${Math.round((s.v / total) * 100)}%</div>`;
      } else {
        html = `<b>${esc(spec.labels[k])}</b>` + spec.series.map((s, j) => `<div><i style="background:${PALETTE[j]}"></i>${spec.series.length > 1 ? esc(s.name) + ': ' : ''}${esc(fmt(s.data[k], spec.unit))}</div>`).join('');
        const x = geom.xc(k);
        let h = `<line x1="${x}" x2="${x}" y1="${geom.m.t}" y2="${geom.m.t + geom.ph}" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>`;
        if (spec.type !== 'bar') {
          let acc = 0;
          spec.series.forEach((s, j) => { const v = spec.stacked && spec.type === 'area' ? (acc += s.data[k]) : s.data[k]; h += `<circle cx="${x}" cy="${geom.y(v)}" r="4" fill="${PALETTE[j]}" stroke="${SURFACE}" stroke-width="2"/>`; });
        } else h = `<rect x="${(x - (geom.xc(1) - geom.xc(0) || 40) / 2).toFixed(1)}" y="${geom.m.t}" width="${(geom.xc(1) - geom.xc(0) || 40).toFixed(1)}" height="${geom.ph}" fill="rgba(255,255,255,0.04)"/>`;
        hover.innerHTML = h;
      }
      tip.innerHTML = html; tip.style.opacity = 1;
      const pr = plot.getBoundingClientRect();
      let lx = e.clientX - pr.left + 14, ly = e.clientY - pr.top + 10;
      if (lx + tip.offsetWidth > pr.width) lx = e.clientX - pr.left - tip.offsetWidth - 14;
      tip.style.left = lx + 'px'; tip.style.top = Math.min(ly, pr.height - tip.offsetHeight) + 'px';
    });
    plot.addEventListener('pointerleave', () => { tip.style.opacity = 0; if (hover) hover.innerHTML = ''; });
    el.querySelector('.ch-tools').addEventListener('click', (e) => {
      const b = e.target.closest('[data-chart-act]'); if (!b) return;
      if (b.dataset.chartAct === 'table') { el.classList.toggle('show-table'); b.textContent = el.classList.contains('show-table') ? 'Chart' : 'Table'; }
      if (b.dataset.chartAct === 'svg') {
        const u = URL.createObjectURL(new Blob([svgString(spec, { standalone: true })], { type: 'image/svg+xml' }));
        const a = document.createElement('a'); a.href = u; a.download = (spec.title || 'chart').replace(/[^\w-]+/g, '-').toLowerCase() + '.svg'; a.click();
        setTimeout(() => URL.revokeObjectURL(u), 1000);
      }
    });
    el._spec = spec;
    return spec;
  }

  window.Charts = { PALETTE, TYPES, normalize, toJSON, mount, svgString, fmt, slices };
})();
