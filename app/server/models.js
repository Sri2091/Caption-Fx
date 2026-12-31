// The big files Caption Fx fetches once, after it is installed (models.json, models-english.json and models-indic.json say
// which, from where, and their checksums):
//   whisper   the speech model: without it there is no Generate
//   nvidia    whisper.cpp for NVIDIA graphics cards: the same words, many times faster. Offered wherever there is one that
//             is up to it; the processor is for the other PCs, and for when the card fails
//   english   exact times for the words Whisper hears in English: one model, and the small Python (indic's packages for the
//             processor) where there is no Python yet
//   indic     the speech engine for India's languages other than Hindi: two models, and a Python with its packages. On a PC
//             with an NVIDIA card those are the ones for NVIDIA, which can do it on the processor too; elsewhere the small ones.
//             Its Python takes the place of english's, and does that work too
// They go into the runtime folder, so an update of the app leaves them alone. The server does the work: a download goes on
// when the panel or Premiere is closed, and what is there already is kept (runtime/downloads), so it carries on from there
// after a break. A file is only put in its place once its checksum is right: its being there means it can be used.
// The panel asks for all of them the first time it opens (startAll), one after the other. Cut-Fx uses the same models: what it
// has on this PC already is taken from there and checked, not downloaded again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { APP, RUNTIME, whisperBin, whisperModel, pythonBin, speechReady, speechChanged } from '../src/runtime.js';
import { indicEngine, HOW, MODELS as INDIC_MODELS } from './speech/indic.js';
import { englishAligner, ENGLISH_MODEL } from './speech/english.js';
import { address } from './update.js';
import { broadcast } from './live.js';
import { log, sleep, withServer, DATA, VERSION } from './core.js';

const LIST_FILE = process.env.CFX_MODELS_LIST || path.join(APP, 'models.json'), read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const beside = (n) => read(path.join(path.dirname(LIST_FILE), n)), LIST = { ...read(LIST_FILE), english: beside('models-english.json'), indic: beside('models-indic.json') };
const DOWNLOADS = path.join(RUNTIME, 'downloads');
const STALL_MS = 30000, SPARE = 500e6;                   // a connection standing still · room to leave on the drive
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const gb = (n) => (n / 1e9).toFixed(n < 1e9 ? 2 : 1) + ' GB';

class Stop extends Error {}                              // trying again won't help: said to the user as it is
class NoGood extends Stop {}                             // it is all there, but does not run on this PC: not tried again by itself (refused)
const NAMES = { whisper: ['Whisper large-v3', 'Writes the words'], nvidia: ['whisper.cpp for NVIDIA', 'Runs Whisper on your graphics card'],
  indic: ['IndicConformer + IndicWav2Vec', "India's languages"], english: ['wav2vec2 English', 'Exact word times for English'] };
const ORDER = ['whisper', 'nvidia', 'indic', 'english'];  // English last: then it can use the Python of India's languages
const sets = new Map(Object.entries(LIST).map(([id, f]) => [id, { id, f, part: path.join(DOWNLOADS, id + '.part'), files: [], size: 0, state: 'none', got: 0, speed: 0, error: '', offline: false, stop: null }]));
const target = (s) => path.join(RUNTIME, s.f.to);
// The card failed with other packages than today's (1.4.0's knew no RTX 50): the new ones are worth a try. Until they are there
// the processor goes on hearing, and the models that are here already are used again
const cardPackages = () => LIST.indic.nvidia.map(([url]) => path.basename(decodeURIComponent(new URL(url).pathname))).join(' ');
const outdated = () => { const e = cuda12 && indicEngine(); return !!e && e.cpu && e.tried !== cardPackages(); };
const isReady = (s) => (s.id === 'whisper' ? speechReady() : s.id === 'indic' ? !!indicEngine() && !outdated() : s.id === 'english' ? !!englishAligner() : fs.existsSync(target(s)));
const sizeOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
const pausedMark = (s) => s.part + '.paused';
const working = (s) => ['downloading', 'checking', 'unpacking', 'trying'].includes(s.state);
// all.on: startAll is at it; todo: what it still has to do; tight: too little room for all of them
const all = { on: false, todo: [], tight: '', run: null };
export const downloading = () => all.on || [...sets.values()].some(working);
// It did not run on this PC: only a click, a newer Caption Fx or a newer graphics driver tries it again
const noMark = (s) => path.join(DOWNLOADS, s.id + '.no'), thisPc = () => [VERSION, gpu, driver].join(' | ');
const refused = (s) => { try { return fs.readFileSync(noMark(s), 'utf8') === thisPc(); } catch { return false; } };
const wanted = (s) => (s.id !== 'nvidia' || !!gpu) && !isReady(s) && !refused(s);

