// Node side: render captions to one transparent PNG-in-.mov per caption (Premiere reads the alpha).
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fork, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLES } from './styles/index.js';
import { captionKey, inTurn } from './captions.js';
import { lookNow } from './look.js';                              // registers the bundled fonts too
import { ffmpegBin } from './runtime.js';

const WORKER = fileURLToPath(new URL('./render-worker.js', import.meta.url));
export const THREADS = 4;                              // for each ffmpeg when several run: with all of them for each, they take 3 × the memory and are no faster

export const FORMATS = {
  png: ['-c:v', 'png', '-pix_fmt', 'rgba'],
  prores: ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16', '-vendor', 'apl0'],
};

// fps as an exact rational: 29.97 → 30000/1001, 25 → 25/1
export function rationalFps(fps) {
  for (const base of [24, 30, 60, 48, 120]) if (Math.abs(fps - base * 1000 / 1001) < 0.005) return { num: base * 1000, den: 1001 };
  return Math.abs(fps - Math.round(fps)) < 0.001 ? { num: Math.round(fps), den: 1 } : { num: Math.round(fps * 1000), den: 1000 };
}

// A job with everything a caption needs to be drawn. The workers (render-worker.js) set up the same job for themselves.
export function setUp(job) {
  const style = STYLES[job.styleId];
  if (!style) throw new Error(`Unknown style: ${job.styleId}`);
  for (const f of style.fonts || []) if (fs.existsSync(f.file)) GlobalFonts.registerFromPath(f.file, f.family);
  const W = job.width, H = job.height;
  const { num, den } = rationalFps(job.fps);
  const perSec = num / den;
  const opts = { ...style.defaults, ...(job.opts || {}) };
  const look = { ...lookNow(), width: W, height: H, duration: job.duration };
  const endLimit = job.duration ? Math.floor(job.duration * perSec) : Infinity;
  let ctx = null;                                     // made for the first caption drawn here
  const span = (cap) => { const f0 = Math.round(cap.start * perSec); return { f0, frames: Math.max(f0 + 2, Math.min(Math.round(cap.end * perSec), endLimit)) - f0 }; };
  return {
    perSec, span,
    key: (cap) => captionKey(cap, job.styleId, opts, job.fps, look),
    async render(cap, file, threads) {
      ctx ??= createCanvas(W, H).getContext('2d');
      const capOpts = cap.opts ? { ...opts, ...cap.opts } : opts;     // a caption's own settings (Studio: selected captions only)
      const { f0, frames } = span(cap), part = `${file}.${process.pid}.part.mov`;
      await encode(part, W, H, `${num}/${den}`, job.format || 'png', threads, frames, (f) => {
        ctx.clearRect(0, 0, W, H);
        style.draw(ctx, cap, (f0 + f) / perSec, W, H, capOpts);
        return ctx.getImageData(0, 0, W, H).data;
      });
      fs.renameSync(part, file);
    },
  };
}

/**
 * job: { captions, styleId, opts, width, height, fps, outDir, duration?, format?, prefix?, atOnce? }
 * Returns [{ id, key, file, startFrame, frames, start }] in timeline frames of the sequence fps.
 */
