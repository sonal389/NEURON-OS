#!/usr/bin/env node
/* Starts NeuroOS on any computer and opens its window.  node start.mjs [--browser | --no-window]
 * Used by "Start NeuroOS.bat" (Windows), "Start NeuroOS.command" (Mac) and start-neuroos.sh (Linux).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url)), WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
process.chdir(ROOT);
for (const d of ['database', 'uploads']) fs.mkdirSync(path.join(ROOT, d), { recursive: true });
const env = path.join(ROOT, '.env'); if (!fs.existsSync(env)) { const e = path.join(ROOT, '.env.example'); if (fs.existsSync(e)) fs.copyFileSync(e, env); else fs.writeFileSync(env, 'PORT=5757\nDEFAULT_PROVIDER=free\n'); }      // a web upload can lose files whose name starts with a dot
const port = Number((fs.readFileSync(env, 'utf8').match(/^PORT=(\d+)/m) || [])[1]) || 5757, url = `http://127.0.0.1:${port}/`;
const up = async () => { try { const r = await fetch(url + 'api/config', { signal: AbortSignal.timeout(2500) }); return (await r.json()).version || 0; } catch { return 0; } };
const run = (cmd, args, opt = {}) => new Promise((ok) => { const c = spawn(cmd, args, { detached: true, stdio: 'ignore', ...opt }); c.on('error', () => ok(false)); c.on('spawn', () => { c.unref(); ok(true); }); });

/* inside NeuroOS.exe there is nothing else to close, so the window has its own browser profile and closing it stops NeuroOS */
const EXE = process.env.NEUROOS_APP === '1';
function appWindow(app) {
  const profile = path.join(ROOT, 'window'), c = spawn(app, [`--app=${url}`, `--user-data-dir=${profile}`, '--start-maximized', '--no-first-run', '--no-default-browser-check', '--disable-background-mode'], { detached: true, stdio: 'ignore' });
  // the browser keeps this file exactly as long as a window of ours is open, also when an older one took this one over
  const open = () => { try { if (WIN) return fs.existsSync(path.join(profile, 'lockfile')); process.kill(Number(fs.readlinkSync(path.join(profile, 'SingletonLock')).split('-').pop()), 0); return true; } catch { return false; } };
  const watch = () => setTimeout(() => (open() ? watch() : process.emit('SIGTERM')), 1500);                       // a moment first: the last changes are still being saved
  return new Promise((ok) => { c.on('error', () => ok(false)); c.on('spawn', () => ok(true)); c.on('exit', watch); });
}

/* its own window without tabs when Edge or Chrome is here, otherwise the usual browser */
async function openWindow() {
  if (process.argv.includes('--no-window')) return;
  const E = process.env, plain = process.argv.includes('--browser');
  const apps = WIN ? [E['ProgramFiles(x86)'], E.ProgramFiles, E.LOCALAPPDATA].filter(Boolean).flatMap((d) => [path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')])
    : MAC ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const app = plain ? null : apps.find((f) => fs.existsSync(f));
  if (app && EXE && (await appWindow(app))) return;
  if (app && (await run(app, [`--app=${url}`, '--start-maximized']))) return;
  if (WIN) await run('cmd', ['/c', 'start', '""', url], { windowsVerbatimArguments: true, windowsHide: true }); else await run(MAC ? 'open' : 'xdg-open', [url]);
}

console.log('\n  NeuroOS is starting…');
if (await up()) { console.log('  It was already running, so here is its window.\n'); await openWindow(); setTimeout(() => process.exit(0), 500); }
else {
  await import('./server.mjs');
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((ok) => setTimeout(ok, 250));
  await openWindow();
  console.log(`  Ready. If no window opened, go to ${url} in your browser.\n\n  Keep this window open while you use NeuroOS. Close it to stop.\n`);
}
