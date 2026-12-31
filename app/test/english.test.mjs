// English: the words are Whisper's, their times come from the wav2vec2 alignment (speech/english.js, engine/time_english.py).
// npm test   (the last two need a runtime with Python, app/runtime or CAPTION_FX_RUNTIME: skipped without it)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-english-'));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const rt = path.join(home, 'runtime'), real = process.env.CAPTION_FX_RUNTIME || path.join(ROOT, 'runtime');
process.env.CAPTION_FX_RUNTIME = rt;                               // an empty runtime: no aligner yet
delete process.env.CFX_MODELS;
const { englishAligner, timeEnglish } = await import('../server/speech/english.js');

const heard = () => [{ text: 'Buy2Get1', start: 0, end: 1.2, p: 0.9 }, { text: 'free.', start: 1.2, end: 1.9, p: 0.8 }];
const answers = (reply) => async (cmd, args) => {
  const [wav, words, models, out] = args.slice(-4);
  assert.match(args.at(-5), /[\\/]engine[\\/]time_english\.py$/);
  assert.deepEqual([cmd, wav, models], ['py', 'a.wav', 'models']);
  assert.deepEqual(JSON.parse(fs.readFileSync(words, 'utf8')), heard().map(({ text, start, end }) => ({ text, start, end })));
  fs.writeFileSync(out, JSON.stringify(reply));
};
const time = (reply, aligner = {}, run = answers(reply)) => timeEnglish(run, {}, { python: 'py', models: 'models', ...aligner }, { wav: 'a.wav', words: heard(), work: home });

test('without the Python or the English model there is no aligner: the times stay Whisper\'s', () => {
  assert.equal(englishAligner(), null);
  for (const f of ['python/Scripts/python.exe', 'models/wav2vec2-large-960h-lv60-self/pytorch_model.bin']) {
    assert.equal(englishAligner(), null);
    fs.mkdirSync(path.dirname(path.join(rt, f)), { recursive: true }); fs.writeFileSync(path.join(rt, f), '');
  }
  assert.deepEqual(englishAligner(), { python: path.join(rt, 'python', 'Scripts', 'python.exe'), card: true, cpu: false, models: path.join(rt, 'models') });
});

test('only the times change: the words and how sure Whisper was stay', async () => {
  const r = await time({ aligned: true, moved: 0.2, kept: 0, times: [[0.1, 0.8], [1.5, 1.8]] });
  assert.deepEqual(r.words, [{ text: 'Buy2Get1', start: 0.1, end: 0.8, p: 0.9 }, { text: 'free.', start: 1.5, end: 1.8, p: 0.8 }]);
  assert.equal(r.info.moved, 0.2);
});

test('speech Whisper wrote in English from another language: the spread times are used, and it needs no English model', async () => {
  const r = await time({ aligned: false, spread: 2, why: 'no match', times: [[0.1, 0.8], [0.8, 1.4]] });
  assert.deepEqual(r.words.map((w) => [w.start, w.end]), [[0.1, 0.8], [0.8, 1.4]]);
  const model = path.join(rt, 'models/wav2vec2-large-960h-lv60-self/pytorch_model.bin');
  fs.rmSync(model);
  assert.equal(englishAligner(), null); assert.ok(englishAligner({ translate: true }));
  fs.writeFileSync(model, '');
});

test('every word knows the sentence Whisper heard it in, when asked', async () => {
  const { wordsFromWhisper } = await import('../src/captions.js');
  const seg = (text, from, to, end) => ({ text, offsets: { from, to }, tokens: [{ text, p: 0.9 }, ...(end ? [{ text: '[_TT_100]', p: 0.5 }] : [])] });
  const json = { transcription: [seg(' which', 0, 900), seg(' means.', 900, 2000, true), seg(' It', 2500, 2500), seg(' lasts.', 2500, 4000, true), seg(' Cut', 4000, 4300)] };
  assert.deepEqual(wordsFromWhisper(json, { sentences: true }).map((w) => w.sentence), [[0, 2], [0, 2], [2.5, 4], [2.5, 4], undefined]);
  assert.ok(wordsFromWhisper(json).every((w) => !('sentence' in w)));
});