// ---------- what the panel and the Studio show ----------
// found: how much of it is on this PC already, from Cut-Fx. shared: how much of it comes with India's languages, when those
// are to come too: the panel shows both together. held: paused by the user. refused: it does not run on this PC
function look(s) {
  const [name, use] = NAMES[s.id];
  if (!working(s) && isReady(s)) return { name, use, state: 'ready', size: s.size };
  const state = working(s) || s.state === 'error' ? s.state : s.got ? 'paused' : 'none', found = s.files.reduce((a, f) => a + (f.from ? f.size : 0), 0);
  const shared = s.id === 'english' && !working(s) && wanted(sets.get('indic')) ? s.files.reduce((a, f) => a + (f.unzip ? f.size - f.have.reduce((x, y) => x + y, 0) : 0), 0) : 0;
  return { name, use, state, size: s.size, found, own: s.id === 'indic' && outdated(), shared, held: fs.existsSync(pausedMark(s)), refused: refused(s), got: s.got, pct: Math.min(100, Math.floor(s.got / s.size * 100)), speed: Math.round(s.speed), left: s.speed > 0 ? Math.round((s.size - s.got) / s.speed) : null, offline: s.offline, error: s.error, copy: !!s.copy };
}
// indic.card: the graphics card its download is for ('' = the processor); once it is there, the one it runs on.
export function modelsView() {
  const e = indicEngine(), v = { speech: speechReady(), whisper: look(sets.get('whisper')), nvidia: gpu ? { ...look(sets.get('nvidia')), card: gpu } : null, english: look(sets.get('english')),
    indic: { ...look(sets.get('indic')), card: e ? (e.card ? gpu : '') : cuda12 ? gpu : '' } };
  return { ...v, order: ORDER.filter((id) => v[id]), all: { on: all.on, tight: all.tight } };
}
let shown = 0, later = null;
function tell(now) {                                      // at most twice a second
  clearTimeout(later); later = null;
  if (!now && Date.now() - shown < 500) { later = setTimeout(() => tell(true), 500); return; }
  shown = Date.now(); broadcast({ type: 'models', models: modelsView() });
}

// ---------- the NVIDIA card, if this PC has one that is up to it ----------
let gpu = '', driver = '', cuda12 = false;                            // cuda12: its driver is new enough for the packages of the speech engine too
export const gpuLooked = new Promise((done) => {
  if (process.env.CFX_GPU !== undefined) { gpu = process.env.CFX_GPU; cuda12 = !!gpu; return done(); }
  let out = '';
  const p = spawn(path.join(SYSTEM32, 'nvidia-smi.exe'), ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 });
  p.stdout.on('data', (d) => { out += d; });
  p.on('error', () => done());                            // no NVIDIA driver on this PC
  p.on('close', () => {
    for (const l of out.split(/\r?\n/)) {
      const [name, mb, v] = l.split(',').map((x) => x.trim());
      if (!gpu && +mb >= 5500 && parseFloat(v) >= 453) { gpu = name; driver = v; cuda12 = parseFloat(v) >= 528; }     // the model takes about 4 GB on the card; CUDA 11 needs driver 452.39, CUDA 12 527.41
    }
    done();
  });
});

