// Rendering: a render that fails cleans up after itself (its ffmpeg is gone and its unfinished file too, and the next render
// works), and several captions drawn at once are the same clips as one at a time, whatever happens to the processes that draw them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { subscribe } from 'node:diagnostics_channel';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FORMATS, howMany, renderCaptions } from '../src/renderer.js';
import { STYLES } from '../src/styles/index.js';

const caps = [1, 2].map((id) => ({ id, start: id, end: id + 0.6, words: [{ text: 'Hello', start: id, end: id + 0.5 }] }));
// the ffmpegs and workers started here that are still alive (asked of the system: Node counts one a while after it is gone)
const started = [];
subscribe('child_process', ({ process: p }) => started.push(p));
const alive = (p) => { try { return !!p.pid && process.kill(p.pid, 0); } catch { return false; } };
const running = () => started.filter(alive).length;
test.after(() => started.filter(alive).forEach((p) => p.kill()));
function setup(t) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-render-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5 }));
  return { outDir, files: () => fs.readdirSync(outDir), job: { captions: caps, styleId: 'simple', width: 180, height: 320, fps: 25, outDir } };
}

test('a frame that cannot be drawn: the clips before it stay, no ffmpeg and no unfinished file is left', async (t) => {
  const { files, job } = setup(t);
  let broken = true;
  STYLES.broken = { ...STYLES.simple, id: 'broken', draw(g, cap, time, ...a) { if (broken && cap.id === 2 && time > 2.1) throw new Error('no such frame'); STYLES.simple.draw(g, cap, time, ...a); } };
  t.after(() => { delete STYLES.broken; });
  await assert.rejects(renderCaptions({ ...job, styleId: 'broken' }), /no such frame/);
  assert.equal(started.length, 2);                                 // both captions got one
  assert.equal(running(), 0, 'ffmpeg is still running');
  assert.deepEqual(files().map((f) => f.slice(0, 8)), ['cap_0001'], files().join(', '));

  broken = false;
  const clips = await renderCaptions({ ...job, styleId: 'broken' });
  assert.equal(clips.length, 2);
  for (const c of clips) assert.ok(fs.statSync(c.file).size > 1000, c.file);
  assert.equal(files().length, 2, files().join(', '));
});

test('ffmpeg itself fails: the error says why, and nothing is left', async (t) => {
  const { files, job } = setup(t);
  FORMATS.broken = ['-c:v', 'no-such-encoder'];
  t.after(() => { delete FORMATS.broken; });
  await assert.rejects(renderCaptions({ ...job, format: 'broken' }), /ffmpeg failed: .*no-such-encoder/s);
  assert.equal(running(), 0, 'ffmpeg is still running');
  assert.deepEqual(files(), []);
});

// ---------- several at once ----------
const many = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, start: i, end: i + 0.8, words: ['Word', String(i + 1)].map((text, k) => ({ text, start: i + k * 0.3, end: i + k * 0.3 + 0.3 })) }));
const content = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f)).toString('base64')]));
const workers = () => started.filter((p) => p.spawnargs.some((a) => a.endsWith('render-worker.js')));
const ffmpegs = () => started.length - workers().length;            // the server's own, one for each clip it made itself
// the server draws too, and would be done before the workers have started: slowed down here, so they get their part
function slowServer(t) {
  const { draw } = STYLES.simple;
  const normal = () => { STYLES.simple.draw = draw; };
  STYLES.simple.draw = (...a) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60); draw(...a); };
  t.after(normal);
  return normal;
}
const names = (clips) => clips.map((c) => ({ ...c, file: path.basename(c.file) }));