test('audio that does not sound like the words: nothing moves. A wrong number of times is an error', async () => {
  const r = await time({ aligned: false, why: 'no match', times: [[9, 9], [9, 9]] });
  assert.deepEqual([r.words, r.info.why], [heard(), 'no match']);
  await assert.rejects(time({ aligned: true, times: [[0, 1]] }), /1 times for 2 words/);
});

test('where the graphics card fails the processor does it, and a card that never worked is not tried', async () => {
  const good = { aligned: true, moved: 0, kept: 0, times: [[0.1, 0.8], [1.5, 1.8]] }, ran = [];
  const run = async (cmd, args, job, onLine, env) => { ran.push(env ? env.CFX_DEVICE : 'card'); if (!env) throw new Error('out of memory'); await answers(good)(cmd, args); };
  assert.equal((await time(good, { card: true }, run)).words[1].start, 1.5); assert.deepEqual(ran.splice(0), ['card', 'cpu']);
  assert.equal((await time(good, { card: false, cpu: true }, run)).words[1].start, 1.5); assert.deepEqual(ran.splice(0), ['cpu']);
  await assert.rejects(time(good, { card: false }, run), /out of memory/);
});

// ---------- speech Whisper left out ----------
// The engine twice: "listen" gives the spots without words, "again" takes in what Whisper heard there
const twoRounds = (second, ran) => async (cmd, args) => {
  const k = args.findIndex((a) => /time_english\.py$/.test(a)), [, , , out, how, file] = args.slice(k + 1);
  ran.push(how);
  if (how === 'listen') return fs.writeFileSync(out, JSON.stringify({ aligned: true, spread: 0, moved: 0.1, times: [[0.1, 0.8], [5, 5.4]], again: [{ wav: 'again_0.wav', at: 2 }] }));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [[{ text: 'Buy', start: 2.5, end: 2.75 }, { text: 'more', start: 2.75, end: 3 }]]);   // times in the whole audio
  if (second instanceof Error) throw second;
  fs.writeFileSync(out, JSON.stringify(second));
};
const listening = (second, ran = [], hear = async () => [[{ text: 'Buy', start: 0.5, end: 0.75, p: 0.7 }, { text: 'more', start: 0.75, end: 1, p: 0.6 }]], job = {}) =>
  timeEnglish(twoRounds(second, ran), job, { python: 'py', models: 'models' }, { wav: 'a.wav', words: heard(), work: home, hear });

test('speech without words is heard again: its words go in their place, with how sure Whisper was', async () => {
  const ran = [], asked = [];
  const r = await listening({ aligned: true, spread: 0, moved: 0.1, used: 1, from: [0, [0, 0], [0, 1], 1], times: [[0.1, 0.8], [2.4, 2.7], [2.8, 3.1], [5, 5.4]] }, ran,
    async (files) => { asked.push(...files); return [[{ text: 'Buy', start: 0.5, end: 0.75, p: 0.7 }, { text: 'more', start: 0.75, end: 1, p: 0.6 }]]; });
  assert.deepEqual([ran, asked, r.info.found], [['listen', 'again'], ['again_0.wav'], 1]);
  assert.deepEqual(r.words, [{ text: 'Buy2Get1', start: 0.1, end: 0.8, p: 0.9 }, { text: 'Buy', start: 2.4, end: 2.7, p: 0.7 }, { text: 'more', start: 2.8, end: 3.1, p: 0.6 }, { text: 'free.', start: 5, end: 5.4, p: 0.8 }]);
});

test('a second hearing that fits no better, or fails, changes nothing. Cancel stops it', async () => {
  const first = [['Buy2Get1', 0.1], ['free.', 5]], got = (r) => r.words.map((w) => [w.text, w.start]);
  assert.deepEqual(got(await listening({ aligned: true, spread: 0, used: 0, from: [0, 1], times: [[0.1, 0.8], [5, 5.4]] })), first);
  assert.deepEqual(got(await listening(new Error('broken'))), first);
  const fails = async () => { throw new Error('out of memory'); };
  assert.deepEqual(got(await listening({}, [], fails)), first);
  await assert.rejects(listening({}, [], fails, { cancel: true }), /out of memory/);
});

