// The speech models' downloads (server/models.js), from a made-up download server that breaks off, sends rubbish or has moved
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fakePanel, until } from './lib.mjs';
import { world, made, cutFx, indicFiles, englishFiles, PACKAGES, MODEL, WHISPER, LETTERS, ENCODER, SMALL, ENGLISH, IC } from './world.mjs';

const whisper = async (req) => (await req('/models')).whisper;
const get = (req, id = 'whisper', body = {}) => req(`/models/${id}/start`, 'POST', body);

test('a download that is cut off goes on from there, and Generate works once it is there', async (t) => {
  const w = await world(t), { req } = await w.server(), events = await fakePanel(t, req, {});
  assert.deepEqual((({ state, got }) => ({ state, got }))(await whisper(req)), { state: 'none', got: 0 });
  assert.equal((await req('/health')).speech, false);
  w.net.cut = 3;
  assert.equal((await get(req)).models.whisper.state, 'downloading');
  await until(async () => (await whisper(req)).state === 'ready');
  assert.ok(fs.readFileSync(w.model).equals(MODEL));
  assert.equal(w.net.asked.filter((a) => !/bytes=\d+000000-/.test(a) && !/bytes=0-/.test(a)).length, 3, 'the three that were cut off ask for their rest only');
  assert.equal((await req('/health')).speech, true, 'at once, without starting anything again');
  const seen = events.filter((e) => e.type === 'models').map((e) => e.models);
  assert.ok(seen.some((m) => m.whisper.state === 'downloading'));
  assert.ok(seen.at(-1).speech && seen.at(-1).whisper.state === 'ready');
  assert.deepEqual(fs.readdirSync(w.at('downloads')), []);
});

test('paused stays paused, also in the next server; a server that is stopped halfway goes on when the panel is back', async (t) => {
  const w = await world(t); let { req, stop } = await w.server();
  w.net.mode = 'slow'; await get(req);
  await until(async () => (await whisper(req)).got > 1e6);
  assert.equal((await req('/models/whisper/pause', 'POST', {})).models.whisper.state, 'paused');
  const kept = (await whisper(req)).got; assert.ok(kept > 1e6); await stop();
  ({ req, stop } = await w.server()); await fakePanel(t, req, {});
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await whisper(req)).state, 'paused'); assert.equal((await whisper(req)).got, kept);

  await get(req); await until(async () => (await whisper(req)).got > kept + 1e6);
  await stop();                                                              // Windows shuts down, an update comes in …
  ({ req } = await w.server());
  await new Promise((r) => setTimeout(r, 400)); const asked = w.net.asked.length;
  assert.ok((await whisper(req)).got > kept);
  assert.equal((await whisper(req)).state, 'paused', 'nothing without a panel: the updater starts a server just to try it');
  w.net.mode = ''; await fakePanel(t, req, {});
  await until(async () => (await whisper(req)).state === 'ready');
  assert.ok(w.net.asked.length > asked && !w.net.asked.slice(asked).some((a) => /bytes=0-/.test(a)));
  assert.ok(fs.readFileSync(w.model).equals(MODEL));
});

test('what goes wrong is said, and never ends up as the model', async (t) => {
  const w = await world(t), { req } = await w.server(), fails = async () => { await until(async () => (await whisper(req)).state === 'error'); assert.ok(!fs.existsSync(w.model)); return (await whisper(req)).error; };
  w.net.mode = 'rubbish'; await get(req); assert.match(await fails(), /damaged/); assert.ok(!fs.existsSync(w.part), 'a damaged download is not kept');
  w.net.mode = 'gone'; await get(req); assert.match(await fails(), /not there any more \(404\)/);
  fs.writeFileSync(w.dir + '/short.bin', 'no'); await get(req, 'whisper', { path: w.dir + '/short.bin' }); assert.match(await fails(), /not the right file/);
  fs.writeFileSync(w.dir + '/other.bin', randomBytes(MODEL.length)); await get(req, 'whisper', { path: w.dir + '/other.bin' });
  await until(async () => /another version/.test((await whisper(req)).error)); assert.ok(!fs.existsSync(w.model));
  assert.deepEqual(await req('/models/nvidia/start', 'POST', {}), { ok: false, error: 'Download the speech model first.' });
  w.net.mode = 'slow'; await get(req); await until(async () => (await whisper(req)).got > 1e6);
  assert.equal((await req('/models/whisper/drop', 'POST', {})).models.whisper.state, 'none'); assert.ok(!fs.existsSync(w.part), 'not wanted after all: nothing is left of it');

  // the server is busy, then something on the way only gives whole files: it still gets there
  w.net.mode = 'slow'; await get(req); await until(async () => (await whisper(req)).got > 1e6); await req('/models/whisper/pause', 'POST', {});
  w.net.mode = 'busy'; await get(req); await until(async () => (await whisper(req)).offline);
  w.net.mode = 'norange'; await until(async () => (await whisper(req)).state === 'ready');
  assert.ok(fs.readFileSync(w.model).equals(MODEL));
});

