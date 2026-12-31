// Written in English: the AI model's answers are checked, put on the heard words' times, and turned into the Check list.
// npm test   (a made-up OpenRouter on this PC answers: nothing is sent out, no key is used)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/captions.js';

const calls = [], answers = [];          // answers: (prompt, request) => reply text, or { status, body }
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; }).on('end', () => {
    const body = JSON.parse(raw), prompt = JSON.parse(body.messages[1].content);
    calls.push({ body, prompt, key: req.headers.authorization });
    const a = answers.shift()(prompt, body);
    if (a === undefined) return;                                   // never answers
    res.writeHead(a.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(a.status ? a.body : { choices: [{ message: { content: a }, finish_reason: 'stop' }] }));
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-roman-'));
test.after(() => { srv.close(); srv.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); });
process.env.CFX_LLM_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v1`;
process.env.CFX_DATA = home;                                       // the key file is read from here
process.env.CAPTION_FX_RUNTIME = path.join(home, 'runtime');       // an empty runtime: no speech engine yet
delete process.env.OPENROUTER_API_KEY;
const { writeRoman, openRouterKey, isRoman } = await import('../server/speech/roman.js');
test.beforeEach(() => { calls.length = answers.length = 0; fs.writeFileSync(path.join(home, 'openrouter_key.txt'), 'sk-or-test\n'); });

const hear = (text, p = 0.9) => text.split(' ').map((t, i) => ({ text: t, start: i * 0.5, end: i * 0.5 + 0.4, p }));
// spell: heard word → text, or [text, kind, script_line, break_after]; anything else is left out of the answer
const reply = (prompt, spell) => JSON.stringify({ script_differences: [], words: prompt.words.map(({ id, text }) => {
  const [t, kind = 'transliteration', script_line = 0, break_after = false] = [].concat(spell[text] ?? text);
  return { id, text: t, kind, script_line, break_after, reason: '' };
}) });
const say = (words) => words.map((w) => w.text).join(' ');

test('every word keeps its own time; names join and endings stay', async () => {
  const heard = hear('ನಾನು ಫೇಸ್ ಬುಕ್ ಅಲ್ಲಿ ಆಪ್ಷನ್ಸ್ಗೆ ಬಂದೆ');
  answers.push((p) => reply(p, { 'ನಾನು': 'naanu', 'ಫೇಸ್': ['Facebook', 'keep'], 'ಬುಕ್': ['', 'merge'], 'ಅಲ್ಲಿ': ['alli', 'merge'], 'ಆಪ್ಷನ್ಸ್ಗೆ': 'options ge', 'ಬಂದೆ': 'bande.' }));
  const out = await writeRoman({}, heard, { language: 'kn', brand: ['Facebook'] });
  assert.equal(say(out), 'naanu Facebook alli options ge bande.');
  assert.deepEqual([out[0].start, out[0].end], [0, 0.4]);
  assert.equal(out[1].start, 0.5);                                 // Facebook alli: over the three heard words
  assert.equal(out[2].end, 1.9);
  assert.deepEqual([out[3].start, out[4].end], [2, 2.4]);
  assert.ok(out[3].end === out[4].start && out[3].end > 2.2 && out[3].end < 2.4);
  const { body, prompt, key } = calls[0];
  assert.equal(key, 'Bearer sk-or-test');
  assert.equal(body.model, 'google/gemma-4-31b-it');
  assert.equal(body.response_format.type, 'json_schema');
  assert.match(body.messages[0].content, /captions for Kannada videos[^]*written in Kannada\s+script/);
  assert.deepEqual(prompt.brand_names, ['Facebook']);
  const items = C.checkItems(C.renumber(C.buildCaptions(out)), { brand: ['Facebook'] });
  assert.deepEqual(items.map((i) => [i.tag, i.heard, i.value]), [['joined words', 'ಫೇಸ್ ಬುಕ್ ಅಲ್ಲಿ', 'Facebook alli']]);
});

test('a long video goes in parts of 60 words that keep one spelling', async () => {
  const heard = Array.from({ length: 130 }, (_, i) => ({ text: i % 2 ? 'ಮನೆ' : 'ನಾನು', start: i, end: i + 0.5, p: 0.9 })), parts = [];
  for (let i = 0; i < 3; i++) answers.push((p) => reply(p, { 'ಮನೆ': 'mane', 'ನಾನು': 'naanu,' }));
  const out = await writeRoman({}, heard, { language: 'kn', onPart: (k, n) => parts.push(`${k}/${n}`) });
  assert.equal(out.length, 130);
  assert.deepEqual(calls.map((c) => c.prompt.words.length), [60, 60, 10]);
  assert.deepEqual(calls[0].prompt.known_spellings, {});
  assert.deepEqual(calls[1].prompt.known_spellings, { 'ನಾನು': 'naanu', 'ಮನೆ': 'mane' });
  assert.equal(calls[1].prompt.preceding_words.length, 8);
  assert.deepEqual(parts, ['0/3', '1/3', '2/3']);
});

test('a Hindi script in its own letters: the model says what was not in it', async () => {
  const heard = hear('मैं घर जा रहा हूँ actually दोस्तों');
  answers.push((p) => reply(p, { 'मैं': ['main', 'script', 1], 'घर': ['ghar', 'script', 1], 'जा': ['ja', 'script', 1], 'रहा': ['raha', 'script', 1], 'हूँ': ['hoon,', 'script', 1], actually: ['actually', 'spoken'], 'दोस्तों': ['doston', 'uncertain'] }));
  const script = 'मैं घर जा रहा हूँ।', out = await writeRoman({}, heard, { language: 'hi', script });
  assert.equal(say(out), 'main ghar ja raha hoon, actually doston');
  assert.match(calls[0].body.messages[0].content, /Hinglish/);
  assert.equal(calls[0].prompt.known_spellings, undefined);
  const items = C.checkItems(C.renumber(C.buildCaptions(out)), { script });
  assert.deepEqual(items.map((i) => [i.tag, i.heard]), [['not in script', 'actually'], ['unsure word', 'दोस्तों']]);
  const caps = C.renumber(C.buildCaptions(out));
  assert.equal(C.checkWords(caps, items[1]).text, 'doston');        // found by what the caption shows, not by what was heard
});

test('English is in these letters already: nothing is sent', async () => {
  const heard = hear('hello there my friend');
  assert.equal(await writeRoman({}, heard, { language: 'en' }), heard);
  assert.equal(calls.length, 0);
});

test('a wrong answer is asked again once, then the job fails', async () => {
  const heard = hear('ನಾನು ಬಂದೆ'), bad = (p) => reply(p, { 'ನಾನು': 'naanu' });      // the second word stays in Kannada
  answers.push(bad, (p) => reply(p, { 'ನಾನು': 'naanu', 'ಬಂದೆ': 'bande' }));
  assert.equal(say(await writeRoman({}, heard, { language: 'kn' })), 'naanu bande');
  assert.match(calls[1].body.messages[3].content, /Word 1 is not in Roman script/);
  answers.push(bad, () => '{"words":[]}');
  await assert.rejects(writeRoman({}, heard, { language: 'kn' }), /not usable, twice: Expected 2 words, got 0/);
});

test('a provider without the reply format is asked for plain JSON, and busy ones are asked again', async () => {
  const heard = hear('ನಾನು'), good = (p) => '```json\n' + reply(p, { 'ನಾನು': 'naanu' }) + '\n```';
  answers.push(() => ({ status: 404, body: { error: { message: 'No endpoints found that can handle the requested parameters.' } } }),
    () => ({ status: 429, body: { error: { message: 'slow down' } } }), good);
  assert.equal(say(await writeRoman({}, heard, { language: 'kn' })), 'naanu');
  assert.deepEqual(calls.map((c) => c.body.response_format.type), ['json_schema', 'json_object', 'json_object']);
});

test('a refused key, a missing key and Cancel stop at once, in plain words', async () => {
  const heard = hear('ನಾನು');
  answers.push(() => ({ status: 401, body: { error: { message: 'User not found' } } }));
  await assert.rejects(writeRoman({}, heard, { language: 'kn' }), /OpenRouter returned 401: User not found\. OpenRouter does not accept this key.*setup again/);
  fs.rmSync(path.join(home, 'openrouter_key.txt'));
  assert.equal(openRouterKey(), '');
  await assert.rejects(writeRoman({}, heard, { language: 'kn' }), /needs an OpenRouter key\. Run the Caption Fx setup again to add it/);
  assert.equal(calls.length, 1);
  fs.writeFileSync(path.join(home, 'openrouter_key.txt'), 'sk-or-test');
  const job = {};
  answers.push(() => { job.cancel = true; });
  await assert.rejects(writeRoman(job, heard, { language: 'kn' }), /^Error: Cancelled\.$/);
});

test('English letters: accents yes, other scripts and their digits no', () => {
  for (const t of ['naanu', 'está', '₹2,000', "don't!", '']) assert.ok(isRoman(t), t);
  for (const t of ['ನಾನು', 'ghar में', '२०', 'дом', 'شكرا']) assert.ok(!isRoman(t), t);
});

test("Kannada is heard by Caption Fx's own engine once the runtime has it", async () => {
  const { INDIC, indicEngine, hearIndic } = await import('../server/speech/indic.js');
  assert.ok(INDIC.has('kn') && INDIC.has('ta') && !INDIC.has('hi') && !INDIC.has('en'));
  assert.equal(indicEngine(), null);                               // an empty runtime: Whisper is used
  const rt = path.join(home, 'runtime');
  for (const f of ['python/Scripts/python.exe', 'models/indic-conformer-600m-multilingual/model.onnx']) { fs.mkdirSync(path.dirname(path.join(rt, f)), { recursive: true }); fs.writeFileSync(path.join(rt, f), ''); }
  const engine = indicEngine(), pcts = [], words = hear('ನಾನು ಬಂದೆ');
  assert.deepEqual(engine, { python: path.join(rt, 'python', 'Scripts', 'python.exe'), models: path.join(rt, 'models'), card: true, cpu: false });
  const run = async (cmd, args, job, onLine) => {
    assert.equal(cmd, engine.python);
    assert.match(args[args.length - 5], /[\\/]engine[\\/]hear\.py$/);
    assert.deepEqual(args.slice(-4), ['a.wav', 'kn', home, engine.models]);
    for (const l of ['Loading weights', 'progress = 0.000', 'progress = 0.500', 'progress = 1.000']) onLine(l);
    fs.writeFileSync(path.join(home, 'words.json'), JSON.stringify(words));
  };
  assert.deepEqual(await hearIndic(run, {}, engine, { wav: 'a.wav', language: 'kn', work: home, onPct: (x) => pcts.push(+x.toFixed(2)) }), words);
  assert.deepEqual(pcts, [0, 0.5, 1]);

  // the graphics card fails halfway: the processor does it. Nobody speaks, or the user cancels: it does not try again
  const tries = [], failing = (message, cancel) => async (cmd, args, job, onLine, env) => { tries.push(env ? env.CFX_DEVICE : 'card'); if (!env) { job.cancel = cancel; throw new Error(message); } return run(cmd, args, job, onLine); };
  const ask = (r, e = engine) => hearIndic(r, {}, e, { wav: 'a.wav', language: 'kn', work: home, onPct() {} });
  assert.deepEqual(await ask(failing('CUDA out of memory')), words); assert.deepEqual(tries.splice(0), ['card', 'cpu']);
  await assert.rejects(ask(failing('No speech was found in the audio.')), /^Error: No speech found in the sequence audio\.$/); await assert.rejects(ask(failing('Cancelled.', true)), /Cancelled/); assert.deepEqual(tries.splice(0), ['card', 'card']);
  await ask(failing('x'), { ...engine, card: false, cpu: true }); assert.deepEqual(tries.splice(0), ['cpu']);
  await assert.rejects(ask(async (cmd, args, job, onLine, env) => { tries.push(env ? 'cpu' : 'card'); throw new Error('Traceback (most recent call last)'); }), /did not run/); assert.deepEqual(tries, ['card', 'cpu']);
});