const python = ['python/python.exe', 'python/Scripts/python.exe'].map((f) => path.join(real, f)).find((f) => fs.existsSync(f));
test('numbers and signs are aligned as they are said', { skip: !python && 'no Python in ' + real }, () => {
  const want = { '27th': 'TWENTY SEVENTH', Buy2Get1: 'BUY TWO GET ONE', '₹800': 'EIGHT HUNDRED RUPEES', '50%': 'FIFTY PERCENT', '1,50,000': 'ONE LAKH FIFTY THOUSAND',
    2026: 'TWENTY TWENTY SIX', 2005: 'TWO THOUSAND FIVE', 2.5: 'TWO POINT FIVE', '30th.': 'THIRTIETH', 'well-known': 'WELL KNOWN', '“Don’t”': "DON'T", 'café,': 'CAFE', '—': '' };
  const code = 'import sys,json; sys.path.insert(0, sys.argv[1]); from cfx_engine.english import spoken; print(json.dumps({w: " ".join(spoken(w)) for w in json.load(sys.stdin)}))';
  const r = spawnSync(python, ['-s', '-E', '-X', 'utf8', '-c', code, path.join(ROOT, 'engine')], { input: JSON.stringify(Object.keys(want)), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), want);
});

test('words nobody said are spread over the voice: none in a pause, none too short to read, each sentence in its place', { skip: !python && 'no Python in ' + real }, () => {
  // as Whisper gave them: "the inner" got hundredths of a second. The voice pauses at 1.9-2.3 (the comma) and 4.1-4.6 (the next sentence)
  const words = [['which', 0, 1], ['means', 1, 2], ['that,', 2, 3.9], ['the', 3.9, 3.95], ['inner', 3.95, 3.97], ['layer', 3.97, 4], ['It', 4, 4.4], ['will', 4.4, 6], ['not.', 6, 6]];
  const given = words.map((_, i) => (i < 6 ? [0, 4] : [4, 6])), voice = [[0.2, 1.9], [2.3, 4.1], [4.6, 5.8]];
  const code = 'import sys,json; sys.path.insert(0, sys.argv[1]); from cfx_engine.spread import spread_words; w,g,v = json.load(sys.stdin); print(json.dumps([spread_words([tuple(x) for x in w], v, s) for s in ([tuple(x) for x in g], None)] + [spread_words([("a",1,1),("b.",1,1)], v, None, 1, 1), spread_words([("a",9,9),("b.",9,9.5)], [], None)]))';
  const r = spawnSync(python, ['-s', '-E', '-X', 'utf8', '-c', code, path.join(ROOT, 'engine')], { input: JSON.stringify([words, given, voice]), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const [times, bare, squeezed, silent] = JSON.parse(r.stdout);
  times.forEach(([a, b], i) => {
    assert.ok(b - a > 0.2, `${words[i][0]}: ${a}-${b}`); assert.ok(!i || a >= times[i - 1][1] - 1e-9, `${words[i][0]} overlaps`);
    assert.ok(voice.some(([x, y]) => a >= x - 1e-9 && b <= y + 1e-9), `${words[i][0]} in a pause: ${a}-${b}`);
  });
  assert.equal(times[3][0], 2.3); assert.equal(times[6][0], 4.6);          // after the comma, and the second sentence
  assert.equal(bare.length, words.length);                                    // no sentence times: full stops tell them
  assert.deepEqual([squeezed, silent.length], [[[1, 1], [1, 1]], 2]);         // no room, or no voice found: still a time for each
});

test('the engine finds the skipped take, takes in only words that fit, and keeps words out of music', { skip: !python && 'no Python in ' + real }, () => {
  const r = spawnSync(python, ['-s', '-E', '-X', 'utf8', path.join(ROOT, 'test', 'takes_check.py'), path.join(ROOT, 'engine')], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /all good/);
});
