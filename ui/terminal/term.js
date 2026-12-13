/* A terminal emulator in plain JavaScript: enough of xterm for npm, git, vim, less, top and friends. */
(() => {
  'use strict';
  const MAC = /Mac/i.test(navigator.platform || navigator.userAgent), $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const post = async (u, b) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };

  /* ───────── colours ───────── */
  const BASE = ['#2A2C47', '#FF7A93', '#6EE7A0', '#F7D070', '#7CA6FF', '#C69CFF', '#67D9F5', '#D5D7EE', '#6B6E99', '#FF9DB0', '#95F5BC', '#FFE29A', '#A5C2FF', '#DDBFFF', '#98E9FF', '#FFFFFF'];
  const PAL = BASE.slice(); for (let i = 0; i < 216; i++) { const v = (n) => (n ? 55 + n * 40 : 0), h = (n) => v(n).toString(16).padStart(2, '0'); PAL.push('#' + h(Math.floor(i / 36)) + h(Math.floor(i / 6) % 6) + h(i % 6)); } for (let i = 0; i < 24; i++) PAL.push('#' + (8 + i * 10).toString(16).padStart(2, '0').repeat(3));
  const rgb = (r, g, b) => '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, x | 0)).toString(16).padStart(2, '0')).join('');

  /* ───────── how wide a character is ───────── */
  const ZERO = /^[\p{Mn}\p{Me}\p{Cf}]$/u, EMOJI = /^\p{Emoji_Presentation}$/u;
  function width(ch) {
    const c = ch.codePointAt(0); if (c < 0x300) return 1; if (c === 0xAD) return 1; if (ZERO.test(ch) || (c >= 0xFE00 && c <= 0xFE0F)) return 0;
    return (c >= 0x1100 && c <= 0x115F) || (c >= 0x2E80 && c <= 0x303E) || (c >= 0x3041 && c <= 0x33FF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0xA000 && c <= 0xA4CF) || (c >= 0xAC00 && c <= 0xD7A3) || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0xFE30 && c <= 0xFE6F) || (c >= 0xFF00 && c <= 0xFF60) || (c >= 0xFFE0 && c <= 0xFFE6) || (c >= 0x20000 && c <= 0x3FFFD) || EMOJI.test(ch) ? 2 : 1;
  }
  const LINES = { j: '┘', k: '┐', l: '┌', m: '└', n: '┼', q: '─', t: '├', u: '┤', v: '┴', w: '┬', x: '│', a: '▒', '`': '◆', f: '°', g: '±', '~': '·', o: '⎺', s: '⎽', h: '█', y: '≤', z: '≥', '{': 'π', '|': '≠', '}': '£' };

  /* ───────── the screen ─────────
   * A cell is [character, style]. A wide character is followed by an empty cell. Styles are shared objects. */
  const PLAIN = { key: '' };
  class Screen {
    constructor(cols, rows, reply, events) { this.reply = reply; this.on = events; this.cols = cols; this.rows = rows; this.styles = new Map([['', PLAIN]]); this.reset(); }
    reset() {
      this.x = this.y = 0; this.st = PLAIN; this.lines = this.blank(this.rows); this.gone = []; this.alt = null; this.top = 0; this.bot = this.rows - 1; this.saved = null; this.wrapNext = false;
      this.m = { wrap: true, show: true, app: false, keypad: false, paste: false, origin: false, insert: false, mouse: 0, sgr: false, focus: false }; this.g = ['B', 'B']; this.gi = 0; this.tabs = null; this.state = 0; this.buf = ''; this.last = ' '; this.dirty = new Set(); this.all = true;
    }
    row() { return Array.from({ length: this.cols }, () => [' ', PLAIN]); }
    blank(n) { return Array.from({ length: n }, () => this.row()); }
    touch(y) { this.dirty.add(y); }
    style(ch) { const s = { ...this.st, ...ch }; const key = ['fg', 'bg', 'bold', 'dim', 'ital', 'under', 'inv', 'hide', 'strike'].map((k) => (s[k] === undefined || s[k] === false ? '' : s[k])).join('|'); if (/^\|*$/.test(key)) { this.st = PLAIN; return; } let o = this.styles.get(key); if (!o) { if (this.styles.size > 4000) this.styles.clear(); o = { ...s, key }; this.styles.set(key, o); } this.st = o; }
    mk(bg) { const key = `|${bg}|||||||`; let o = this.styles.get(key); if (!o) { o = { bg, key }; this.styles.set(key, o); } return o; }
    wipe(y, a, b) { const l = this.lines[y], s = this.st.bg ? this.mk(this.st.bg) : PLAIN; for (let x = Math.max(0, a); x < Math.min(this.cols, b); x++) l[x] = [' ', s]; this.touch(y); }
    up(n = 1) { for (n = Math.min(n, this.rows); n > 0; n--) { const l = this.lines.splice(this.top, 1)[0]; if (!this.alt && this.top === 0) { this.gone.push(l); if (this.gone.length > 6000) this.gone.splice(0, 1000); } this.lines.splice(this.bot, 0, this.row()); if (this.st.bg) this.wipe(this.bot, 0, this.cols); } this.all = true; }
    down(n = 1) { for (n = Math.min(n, this.rows); n > 0; n--) { this.lines.splice(this.bot, 1); this.lines.splice(this.top, 0, this.row()); if (this.st.bg) this.wipe(this.top, 0, this.cols); } this.all = true; }
    feed() { if (this.y === this.bot) this.up(); else if (this.y < this.rows - 1) this.y++; }
    go(x, y) { this.touch(this.y); const o = this.m.origin; this.x = Math.max(0, Math.min(this.cols - 1, x)); this.y = Math.max(o ? this.top : 0, Math.min(o ? this.bot : this.rows - 1, y + (o ? this.top : 0))); this.wrapNext = false; this.touch(this.y); }
    put(ch) {
      if (this.g[this.gi] === '0' && LINES[ch]) ch = LINES[ch];
      const w = width(ch);
      if (!w) { const x = this.wrapNext ? this.x : this.x - 1, l = this.lines[this.y]; let p = x; if (p > 0 && l[p] && l[p][0] === '') p--; if (p >= 0 && l[p] && l[p][0].length < 12) { l[p] = [l[p][0] + ch, l[p][1]]; this.touch(this.y); } return; }
      if (this.wrapNext && this.m.wrap) { this.touch(this.y); this.x = 0; this.feed(); this.wrapNext = false; }
      if (w === 2 && this.x === this.cols - 1) { if (this.m.wrap) { this.x = 0; this.feed(); } else return; }
      const l = this.lines[this.y]; if (this.m.insert) { l.splice(this.x, 0, ...Array.from({ length: w }, () => [' ', PLAIN])); l.length = this.cols; }
      if (l[this.x][0] === '' && this.x) l[this.x - 1] = [' ', l[this.x - 1][1]]; if (l[this.x + w] && l[this.x + w][0] === '') l[this.x + w] = [' ', l[this.x + w][1]];
      l[this.x] = [ch, this.st]; if (w === 2) l[this.x + 1] = ['', this.st]; this.last = ch; this.touch(this.y);
      if (this.x + w >= this.cols) { this.x = this.cols - 1; this.wrapNext = true; } else this.x += w;
    }
    /* states: 0 text, 1 after ESC, 2 inside ESC [, 3 a title or other string, 4 that string's ESC, 5 choosing letters */
    write(t) {
      for (const ch of t) {
        const c = ch.codePointAt(0);
        if (this.state === 3) { if (c === 7) { this.string(); this.state = 0; } else if (c === 27) this.state = 4; else if (c === 24 || c === 26) this.state = 0; else if (this.buf.length < 4000) this.buf += ch; continue; }
        if (this.state === 4) { this.string(); this.state = ch === '\\' ? 0 : 1; if (this.state === 0) continue; }
        if (c < 32) { this.control(c); continue; }
        if (c === 127) continue;
        if (this.state === 0) { this.put(ch); continue; }
        if (this.state === 1) { this.escape(ch); continue; }
        if (this.state === 5) { this.g[this.buf === ')' ? 1 : 0] = ch; this.state = 0; continue; }
        if (c >= 0x40 && c <= 0x7E) { this.state = 0; this.csi(ch, this.buf); } else if (this.buf.length < 400) this.buf += ch;
      }
    }
    control(c) {
      if (c === 27) { this.state = 1; this.buf = ''; } else if (c === 13) { this.go0(); } else if (c >= 10 && c <= 12) { this.touch(this.y); this.feed(); this.wrapNext = false; this.touch(this.y); }
      else if (c === 8) { if (this.x) this.x--; this.wrapNext = false; this.touch(this.y); } else if (c === 9) { const n = Math.min(this.cols - 1, (Math.floor(this.x / 8) + 1) * 8); this.x = n; this.touch(this.y); }
      else if (c === 7) this.on.bell(); else if (c === 14) this.gi = 1; else if (c === 15) this.gi = 0; else if (c === 24 || c === 26) this.state = 0;
    }
    go0() { this.x = 0; this.wrapNext = false; this.touch(this.y); }
    escape(ch) {
      this.state = 0; this.buf = '';
      if (ch === '[') this.state = 2; else if (']P_^X'.includes(ch)) { this.state = 3; this.kind = ch; } else if ('()*+-./'.includes(ch)) { this.state = 5; this.buf = ch; } else if (ch === ' ' || ch === '#' || ch === '%') { this.state = 5; this.buf = '*'; this.g[2] = ''; }
      else if (ch === '7') this.save(); else if (ch === '8') this.restore(); else if (ch === 'D') this.feed(); else if (ch === 'E') { this.go0(); this.feed(); } else if (ch === 'M') { if (this.y === this.top) this.down(); else if (this.y) this.y--; this.all = true; }
      else if (ch === 'c') { const g = this.gone; this.reset(); this.gone = g; } else if (ch === '=') this.m.keypad = true; else if (ch === '>') this.m.keypad = false;
    }
    string() { const b = this.buf; this.buf = ''; if (this.kind !== ']') return; const i = b.indexOf(';'), n = b.slice(0, i), v = b.slice(i + 1); if (n === '0' || n === '2') this.on.title(v.slice(0, 80)); else if (v === '?' && (n === '10' || n === '11')) this.reply(`\x1b]${n};rgb:${n === '10' ? 'e4e4/e5e5/f7f7' : '0707/0808/1a1a'}\x1b\\`); }      // the clipboard command (52) is ignored on purpose
    save() { this.saved = { x: this.x, y: this.y, st: this.st, g: this.g.slice(), gi: this.gi, o: this.m.origin }; }
    restore() { const s = this.saved; this.touch(this.y); if (s) { this.x = Math.min(s.x, this.cols - 1); this.y = Math.min(s.y, this.rows - 1); this.st = s.st; this.g = s.g.slice(); this.gi = s.gi; this.m.origin = s.o; } else { this.x = this.y = 0; } this.wrapNext = false; this.touch(this.y); }
    csi(f, raw) {
      const mark = /^[<=>?]/.test(raw) ? raw[0] : '', mid = (raw.match(/[ -/]+$/) || [''])[0], body = raw.slice(mark.length, raw.length - mid.length), p = body.split(';').map((x) => parseInt(x, 10) || 0), n = Math.max(1, p[0] || 0);
      if (mid) { if (mid === '!' && f === 'p') { this.st = PLAIN; this.m.show = true; this.m.origin = false; this.m.insert = false; this.m.wrap = true; this.top = 0; this.bot = this.rows - 1; } return; }
      if (mark === '?') { if (f === 'h' || f === 'l') p.forEach((x) => this.mode(x, f === 'h')); else if (f === 'n' && p[0] === 6) this.reply(`\x1b[?${this.y + 1};${this.x + 1}R`); return; }
      if (mark === '>') { if (f === 'c') this.reply('\x1b[>0;276;0c'); return; } if (mark) return;
      const y0 = this.m.origin ? this.top : 0, l = this.lines[this.y];
      switch (f) {
        case 'A': this.up0(n); break; case 'B': case 'e': this.down0(n); break; case 'C': case 'a': this.to(this.x + n); break; case 'D': this.to(this.x - n); break;
        case 'E': this.down0(n); this.to(0); break; case 'F': this.up0(n); this.to(0); break; case 'G': case '`': this.to(n - 1); break; case 'H': case 'f': this.go((p[1] || 1) - 1, n - 1); break; case 'd': this.go(this.x, n - 1); break;
        case 'J': if (p[0] === 0) { this.wipe(this.y, this.x, this.cols); for (let y = this.y + 1; y < this.rows; y++) this.wipe(y, 0, this.cols); } else if (p[0] === 1) { this.wipe(this.y, 0, this.x + 1); for (let y = 0; y < this.y; y++) this.wipe(y, 0, this.cols); } else if (p[0] === 2) { for (let y = 0; y < this.rows; y++) this.wipe(y, 0, this.cols); } else if (p[0] === 3) { this.gone = []; this.on.forget(); } this.wrapNext = false; break;
        case 'K': this.wipe(this.y, p[0] === 0 ? this.x : 0, p[0] === 1 ? this.x + 1 : this.cols); this.wrapNext = false; break;
        case 'L': case 'M': if (this.y >= this.top && this.y <= this.bot) { const t = this.top, alt = this.alt; this.top = this.y; this.alt = alt || 1; if (f === 'L') this.down(n); else this.up(n); this.top = t; this.alt = alt; this.x = 0; this.wrapNext = false; } break;
        case 'P': l.splice(this.x, n); while (l.length < this.cols) l.push([' ', this.st.bg ? this.mk(this.st.bg) : PLAIN]); this.wrapNext = false; this.touch(this.y); break;
        case '@': l.splice(this.x, 0, ...Array.from({ length: Math.min(n, this.cols) }, () => [' ', this.st.bg ? this.mk(this.st.bg) : PLAIN])); l.length = this.cols; this.wrapNext = false; this.touch(this.y); break;
        case 'X': this.wipe(this.y, this.x, this.x + n); break; case 'S': { const a = this.alt; this.up(n); this.alt = a; break; } case 'T': this.down(n); break;
        case 'I': this.to((Math.floor(this.x / 8) + n) * 8); break; case 'Z': this.to((Math.ceil(this.x / 8) - n) * 8); break; case 'b': for (let i = 0; i < Math.min(n, 2000); i++) this.put(this.last); break;
        case 'r': { const a = (p[0] || 1) - 1, b = (p[1] || this.rows) - 1; if (a < b && b < this.rows) { this.top = a; this.bot = b; this.go(0, 0); } break; }
        case 'm': this.sgr(body); break; case 's': this.save(); break; case 'u': this.restore(); break; case 'c': this.reply('\x1b[?1;2c'); break;
        case 'n': if (p[0] === 5) this.reply('\x1b[0n'); else if (p[0] === 6) this.reply(`\x1b[${this.y - y0 + 1};${this.x + 1}R`); break;
        case 'h': case 'l': if (p.includes(4)) this.m.insert = f === 'h'; break; case 't': if (p[0] === 18) this.reply(`\x1b[8;${this.rows};${this.cols}t`); break;
      }
    }
    to(x) { this.x = Math.max(0, Math.min(this.cols - 1, x)); this.wrapNext = false; this.touch(this.y); }
    up0(n) { this.touch(this.y); this.y = Math.max(this.y >= this.top ? this.top : 0, this.y - n); this.wrapNext = false; this.touch(this.y); }
    down0(n) { this.touch(this.y); this.y = Math.min(this.y <= this.bot ? this.bot : this.rows - 1, this.y + n); this.wrapNext = false; this.touch(this.y); }
    mode(x, on) {
      const m = this.m;
      if (x === 1) m.app = on; else if (x === 6) { m.origin = on; this.go(0, 0); } else if (x === 7) m.wrap = on; else if (x === 25) { m.show = on; this.touch(this.y); } else if (x === 2004) m.paste = on; else if (x === 1004) m.focus = on;
      else if ([9, 1000, 1002, 1003].includes(x)) m.mouse = on ? x : 0; else if (x === 1006) m.sgr = on;
      else if (x === 47 || x === 1047 || x === 1049) {
        if (on && !this.alt) { if (x === 1049) this.save(); this.alt = { lines: this.lines, top: this.top, bot: this.bot }; this.lines = this.blank(this.rows); this.top = 0; this.bot = this.rows - 1; this.all = true; }
        else if (!on && this.alt) { this.lines = this.alt.lines; this.alt = null; this.top = 0; this.bot = this.rows - 1; this.fitLines(); if (x === 1049) this.restore(); this.all = true; }
      }
    }
    sgr(body) {
      const p = (body || '0').split(';'); let c = {};
      for (let i = 0; i < p.length; i++) {
        const sub = p[i].split(':'), v = parseInt(sub[0], 10) || 0;
        if (v === 0) { this.st = PLAIN; c = {}; } else if (v === 1) c.bold = 1; else if (v === 2) c.dim = 1; else if (v === 3) c.ital = 1; else if (v === 4) c.under = sub[1] === '0' ? 0 : 1; else if (v === 7) c.inv = 1; else if (v === 8) c.hide = 1; else if (v === 9) c.strike = 1; else if (v === 21) c.under = 1;
        else if (v === 22) { c.bold = 0; c.dim = 0; } else if (v === 23) c.ital = 0; else if (v === 24) c.under = 0; else if (v === 27) c.inv = 0; else if (v === 28) c.hide = 0; else if (v === 29) c.strike = 0;
        else if (v >= 30 && v <= 37) c.fg = v - 30; else if (v >= 90 && v <= 97) c.fg = v - 82; else if (v === 39) c.fg = undefined; else if (v >= 40 && v <= 47) c.bg = PAL[v - 40]; else if (v >= 100 && v <= 107) c.bg = PAL[v - 92]; else if (v === 49) c.bg = undefined;
        else if (v === 38 || v === 48 || v === 58) { let col; if (sub.length > 1) { const q = sub.slice(1).map(Number); col = q[0] === 5 ? PAL[q[1]] : rgb(...q.slice(-3)); } else if (+p[i + 1] === 5) { col = PAL[+p[i + 2]]; i += 2; } else if (+p[i + 1] === 2) { col = rgb(+p[i + 2], +p[i + 3], +p[i + 4]); i += 4; } if (v === 38) c.fg = col; else if (v === 48) c.bg = col; }
      }
      for (const k in c) if (c[k] === 0 && k !== 'fg') c[k] = undefined;
      this.style(c);
    }
    fitLines() { for (const l of this.lines) { while (l.length < this.cols) l.push([' ', PLAIN]); l.length = this.cols; } while (this.lines.length < this.rows) this.lines.push(this.row()); if (this.lines.length > this.rows) this.lines.length = this.rows; }
    resize(cols, rows) {
      if (cols === this.cols && rows === this.rows) return;
      if (!this.alt && rows < this.rows) { let drop = this.rows - rows; while (drop > 0 && this.lines.length - 1 > this.y) { this.lines.pop(); drop--; } while (drop-- > 0) { this.gone.push(this.lines.shift()); this.y--; } }
      this.cols = cols; this.rows = rows; this.fitLines(); if (this.alt) { const l = this.lines; this.lines = this.alt.lines; this.fitLines(); this.lines = l; }
      this.top = 0; this.bot = rows - 1; this.x = Math.min(this.x, cols - 1); this.y = Math.max(0, Math.min(this.y, rows - 1)); this.wrapNext = false; this.all = true;
    }
  }

  /* ───────── drawing ───────── */
  const css = (s, cur) => {
    let fg = typeof s.fg === 'number' ? PAL[s.bold && s.fg < 8 ? s.fg + 8 : s.fg] : s.fg, bg = s.bg; if (s.inv) { const a = fg || '#E4E5F7'; fg = bg || '#07081A'; bg = a; }
    return (cur ? '' : (fg ? `color:${fg};` : '') + (bg ? `background:${bg};` : '')) + (s.bold ? 'font-weight:600;' : '') + (s.dim ? 'opacity:.62;' : '') + (s.ital ? 'font-style:italic;' : '') + (s.hide ? 'visibility:hidden;' : '') + (s.under || s.strike ? `text-decoration:${s.under ? 'underline ' : ''}${s.strike ? 'line-through' : ''};` : '');
  };
  const URLS = /https?:\/\/[^\s"'<>`│┃|]+[^\s"'<>`│┃|.,;:!?)\]}]/g;
  function rowHTML(l, cur, blink) {
    let end = l.length; if (cur < 0) while (end > 0 && l[end - 1][0] === ' ' && !l[end - 1][1].bg && !l[end - 1][1].inv && !l[end - 1][1].under) end--; else while (end > cur + 1 && l[end - 1][0] === ' ' && l[end - 1][1] === PLAIN) end--;
    const text = l.slice(0, end).map((c) => c[0] || '​').join(''), links = []; if (text.includes('://')) { const at = []; for (let i = 0; i < end; i++) for (let k = 0; k < (l[i][0] || '​').length; k++) at.push(i); for (const m of text.matchAll(URLS)) links.push([at[m.index], at[m.index + m[0].length - 1], m[0].replace(/​/g, '')]); }
    let h = '', run = '', st = null, li = null; const flush = () => { if (run) { const c = css(st); h += c ? `<span style="${c}">${run}</span>` : run; run = ''; } };
    for (let i = 0; i < end; i++) {
      const [ch, s] = l[i], k = links.find((q) => i >= q[0] && i <= q[1]) || null;
      if (k !== li) { flush(); if (li) h += '</a>'; if (k) h += `<a href="${esc(k[2])}" target="_blank" rel="noopener noreferrer">`; li = k; }
      if (ch === '' && i !== cur) continue;
      if (i === cur) { flush(); const w = l[i + 1] && l[i + 1][0] === ''; h += `<i class="cur${blink ? ' blink' : ''}${w ? ' w' : ''}" style="${css(s, true)}">${esc(ch || ' ')}</i>`; continue; }
      if (s !== st) { flush(); st = s; }
      const wide = l[i + 1] && l[i + 1][0] === ''; run += wide ? `<i class="w">${esc(ch)}</i>` : ch.length > 1 || ch.charCodeAt(0) > 0x24F ? `<i>${esc(ch)}</i>` : esc(ch);
    }
    flush(); return h + (li ? '</a>' : '') || ' ';
  }

  /* ───────── one tab ───────── */
  const tabs = []; let active = null;
  class Tab {
    constructor(info) {
      Object.assign(this, info); this.name = 'Terminal'; this.el = document.createElement('div'); this.el.className = 'scr'; this.el.innerHTML = '<div class="out past"></div><div class="out now"></div><textarea class="key" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Terminal"></textarea>'; $('#screens').appendChild(this.el);
      this.past = $('.past', this.el); this.out = $('.now', this.el); this.key = $('.key', this.el); this.queue = ''; this.sending = false; this.rowsEl = []; this.hist = []; this.hi = -1; this.line = ''; this.cx = 0;
      this.s = new Screen(80, 24, (t) => { if (!this.replaying) this.send(t); }, { bell: () => { this.el.animate([{ background: 'rgba(139,124,255,.18)' }, { background: 'transparent' }], 160); }, title: (t) => { this.name = t.replace(/^.*@[^:]*:\s*/, '') || 'Terminal'; drawTabs(); }, forget: () => { this.past.textContent = ''; } });
      this.bind();
    }
    cell() { const m = document.createElement('div'); m.textContent = 'M'.repeat(50); m.style.cssText = 'position:absolute;visibility:hidden;width:auto'; this.out.appendChild(m); const r = m.getBoundingClientRect(); m.remove(); return [r.width / 50 || 7.8, r.height || 17]; }
    fit() { if (!this.el.classList.contains('on') || !this.el.clientWidth) return; const [w, h] = this.cell(), c = Math.max(20, Math.floor((this.el.clientWidth - 22) / w)), r = Math.max(4, Math.floor(this.el.clientHeight / h)); this.cw = w; this.ch = h; this.out.style.height = this.el.clientHeight + 'px'; if (c === this.s.cols && r === this.s.rows) return; this.s.resize(c, r); this.draw(); if (this.id) post('/resize', { id: this.id, cols: c, rows: r }).catch(() => {}); }
    async start(id) {
      this.over = false; if (!id) { try { const j = await post('/open', { cols: this.s.cols, rows: this.s.rows }); Object.assign(this, j); } catch (e) { this.over = true; this.put(`\r\n${e.message}\r\n`); return; } }
      let first = !!id;
      try {
        const r = await fetch('/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: this.id }) }); if (!r.ok) throw new Error('ended');
        const rd = r.body.getReader(), dec = new TextDecoder();
        for (;;) { const { value, done } = await rd.read(); if (done) break; this.replaying = first; this.put(dec.decode(value, { stream: true })); this.replaying = false; if (first) { first = false; const { cols, rows } = this.s; await post('/resize', { id: this.id, cols: cols - 1, rows }).catch(() => {}); post('/resize', { id: this.id, cols, rows }).catch(() => {}); } }
      } catch { /* the server went away */ }
      this.over = true; this.s.m.show = true; this.put('\r\n\x1b[0;2m[Finished. Press Enter for a new one]\x1b[0m\r\n'); drawTabs();
    }
    put(t) { this.s.write(this.full ? t : t.replace(/\r?\n/g, '\r\n')); if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }
    send(t) { if (!this.id || this.over) return; this.queue += t; if (this.sending) return; this.sending = true; (async () => { while (this.queue) { const d = this.queue; this.queue = ''; try { await post('/input', { id: this.id, data: d }); } catch { break; } } this.sending = false; })(); }
    draw() {
      const s = this.s, o = this.out, near = this.el.scrollHeight - this.el.scrollTop - this.el.clientHeight < 30;
      while (this.rowsEl.length < s.rows) { const d = document.createElement('div'); o.appendChild(d); this.rowsEl.push(d); s.all = true; } while (this.rowsEl.length > s.rows) { this.rowsEl.pop().remove(); s.all = true; }
      if (s.gone.length) { const f = document.createDocumentFragment(); for (const l of s.gone.slice(-5000)) { const d = document.createElement('div'); d.innerHTML = rowHTML(l, -1); f.appendChild(d); } this.past.appendChild(f); s.gone = []; let extra = this.past.children.length - 5000; while (extra-- > 0) this.past.firstChild.remove(); }
      this.past.hidden = !!s.alt;                                  // a full-screen program has the window to itself
      if (s.all) for (let y = 0; y < s.rows; y++) s.dirty.add(y); if (this.cy !== s.y) s.dirty.add(this.cy); s.dirty.add(s.y); this.cy = s.y;
      for (const y of s.dirty) if (y < s.rows) { const h = rowHTML(s.lines[y], y === s.y && s.m.show ? s.x : -1, true), d = this.rowsEl[y]; if (d._h !== h) { d._h = h; d.innerHTML = h; } } s.dirty.clear(); s.all = false;
      const at = this.rowsEl[s.y]; if (at) { this.key.style.top = this.out.offsetTop + at.offsetTop + 'px'; this.key.style.left = 10 + s.x * (this.cw || 7.8) + 'px'; }
      if (near || this.stick) { this.el.scrollTop = this.el.scrollHeight; this.stick = false; }
    }
    type(t) { this.stick = true; if (this.over) { if (/[\r\n]/.test(t)) { this.s.reset(); this.s.all = true; this.start(); drawTabs(); } return; } if (this.full) this.send(t); else this.edit(t); }
    /* on Windows the shell has no line editor of its own here, so the line is edited on this side and sent on Enter */
    edit(t) {
      const back = (n) => (n > 0 ? `\x1b[${n}D` : ''), show = (l, c) => { this.put(back(this.cx) + '\x1b[J' + l + back([...l].length - c)); this.line = l; this.cx = c; }, a = [...this.line];
      if (t === '\x1b[A' || t === '\x1b[B' || t === '\x1bOA' || t === '\x1bOB') { this.hi = Math.max(-1, Math.min(this.hist.length - 1, this.hi + (/A$/.test(t) ? 1 : -1))); const l = this.hi < 0 ? '' : this.hist[this.hi]; show(l, [...l].length); return; }
      if (/^\x1b[\[O]D$/.test(t)) { if (this.cx) { this.cx--; this.put(back(1)); } return; } if (/^\x1b[\[O]C$/.test(t)) { if (this.cx < a.length) { this.cx++; this.put('\x1b[C'); } return; }
      if (/^\x1b[\[O]H$/.test(t) || t === '\x01') { show(this.line, 0); return; } if (/^\x1b[\[O]F$/.test(t) || t === '\x05') { show(this.line, a.length); return; }
      if (t === '\x7f') { if (this.cx) { a.splice(this.cx - 1, 1); show(a.join(''), this.cx - 1); } return; } if (t === '\x1b[3~') { a.splice(this.cx, 1); show(a.join(''), this.cx); return; }
      if (t === '\x03') { this.put('^C\r\n'); this.line = ''; this.cx = 0; post('/stop', { id: this.id }).catch(() => {}); return; } if (t === '\x0c') { this.put('\x1b[2J\x1b[H' + this.line); return; } if (t[0] === '\x1b') return;
      for (const part of t.replace(/\r\n?/g, '\n').split(/(\n)/)) { if (part === '\n') { const l = this.line; this.put('\r\n'); this.line = ''; this.cx = 0; this.hi = -1; if (l.trim() && this.hist[0] !== l) this.hist.unshift(l); this.send(l + (this.windows ? '\r\n' : '\n')); } else if (part) { const c = [...part.replace(/[\x00-\x1f]/g, '')], b = [...this.line]; b.splice(this.cx, 0, ...c); show(b.join(''), this.cx + c.length); } }
    }
    paste(t) { t = t.replace(/\x1b\[20[01]~/g, '').replace(/\r\n?|\n/g, this.full ? '\r' : '\n'); this.type(this.full && this.s.m.paste ? `\x1b[200~${t}\x1b[201~` : t); }
    bind() {
      const k = this.key, sel = () => String(getSelection()); let composing = false;
      this.el.addEventListener('mouseup', () => { if (!sel()) k.focus({ preventScroll: true }); }); k.addEventListener('focus', () => { this.el.classList.add('focus'); if (this.s.m.focus) this.send('\x1b[I'); }); k.addEventListener('blur', () => { this.el.classList.remove('focus'); if (this.s.m.focus) this.send('\x1b[O'); });
      k.addEventListener('compositionstart', () => { composing = true; }); k.addEventListener('compositionend', (e) => { composing = false; k.value = ''; if (e.data) this.type(e.data); });
      k.addEventListener('input', (e) => { if (composing || e.isComposing) return; const v = k.value; k.value = ''; if (v) this.type(v.replace(/\n/g, '\r')); });
      k.addEventListener('paste', (e) => { e.preventDefault(); this.paste(e.clipboardData.getData('text/plain')); });
      k.addEventListener('copy', (e) => { if (sel()) { e.preventDefault(); e.clipboardData.setData('text/plain', sel().replace(/[  ]+$/gm, '')); } });
      k.addEventListener('keydown', (e) => {
        if (composing || e.isComposing || e.keyCode === 229) return; const K = e.key, cmd = MAC ? e.metaKey : e.ctrlKey && e.shiftKey, m = 1 + (e.shiftKey ? 1 : 0) + (e.altKey ? 2 : 0) + (e.ctrlKey ? 4 : 0), go = (t) => { e.preventDefault(); this.type(t); };
        if (cmd && /^[ck]$/i.test(K)) { if (K.toLowerCase() === 'k') { e.preventDefault(); this.s.gone = []; this.s.on.forget(); this.full ? this.type('\x0c') : this.edit('\x0c'); } else if (!MAC && sel()) { e.preventDefault(); document.execCommand('copy'); } return; }
        if (cmd && K.toLowerCase() === 't') { e.preventDefault(); add(); return; } if (e.metaKey) return;
        if (!MAC && e.ctrlKey && !e.shiftKey && K.toLowerCase() === 'c' && sel()) { document.execCommand('copy'); getSelection().removeAllRanges(); e.preventDefault(); return; } if (!MAC && e.ctrlKey && K.toLowerCase() === 'v') return;
        const A = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' }[K];
        if (A) { if (e.shiftKey && m === 2 && (K === 'ArrowUp' || K === 'ArrowDown')) { e.preventDefault(); this.el.scrollTop += K === 'ArrowUp' ? -40 : 40; return; } if (e.altKey && (A === 'C' || A === 'D')) return go(A === 'C' ? '\x1bf' : '\x1bb'); return go(m > 1 ? `\x1b[1;${m}${A}` : this.s.m.app ? `\x1bO${A}` : `\x1b[${A}`); }
        const T = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 }[K]; if (T) { if (e.shiftKey && /^Page/.test(K)) { e.preventDefault(); this.el.scrollTop += (K === 'PageUp' ? -1 : 1) * this.el.clientHeight; return; } return go(m > 1 ? `\x1b[${T};${m}~` : `\x1b[${T}~`); }
        const F = { F1: 'P', F2: 'Q', F3: 'R', F4: 'S' }[K]; if (F) return go(m > 1 ? `\x1b[1;${m}${F}` : `\x1bO${F}`);
        if (K === 'Enter') return go(e.altKey ? '\x1b\r' : '\r'); if (K === 'Backspace') return go(e.altKey ? '\x1b\x7f' : e.ctrlKey ? '\x08' : '\x7f'); if (K === 'Tab') return go(e.shiftKey ? '\x1b[Z' : '\t'); if (K === 'Escape') { e.stopPropagation(); return go('\x1b'); }
        if (e.ctrlKey && !e.altKey && K.length === 1) { const c = K.toUpperCase().charCodeAt(0); if (c >= 64 && c <= 95) return go(String.fromCharCode(c - 64)); if (K === ' ') return go('\x00'); if (K === '/') return go('\x1f'); if (K === '?') return go('\x7f'); return; }
        if (e.altKey && !MAC && K.length === 1) return go('\x1b' + K);
      });
      const mouse = (e, b, up) => { const s = this.s; if (!s.m.mouse || e.shiftKey || !this.rowsEl[0]) return false; const r = this.rowsEl[0].getBoundingClientRect(), x = Math.max(1, Math.min(s.cols, Math.floor((e.clientX - r.left) / this.cw) + 1)), y = Math.max(1, Math.min(s.rows, Math.floor((e.clientY - r.top) / this.ch) + 1)); e.preventDefault(); this.send(s.m.sgr ? `\x1b[<${b};${x};${y}${up ? 'm' : 'M'}` : `\x1b[M${String.fromCharCode(32 + (up ? 3 : b), 32 + Math.min(x, 94), 32 + Math.min(y, 94))}`); return true; };
      this.el.addEventListener('mousedown', (e) => { if (!e.target.closest('a')) mouse(e, e.button, false); }); this.el.addEventListener('mouseup', (e) => { if (!e.target.closest('a')) mouse(e, e.button, true); });
      this.el.addEventListener('wheel', (e) => { const u = e.deltaY < 0; if (mouse(e, u ? 64 : 65, false)) return; if (this.s.alt) { e.preventDefault(); this.send((this.s.m.app ? '\x1bO' : '\x1b[') + (u ? 'A' : 'B')); } }, { passive: false });
    }
  }

  /* ───────── tabs ───────── */
  function drawTabs() { $('#tabs').innerHTML = tabs.map((t, i) => `<div class="tab ${t === active ? 'on' : ''} ${t.over ? 'over' : ''}"><button role="tab" aria-selected="${t === active}" data-i="${i}">${esc(t.name)}</button><button class="x" data-x="${i}" aria-label="Close">×</button></div>`).join('') + `<button id="new" title="New terminal (${MAC ? '⌘T' : 'Ctrl+Shift+T'})" aria-label="New terminal">+</button>`; }
  function show(t) { active = t; for (const x of tabs) x.el.classList.toggle('on', x === t); drawTabs(); if (t) { t.fit(); t.stick = true; t.s.all = true; t.draw(); t.key.focus({ preventScroll: true }); } }
  function add(info) { const t = new Tab(info || { full: true }); tabs.push(t); show(t); t.start(info && info.id); return t; }
  $('#tabs').addEventListener('click', (e) => { const i = e.target.closest('[data-i]'), x = e.target.closest('[data-x]'); if (x) { const t = tabs[+x.dataset.x]; if (t.id && !t.over) post('/close', { id: t.id }).catch(() => {}); t.el.remove(); tabs.splice(tabs.indexOf(t), 1); if (!tabs.length) add(); else show(t === active ? tabs[Math.max(0, +x.dataset.x - 1)] : active); } else if (i) show(tabs[+i.dataset.i]); else if (e.target.closest('#new')) add(); });
  new ResizeObserver(() => active && active.fit()).observe($('#screens'));
  addEventListener('focus', () => active && active.key.focus({ preventScroll: true }));
  addEventListener('message', (e) => { if (e.source === parent && e.data === 'show' && active) { active.fit(); active.key.focus({ preventScroll: true }); } });      // the only thing the main page can say
  post('/list').then(({ tabs: l }) => { if (l.length) { l.forEach((x) => add(x)); show(tabs[0]); } else add(); }).catch((e) => { $('#screens').innerHTML = `<div class="note">${esc(e.message)}</div>`; });
  window.__term = { tabs, get active() { return active; } };
})();
