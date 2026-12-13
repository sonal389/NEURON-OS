/* The inside of NeuroOS.exe. One file with Node, Python and the app in it, so nothing has to be installed.
 * It unpacks itself once into your user folder, then starts NeuroOS in its own window. Closing the window stops it.
 * Your brain, your files and your keys (database, uploads, .env) are never touched by an update.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { getAsset, getRawAsset } from 'node:sea';

const WIN = process.platform === 'win32', here = path.dirname(process.execPath);
// a "database" folder next to the .exe means: keep everything here (a USB stick, or the folder of an older NeuroOS)
const HOME = process.env.NEUROOS_HOME || (fs.existsSync(path.join(here, 'database')) ? here : path.join(WIN ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local') : path.join(os.homedir(), '.local', 'share'), 'NeuroOS'));
const LOG = path.join(HOME, 'database', 'neuroos.log');

fs.mkdirSync(path.dirname(LOG), { recursive: true });
try { fs.writeFileSync(LOG, `NeuroOS ${new Date().toISOString()}\n`); } catch { /* a second copy is starting */ }
const note = (d) => { try { fs.appendFileSync(LOG, d); } catch { /* no log then */ } return true; };
// there is no console window, so what would be printed goes to the log, and a problem opens it
for (const s of [process.stdout, process.stderr]) { const was = s.write.bind(s); s.write = (d, ...a) => { note(d); try { return was(d, ...a); } catch { return true; } }; s.on('error', () => {}); }
process.on('uncaughtException', (e) => { note(`\nNeuroOS stopped: ${e && e.stack ? e.stack : e}\n`); process.exit(1); });
process.on('exit', (code) => { if (code && WIN) try { spawn('notepad.exe', [LOG], { detached: true, stdio: 'ignore' }).unref(); } catch { /* the log is still there */ } });

function unpack() {
  const stamp = getAsset('stamp', 'utf8'), mark = path.join(HOME, '.program');
  try { if (fs.readFileSync(mark, 'utf8') === stamp) return; } catch { /* first start */ }
  const all = gunzipSync(Buffer.from(getRawAsset('app'))), n = all.readUInt32LE(0), list = JSON.parse(all.toString('utf8', 4, 4 + n)); let at = 4 + n;
  for (const [name, size] of list) {
    const to = path.join(HOME, ...name.split('/')), data = all.subarray(at, at + size); at += size;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try { fs.writeFileSync(to, data); } catch (e) { if (!fs.existsSync(to) || fs.statSync(to).size !== size) throw e; }      // Python is running: the same file is already there
  }
  fs.writeFileSync(mark, stamp);
}
unpack();
process.env.NEUROOS_APP = '1';
const py = path.join(HOME, 'python', 'python.exe'); if (WIN && fs.existsSync(py)) process.env.NEURON_PYTHON = py;
createRequire(path.join(HOME, 'start.mjs'))('./windows/boot.cjs')().catch((e) => { note(`\nNeuroOS could not start: ${e.stack || e}\n`); process.exit(1); });