// ---------- what Cut-Fx, or an older Caption Fx somewhere else, has on this PC ----------
// The setup notes where an older Caption Fx has its models (data/old_models.json).
// Cut-Fx downloads the same models into .cache, and notes where each file is that it has checked. A file from there gets a
// second name in Caption Fx's folder (a hard link): no copying and no more room, and it stays when Cut-Fx is uninstalled.
// On another drive it is copied. Cut-Fx never writes into a file that is done, and neither does Caption Fx.
const CACHE = process.env.CFX_CACHE || path.join(os.homedir(), '.cache');
const CUTFX = process.env.CUTFX_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), 'Cut-Fx');
function cutFxPlaces() {                                  // the folders that hold its models
  const at = [path.join(CACHE, 'cut-fx'), path.join(CACHE, 'whisper-cpp')], models = [path.basename(LIST.whisper.to), ENGLISH_MODEL, ...INDIC_MODELS];
  try {
    for (const f of Object.keys(read(path.join(CUTFX, 'models_checked.json')))) for (const m of models) {
      const i = f.replace(/\\/g, '/').lastIndexOf(`/${m}`); if (i > 0 && !at.includes(f.slice(0, i))) at.push(f.slice(0, i));
    }
  } catch {}                                               // no Cut-Fx here
  try { at.push(...read(path.join(DATA, 'old_models.json')).filter((d) => !at.includes(d))); } catch {}
  return at.filter((d) => fs.existsSync(d));
}
function elsewhere(f, places) {                            // the same file by its name and size; its checksum is looked at later
  for (const d of places) { const at = path.join(d, f.name); if (sizeOf(at) === f.size) return at; }
  return '';
}
async function takeFound(s, signal) {
  const put = (f, linked) => { f.from = ''; f.taken = true; f.have = f.have.map((_, i) => Math.min(f.size - i * blockOf(s), blockOf(s))); if (!linked) s.got = total(s); };
  const copies = []; let n = 0;
  for (const f of s.files) {
    if (!f.from) continue;
    signal.throwIfAborted();
    const from = fs.realpathSync(f.from); fs.mkdirSync(path.dirname(f.at), { recursive: true }); fs.rmSync(f.at, { force: true });
    try { fs.linkSync(from, f.at); put(f, true); n++; } catch { copies.push([f, from]); }
  }
  s.got = total(s); save(s);
  if (copies.length) await room(s, copies.reduce((a, [f]) => a + f.size, 0));
  for (const [f, from] of copies) {
    const got = s.got;
    try { await append(f.at, fs.createReadStream(from, { highWaterMark: 1 << 20 }), s, signal); put(f); n++; save(s); }
    catch (e) { signal.throwIfAborted(); if (e.code === 'ENOSPC') throw e; s.got = got; f.from = ''; f.not = true; log('download', s.id, 'not taken from this PC:', e.message); }
  }
  if (n) log('download', s.id, `${n} of ${s.files.length} files are on this PC already`);
}

// ---------- what a set is made of ----------
const blockOf = (s) => s.f.block || 32 * 1024 * 1024;
// at: where it is put while it comes in. unzip: the folder of the new Python it is unpacked into.
// name: a model file's, the same in Cut-Fx.
function pieces(s, now) {
  if (s.f.url) return [{ url: s.f.url, size: s.f.size, sha256: s.f.sha256, at: s.part, name: s.id === 'whisper' ? path.basename(s.f.to) : '' }];
  const { python, packages, nvidia, cpu, unpacked } = LIST.indic, { base, models } = s.f, card = s.id === 'indic' && cuda12, one = ([url, size, sha256], to, unzip) => ({ url, size, sha256, at: path.join(s.part, to), unzip });
  const py = s.id === 'english' && (pythonBin() || (!now && all.todo.includes('indic'))) ? [] : [one(python, 'python.zip', '.'), ...[...packages, ...(card ? nvidia : cpu)].map((p) => one(p, path.basename(decodeURIComponent(new URL(p[0]).pathname)), 'Lib/site-packages'))];
  s.unpacked = py.length ? unpacked[card ? 'nvidia' : 'cpu'] : 0;
  return [...py, ...models.map(([p, size, sum]) => ({ ...one([base + p, size, sum], p), name: p }))];
}
// Files come in blocks, a few at the same time: download servers hold each connection back, and four are about four times
// as fast. have: how much of each block is there. <part>.json keeps that for the next time; it is written after the data,
// so it never says too much, and the checksum has the last word.
const LINES = 4, total = (s) => s.files.reduce((a, f) => a + f.have.reduce((x, y) => x + y, 0), 0);
const nameIn = (s, f) => path.relative(s.part, f.at).replace(/\\/g, '/');
function plan(s, now) {                                   // now: it is about to start, so it can't count on what comes later
  const B = blockOf(s); let kept = {}, was = {};
  try { const h = was = read(s.part + '.json'); if (h.block === B) kept = h.files || { '': [h.sha256, ...h.have] }; } catch {}      // (1.1.0 wrote it for one file)
  const not = new Set([...was.not || [], ...s.files.filter((f) => f.not).map((f) => f.name)]), places = isReady(s) ? [] : [...(s.id === 'indic' && outdated() ? [path.join(RUNTIME, 'models')] : []), ...cutFxPlaces()];
  s.files = pieces(s, now); s.size = s.files.reduce((a, f) => a + f.size, 0);
  for (const f of s.files) { const n = Math.ceil(f.size / B), [sum, ...have] = kept[nameIn(s, f)] || []; f.have = sum === f.sha256 && have.length === n && fs.existsSync(f.at) ? have : Array(n).fill(0); f.not = not.has(f.name); f.taken = f.have.some(Boolean) && (was.taken || []).includes(f.name); f.from = f.name && !f.not && !f.have.some(Boolean) ? elsewhere(f, places) : ''; }
  s.got = total(s);
}
// taken: came from Cut-Fx; not: Cut-Fx's is not the right one
const namesOf = (s, k) => { const n = s.files.filter((f) => f[k]).map((f) => f.name); return n.length ? n : undefined; };
const save = (s) => fs.writeFileSync(s.part + '.json', JSON.stringify({ block: blockOf(s), taken: namesOf(s, 'taken'), not: namesOf(s, 'not'), files: Object.fromEntries(s.files.filter((f) => f.have.some(Boolean)).map((f) => [nameIn(s, f), [f.sha256, ...f.have]])) }));
function drop(s) { for (const f of [s.part, s.part + '.json', pausedMark(s), noMark(s)]) fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); for (const f of s.files) f.have.fill(0); s.got = 0; }
for (const s of sets.values()) plan(s);
gpuLooked.then(() => { const s = sets.get('indic'); if (!working(s)) plan(s); });      // now it is known which packages

