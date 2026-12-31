// Updates. The panel runs this with the runtime's Node:
//   node server/update.js check      each time it opens, and when the Studio is opened: is there a newer release?
//   node server/update.js install    after "Update now"
// check reads latest.json of the newest release. install downloads that release's app zip, checks it, starts it once to see
// that it runs, puts it in versions/<version> beside this one, and points Premiere's panel folder (a link) at it. The files
// in use are never changed, so when anything goes wrong the version that is there stays.
// One JSON line per step: { state, version, ... }. check says one of
//   current      nothing newer (or no internet: offline)
//   offer        there is a newer one. kind: 'fix' when only the last number went up, which can wait, else 'release'.
//                setup: it needs programs this PC doesn't have yet, which only the new installer brings.
//                busy: the Studio is open or captions are being made, so not now. have, size, notes
// install ends with one of
//   updated      the new version is in place; the panel loads itself again
//   waiting      the Studio is open or captions are being made
//   current      it is not offered any more
//   error        it didn't work; nothing was changed
// latest.json: { version, runtime, file, size, sha256, notes } (installer/build.mjs makes it with the release)
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), VERSIONS = path.dirname(APP), HOME = path.dirname(VERSIONS);
const PORT = +(process.env.CFX_PORT || 8796);
const CHECK_MS = 2500, STALL_MS = 20000, START_MS = 30000;       // no answer · a download standing still · the new server starting
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.stdout.on('error', () => {});                            // the panel was closed: go on to the end without it
const say = (state, more = {}) => process.stdout.write(JSON.stringify({ state, ...more }) + '\n');

const VERSION_RE = /^\d+\.\d+\.\d+$/;
export function newer(a, b) {                                     // is version a newer than b?
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
export const kindOf = (to, from) => (to.split('.').slice(0, 2).join() === from.split('.').slice(0, 2).join() ? 'fix' : 'release');
// Only over https, so nobody on the way can change it. This PC itself is fine too: that is how an update is tried out.
export function address(url, base) {
  const u = new URL(url, base);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === '127.0.0.1')) throw new Error(`Updates only come over https, not from ${u.origin}.`);
  return u.href;
}
export function checkLatest(l) {                                  // latest.json, or an error that says what is wrong with it
  if (!l || !VERSION_RE.test(l.version) || !/^[0-9a-f]{64}$/.test(l.sha256) || !(l.size > 0) || typeof l.file !== 'string' || !Number.isInteger(l.runtime)) throw new Error('The release has no usable latest.json.');
  return l;
}

const health = (port, ms = 1500) => fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(ms) }).then((r) => r.json()).then((h) => (h.app === 'caption-fx' ? h : null)).catch(() => null);
const key = () => { try { return fs.readFileSync(path.join(process.env.CFX_DATA || path.join(HOME, 'data'), 'panel.key'), 'utf8').trim(); } catch { return ''; } };      // only the panel's key can stop the server
const shutdown = (port) => fetch(`http://127.0.0.1:${port}/shutdown?key=${key()}`, { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => {});

// One update at a time: the folder is made by whoever is at it. Left behind by one that was stopped, it is taken over.
const LOCK = path.join(VERSIONS, '.updating');
function lock() {
  for (let n = 0; n < 2; n++) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    try { process.kill(+fs.readFileSync(LOCK, 'utf8') || -1, 0); return false; } catch { fs.rmSync(LOCK, { force: true }); }
  }
  return false;
}

async function download(url, file, size, sha256, onPct) {
  const stop = new AbortController(); let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(new Error('The download stopped.')), STALL_MS); };
  const out = fs.createWriteStream(file), sum = createHash('sha256'); let got = 0, shown = -1;
  try {
    alive();
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok) throw new Error(`The download is not there (${r.status}).`);
    for await (const part of r.body) {
      alive(); got += part.length; sum.update(part);
      if (got > size) throw new Error('The download is bigger than it should be.');
      if (!out.write(part)) await new Promise((ok) => out.once('drain', ok));
      const pct = Math.floor(got / size * 100); if (pct !== shown) { shown = pct; onPct(pct); }
    }
  } finally { clearTimeout(timer); await new Promise((ok) => out.end(ok)); }
  if (got !== size || sum.digest('hex') !== sha256) throw new Error('The download is damaged.');
}

