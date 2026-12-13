#!/usr/bin/env node
/* Makes dist/NeuroOS.exe on any computer:  node windows/build.mjs
 * Takes the official Windows builds of Node and Python (checked against their checksums), puts the app inside, and adds the icon.
 * --here makes the same thing for this computer instead, to try the launcher without Windows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), DIST = path.join(ROOT, 'dist'), CACHE = path.join(DIST, '.build'), HERE = process.argv.includes('--here');
const NODE = 'v26.13.1', PY = { v: '3.13.11', sha: '1ec066fb61ba5e8c73e29e048cd07c26850f74585e3a116005135b31b8004890' }, VERSION = '2.8.0';
const APP = ['ui', 'py', 'skills', 'scripts', 'server.mjs', 'mcp.mjs', 'terminal.mjs', 'start.mjs', '.env.example', 'windows/boot.cjs'];
fs.mkdirSync(CACHE, { recursive: true });
const sha = (b) => createHash('sha256').update(b).digest('hex'), run = (c, a, o) => execFileSync(c, a, { stdio: 'inherit', ...o });
async function get(url, name, want) {
  const f = path.join(CACHE, name); if (fs.existsSync(f) && (!want || sha(fs.readFileSync(f)) === want)) return f;
  console.log('  getting', url); const r = await fetch(url); if (!r.ok) throw new Error(`${url} answered ${r.status}`); const b = Buffer.from(await r.arrayBuffer());
  if (want && sha(b) !== want) throw new Error(`${name} does not match its checksum`); fs.writeFileSync(f, b); return f;
}
const base = `https://nodejs.org/dist/${NODE}/`, sums = fs.readFileSync(await get(base + 'SHASUMS256.txt', `node-${NODE}.txt`), 'utf8'), sumOf = (n) => { const l = sums.split('\n').find((x) => x.endsWith('  ' + n)); if (!l) throw new Error(`No checksum for ${n}`); return l.split(' ')[0]; };

/* a Node that may build .exe files: this one, or the official one when this one was made without it */
async function builder() {
  const c = process.config.variables; if (process.version === NODE && String(c.single_executable_application) !== 'false' && String(c.node_use_lief) !== 'false') return process.execPath;
  const os = { darwin: 'darwin', linux: 'linux', win32: 'win' }[process.platform];
  if (os === 'win') return get(base + `win-${process.arch}/node.exe`, 'node-build.exe', sumOf(`win-${process.arch}/node.exe`));
  const name = `node-${NODE}-${os}-${process.arch}`, bin = path.join(CACHE, name, 'bin', 'node'); if (fs.existsSync(bin)) return bin;
  const tgz = await get(base + name + '.tar.gz', name + '.tar.gz', sumOf(name + '.tar.gz')); run('tar', ['xzf', tgz, '-C', CACHE, `${name}/bin/node`]); fs.unlinkSync(tgz); return bin;
}

/* the app, as one packed list of files */
const files = new Map();
const add = (f, as) => { const s = fs.statSync(f); if (s.isDirectory()) { for (const n of fs.readdirSync(f).sort()) if (!/^(\.DS_Store|__pycache__)$/.test(n)) add(path.join(f, n), as + '/' + n); } else files.set(as, fs.readFileSync(f)); };
for (const a of APP) add(path.join(ROOT, ...a.split('/')), a);
if (!HERE) {
  const zip = await get(`https://www.python.org/ftp/python/${PY.v}/python-${PY.v}-embed-amd64.zip`, `python-${PY.v}.zip`, PY.sha), dir = path.join(CACHE, 'python');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir); if (process.platform === 'win32') run('tar', ['xf', zip, '-C', dir]); else run('unzip', ['-q', zip, '-d', dir]);
  const pth = fs.readdirSync(dir).find((n) => n.endsWith('._pth')); fs.writeFileSync(path.join(dir, pth), `${pth.replace('._pth', '.zip')}\r\n.\r\n..\\py\r\n`);       // where this Python looks for modules
  add(dir, 'python');
}
for (const [n, d] of files) if (/(^|\/)(\.env$|database\/|uploads\/)/.test(n) || /(sk-|gsk_|hf_|ghp_)[A-Za-z0-9]{20,}/.test(d.toString('latin1'))) if (!n.startsWith('python/')) throw new Error(`Stopped: ${n} looks private`);
const head = Buffer.from(JSON.stringify([...files].map(([n, d]) => [n, d.length]))), len = Buffer.alloc(4); len.writeUInt32LE(head.length);
const pack = Buffer.concat([len, head, ...files.values()]); fs.writeFileSync(path.join(CACHE, 'app.gz'), gzipSync(pack, { level: 9 })); fs.writeFileSync(path.join(CACHE, 'stamp.txt'), sha(pack));

const node = await builder(), out = path.join(DIST, HERE ? 'neuroos-here' : 'NeuroOS.exe'); let host = node;
if (!HERE) {
  /* the official node.exe with our name, our icon, and no black window */
  const src = await get(base + 'win-x64/node.exe', `node-${NODE}.exe`, sumOf('win-x64/node.exe')), lib = path.join(CACHE, 'node_modules', 'resedit');
  if (!fs.existsSync(lib)) {                                       // run inside the folder, so a path with spaces never reaches the Windows shell
    fs.writeFileSync(path.join(CACHE, 'package.json'), '{"private":true}');
    run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--silent', '--no-audit', '--no-fund', '--ignore-scripts', 'resedit@3.1.1'], { shell: process.platform === 'win32', cwd: CACHE });
  }
  const R = await import(pathToFileURL(path.join(lib, 'dist', 'index.js')).href), exe = R.NtExecutable.from(fs.readFileSync(src), { ignoreCert: true }), res = R.NtExecutableResource.from(exe);
  exe.newHeader.optionalHeader.subsystem = 2;
  const ico = R.Data.IconFile.from(fs.readFileSync(path.join(ROOT, 'windows', 'neuroos.ico'))), old = R.Resource.IconGroupEntry.fromEntries(res.entries), id = old.length ? old[0].id : 1, lang = old.length ? old[0].lang : 1033;
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, ico.icons.map((i) => i.data));
  const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0], [a, b, c] = VERSION.split('.').map(Number); vi.setFileVersion(a, b, c, 0, lang); vi.setProductVersion(a, b, c, 0, lang);
  for (const l of vi.getAllLanguagesForStringValues()) { vi.setStringValues(l, { FileDescription: 'NeuroOS', ProductName: 'NeuroOS', CompanyName: 'NeuroOS', OriginalFilename: 'NeuroOS.exe', InternalName: 'NeuroOS', FileVersion: VERSION, ProductVersion: VERSION, LegalCopyright: 'Contains Node.js and Python, under their own licences' }); }
  vi.outputToResourceEntries(res.entries); res.outputResource(exe); host = path.join(CACHE, 'host.exe'); fs.writeFileSync(host, Buffer.from(exe.generate()));
}
const cfg = path.join(CACHE, 'sea.json'); fs.writeFileSync(cfg, JSON.stringify({ main: path.join(ROOT, 'windows', 'launcher.mjs'), mainFormat: 'module', executable: host, output: out, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, assets: { app: path.join(CACHE, 'app.gz'), stamp: path.join(CACHE, 'stamp.txt') } }));
fs.rmSync(out, { force: true }); run(node, ['--build-sea', cfg]); if (HERE && process.platform === 'darwin') run('codesign', ['--sign', '-', '-f', out]);
console.log(`\n  ${out}  ${(fs.statSync(out).size / 1048576).toFixed(0)} MB, ${files.size} files inside`);