// ---------- fetching ----------
async function room(s, need) {
  const d = await fs.promises.statfs(DOWNLOADS), free = d.bavail * d.bsize;
  if (free < need + SPARE) throw new Stop(`Not enough space on drive ${path.parse(DOWNLOADS).root[0]}. It needs ${gb(need + SPARE)}, and ${gb(free)} is free.`);
}
function meter(s) {                                       // bytes a second, over the last ten seconds
  const seen = [[Date.now(), s.got]];
  return () => {
    const now = Date.now(); if (now - seen.at(-1)[0] < 250) return;
    seen.push([now, s.got]); while (seen.length > 2 && now - seen[0][0] > 10000) seen.shift();
    s.speed = Math.max(0, (s.got - seen[0][1]) / Math.max(0.25, (now - seen[0][0]) / 1000)); tell();
  };
}
async function fetchAll(s, signal) {
  const B = blockOf(s), end = (f, i) => Math.min(f.size, (i + 1) * B), short = (f, i) => f.have[i] < end(f, i) - i * B;
  const left = s.files.flatMap((f) => f.have.map((_, i) => [f, i])).filter(([f, i]) => short(f, i));
  s.state = 'downloading'; s.speed = 0; tell(true);
  const tick = meter(s), all = new AbortController(), stop = AbortSignal.any([signal, all.signal]);
  let last = Date.now(), saved = 0;
  // what comes in goes to its place in the file, a megabyte at a time
  async function pour(r, f, h, at, alive) {
    let wait = [], n = 0;
    const flush = async () => {
      if (!n) return;
      const b = Buffer.concat(wait, n).subarray(0, f.size - at); wait = []; n = 0;
      await h.write(b, 0, b.length, at);
      for (let o = 0; o < b.length;) { const i = Math.floor(at / B), k = Math.min(b.length - o, (i + 1) * B - at); f.have[i] += k; at += k; o += k; }
      s.got += b.length; last = Date.now(); s.offline = false; tick();
      if (last - saved > 1000) { saved = last; save(s); }
    };
    try { for await (const c of r.body) { signal.throwIfAborted(); alive(); wait.push(c); n += c.length; if (n >= 1 << 20) await flush(); } } finally { await flush(); }
  }
  const afresh = (f) => { f.have.fill(0); s.got = total(s); };
  async function connect(f, h, from, to, whole, giveUp) {        // one connection; it ends early when the server or the internet does
    const dead = new AbortController(); let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => dead.abort(new Error('The connection stands still.')), STALL_MS); };
    try {
      alive();
      const r = await fetch(address(f.url), { signal: AbortSignal.any([giveUp, dead.signal]), headers: whole ? {} : { range: `bytes=${from}-${to - 1}` } });
      if ([400, 401, 403, 404, 410].includes(r.status)) throw new Stop(`The file is not there any more (${r.status}). Look for a newer version of Caption Fx.`);
      if (r.status === 200 && (whole || f.have.length === 1)) { afresh(f); return await pour(r, f, h, 0, alive); }
      if (r.status === 200) throw new WholeOnly(r);
      if (r.status !== 206 || !String(r.headers.get('content-range')).startsWith(`bytes ${from}-`)) throw new Error(`The download server answered ${r.status}.`);
      await pour(r, f, h, from, alive);
    } finally { clearTimeout(timer); }
  }
  // Until it is done, whatever happens to the internet; only what trying again can't help ends it
  async function keepAt(more, go, giveUp) {
    for (let bad = 0; more();) {
      const before = s.got;
      try { await go(); bad = 0; } catch (e) {
        giveUp.throwIfAborted();
        if (e instanceof Stop || e instanceof WholeOnly) throw e;
        if (e.code === 'ENOSPC') throw new Stop('The drive is full. Make some room, then go on.');
        if (['EACCES', 'EPERM', 'EBUSY'].includes(e.code)) throw new Stop(`Windows does not let Caption Fx write to ${DOWNLOADS} (${e.code}).`);
        if (s.got > before) bad = 0;
        if (Date.now() - last > 3000) { s.offline = true; s.speed = 0; tell(true); }
        log('download', s.id, e.cause?.code || e.message);
        await sleepOr(Math.min(30000, 1000 * 2 ** bad++), giveUp);
      }
    }
  }
  async function into(f, go) { const h = await fs.promises.open(f.at, 'r+'); try { await go(h); } finally { await h.close(); } }
  const line = async () => {
    for (let x; (x = left.shift());) { const [f, i] = x; await into(f, (h) => keepAt(() => short(f, i), () => connect(f, h, i * B + f.have[i], end(f, i), false, stop), stop)); }
  };
  try {
    const lines = Array.from({ length: LINES }, line);
    try { await Promise.all(lines); } catch (e) {
      all.abort(e); await Promise.allSettled(lines);
      if (!(e instanceof WholeOnly) || signal.aborted) throw e;
      // something on the way (a company's proxy) only gives whole files: then each in one go, from the start
      log('download', s.id, 'no parts from this server');
      for (const f of s.files) { const more = () => f.have.some((_, i) => short(f, i)); if (more()) await into(f, (h) => keepAt(more, () => connect(f, h, 0, f.size, true, signal), signal)); }
    }
  } finally { save(s); }
}
class WholeOnly extends Error { constructor(r) { super('whole files only'); r.body?.cancel().catch(() => {}); } }
async function append(file, chunks, s, signal) {          // a file on this PC, copied in
  const tick = meter(s);
  await pipeline(chunks, async function* (from) { for await (const c of from) { s.got += c.length; tick(); yield c; } }, fs.createWriteStream(file), { signal });
}
const sleepOr = (ms, signal) => new Promise((ok, no) => {
  const end = () => { clearTimeout(t); no(signal.reason); }, t = setTimeout(() => { signal.removeEventListener('abort', end); ok(); }, ms);
  signal.addEventListener('abort', end, { once: true });
});
// The files whose checksum is not right
async function check(s, files, signal) {
  const bad = [];
  s.state = 'checking'; s.got = 0; s.speed = 0; tell(true);
  for (const f of files) {
    const sum = createHash('sha256'); let n = 0;
    for await (const c of fs.createReadStream(f.at, { highWaterMark: 1 << 20 })) { signal.throwIfAborted(); sum.update(c); n += c.length; s.got += c.length; tell(); }
    if (n !== f.size || sum.digest('hex') !== f.sha256) bad.push(f);
  }
  return bad;
}
// Virus scanners hold new files for a moment
async function again(f, times = 40) { for (let n = 0; ; n++) try { return f(); } catch (e) { if (n > times || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e; await sleep(250); } }
const program = (exe, args, signal, env = process.env) => new Promise((ok, no) => {
  let out = ''; const p = withServer(spawn(exe, args, { windowsHide: true, signal, env, stdio: ['ignore', 'pipe', 'pipe'] }));
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { out = (out + d).slice(-20000); });
  p.on('error', no); p.on('close', (code) => ok({ code, out }));
});