test('a file from this PC is copied in, and stays where it was', async (t) => {
  const w = await world(t), { req } = await w.server(), mine = path.join(w.dir, 'from a friend.bin');
  fs.writeFileSync(mine, MODEL); await get(req, 'whisper', { path: mine });
  await until(async () => (await whisper(req)).state === 'ready');
  assert.ok(fs.readFileSync(w.model).equals(MODEL)); assert.ok(fs.existsSync(mine)); assert.equal(w.net.asked.length, 0);
});

test('whisper.cpp for NVIDIA cards: only where there is one, and only when it works there', async (t) => {
  const make = (line) => made(t, `class A { static void Main() { System.Console.Error.WriteLine("${line}"); } }`, 'Release/whisper-cli.exe', (put) => { put('Release/ggml-cpu-x64.dll', 'x'); put('Release/wchess.exe', 'not needed'); });
  const good = await world(t, { gpu: 'Test RTX', nvidia: make('whisper_backend_init_gpu: using CUDA0 backend') }); let { req } = await good.server();
  assert.equal((await req('/models')).nvidia.card, 'Test RTX');
  await get(req); await until(async () => (await whisper(req)).state === 'ready');
  await get(req, 'nvidia'); await until(async () => (await req('/models')).nvidia.state === 'ready');
  assert.deepEqual(fs.readdirSync(good.at('tools', 'whisper-nvidia')).sort(), ['ggml-cpu-x64.dll', 'msvcp140_1.dll', 'vcomp140.dll', 'whisper-cli.exe']);

  const bad = await world(t, { gpu: 'Old GTX', nvidia: make('whisper_backend_init_gpu: no GPU found') }); ({ req } = await bad.server());
  await get(req); await until(async () => (await whisper(req)).state === 'ready');
  await get(req, 'nvidia'); await until(async () => (await req('/models')).nvidia.state === 'error');
  assert.match((await req('/models')).nvidia.error, /does not work on this graphics card/);
  assert.ok(!fs.existsSync(bad.at('tools', 'whisper-nvidia')) && (await req('/health')).speech);

  const none = await world(t); ({ req } = await none.server()); assert.equal((await req('/models')).nvidia, null);
});