export async function renderCaptions(job, onProgress = () => {}, cancelled = () => false) {
  const r = setUp(job), captions = inTurn(job.captions, STYLES[job.styleId]), prefix = job.prefix || 'cap', total = captions.length;
  fs.mkdirSync(job.outDir, { recursive: true });
  // clips already rendered, by key. The number in a clip's name is only its caption's number when it was first rendered:
  // adding or deleting a caption renumbers the ones after it, and their clips (and names in Premiere) stay as they are.
  const have = new Map();
  for (const f of fs.readdirSync(job.outDir)) { const m = /_([0-9a-f]{8})\.mov$/.exec(f); if (m && f.startsWith(prefix + '_')) have.set(m[1], path.join(job.outDir, f)); }

  const todo = [];                                    // the clips to make; same key = same pixels: made once, or an earlier render is used
  const out = captions.map((cap) => {
    const key = r.key(cap), { f0, frames } = r.span(cap);
    if (!have.has(key)) {
      have.set(key, path.join(job.outDir, `${prefix}_${String(Math.trunc(cap.id) || 0).padStart(4, '0')}_${key}.mov`));
      todo.push({ cap, key, file: have.get(key), frames });
    }
    return { id: cap.id, key, file: have.get(key), startFrame: f0, frames, start: f0 / r.perSec };
  });

  let done = total - todo.length, failed = null;
  if (done) onProgress(done, total);
  const finished = () => onProgress(++done, total);
  const next = () => {                                // the next clip to make; none after a failure or a cancel
    if (!failed && cancelled()) failed = new Error('Cancelled.');
    return failed ? null : todo.shift();
  };
  const n = howMany(job, todo), fail = (e) => { failed ??= e; };
  // the server draws too: the workers take over a second to start, and a small send is done by then
  const own = async () => { for (let c; (c = next());) { await r.render(c.cap, c.file, n > 1 ? THREADS : 0); finished(); } };
  const workers = startWorkers(n - 1, job, next, finished, fail);
  await own().catch(fail);
  todo.unshift(...await workers.finish());
  await own().catch(fail);
  if (failed) throw failed;
  return out;
}

// How many captions to draw at the same time, the server's own included. Four is as fast as it gets (measured on 20 cores at
// 2160 × 3840; eight were no faster). Fewer when the PC has few cores or little free memory, as Premiere needs its part, and
// one when there is so little to draw that a worker would come too late.
export function howMany({ width, height, atOnce }, clips, { cores = os.availableParallelism(), free = os.freemem() } = {}) {
  if (atOnce) return Math.max(1, Math.min(atOnce, 8, clips.length));
  const px = width * height, work = clips.reduce((n, c) => n + c.frames, 0) * px;
  const each = 150e6 + px * 4 * 20;                   // bytes for a worker and its ffmpeg
  return Math.max(1, Math.min(4, clips.length, Math.floor(cores / 4), Math.floor((free - 4e9) / each), Math.floor(work / 3e8)));
}

// n workers, each making one clip after the other until next() has none. finish(): waits for the clips they are at, and gives
// the ones they could not make, for the server to make itself: a worker that does not start, stops, or has other templates
// must not fail a send.
function startWorkers(n, job, next, finished, fail) {
  const { captions, outDir, ...same } = job, back = [], idle = [];
  const all = Promise.all(Array.from({ length: n }, () => new Promise((resolve) => {
    const w = fork(WORKER, [], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    let clip = null, over = false;
    const end = () => { if (over) return; over = true; if (clip) back.push(clip); w.kill(); resolve(); };
    const give = () => { clip = next() || null; if (clip) w.send({ cap: clip.cap, key: clip.key, file: clip.file }); else w.kill(); };
    w.on('message', (m) => {
      if (over) return;
      if (m.ready) w.send({ job: same });
      else if (m.done) finished();
      else if (m.error) fail(new Error(m.error));
      else if (m.other) back.push(clip);
      give();
    });
    w.on('error', end);
    w.on('exit', end);
    idle.push(() => { if (!clip) w.kill(); });        // still starting, with nothing left to make
  })));
  return { finish: async () => { for (const stop of idle) stop(); await all; return back; } };
}

function encode(file, W, H, rate, format, threads, frames, frameData) {
  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegBin(), ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', rate,
      '-i', '-', ...FORMATS[format], ...(threads ? ['-threads', String(threads)] : []), '-r', rate, file], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    let err = '', failed = null;
    ff.stderr.on('data', (d) => { err += d; });
    ff.stdin.on('error', () => {});                   // ffmpeg stopped early: 'close' says why
    ff.on('error', reject);
    // only once ffmpeg is gone: a failed render leaves no ffmpeg running, and no unfinished file
    ff.on('close', (code) => {
      if (!failed && code === 0) return resolve();
      try { fs.rmSync(file, { force: true }); } catch {}
      reject(failed || new Error(`ffmpeg failed: ${err.slice(-400)}`));
    });
    (async () => {
      for (let f = 0; f < frames; f++) {
        const data = frameData(f);
        if (!ff.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength))) await new Promise((r) => ff.stdin.once('drain', r));
      }
      ff.stdin.end();
    })().catch((e) => { failed = e; ff.kill(); });    // a frame could not be drawn
  });
}
