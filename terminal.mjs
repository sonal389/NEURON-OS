/* The Terminal tab's own little server: a real shell on this computer.
 *
 * It is separate from the rest of NeuroOS on purpose. The main page shows AI answers and loads a few scripts from the
 * internet, so it must never be able to run commands. This page lives on its own address (another port), loads nothing
 * but its own two files, and only answers requests that come from itself. The browser keeps the two apart, so only
 * what you type here reaches the shell: not the AI, not an MCP assistant, not another website.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const WIN = process.platform === 'win32', KEEP = 400_000, MOST = 8;
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/term.js': ['term.js', 'text/javascript; charset=utf-8'], '/term.css': ['term.css', 'text/css; charset=utf-8'] };

export function createTerminal({ root, findPython, appPort }) {
  const sessions = new Map(); let starting = null, server = null;

  function open({ cols = 80, rows = 24 }) {
    if (sessions.size >= MOST) throw new Error(`Close a tab first. ${MOST} at once is the most`);
    cols = Math.max(10, Math.min(1000, cols | 0)); rows = Math.max(2, Math.min(500, rows | 0));
    const shell = WIN ? process.env.ComSpec || 'cmd.exe' : [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].find((f) => f && fs.existsSync(f));
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'NeuroOS', LANG: /utf-?8/i.test(process.env.LANG || '') ? process.env.LANG : 'en_US.UTF-8', PATH: `${process.env.PATH || ''}${path.delimiter}${path.dirname(process.execPath)}` };
    for (const k of Object.keys(env)) if (/^(NEURON_|npm_|INIT_CWD$)/.test(k)) delete env[k];
    const py = WIN ? null : findPython(), full = !!py, opt = { cwd: os.homedir(), env, windowsHide: true };
    const ch = full ? spawn(py[0], [...py.slice(1), path.join(root, 'py', 'term.py'), shell, String(cols), String(rows)], opt)
      : WIN ? spawn(shell, ['/Q', '/K', 'chcp 65001>nul'], { ...opt, env: { ...env, FORCE_COLOR: '1', npm_config_color: 'always', PROMPT: '$P$G ' } }) : spawn(shell, ['-i'], opt);
    const s = { id: randomBytes(9).toString('hex'), ch, full, keep: [], size: 0, readers: new Set(), over: false };
    sessions.set(s.id, s);
    const out = (d) => {
      s.keep.push(d); s.size += d.length; while (s.size > KEEP && s.keep.length > 1) s.size -= s.keep.shift().length;
      for (const r of s.readers) if (!r.write(d) && r.writableLength > 2_000_000) { ch.stdout.pause(); r.once('drain', () => ch.stdout.resume()); r.once('close', () => ch.stdout.resume()); }
    };
    ch.stdout.on('data', out); ch.stderr.on('data', out); ch.stdin.on('error', () => {});
    ch.on('error', (e) => { out(Buffer.from(`\r\nThe terminal could not start: ${e.message}\r\n`)); end(); });
    const end = () => { if (s.over) return; s.over = true; for (const r of s.readers) r.end(); s.readers.clear(); setTimeout(() => sessions.delete(s.id), 2000); };
    ch.on('close', end);
    return s;
  }
  const frame = (k, d) => { const h = Buffer.alloc(5); h.write(k, 0, 'latin1'); h.writeUInt32BE(d.length, 1); return Buffer.concat([h, d]); };
  const type = (s, text) => { const d = Buffer.from(text, 'utf8'); s.ch.stdin.write(s.full ? frame('i', d) : d); };
  /* without a real terminal there is no Ctrl+C, so stop whatever the shell is running */
  function stop(s) {
    if (s.full) { type(s, '\x03'); return; }
    if (WIN) spawn('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${Number(s.ch.pid)}' | ForEach-Object { taskkill /PID $_.ProcessId /T /F }`], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    else spawn('pkill', ['-INT', '-P', String(s.ch.pid)], { stdio: 'ignore' }).on('error', () => {});
  }
  const close = (s) => { if (s.full) s.ch.stdin.end(); else if (WIN) spawn('taskkill', ['/PID', String(s.ch.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); else s.ch.kill('SIGHUP'); };

  async function read(req) { let t = '', n = 0; for await (const c of req) { n += c.length; if (n > 2e6) throw new Error('Too much at once'); t += c.toString('latin1'); } return JSON.parse(Buffer.from(t, 'latin1').toString('utf8') || '{}'); }
  const start = () => (starting = starting || new Promise((ok, fail) => {
    server = http.createServer(async (req, res) => {
      const port = server.address().port, host = `127.0.0.1:${port}`, say = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
      try {
        if (req.headers.host !== host) return say(403, { error: 'Wrong address' });
        if (req.method === 'GET') {
          const f = FILES[req.url.split('?')[0]]; if (!f) return say(404, { error: 'Not found' });
          res.writeHead(200, { 'content-type': f[1], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin',
            'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors http://127.0.0.1:${appPort()} http://localhost:${appPort()}` });
          return fs.createReadStream(path.join(root, 'ui', 'terminal', f[0])).pipe(res);
        }
        // every command must come from this page itself; browsers always say where a POST comes from
        if (req.method !== 'POST' || req.headers.origin !== `http://${host}` || !/^application\/json/.test(req.headers['content-type'] || '')) return say(403, { error: 'Only the terminal page can do this' });
        const b = await read(req), s = sessions.get(String(b.id || ''));
        if (req.url === '/open') { const n = open(b); return say(200, { id: n.id, full: n.full, windows: WIN }); }
        if (req.url === '/list') return say(200, { tabs: [...sessions.values()].filter((x) => !x.over).map((x) => ({ id: x.id, full: x.full, windows: WIN })) });
        if (!s || s.over) return say(404, { error: 'That terminal has ended' });
        if (req.url === '/stream') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }); res.write(Buffer.concat(s.keep)); s.readers.add(res); res.on('close', () => s.readers.delete(res)); return; }
        if (req.url === '/input') { type(s, String(b.data || '')); return say(200, {}); }
        if (req.url === '/resize') { if (s.full) s.ch.stdin.write(frame('r', Buffer.from(`${b.cols | 0} ${b.rows | 0}`))); return say(200, {}); }
        if (req.url === '/stop') { stop(s); return say(200, {}); }
        if (req.url === '/close') { close(s); return say(200, {}); }
        return say(404, { error: 'Not found' });
      } catch (e) { if (!res.headersSent) say(400, { error: e.message }); else res.end(); }
    });
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => ok(server.address().port));
  }));
  return { start, stop: () => { for (const s of sessions.values()) close(s); } };
}