const indic = async (req) => (await req('/models')).indic;
const hasWhisper = (w) => { fs.mkdirSync(w.at('models'), { recursive: true }); fs.writeFileSync(w.model, 'x'); };
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
test("India's languages: Python, its packages and the models, cut off, paused and damaged on the way", async (t) => {
  const w = await world(t, { packages: { common: ['both.txt', 'torch/include/a.h', 'torch/lib/a.lib', 'torch/lib/a.dll'], nvidia: ['card.txt'], cpu: ['small.txt'] } }); let { req, stop } = await w.server();
  assert.deepEqual(await get(req, 'indic'), { ok: false, error: 'Download the speech model first.' });
  await stop(); hasWhisper(w); ({ req, stop } = await w.server());
  assert.deepEqual((({ state, card, got }) => ({ state, card, got }))(await indic(req)), { state: 'none', card: '', got: 0 });
  const { size } = await indic(req);
  w.net.mode = 'slow'; w.net.rubbish = '/hf/indic-conformer-600m-multilingual/assets/w7'; await get(req, 'indic'); await until(async () => (await indic(req)).got > 1e6);
  assert.equal((await req('/models/indic/pause', 'POST', {})).models.indic.state, 'paused'); const kept = (await indic(req)).got; await stop();
  ({ req, stop } = await w.server()); assert.deepEqual((({ state, got }) => ({ state, got }))(await indic(req)), { state: 'paused', got: kept });
  w.net.mode = ''; w.net.cut = 2; await get(req, 'indic');
  await until(async () => (await indic(req)).state === 'error'); assert.match((await indic(req)).error, /damaged/); assert.ok(!fs.existsSync(w.at('python')) && !fs.existsSync(w.at('models', 'indic-conformer-600m-multilingual')));
  assert.equal((await indic(req)).got, size - SMALL.length, 'the rest is kept');
  w.net.rubbish = ''; w.net.asked.length = 0; const events = await fakePanel(t, req, {}); await get(req, 'indic');
  await until(async () => (await indic(req)).state === 'ready');
  assert.deepEqual(w.net.asked, ['/hf/indic-conformer-600m-multilingual/assets/w7 bytes=0-11'], 'only the damaged file is fetched again');
  const steps = [...new Set(events.filter((e) => e.type === 'models').map((e) => e.models.indic.state))]; for (const s of ['unpacking', 'trying', 'ready']) assert.ok(steps.includes(s), steps.join());
  assert.ok(fs.readFileSync(w.at('models', 'indic-conformer-600m-multilingual', 'assets', 'encoder.onnx')).equals(ENCODER)); assert.ok(fs.existsSync(w.at('models', 'indicwav2vec-hindi', 'vocab.json')));
  assert.deepEqual(fs.readdirSync(w.at('python', 'Lib', 'site-packages')).sort(), ['both.txt', 'small.txt', 'torch'], 'the packages for the processor'); assert.deepEqual(fs.readdirSync(w.at('python', 'Lib', 'site-packages', 'torch'), { recursive: true }).sort(), ['lib', 'lib\\a.dll']);
  assert.equal(fs.readFileSync(w.at('python', 'python312._pth'), 'utf8'), 'python312.zip\r\n.\r\nLib\\site-packages\r\n');
  assert.deepEqual(json(w.at('python', 'caption-fx.json')), { on: 'cpu' }); assert.deepEqual(fs.readdirSync(w.at('downloads')), []); assert.equal((await indic(req)).card, '');
});

test("India's languages on an NVIDIA card, and on the processor where the card can't do it", async (t) => {
  const start = async (packages, mode = '') => { const w = await world(t, { gpu: 'Test RTX', packages: { common: ['both.txt'], cpu: ['small.txt'], ...packages } }); hasWhisper(w); const { req } = await w.server(); w.net.mode = mode;
    assert.equal((await indic(req)).card, 'Test RTX'); await get(req, 'indic'); await until(async () => ['ready', 'error'].includes((await indic(req)).state)); return { w, req }; };
  const [good, bad, none, whole] = await Promise.all([start({ nvidia: ['card.txt'] }), start({ nvidia: ['card.txt', 'badcard.txt'] }), start({ nvidia: ['nowhere.txt'] }), start({ nvidia: ['card.txt'] }, 'norange')]);
  assert.deepEqual(json(good.w.at('python', 'caption-fx.json')), { on: 'cuda' }); assert.equal((await indic(good.req)).card, 'Test RTX'); assert.ok(!fs.existsSync(good.w.at('python', 'Lib', 'site-packages', 'small.txt')));
  assert.deepEqual(json(bad.w.at('python', 'caption-fx.json')), { on: 'cpu', only: 'cpu', tried: 'torch-2+cu126.whl' }); assert.equal((await indic(bad.req)).card, '');
  assert.match((await indic(none.req)).error, /does not run on this PC/); assert.ok(!fs.existsSync(none.w.at('models', 'indicwav2vec-hindi')) && (await indic(none.req)).pct === 100, 'and what was downloaded is kept');
  assert.equal((await indic(whole.req)).state, 'ready', 'also where only whole files come through');

  // Generate in Tamil: as spoken, without any key
  const wav = path.join(good.w.dir, 'said.mp3'); assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', wav]).status, 0);
  for (const [x, how] of [[good, '-'], [bad, 'cpu']]) {
    await fakePanel(t, x.req, { exportAudio: async (a) => { fs.copyFileSync(wav, a.outPath); return { ok: true, path: a.outPath }; } });
    await x.req('/session', 'POST', { ctx: { sequenceId: 'ta-1', sequence: 'T', width: 270, height: 480, fps: 25, duration: 1 }, dir: path.join(x.w.dir, 'project') });
    const job = await x.req('/session/ta-1/generate', 'POST', { language: 'ta', out: 'native', track: 'mix' }); assert.ok(job.id, JSON.stringify(job));
    const done = await until(async () => { const j = await x.req('/jobs/' + job.id); return j.state !== 'running' && j; });
    assert.equal(done.state, 'done', done.error); assert.equal(done.result.weak, false);
    assert.equal((await x.req('/session/ta-1')).state.caps[0].words[0].text, 'வணக்கம்');
    const ran = fs.readFileSync(x.w.at('python', 'ran.txt'), 'utf8').trim().split('\n').at(-1); assert.ok(ran.startsWith(how + ' ') && /hear\.py/.test(ran) && / ta /.test(ran), ran);
  }
});

