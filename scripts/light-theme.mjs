#!/usr/bin/env node
/* Makes ui/light.css from the dark look:  node scripts/light-theme.mjs
 * The app is designed in the dark. This flips every colour in styles.css, theme.css and tasks.css to its light partner
 * (dark surfaces become white, white text becomes ink, violet stays violet), so the two looks never drift apart.
 * What needs a human eye is written by hand at the end.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui'), L = '[data-theme="light"]';
const SKIP = /\.gate|#gate|\.nv|\.warp|\.tf|\.tc|look-(dark|light)|^(from|to|\d)/;      // the film and the folder look the same in both
const PROPS = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left)|border-color|border-(top|right|bottom|left)-color|box-shadow|text-shadow|fill|stroke|outline|outline-color|caret-color|scrollbar-color|-webkit-text-fill-color|filter)$/;
const COLOR = /rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g;

function parse(t) {
  if (t[0] === '#') { let h = t.slice(1); if (h.length < 5) h = [...h].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1); }
  const v = t.slice(t.indexOf('(') + 1, -1).split(/[,/\s]+/).filter(Boolean).map(Number); return v.some(Number.isNaN) ? null : [v[0], v[1], v[2], v[3] == null ? 1 : v[3]];
}
const hsl = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const x = Math.max(r, g, b), n = Math.min(r, g, b), l = (x + n) / 2, d = x - n; if (!d) return [245, 0, l]; const h = x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, d / (1 - Math.abs(2 * l - 1)), l]; };
const out = (h, s, l, a) => { const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }, c = [f(0), f(8), f(4)]; return a >= 0.995 ? '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('') : `rgba(${c.join(', ')}, ${+a.toFixed(3)})`; };

/* a surface strong enough to carry white text in both looks: buttons, the chosen tab */
const loud = (v) => /var\(--btn\)/.test(v) || (v.match(COLOR) || []).some((t) => { const c = parse(t); if (!c) return false; const [, s, l] = hsl(c); return c[3] >= 0.5 && s > 0.4 && l > 0.28 && l < 0.72; });
const ink = (t) => { const c = parse(t); if (!c) return t; const [h, s, l] = hsl(c); if (l < 0.5) return t; return s < 0.25 || l > 0.95 ? out(247, 0.42, 0.17 + (1 - l) * 0.5, c[3]) : out(h, Math.min(0.8, s), 0.36, c[3]); };
const surface = (t, isLoud) => {
  const c = parse(t); if (!c) return t; const [h, s, l] = hsl(c), a = c[3];
  if (isLoud && s > 0.4 && l > 0.2 && l < 0.75) return out(h, s, Math.max(l, 0.55), Math.max(a, 0.95));
  if (l > 0.9 && a < 0.5) return out(247, 0.5, 0.42, Math.min(0.5, a * 1.1));              // a white veil becomes a violet one
  if (l < 0.3) return s > 0.1 || l < 0.12 ? out(245, 0.75, 0.985 - l * 0.12, Math.min(1, a * 1.06)) : t;
  return t;
};
const line = (t) => { const c = parse(t); if (!c) return t; const [h, s, l] = hsl(c), a = c[3]; return l > 0.9 ? out(247, 0.45, 0.45, Math.min(0.6, a * 1.7)) : s > 0.2 && l > 0.6 ? out(h, s * 0.75, 0.56, Math.min(1, a * 1.15)) : l < 0.2 ? out(245, 0.5, 0.86, a) : t; };
const shadow = (t) => { const c = parse(t); if (!c) return t; const [h, s, l] = hsl(c), a = c[3]; return l < 0.12 ? out(247, 0.5, 0.35, a * 0.28) : l > 0.95 ? t : out(h, s, l, a * 0.55); };

function flip(prop, v, isLoud) {
  const each = (f) => v.replace(COLOR, f);
  if (/^(color|fill|caret-color|-webkit-text-fill-color|stroke)$/.test(prop)) return isLoud && prop === 'color' && /#fff\b|#ffffff/i.test(v) ? v : each(ink);
  if (prop === 'box-shadow' || prop === 'text-shadow' || prop === 'filter') return each(shadow);
  if (prop.startsWith('background')) return each((t) => surface(t, isLoud));
  return each(line);
}
function rules(css, at = '') {
  const res = []; css = css.replace(/\/\*[\s\S]*?\*\//g, ''); let i = 0;
  while (i < css.length) {
    const o = css.indexOf('{', i); if (o < 0) break; const head = css.slice(i, o).split(';').pop().trim(); let d = 1, k = o + 1; while (k < css.length && d) { if (css[k] === '{') d++; else if (css[k] === '}') d--; k++; }
    const inner = css.slice(o + 1, k - 1); i = k;
    if (/^@(media|supports)/.test(head)) res.push(...rules(inner, head)); else if (head[0] !== '@') res.push({ at, head, inner });
  }
  return res;
}
const splitTop = (s, sep) => { const r = []; let d = 0, a = 0; for (let i = 0; i < s.length; i++) { if (s[i] === '(') d++; else if (s[i] === ')') d--; else if (s[i] === sep && !d) { r.push(s.slice(a, i)); a = i + 1; } } r.push(s.slice(a)); return r.map((x) => x.trim()).filter(Boolean); };
const scope = (sel) => (/^html\b/.test(sel) ? sel.replace('html', `html:where(${L})`) : `:where(${L}) ${sel}`);      // :where adds no weight, so every rule keeps its rank

let css = '/* NeuroOS in the light. Made by scripts/light-theme.mjs, so change it there. */\n';
for (const file of ['styles.css', 'theme.css', 'tasks.css']) for (const { at, head, inner } of rules(fs.readFileSync(path.join(UI, file), 'utf8'))) {
  const sels = splitTop(head, ',').filter((s) => !SKIP.test(s) && s !== ':root'); if (!sels.length) continue;
  const all = splitTop(inner, ';').map((d) => { const j = d.indexOf(':'); return [d.slice(0, j).trim(), d.slice(j + 1).trim()]; }), isLoud = all.some(([p, v]) => p.startsWith('background') && loud(v));
  const own = all.filter(([p]) => PROPS.test(p)).map(([p, v]) => `${p}: ${flip(p, v, isLoud)}`); if (!own.length) continue;
  const rule = `${sels.map(scope).join(', ')} { ${own.join('; ')}; }`; css += at ? `${at} { ${rule} }\n` : rule + '\n';
}
css += fs.readFileSync(path.join(UI, 'light.hand.css'), 'utf8');
fs.writeFileSync(path.join(UI, 'light.css'), css); console.log(`ui/light.css · ${(css.length / 1024).toFixed(0)} KB`);