test('several at once: the same clips, in the same order, and the progress only goes up', async (t) => {
  const a = setup(t), b = setup(t), seen = [];
  const one = await renderCaptions({ ...a.job, captions: many });
  slowServer(t);
  const own = ffmpegs(), others = workers().length;
  const three = await renderCaptions({ ...b.job, captions: many, atOnce: 3 }, (d, n) => seen.push([d, n]));
  assert.equal(workers().length - others, 2);
  assert.ok(ffmpegs() - own < many.length, 'the workers made none');
  assert.deepEqual(names(three), names(one));
  assert.deepEqual(content(b.outDir), content(a.outDir));
  assert.deepEqual(seen, many.map((_, i) => [i + 1, many.length]));
  assert.equal(running(), 0, 'a worker is still running');

  // one caption changed: only that one is made again
  const edited = many.map((c) => (c.id === 4 ? { ...c, words: [{ ...c.words[0], text: 'New' }, c.words[1]] } : c)), again = [];
  const clips = await renderCaptions({ ...b.job, captions: edited, atOnce: 3 }, (d, n) => again.push([d, n]));
  assert.deepEqual(again, [[6, 7], [7, 7]]);
  assert.equal(clips.filter((c, i) => c.file !== three[i].file).length, 1);
});

test('several at once: a caption that cannot be drawn stops the render with its error, and nothing unfinished is left', async (t) => {
  slowServer(t);
  const { files, job } = setup(t), bad = many.map((c) => (c.id === 4 ? { ...c, words: [{ ...c.words[0], text: null }] } : c));
  await assert.rejects(renderCaptions({ ...job, captions: bad, opts: { upper: true }, atOnce: 3 }), /null/);
  assert.equal(running(), 0, 'a worker is still running');
  assert.ok(files().length < many.length);
  assert.ok(files().every((f) => /^cap_\d{4}_[0-9a-f]{8}[.]mov$/.test(f)), files().join(', '));
});

test('several at once: Cancel stops it after the captions being drawn', async (t) => {
  slowServer(t);
  const { files, job } = setup(t);
  let done = 0;
  await assert.rejects(renderCaptions({ ...job, captions: many, atOnce: 2 }, (d) => { done = d; }, () => done >= 1), /Cancelled/);
  assert.equal(running(), 0, 'a worker is still running');
  assert.equal(files().length, done);
  assert.ok(done >= 1 && done <= 2, `${done} clips`);
});

test('several at once: the server makes the rest when a worker dies', async (t) => {
  const normal = slowServer(t), { files, job } = setup(t), own = ffmpegs();
  let killed = 0;                                                   // once it has made a clip: more are done than the server began
  const clips = await renderCaptions({ ...job, captions: many, atOnce: 2 }, (d) => { if (!killed && d > ffmpegs() - own) { killed = d; workers().filter(alive).forEach((p) => p.kill()); normal(); } });
  assert.ok(killed && killed < many.length, `killed after ${killed}`);
  for (const c of clips) assert.ok(fs.statSync(c.file).size > 1000, c.file);
  assert.equal(files().filter((f) => !f.includes('.part.')).length, many.length);
  assert.equal(running(), 0, 'a worker is still running');
});

test('several at once: the server makes the clips of a template that its workers do not have', async (t) => {
  STYLES.onlyhere = { ...STYLES.simple, id: 'onlyhere' };
  t.after(() => { delete STYLES.onlyhere; });
  STYLES.onlyhere.draw = (...a) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); STYLES.simple.draw(...a); };   // long enough for the workers to be asked
  const other = setup(t), more = await renderCaptions({ ...other.job, captions: many, styleId: 'onlyhere', atOnce: 2 });
  assert.equal(more.length, many.length);
  assert.equal(other.files().length, many.length);
  assert.equal(running(), 0, 'a worker is still running');
});

test('how many at once: four for a big job, fewer on a small or busy PC, one for a small edit', () => {
  const uhd = { width: 2160, height: 3840 }, hd = { width: 1080, height: 1920 }, clips = (n) => Array.from({ length: n }, () => ({ frames: 28 }));
  const big = { cores: 28, free: 40e9 };
  assert.equal(howMany(uhd, clips(45), big), 4);
  assert.equal(howMany(hd, clips(45), big), 4);
  assert.equal(howMany(uhd, clips(3), big), 2);
  assert.equal(howMany(uhd, clips(1), big), 1);
  assert.equal(howMany(hd, clips(3), big), 1);
  assert.equal(howMany(uhd, clips(45), { cores: 8, free: 40e9 }), 2);
  assert.equal(howMany(uhd, clips(45), { cores: 28, free: 6e9 }), 2);
  assert.equal(howMany(uhd, clips(45), { cores: 28, free: 2e9 }), 1);
  assert.equal(howMany(uhd, [], big), 1);
});