test('a card the packages did not know: newer ones are fetched, the models stay, and until then the processor hears', async (t) => {
  const w = await world(t, { gpu: 'Test RTX', packages: { common: ['both.txt'], cpu: ['small.txt'], nvidia: ['card.txt', 'badcard.txt'] } }); hasWhisper(w);
  let { req, stop } = await w.server(); await get(req, 'indic'); await ready(req, 'indic'); await stop();
  const how = () => json(w.at('python', 'caption-fx.json')), offer = (n, files) => {
    const b = made(t, '', '', (put) => files.forEach((f) => put(f, 'x'))), f = path.join(w.dir, 'models-indic.json'), list = json(f), base = new URL(list.base).origin;
    w.net.files['/' + n] = b; list.nvidia = [[`${base}/${n}`, b.length, createHash('sha256').update(b).digest('hex')]]; fs.writeFileSync(f, JSON.stringify(list)); w.net.asked.length = 0; };

  ({ req, stop } = await w.server()); assert.equal((await indic(req)).state, 'ready', 'the same packages are not tried again'); await stop();
  // how 1.4.0 left it: it did not note the packages
  fs.writeFileSync(w.at('python', 'caption-fx.json'), JSON.stringify({ on: 'cpu', only: 'cpu' }));
  offer('torch-3.whl', ['card.txt', 'badcard.txt']); ({ req, stop } = await w.server()); let m = await indic(req);
  assert.equal(m.state, 'none'); assert.ok(m.own && m.found > 0); assert.ok(fs.existsSync(w.at('models', IC, 'assets', 'encoder.onnx')), 'it goes on hearing meanwhile');
  await get(req, 'indic'); await ready(req, 'indic'); await stop();
  assert.deepEqual(how(), { on: 'cpu', only: 'cpu', tried: 'torch-3.whl' }); assert.ok(!w.net.asked.some((a) => a.startsWith('/hf/')), 'the models are not downloaded again');

  offer('torch-4.whl', ['card.txt']); ({ req, stop } = await w.server()); await get(req, 'indic'); await ready(req, 'indic');
  assert.deepEqual(how(), { on: 'cuda' }); assert.equal((await indic(req)).card, 'Test RTX'); assert.ok(fs.existsSync(w.at('models', IC, 'assets', 'encoder.onnx'))); assert.deepEqual(fs.readdirSync(w.at('downloads')), []);
  await stop(); ({ req } = await w.server()); assert.equal((await indic(req)).state, 'ready');
});

const english = async (req) => (await req('/models')).english;
const ready = (req, id) => until(async () => { const m = (await req('/models'))[id]; if (m.state === 'error') assert.fail(m.error); return m.state === 'ready'; });
const site = (w) => fs.readdirSync(w.at('python', 'Lib', 'site-packages')).sort();
test('every model has its name, in the order they are downloaded', async (t) => {
  const [card, none] = await Promise.all([world(t, { gpu: 'Test RTX' }), world(t)]), names = async (w) => { const { req } = await w.server(), m = await req('/models'); return m.order.map((id) => m[id].name); };
  assert.deepEqual(await names(card), ['Whisper large-v3', 'whisper.cpp for NVIDIA', 'IndicConformer + IndicWav2Vec', 'wav2vec2 English']);
  assert.deepEqual(await names(none), ['Whisper large-v3', 'IndicConformer + IndicWav2Vec', 'wav2vec2 English']);
});

