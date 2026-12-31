// Translated to English for India's other languages: the AI model's phrases are checked and put on the time they were said.
// npm test   (a made-up OpenRouter on this PC answers: nothing is sent out, no key is used. One needs the runtime's Python)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/captions.js';
import { ROOT } from './lib.mjs';

const calls = [], answers = [];          // answers: (prompt) => phrases as [first, last, english, unsure], a text, or { status, body }
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; }).on('end', () => {
    const body = JSON.parse(raw), prompt = JSON.parse(body.messages[1].content);
    calls.push({ body, prompt });
    const a = answers.shift()(prompt);
    if (a === undefined) return;                                   // never answers
    const content = Array.isArray(a) ? JSON.stringify({ phrases: a.map(([first, last, english, unsure = false]) => ({ first, last, english, unsure })) }) : a;
    res.writeHead(a.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(a.status ? a.body : { choices: [{ message: { content }, finish_reason: 'stop' }] }));
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-translate-'));
test.after(() => { srv.close(); srv.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); });
process.env.CFX_LLM_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v1`;
process.env.CFX_DATA = home;
process.env.OPENROUTER_API_KEY = 'sk-or-test';
const { translateWords, batches } = await import('../server/speech/translate.js');
const { timeEnglish } = await import('../server/speech/english.js');
test.beforeEach(() => { calls.length = answers.length = 0; });

const hear = (text) => text.split(' ').map((t, i) => ({ text: t, start: i * 0.5, end: i * 0.5 + 0.4, p: 0.9 }));
const pan = hear('ಆ ಹಂಚ್ ಬಿಸಿ ಆದಾಗ ನೀವು ಡೈರೆಕ್ಟ್ ಕೈಲೆ ಮುಟ್ಟೋದಿಲ್ಲ');
const say = (words) => words.map((w) => w.text).join(' ');

test('a phrase gets the time of the words it translates, and a guess goes to the Check list', async () => {
  answers.push(() => [[0, 3, 'When the pan is hot,'], [4, 7, "you don't touch it.", true]]);
  const out = await translateWords({}, pan, { language: 'kn', brand: ['E-Klass'], script: 'ಹಂಚ್' });
  assert.equal(say(out), "When the pan is hot, you don't touch it.");
  assert.ok(out.slice(0, 5).every((w) => w.start === 0 && w.end === 1.9 && w.sentence[1] === 1.9));
  assert.ok(out.slice(5).every((w) => w.start === 2 && w.end === 3.9));
  const { body, prompt } = calls[0];
  assert.match(body.messages[0].content, /speech of a Kannada video into English/);
  assert.deepEqual([prompt.brand_names, prompt.script, prompt.words.length], [['E-Klass'], 'ಹಂಚ್', 8]);
  const timed = out.map((w, i) => ({ ...w, start: i * 0.4, end: i * 0.4 + 0.4 })), items = C.checkItems(C.renumber(C.buildCaptions(timed)), {});
  assert.deepEqual(items.map((i) => [i.tag, i.heard]), [['unsure words', 'ನೀವು ಡೈರೆಕ್ಟ್ ಕೈಲೆ ಮುಟ್ಟೋದಿಲ್ಲ']]);
});

test('an answer that skips, repeats or leaves words in Kannada is asked again; after three the job is told', async () => {
  const good = () => [[0, 7, "You don't touch a hot pan."]];
  for (const [bad, why] of [[[[0, 3, 'When it is hot,'], [5, 7, 'no touching.']], /starts at word 5, it should start at 4/], [[[0, 6, 'Hot.']], /end at word 6, they should end at 7/],
    [[[0, 7, 'ಬಿಸಿ pan']], /not in English/], [[[0, 9, 'Hot.']], /ends at 9/], ['{"phrases":[]}', /No phrases/], ['sorry', /no JSON/]]) {
    calls.length = 0;
    answers.push(() => bad, good);
    assert.equal(say(await translateWords({}, pan, { language: 'kn' })), "You don't touch a hot pan.");
    assert.match(calls[1].body.messages[3].content, why);
  }
  answers.push(() => 'no', () => 'no', () => 'no');
  await assert.rejects(translateWords({}, pan, { language: 'kn' }), /not usable, 3 times/);
  answers.push(() => [[0, 7, '']]);
  await assert.rejects(translateWords({}, pan, { language: 'kn' }), /nothing to translate/);
});

test('a long video goes in parts, cut at a pause, and each part knows what came before', async () => {
  const heard = Array.from({ length: 590 }, (_, i) => ({ text: 'ಮನೆ', start: i + (i >= 200 ? 3 : 0), end: i + (i >= 200 ? 3 : 0) + 0.8 })), parts = [];
  assert.deepEqual(batches(heard).map(([a]) => a).slice(0, 2), [0, 200]);                // the pause before word 200
  assert.equal(batches(heard).at(-1)[1], 590);
  assert.deepEqual([batches([]), batches(heard.slice(0, 240))], [[], [[0, 240]]]);
  const all = (p) => [[p.words[0].id, p.words.at(-1).id, `Part from ${p.words[0].id}.`]];
  for (const _ of batches(heard)) answers.push(all);
  const out = await translateWords({}, heard, { language: 'ta', onPart: (k, n) => parts.push(`${k}/${n}`) });
  assert.equal(parts.length, batches(heard).length);
  assert.equal(calls[1].prompt.english_so_far, 'Part from 0.');
  assert.deepEqual([calls[1].prompt.preceding_words.length, calls[0].prompt.following_words.length], [12, 12]);
  assert.equal(out.at(-1).end, heard.at(-1).end);
});

test('a provider without the reply format is asked for plain JSON; a refused key and Cancel stop at once', async () => {
  answers.push(() => ({ status: 404, body: { error: { message: 'No endpoints found that can handle the requested parameters.' } } }), () => [[0, 7, 'Hot.']]);
  assert.equal(say(await translateWords({}, pan, { language: 'kn' })), 'Hot.');
  assert.deepEqual(calls.map((c) => c.body.response_format.type), ['json_schema', 'json_object']);
  answers.push(() => ({ status: 401, body: { error: { message: 'User not found' } } }));
  await assert.rejects(translateWords({}, pan, { language: 'kn' }), /401: User not found/);
  const job = {};
  answers.push(() => { job.cancel = true; });
  await assert.rejects(translateWords(job, pan, { language: 'kn' }), /^Error: Cancelled\.$/);
});

const real = process.env.CAPTION_FX_RUNTIME || path.join(ROOT, 'runtime');
const python = ['python/python.exe', 'python/Scripts/python.exe'].map((f) => path.join(real, f)).find((f) => fs.existsSync(f));
test('the words of a phrase stay inside its time, also next to a longer pause', { skip: !python && 'no Python in ' + real }, async () => {
  const run = (cmd, args) => new Promise((ok, no) => { let err = ''; const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (c) => (c ? no(new Error(err.slice(-600))) : ok())); });
  const at = (text, a, b) => text.split(' ').map((t) => ({ text: t, start: a, end: b, sentence: [a, b] }));
  const words = [...at('When the pan is hot,', 0.4, 1.7), ...at('you use a cloth.', 1.7, 3.1)];
  const wav = path.join(home, 'audio.wav'), rate = 16000, bytes = rate * 8, h = Buffer.alloc(44);      // 4 s without a voice
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  fs.writeFileSync(wav, Buffer.concat([h, Buffer.alloc(bytes)]));
  const r = await timeEnglish(run, {}, { python, models: path.join(real, 'models') }, { wav, words, work: home, placed: true });
  assert.equal(r.info.spread, words.length);
  r.words.forEach((w, i) => {
    const [a, b] = words[i].sentence;
    assert.ok(w.start >= a - 1e-3 && w.end <= b + 1e-3 && w.end - w.start > 0.05, `${w.text}: ${w.start}-${w.end}`);
    assert.ok(!i || w.start >= r.words[i - 1].end - 1e-3, `${w.text} overlaps`);
  });
});