// The installer put Microsoft's own files beside whisper.cpp: what is unpacked here needs them too, and not every PC has them
function microsoft(to) { const from = path.dirname(whisperBin(true) || ''); for (const n of fs.readdirSync(from)) if (/^(msvcp|vcruntime|vcomp)\d+.*\.dll$/i.test(n)) fs.copyFileSync(path.join(from, n), path.join(to, n)); }

// whisper.cpp for NVIDIA: only the files it needs come out of the zip, and it has to work on this card before it is used
async function unpack(s, signal) {
  s.state = 'unpacking'; tell(true);
  const { folder, files } = s.f.unzip, fresh = path.join(DOWNLOADS, s.id + '.new');
  await again(() => fs.rmSync(fresh, { recursive: true, force: true }));
  fs.mkdirSync(fresh, { recursive: true });
  const r = await program(path.join(SYSTEM32, 'tar.exe'), ['-xf', s.part, '-C', fresh, '--strip-components', '1', ...files.map((f) => `${folder}/${f}`)], signal);
  if (r.code !== 0) throw new Stop('The download could not be unpacked. ' + r.out.trim().slice(0, 200));
  microsoft(fresh);
  s.state = 'trying'; tell(true);
  const wav = path.join(DOWNLOADS, 'silence.wav'), rate = 16000, head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + rate * 4, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(rate * 4, 40);
  fs.writeFileSync(wav, Buffer.concat([head, Buffer.alloc(rate * 4)]));
  const t = await program(path.join(fresh, 'whisper-cli.exe'), ['-m', whisperModel(), '-f', wav, '-l', 'en', '--no-flash-attn'], signal).catch((e) => { signal.throwIfAborted(); return { code: -1, out: e.message }; });
  fs.rmSync(wav, { force: true });
  if (t.code !== 0 || !/using CUDA\d* backend/.test(t.out)) {
    log('whisper.cpp for NVIDIA does not work here:', t.code, t.out.slice(-600));
    await again(() => fs.rmSync(fresh, { recursive: true, force: true })); drop(s);
    throw new NoGood('It does not work on this graphics card, so Caption Fx stays on the processor. An update of the NVIDIA driver may help.');
  }
  return fresh;
}