// ---------- the first start: all of them, and what Cut-Fx has already ----------
const start = (req, body = {}) => req('/models/all/start', 'POST', body), over = (req) => until(async () => { const m = await req('/models'); return !m.all.on && m; });
const asked = (w) => [...new Set(w.net.asked.map((a) => a.split(' ')[0]))];
const same = (a, b) => fs.statSync(a, { bigint: true }).ino === fs.statSync(b, { bigint: true }).ino;

test('all of them, one after the other: English last, so it needs no Python of its own; paused, it stops as a whole', async (t) => {
  const w = await world(t, { packages: PACKAGES }), { req } = await w.server();
  w.net.mode = 'slow'; let m = (await start(req)).models;
  assert.ok(m.all.on && !m.all.tight); assert.equal(m.english.size, LETTERS.length + SMALL.length);
  await until(async () => (await whisper(req)).got > 1e6); assert.deepEqual([(await whisper(req)).state, (await indic(req)).state], ['downloading', 'none']);
  m = (await req('/models/all/pause', 'POST', {})).models; assert.deepEqual([m.all.on, m.whisper.state, m.whisper.held], [false, 'paused', true]);
  assert.ok(m.english.shared > 0); assert.equal(m.english.size - m.english.shared, LETTERS.length + SMALL.length, 'paused: the Python it shares is counted once');
  await new Promise((r) => setTimeout(r, 300)); assert.equal((await indic(req)).state, 'none', 'and not on to the next one');
  w.net.mode = ''; await start(req); m = await over(req);
  for (const id of m.order) assert.equal(m[id].state, 'ready', m[id].error);
  const urls = asked(w), at = (x) => urls.findIndex((u) => u.includes(x)); assert.ok(at('/m.bin') < at('/python.zip') && at('/python.zip') < at(ENGLISH), urls.join()); assert.deepEqual(fs.readdirSync(w.at('downloads')), []);
});

test('models Cut-Fx has are used, not downloaded: the same files on the drive, which stay when either one goes', async (t) => {
  const w = await world(t, { packages: PACKAGES });
  cutFx(w, { 'cache/whisper-cpp/ggml-large-v3.bin': MODEL, ...englishFiles('cache/cut-fx'), ...indicFiles('somewhere/else') });
  cutFx(w, { 'Cut-Fx/models_checked.json': JSON.stringify(Object.fromEntries(Object.keys(indicFiles('somewhere/else')).map((f) => [path.join(w.dir, f), [1, true]]))) });      // Cut-Fx says where it has them
  const { req } = await w.server(); let m = await req('/models');
  assert.equal(m.whisper.found, MODEL.length); assert.equal(m.english.found, LETTERS.length + SMALL.length); assert.equal(m.indic.found, ENCODER.length + 31 * SMALL.length);
  await start(req); m = await over(req); for (const id of m.order) assert.equal(m[id].state, 'ready', m[id].error);
  assert.deepEqual(asked(w).sort(), ['/both.whl', '/python.zip', '/torch-2.whl'], 'only the programs are downloaded');
  const theirs = path.join(w.dir, 'cache/whisper-cpp/ggml-large-v3.bin'), hindi = w.at('models', IC, 'assets', 'encoder.onnx');
  assert.ok(same(theirs, w.model) && same(hindi, path.join(w.dir, 'somewhere/else', IC, 'assets/encoder.onnx')), 'no second copy');
  for (const d of ['cache', 'somewhere']) fs.rmSync(path.join(w.dir, d), { recursive: true });
  assert.ok(fs.readFileSync(w.model).equals(MODEL) && fs.readFileSync(hindi).equals(ENCODER), 'Cut-Fx uninstalled: they are still here');
});

test('models of an older Caption Fx in another folder are used too: the setup noted where they are', async (t) => {
  const w = await world(t, { packages: PACKAGES });
  cutFx(w, { 'older/runtime/models/ggml-large-v3.bin': MODEL, ...englishFiles('older/runtime/models'), ...indicFiles('older/runtime/models') });
  cutFx(w, { 'data/old_models.json': JSON.stringify([path.join(w.dir, 'gone'), path.join(w.dir, 'older/runtime/models')]) });
  const { req } = await w.server(); await start(req); const m = await over(req);
  for (const id of m.order) assert.equal(m[id].state, 'ready', m[id].error);
  assert.deepEqual(asked(w).sort(), ['/both.whl', '/python.zip', '/torch-2.whl'], 'only the programs are downloaded');
  fs.rmSync(path.join(w.dir, 'older'), { recursive: true }); assert.ok(fs.readFileSync(w.model).equals(MODEL), 'the old one is gone: they are still here');
});

