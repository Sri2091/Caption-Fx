// Generate, As spoken: the AI model corrects misspelled and misheard words; what it can't settle goes to the Check list.
// npm test   (a made-up OpenRouter on this PC answers: nothing is sent out, no key is used)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/captions.js';

const calls = [], answers = [];
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; }).on('end', () => {
    calls.push(JSON.parse(JSON.parse(raw).messages[1].content));
    const a = answers.shift();
    if (a === 'busy') { res.writeHead(503); return res.end('{}'); }
    if (a === undefined) return;                                   // never answers
    res.end(JSON.stringify({ choices: [{ message: { content: typeof a === 'string' ? a : JSON.stringify({ fixes: a }) }, finish_reason: 'stop' }] }));
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-spelling-'));
test.after(() => { srv.close(); srv.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); });
process.env.CFX_LLM_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v1`;
process.env.CFX_DATA = home;
process.env.OPENROUTER_API_KEY = 'sk-or-test';
const { fixSpelling, checkFixes } = await import('../server/speech/spelling.js');
test.beforeEach(() => { calls.length = answers.length = 0; });

const hear = (text, p = 0.9) => text.split(' ').map((t, i) => ({ text: t, start: i * 0.5, end: i * 0.5 + 0.4, p }));
const say = (words) => words.map((w) => w.text).join(' ');
const fix = (first, last, text, sure = true) => ({ first, last, text, sure });

test('sure corrections go into the captions: times, capitals and punctuation stay', async () => {
  const heard = hear('Clean your lance. Their is a head phone hear.');
  heard[2].p = 0.2;
  answers.push([fix(2, 2, 'lens'), fix(3, 3, 'there'), fix(6, 7, 'headphone'), fix(8, 8, 'here!')]);
  const r = await fixSpelling({}, heard, { language: 'en', brand: ['Facebook'], script: 'Clean your lens.' });
  assert.equal(say(r.words), 'Clean your lens. There is a headphone here.');
  assert.deepEqual([r.words[2].start, r.words[2].end, r.words[6].start, r.words[6].end], [1, 1.4, 3, 3.9]);
  assert.deepEqual([r.fixed.length, r.open.length], [4, 0]);
  assert.deepEqual([calls[0].language, calls[0].brand_names, calls[0].script, calls[0].words[1], calls[0].words[2]], ['English', ['Facebook'], 'Clean your lens.', { id: 1, text: 'your' }, { id: 2, text: 'lance.', doubtful: true }]);
  assert.deepEqual(C.checkItems(C.renumber(C.buildCaptions(r.words))), []);       // settled: no "unsure word" for it either
});

test('what it can\'t settle stays as heard and goes to the Check list with its guess', async () => {
  answers.push([fix(3, 3, 'serum', false)]);
  const r = await fixSpelling({}, hear('Put on the seram first'), {});
  assert.equal(say(r.words), 'Put on the seram first');
  const caps = C.renumber(C.buildCaptions(r.words)), items = C.checkItems(caps);
  assert.deepEqual(items.map((i) => [i.tag, i.heard, i.value, i.maybe, i.ok]), [['spelling', 'seram', 'seram', 'serum', false]]);
  assert.equal(C.checkWords(caps, items[0]).text, 'seram');
});

test('a "sure" correction that sounds like something else is not made: a person looks at it', () => {
  const words = hear('this phone is great');
  assert.deepEqual(checkFixes({ fixes: [fix(3, 3, 'wonderful'), fix(1, 1, 'fone')] }, words, 0, 3).map((f) => [f.text, f.sure]), [['fone', true], ['wonderful', false]]);
});

test('answers that make no sense are left out: wrong ids, overlaps, whole sentences, other letters, no change', () => {
  const words = hear('one two three four five six');
  const bad = [fix(-1, 0, 'won'), fix(9, 9, 'x'), fix(3, 2, 'x'), fix(0, 5, 'all of it'), fix(1, 1, 'दो'), fix(1, 1, ''), fix(1, 1, 'a b c d e'), fix(2, 2, 'three'), { first: 4 }, null, fix(4, 5, 'fife six'), fix(5, 5, 'sics')];
  assert.deepEqual(checkFixes({ fixes: bad }, words, 0, 5).map((f) => f.text), ['fife six']);
  assert.throws(() => checkFixes({ words: [] }, words, 0, 5), /No list/);
});

test('other letters than English: corrected in the same letters', async () => {
  answers.push([fix(1, 1, 'दोस्त')]);
  const r = await fixSpelling({}, hear('मेरा दोसत आया'), { language: 'hi' });
  assert.equal(say(r.words), 'मेरा दोस्त आया'); assert.equal(calls[0].language, 'Hindi');
});

test('a long video goes in parts, each with the words around it', async () => {
  answers.push([], [fix(300, 300, 'worde')]);
  const r = await fixSpelling({}, hear(Array(400).fill('word').join(' ')));
  assert.equal(calls.length, 2); assert.equal(calls[1].preceding_words.length, 12); assert.equal(r.words[300].text, 'worde'); assert.equal(r.words.length, 400);
});

test('an unusable answer is asked for again once; a server that stays busy, or Cancel, ends it', async () => {
  answers.push('no json', [fix(0, 0, 'hello')]);
  assert.equal(say((await fixSpelling({}, hear('helo there'))).words), 'hello there');
  answers.push('no', 'no'); await assert.rejects(fixSpelling({}, hear('helo')), /not usable/);
  answers.push('busy', 'busy'); await assert.rejects(fixSpelling({}, hear('helo')), /503.*2 tries/);
  const job = {}; setTimeout(() => { job.cancel = true; }, 100);
  await assert.rejects(fixSpelling(job, hear('helo')), /Cancelled/);
});