// The speech engine, for India's languages or for English word times: Python and its packages are unpacked into one folder,
// and it has to hear something before it is used. Where the graphics card can't do it, the processor does. English uses the
// Python that is there already, if there is one.
async function setUp(s, signal) {
  s.state = 'unpacking'; s.got = 0; tell(true);
  const english = s.id === 'english', what = english ? 'English word times' : "India's languages", own = () => (english ? pythonBin() : '');
  const fresh = path.join(DOWNLOADS, s.id + '.new'), there = own(), exe = there || path.join(fresh, 'python.exe'), zips = there ? [] : s.files.filter((f) => f.unzip), size = zips.reduce((a, f) => a + f.size, 0);
  if (!there && !zips.length) throw new Stop('The Python it needs is gone. Try it again.');
  await again(() => fs.rmSync(fresh, { recursive: true, force: true }));
  for (const f of zips) {                                 // (torch/include and .lib: only for building C++ programs)
    const to = path.join(fresh, f.unzip); fs.mkdirSync(to, { recursive: true });
    const r = await program(path.join(SYSTEM32, 'tar.exe'), ['-xf', f.at, '-C', to, '--exclude', 'torch/include', '--exclude', 'torch/lib/*.lib'], signal);
    if (r.code !== 0) throw new Stop('The download could not be unpacked. ' + r.out.trim().slice(0, 200));
    s.got += s.size * f.size / size; tell();
  }
  if (!there) {
    microsoft(fresh);
    // python*._pth is where this Python looks, and nowhere else: not in another Python on this PC, not in its settings
    for (const n of fs.readdirSync(fresh)) if (/^python\d+\._pth$/.test(n)) fs.writeFileSync(path.join(fresh, n), n.replace('._pth', '.zip') + '\r\n.\r\nLib\\site-packages\r\n');
  }
  s.state = 'trying'; tell(true);
  const hear = (env) => program(exe, ['-s', '-E', '-X', 'utf8', path.join(APP, 'engine', 'try.py'), s.part, s.id], signal, { ...process.env, ...env }).catch((e) => { signal.throwIfAborted(); return { code: -1, out: e.message }; });
  const on = (t) => (t.code === 0 && /^device = (cuda|cpu)\s*$/m.exec(t.out) || [])[1];
  const card = cuda12 && (!english || !!there);
  let t = await hear({}), how = { on: on(t) };
  if (card && how.on !== 'cuda') log(what + ': not on the graphics card:', t.code, t.out.slice(-600));
  if (card && !how.on) { t = await hear({ CFX_DEVICE: 'cpu' }); how = { on: on(t), only: 'cpu', ...(english ? {} : { tried: cardPackages() }) }; }
  if (!how.on) { log(what + ' do not work here:', t.code, t.out.slice(-1500)); throw new NoGood('It is downloaded, but it does not run on this PC. The server log says why.'); }
  // the models last: only with them it counts as there (speech/indic.js, english.js). What fails here can be done again without a download
  const python = path.join(RUNTIME, LIST.indic.to), old = path.join(DOWNLOADS, 'python.old');
  if (own()) await again(() => fs.rmSync(fresh, { recursive: true, force: true }));      // (also when the other one got here first)
  else {
    fs.writeFileSync(path.join(fresh, HOW), JSON.stringify(how));
    // A Python that is at work can't be moved: wait for it, up to a minute. It goes as a whole or not at all
    await again(() => fs.rmSync(old, { recursive: true, force: true }));
    if (fs.existsSync(python)) await again(() => fs.renameSync(python, old), 240);
    try { await again(() => fs.renameSync(fresh, python)); } catch (e) { if (fs.existsSync(old)) fs.renameSync(old, python); throw e; }
    await again(() => fs.rmSync(old, { recursive: true, force: true })).catch(() => {});
  }
  const moved = [];
  try {
    for (const m of english ? [ENGLISH_MODEL] : INDIC_MODELS) {
      const to = path.join(RUNTIME, 'models', m); fs.mkdirSync(path.dirname(to), { recursive: true });
      await again(() => fs.rmSync(to, { recursive: true, force: true })); await again(() => fs.renameSync(path.join(s.part, m), to)); moved.push(m);
    }
  } catch (e) { for (const m of moved) fs.renameSync(path.join(RUNTIME, 'models', m), path.join(s.part, m)); throw e; }
}