test("a damaged or half downloaded model of Cut-Fx is downloaded instead, and Cut-Fx's own file is never written to", async (t) => {
  const w = await world(t, { packages: PACKAGES }), bad = randomBytes(MODEL.length), half = LETTERS.subarray(0, 5e5);
  cutFx(w, { 'cache/whisper-cpp/ggml-large-v3.bin': bad, [`cache/cut-fx/${ENGLISH}/pytorch_model.bin`]: half, [`cache/cut-fx/${ENGLISH}/vocab.json`]: SMALL, ...indicFiles('cache/cut-fx'), [`cache/cut-fx/${IC}/assets/w3`]: Buffer.from('{"ta":["b"]}') });
  let { req, stop } = await w.server(); w.net.mode = 'slow'; await start(req);
  await until(async () => (await whisper(req)).state === 'downloading' && (await whisper(req)).got > 1e6);      // seen to be damaged: now it is downloaded
  await stop(); w.net.mode = ''; ({ req } = await w.server()); await start(req);                               // still known after a restart
  const m = await over(req); for (const id of m.order) assert.equal(m[id].state, 'ready', m[id].error);
  assert.ok(fs.readFileSync(w.model).equals(MODEL)); assert.ok(fs.readFileSync(w.at('models', IC, 'assets', 'w3')).equals(SMALL));
  assert.ok(fs.readFileSync(path.join(w.dir, 'cache/whisper-cpp/ggml-large-v3.bin')).equals(bad)); assert.ok(fs.readFileSync(path.join(w.dir, 'cache/cut-fx', ENGLISH, 'pytorch_model.bin')).equals(half));
  assert.deepEqual(asked(w).filter((u) => u.includes(IC)), [`/hf/${IC}/assets/w3`], 'the good ones are not downloaded');
});

test('what does not run on this PC is left out from then on, and the others still come', async (t) => {
  const nvidia = made(t, 'class A { static void Main() { System.Console.Error.WriteLine("no GPU found"); } }', 'Release/whisper-cli.exe', (put) => put('Release/ggml-cpu-x64.dll', 'x'));
  const w = await world(t, { gpu: 'Old GTX', nvidia, packages: PACKAGES }); let { req, stop } = await w.server();
  await start(req); let m = await over(req);
  assert.deepEqual(m.order.map((id) => m[id].state), ['ready', 'error', 'ready', 'ready']); assert.ok(m.nvidia.refused && /does not work on this graphics card/.test(m.nvidia.error));
  await stop(); w.net.asked.length = 0; ({ req } = await w.server()); await start(req); m = await over(req);
  assert.ok(m.nvidia.refused); assert.deepEqual(w.net.asked, [], 'not 0.8 GB again each time the panel opens');
  await get(req, 'nvidia'); await until(async () => (await req('/models')).nvidia.state === 'error'); assert.ok(w.net.asked.length, 'but a click tries it again');
});

test('the first one from a file on this PC, then the others', async (t) => {
  const w = await world(t, { packages: PACKAGES }), { req } = await w.server(), mine = path.join(w.dir, 'mine.bin'); fs.writeFileSync(mine, MODEL);
  w.net.mode = 'slow'; await start(req); await until(async () => (await whisper(req)).got > 1e6); w.net.mode = ''; await start(req, { path: mine });
  const m = await over(req); for (const id of m.order) assert.equal(m[id].state, 'ready', m[id].error); assert.ok(fs.existsSync(mine));
});