async function startsWell(app, version) {                         // the new version, started once on a port and data folder of its own
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-try-'));
  const p = spawn(process.execPath, [path.join(app, 'server', 'server.js')], { cwd: HOME, env: { ...process.env, CFX_PORT: String(port), CFX_DATA: data }, stdio: 'ignore', windowsHide: true });
  const gone = new Promise((r) => p.on('close', r));
  try {
    for (const end = Date.now() + START_MS; Date.now() < end && p.exitCode === null; await sleep(200)) {
      const h = await health(port, 3000);
      if (h) return h.version === version && h.styles.length > 0;
    }
    return false;
  } finally { if (p.exitCode === null) p.kill(); await gone; fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
}

// Premiere's panel folder is a link to versions/<version>/panel
const isLink = (f) => { try { return fs.lstatSync(f).isSymbolicLink(); } catch { return false; } };
function pointAt(link, panel) {
  const was = isLink(link) ? fs.readlinkSync(link) : '';
  if (!was || path.relative(VERSIONS, was).startsWith('..')) throw new Error('The panel in Premiere is not the one the installer put there.');
  fs.unlinkSync(link);                                            // only the link goes, not what it points to
  try { fs.symlinkSync(panel, link, 'junction'); } catch (e) { fs.symlinkSync(was, link, 'junction'); throw e; }
}
// Virus scanners hold new files for a moment
async function again(f) { for (let n = 0; ; n++) try { return f(); } catch (e) { if (n > 20 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e; await sleep(250); } }

async function newest(from) {                                     // latest.json; null when there is no release yet
  const r = await fetch(from, { signal: AbortSignal.timeout(CHECK_MS) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The update server answered ${r.status}.`);
  return r.json();
}
const mine = () => { const inst = readJson(path.join(HOME, 'install.json')), me = readJson(path.join(APP, 'package.json')); return { inst, me, from: address(inst.updates || me.updates) }; };
const needsSetup = (latest) => latest.runtime > readJson(path.join(HOME, 'runtime', 'runtime.json')).version;

async function check() {
  const { me, from } = mine(), have = me.version;
  let latest;
  try { latest = await newest(from); } catch { return say('current', { version: have, offline: true }); }
  if (latest) checkLatest(latest);
  const running = await health(PORT);
  if (latest && newer(latest.version, have)) {
    const { version, size, notes } = latest;
    return say('offer', { version, have, kind: kindOf(version, have), setup: needsSetup(latest), busy: !!(running && running.busy), size, notes: String(notes || '').slice(0, 2000) });
  }
  say('current', { version: have });
  if ((!running || running.version === have) && lock()) try { cleanUp(have); } finally { fs.rmSync(LOCK, { force: true }); }
}

async function install() {
  const { inst, me, from } = mine();
  let latest;
  try { latest = await newest(from); } catch { throw new Error('There is no connection to the update server.'); }
  if (!latest || !newer(checkLatest(latest).version, me.version)) return say('current', { version: me.version });
  const { version } = latest;
  if (needsSetup(latest)) throw new Error('This version needs the new setup.');
  const running = await health(PORT);
  if (running && running.busy) return say('waiting', { version });

  say('downloading', { version, pct: 0 });
  const work = path.join(VERSIONS, '.new-' + process.pid), zip = path.join(work, 'app.zip'), app = path.join(work, 'app'), to = path.join(VERSIONS, version);
  try {
    fs.mkdirSync(app, { recursive: true });
    await download(address(latest.file, from), zip, latest.size, latest.sha256, (pct) => say('downloading', { version, pct }));
    say('installing', { version });
    const tar = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', app], { windowsHide: true, encoding: 'utf8' });
    if (tar.status !== 0) throw new Error('The download could not be unpacked. ' + String(tar.stderr || tar.error || '').trim().slice(0, 200));
    if (readJson(path.join(app, 'package.json')).version !== version || !fs.existsSync(path.join(app, 'panel', 'CSXS', 'manifest.xml'))) throw new Error('The download is not the version it says it is.');
    if (!(await startsWell(app, version))) throw new Error(`Version ${version} does not start on this PC.`);

    const now = await health(PORT);
    if (now && now.busy) return say('waiting', { version });
    if (now) { await shutdown(PORT); for (let n = 0; n < 40 && await health(PORT, 500); n++) await sleep(150); }
    await again(() => fs.rmSync(to, { recursive: true, force: true }));
    await again(() => fs.renameSync(app, to));
    await again(() => pointAt(inst.panel, path.join(to, 'panel')));
    fs.writeFileSync(path.join(HOME, 'install.json'), JSON.stringify({ ...inst, version, updated: new Date().toISOString() }, null, 2));
    if (inst.registry) spawnSync('reg.exe', ['add', 'HKCU\\' + inst.registry, '/v', 'DisplayVersion', '/d', version, '/f'], { windowsHide: true, stdio: 'ignore' });
    say('updated', { version, from: me.version });
  } finally { try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the next check clears it */ } }
}
function cleanUp(keep) {                                          // the versions from before, and what a stopped update left
  for (const n of fs.readdirSync(VERSIONS)) if (n !== keep && (VERSION_RE.test(n) || n.startsWith('.new-'))) try { fs.rmSync(path.join(VERSIONS, n), { recursive: true, force: true }); } catch { /* in use: next time */ }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!fs.existsSync(path.join(HOME, 'install.json'))) say('current', { source: true });          // run from the source code: never updates itself
    else if (process.argv[2] !== 'install') await check();
    else if (!lock()) say('error', { error: 'Caption Fx is being updated already. Open the panel again in a minute.' });
    else try { await install(); } finally { fs.rmSync(LOCK, { force: true }); }
  } catch (e) { say('error', { error: e instanceof TypeError && /fetch failed|terminated/.test(e.message) ? 'The connection was lost.' : e.message }); }
  process.exit(0);
}