// ---------- start, pause, a file from this PC ----------
async function work(s, copy) {
  const { signal } = s.stop = new AbortController();
  s.error = ''; s.offline = false; s.copy = copy;
  let from = s.part;
  try {
    await gpuLooked; signal.throwIfAborted();
    fs.mkdirSync(DOWNLOADS, { recursive: true });
    if (copy) {
      if (sizeOf(copy) !== s.size) throw new Stop(`That is not the right file: it should be ${path.basename(s.f.to)}, ${s.size.toLocaleString('en-US')} bytes.`);
      from = path.join(DOWNLOADS, s.id + '.copy'); fs.rmSync(from, { force: true });
      s.got = 0; await room(s, s.size); tell(true);
      await append(from, fs.createReadStream(copy, { highWaterMark: 1 << 20 }), s, signal);
      if ((await check(s, [{ ...s.files[0], at: from }], signal)).length) throw new Stop('That file is damaged, or it is another version. Download it instead.');
    } else {
      for (const f of [pausedMark(s), noMark(s)]) fs.rmSync(f, { force: true });
      plan(s, true);
      s.state = 'downloading'; await takeFound(s, signal);
      // (a file nothing is known of may be a link to Cut-Fx's: never written into)
      for (const f of s.files) if (!f.have.some(Boolean)) fs.rmSync(f.at, { force: true });
      for (const f of s.files) if (!fs.existsSync(f.at)) { fs.mkdirSync(path.dirname(f.at), { recursive: true }); fs.writeFileSync(f.at, ''); }      // its being there says: go on with this the next time
      await room(s, s.size - s.got + (s.f.unzip ? s.f.unzip.size : s.unpacked || 0));
      await fetchAll(s, signal);
      let bad = await check(s, s.files, signal);
      const other = bad.filter((f) => f.taken);           // Cut-Fx's is damaged, or another version: that one is downloaded after all
      if (other.length) {
        log('download', s.id, 'not the same in Cut-Fx:', other.map((f) => f.name).join(' '));
        for (const f of other) { f.taken = false; f.not = true; f.have.fill(0); fs.rmSync(f.at, { force: true }); fs.writeFileSync(f.at, ''); }
        s.got = total(s); save(s);
        await room(s, s.size - s.got + (s.unpacked || 0)); await fetchAll(s, signal);
        bad = [...bad.filter((f) => !other.includes(f)), ...await check(s, other, signal)];
      }
      if (bad.length) {                                   // only what is damaged is fetched again
        log('download', s.id, 'damaged:', bad.map((f) => path.basename(f.at)).join(' '));
        for (const f of bad) f.have.fill(0);
        if (total(s)) { for (const f of bad) fs.rmSync(f.at, { force: true }); save(s); } else drop(s);
        throw new Stop('The download was damaged on the way. Try it again.');
      }
    }
    if (s.f.models) await setUp(s, signal);
    else {
      const done = s.f.unzip ? await unpack(s, signal) : from;
      signal.throwIfAborted();
      fs.mkdirSync(path.dirname(target(s)), { recursive: true });
      await again(() => fs.renameSync(done, target(s)));
    }
    drop(s);
    s.state = 'none'; speechChanged(); log('download', s.id, 'ready');
    const e = sets.get('english'); if (s.id === 'indic' && !working(e)) plan(e);      // there is a Python now: it needs less
  } catch (e) {
    if (copy) fs.rmSync(from, { force: true });
    if (signal.aborted) s.state = 'none';
    else {
      if (e instanceof NoGood) try { fs.writeFileSync(noMark(s), thisPc()); } catch {}
      s.state = 'error'; s.error = e instanceof Stop ? e.message : e.code === 'ENOSPC' ? 'The drive is full. Make some room, then go on.' : 'It did not work: ' + e.message;
      log('download', s.id, 'failed:', e.stack || e);
    }
    s.got = total(s);
  } finally { s.stop = null; s.speed = 0; s.offline = false; s.copy = ''; tell(true); }
}
// Whisper wrote these captions on the processor although this PC has a card for it: what to say about it (on: generate.js)
export function slowNote(on) {
  const s = sets.get('nvidia');
  if (!gpu || !on || on === 'card' || refused(s)) return '';
  return isReady(s) ? `Your ${gpu} could not do it this time, so the processor did, which takes much longer. Its memory may be full: close other programs that use it.`
    : `Your ${gpu} was not used: download ${NAMES.nvidia[0]} in the panel, and Generate is many times faster.`;
}
export function startModel(id, copy = '') {
  const s = sets.get(id);
  if (!s) return { ok: false, error: 'Unknown model.' };
  if (id !== 'whisper' && !isReady(sets.get('whisper'))) return { ok: false, error: 'Download the speech model first.' };       // NVIDIA's is tried out with that; and Hindi and English need it anyway
  if (!working(s) && !isReady(s)) { s.state = 'downloading'; s.speed = 0; s.job = work(s, copy); }
  return { ok: true, models: modelsView() };
}
// All that is missing, one after the other. What goes wrong with one is kept to be shown (its error), and the next one has its
// turn; without the first there is no use in the others. copy: the first one, from a file on this PC
export async function startAll(copy = '') {
  await gpuLooked;
  if (copy) await pauseAll();
  if (!all.on) {
    all.on = true; all.todo = ORDER.filter((id) => wanted(sets.get(id)));
    const mine = all.run = {}, sizes = () => { const e = sets.get('english'); if (!working(e)) plan(e); };
    sizes();
    (async () => {
      try {
        const need = all.todo.map((id) => sets.get(id)).reduce((a, s) => a + s.size - s.got - s.files.reduce((x, f) => x + (f.from ? f.size : 0), 0) + (s.unpacked || 0), SPARE);
        fs.mkdirSync(DOWNLOADS, { recursive: true });
        const d = await fs.promises.statfs(DOWNLOADS), free = d.bavail * d.bsize;
        all.tight = free < need ? `Only ${gb(free)} is free on drive ${path.parse(DOWNLOADS).root[0]}, and all of them need ${gb(need)}. Make some room.` : '';
        while (all.run === mine && all.todo.length) {
          const id = all.todo[0], s = sets.get(id);
          if (id !== 'whisper' && !isReady(sets.get('whisper'))) break;
          if (!isReady(s)) { if (!working(s)) startModel(id, id === 'whisper' ? copy : ''); await s.job; }
          if (all.run === mine) all.todo.shift();
        }
      } catch (e) { log('downloads', e.stack || e); }
      if (all.run === mine) { all.on = false; all.todo = []; all.run = null; sizes(); }
      tell(true);
    })();
    tell(true);
  }
  return { ok: true, models: modelsView() };
}
export async function pauseAll() {
  all.run = null; all.on = false; all.todo = [];
  for (const s of sets.values()) if (s.stop) await pauseModel(s.id);
  const e = sets.get('english'); if (!working(e)) plan(e);
  tell(true);
  return { ok: true, models: modelsView() };
}
export async function pauseModel(id) {
  const s = sets.get(id);
  if (!s) return { ok: false, error: 'Unknown model.' };
  if (all.on && s.stop) { all.run = null; all.on = false; all.todo = []; }      // not on to the next one then
  if (s.stop) {
    if (!s.copy) fs.writeFileSync(pausedMark(s), '');
    s.stop.abort(new Error('Paused.'));
    for (let n = 0; n < 100 && s.stop; n++) await sleep(20);
  }
  return { ok: true, models: modelsView() };
}
export async function dropModel(id) {                      // not wanted after all: what came in so far goes too
  await pauseModel(id);
  const s = sets.get(id);
  if (s && !isReady(s)) { drop(s); s.state = 'none'; s.error = ''; tell(true); }
  return { ok: true, models: modelsView() };
}
// The panel is there: go on with what was not finished, unless it was paused. (Not when the server starts: the updater
// and the installer start one for a moment, just to see that it runs.)
export async function goOn() { await gpuLooked; for (const s of sets.values()) if (!working(s) && fs.existsSync(s.part) && !fs.existsSync(pausedMark(s)) && !refused(s) && !isReady(s)) startModel(s.id); }
gpuLooked.then(() => { if (gpu) { log('NVIDIA card:', gpu); tell(true); } });