test("English word times: with the small Python of its own, which India's languages then replace, or with the one that is there", async (t) => {
  const packages = { common: ['both.txt'], nvidia: ['card.txt'], cpu: ['small.txt'] };
  const [w, second] = await Promise.all([world(t, { gpu: 'Test RTX', packages }), world(t, { gpu: 'Test RTX', packages })]);
  hasWhisper(w); hasWhisper(second); const [{ req }, { req: req2 }] = await Promise.all([w.server(), second.server()]);

  // first English: the packages for the processor, also on a PC with a card
  const { size } = await english(req), models = LETTERS.length + SMALL.length; assert.ok(size > models, 'Python is in it');
  await get(req, 'english'); await ready(req, 'english');
  assert.deepEqual(site(w), ['both.txt', 'small.txt']); assert.deepEqual(json(w.at('python', 'caption-fx.json')), { on: 'cpu' });
  assert.match(fs.readFileSync(w.at('python', 'ran.txt'), 'utf8'), /try\.py \S+english\.part english/);
  assert.ok(fs.readFileSync(w.at('models', ENGLISH, 'pytorch_model.bin')).equals(LETTERS)); assert.equal((await indic(req)).state, 'none');
  await get(req, 'indic'); await ready(req, 'indic');
  assert.deepEqual(site(w), ['both.txt', 'card.txt'], 'the other Python is in its place'); assert.equal((await english(req)).state, 'ready');
  assert.deepEqual(fs.readdirSync(w.at('downloads')), []);

  // first India's languages: then English only needs its model
  await get(req2, 'indic'); await ready(req2, 'indic'); assert.equal((await english(req2)).size, models);
  second.net.asked.length = 0; await get(req2, 'english'); await ready(req2, 'english');
  assert.ok(second.net.asked.every((a) => a.startsWith('/hf/' + ENGLISH)), second.net.asked.join()); assert.deepEqual(site(second), ['both.txt', 'card.txt']); assert.deepEqual(fs.readdirSync(second.at('downloads')), []);

  // Generate: Whisper's words at the new times; when the card fails on the processor; and without any Python as Whisper heard them
  made(t, WHISPER, 'whisper-cli.exe', () => {}, w.at('tools', 'whisper-cpp', 'whisper-cli.exe'));
  const wav = path.join(w.dir, 'said.mp3'); assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=2', wav]).status, 0);
  await fakePanel(t, req, { exportAudio: async (a) => { fs.copyFileSync(wav, a.outPath); return { ok: true, path: a.outPath }; } });
  await req('/session', 'POST', { ctx: { sequenceId: 'en-1', sequence: 'E', width: 270, height: 480, fps: 25, duration: 2 }, dir: path.join(w.dir, 'project') });
  let result; const starts = async () => {
    const job = await req('/session/en-1/generate', 'POST', { language: 'en', out: 'native', track: 'mix' }), done = await until(async () => { const j = await req('/jobs/' + job.id); return j.state !== 'running' && j; });
    assert.equal(done.state, 'done', done.error); result = done.result; return (await req('/session/en-1')).state.caps.flatMap((c) => c.words).map((x) => `${x.text} ${x.start}`);
  };
  const last = () => fs.readFileSync(w.at('python', 'ran.txt'), 'utf8').trim().split('\n').at(-1);
  assert.deepEqual(await starts(), ['Hello 0.1', 'there 1.2']); assert.match(last(), /^- .*time_english\.py/);
  fs.writeFileSync(w.at('python', 'Lib', 'site-packages', 'badcard.txt'), 'x');
  assert.deepEqual(await starts(), ['Hello 0.1', 'there 1.2']); assert.match(last(), /^cpu .*time_english\.py/);
  fs.rmSync(w.at('python', 'Lib', 'site-packages', 'both.txt'));
  assert.deepEqual(await starts(), ['Hello 0', 'there 1']);

  // the card comes first, the processor only when it can't: and then the user is told
  assert.equal(result.on, 'processor'); assert.match(result.slow, /Test RTX was not used: download whisper\.cpp for NVIDIA/);
  const card = w.at('tools', 'whisper-nvidia'), build = (code) => { fs.mkdirSync(card, { recursive: true }); made(t, WHISPER.replace('{ static int Main(string[] a) {', '{ static int Main(string[] a) { ' + code), 'whisper-cli.exe', () => {}, path.join(card, 'whisper-cli.exe')); };
  build('Console.Error.WriteLine("whisper_backend_init_gpu: using CUDA0 backend");'); await starts(); assert.deepEqual([result.on, result.slow], ['card', '']);
  build('Console.Error.WriteLine("using CUDA0 backend"); return 3;'); assert.deepEqual(await starts(), ['Hello 0', 'there 1']); assert.equal(result.on, 'failed'); assert.match(result.slow, /could not do it this time/);
  build('Console.Error.WriteLine("no GPU found");'); await starts(); assert.equal(result.on, 'processor'); assert.match(result.slow, /could not do it this time/);
});
