// The blur templates keep the canvas to each word's own area, for speed. Nothing may be cut off by that: the same frames
// drawn without the limit have to come out the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import '../src/fonts.js';
import { STYLES, CAPITALS, HIDDEN } from '../src/styles/index.js';
import { fontString } from '../src/styles/common.js';
import { comeIn } from '../src/styles/lines.js';
import { wordPlaces } from '../src/places.js';

const W = 540, H = 960;
const words = [{ text: 'typography', size: 1.6 }, { text: 'fjgy' }, { text: 'Quickly', italic: true, tracking: 80 }, { text: 'यह' }]
  .map((w, i) => ({ ...w, start: 1 + i * 0.3, end: 1.3 + i * 0.3 }));
const cap = { id: 1, start: 1, end: 2.6, words, emphasis: 1 };
const frame = (style, t, o, limit) => {
  const g = createCanvas(W, H).getContext('2d');
  let limits = 0;
  const clip = g.clip.bind(g);
  g.clip = (...a) => { limits++; if (limit) clip(...a); };
  style.draw(g, cap, t, W, H, { ...style.defaults, ...o });
  return { limits, px: g.getImageData(0, 0, W, H).data };
};

for (const id of ['imanblur', 'imanblurline', 'imanstars']) test(`${id}: limiting the blur to the word cuts nothing off`, () => {
  let limits = 0;
  for (const o of [{}, { size: 0.12, underline: true, strokeOn: true, strokeWidth: 0.01 }]) for (const t of [1.02, 1.1, 1.35, 2.5, 2.57]) {
    const a = frame(STYLES[id], t, o, true), b = frame(STYLES[id], t, o, false);
    limits += a.limits;
    let worst = 0;                                                   // in opacity; a letter may land a quarter pixel aside
    for (let i = 3; i < a.px.length; i += 4) worst = Math.max(worst, Math.abs(a.px[i] - b.px[i]));
    assert.ok(worst <= 12, `t = ${t}: ${worst}/255 off`);
  }
  assert.ok(limits > 0);
});

// The gradient's bright band and glints stay where they are: once the big word has popped in, nothing moves until the end.
for (const id of ['garagrad', 'garaover']) test(`${id}: the gradient does not move`, () => {
  const still = { ...cap, end: 5, emphasis: 3 }, at = (t) => { const g = createCanvas(W, H).getContext('2d'); STYLES[id].draw(g, still, t, W, H, { ...STYLES[id].defaults }); return Buffer.from(g.getImageData(0, 0, W, H).data.buffer); };
  const last = at(4);
  for (const t of [2.22, 2.35, 2.6, 2.9]) assert.ok(at(t).equals(last), `${t - 1.9} s after the word`);
});

// Highlighter: the marker goes to every word in turn, and the caption is level (in the recording it comes from it is tilted).
for (const [lines, size] of [['on one line', 0.046], ['on two lines', STYLES.highlighter.defaults.size]]) test(`highlighter: every word gets the marker as it is spoken, and it is level, ${lines}`, () => {
  const D = STYLES.highlighter.defaults, [r, gr, b] = [1, 3, 5].map((i) => parseInt(D.box.slice(i, i + 2), 16)), said = { ...cap, end: 5, words: words.map(({ text, start, end }) => ({ text, start, end })) };   // all one size
  const marks = said.words.map((w) => {
    const g = createCanvas(W, H).getContext('2d'); STYLES.highlighter.draw(g, said, w.start + 0.2, W, H, { ...D, size });
    const px = g.getImageData(0, 0, W, H).data, m = { x0: W, x1: 0, y0: H, y1: 0 };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (px[i] === r && px[i + 1] === gr && px[i + 2] === b && px[i + 3] === 255) { m.x0 = Math.min(m.x0, x); m.x1 = Math.max(m.x1, x); m.y0 = Math.min(m.y0, y); m.y1 = Math.max(m.y1, y); } }
    return m;
  });
  marks.forEach((m, i) => {
    assert.ok(m.x1 > m.x0, `word ${i + 1} has no marker`);
    const was = marks[i - 1];
    if (!i || m.y0 > was.y1 - 3) return;                              // the first word of a line
    assert.ok(m.x0 > was.x1 - 3, `the marker is not on word ${i + 1}`); assert.deepEqual([m.y0, m.y1], [was.y0, was.y1]);
  });
  assert.equal(new Set(marks.map((m) => m.y0)).size, lines === 'on one line' ? 1 : 2);
});

// Simple: no animation. A word is either not there or fully there, from the frame it is spoken to the caption's end.
for (const [id, changes] of [['simple', [1, 1.3, 1.6, 1.9]], ['simpleline', [1]]]) test(`${id}: only changes when ${id === 'simple' ? 'a word is spoken' : 'the caption starts'}`, () => {
  const seen = [];
  let last = frame(STYLES[id], 0.9, {}, true).px;
  assert.ok(last.every((v) => !v));                                  // nothing before the caption
  for (let f = 23; f < 65; f++) {
    const px = frame(STYLES[id], f / 25, {}, true).px;
    if (Buffer.compare(Buffer.from(px.buffer), Buffer.from(last.buffer))) seen.push(f);
    last = px;
  }
  assert.equal(seen.length, changes.length);
  seen.forEach((f, i) => assert.ok(Math.abs(f / 25 - changes[i]) <= 0.021, `${changes[i]} s shows at ${f / 25} s`));   // the nearest frame
});

// Once every word is in, nothing moves until the caption goes
for (const id of ['paper', 'paperplain']) test(`${id}: fades in at its full size, without a bounce`, () => {
  const g = createCanvas(W, H).getContext('2d'), sizes = [], fill = g.fillText.bind(g);
  g.fillText = (...a) => { const m = g.getTransform(); sizes.push(m.a, m.d); return fill(...a); };
  for (let t = cap.start + 0.01; t < cap.start + 0.5; t += 0.02) STYLES[id].draw(g, cap, t, W, H, STYLES[id].defaults);
  assert.ok(sizes.length && sizes.every((s) => Math.abs(s - 1) < 1e-6));
});
for (const id of ['devin', 'devinline']) test(`${id}: stays in its place`, () => {
  const still = { ...cap, end: 6 }, [a, ...rest] = [3.2, 4, 5, 5.8].map((t) => { const g = createCanvas(W, H).getContext('2d'); STYLES[id].draw(g, still, t, W, H, STYLES[id].defaults); return Buffer.from(g.getImageData(0, 0, W, H).data.buffer); });
  assert.ok(a.some((v) => v)); for (const b of rest) assert.equal(Buffer.compare(a, b), 0);
});

// Templates look the same size when one is swapped for another: the capitals are equally tall, whatever the font.
for (const [id, style] of Object.entries(STYLES)) if (!CAPITALS.byHand.includes(id)) test(`${id}: the default size is the standard one`, () => {
  const o = style.defaults, g = createCanvas(10, 10).getContext('2d'), want = o.upper ? CAPITALS.upper : CAPITALS.normal;
  g.font = fontString(o, 1000);
  const tall = g.measureText('H').actualBoundingBoxAscent / 1000 * o.size;
  assert.ok(Math.abs(tall / want - 1) < 0.03, `capitals are ${tall.toFixed(4)} of the short side, the standard is ${want}: size should be about ${(o.size * want / tall).toFixed(3)}`);
});

// The templates with a big line. words of a caption, 0.3 s each; the size the big line is drawn at, and what is drawn at a time
const BIG = Object.keys(STYLES).filter((id) => /^(ij|gara|pair)/.test(id));
const said = (text, emphasis, end) => { const ws = text.split(' ').map((x, i) => ({ text: x, start: 1 + i * 0.3, end: 1.3 + i * 0.3 })); return { id: 1, start: 1, end: end ?? 1 + ws.length * 0.3, words: ws, emphasis: emphasis ?? ws.length - 1 }; };
const drawn = (id, c, t, o) => { const g = createCanvas(W, H).getContext('2d'), out = new Set(), fill = g.fillText.bind(g); g.fillText = (s, ...a) => { if (g.globalAlpha > 0.5) out.add(String(s).toLowerCase()); fill(s, ...a); }; STYLES[id].draw(g, c, t, W, H, { ...STYLES[id].defaults, ...o }); return { out, px: g.getImageData(0, 0, W, H).data }; };
const bigSize = (id, c) => Math.max(...wordPlaces(createCanvas(8, 8).getContext('2d'), STYLES[id], c, W, H, STYLES[id].defaults).filter((p) => p.main).map((p) => p.h));

const WHOLE = BIG.filter((id) => id.endsWith('line'));               // the -Sentence versions: nothing waits for its word
for (const id of BIG) if (!WHOLE.includes(id)) test(`${id}: the last words are up long enough to read, also when the next caption comes at once`, () => {
  const c = { ...said('which means that the inner', 4, 2.36), words: [[1, 'which'], [1.2, 'means'], [1.37, 'that'], [2.21, 'the'], [2.24, 'inner']].map(([start, text]) => ({ text, start, end: start + 0.12 })) };   // as heard: 0.12 s to its end
  assert.ok(drawn(id, c, 2.14).out.has('inner'), 'not there 0.22 s before the end');
  assert.ok(!drawn(id, c, 1.9).out.has('inner'), 'there long before it is spoken');
  assert.ok(!drawn(id, { ...said('we really loved it', 3), end: 4 }, 1.7).out.has('it'), 'with time enough a word waits for the voice');
});
test('the last words of a short caption come in one by one, each at the voice or a little before it', () => {
  const cap = (start, end, ...at) => ({ start, end, words: at.map((s) => ({ start: s })) }), near = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-6, `${a} is not ${b}`));
  near(comeIn(cap(3.02, 3.96, 3.08, 3.46, 3.56, 3.80)), [3.08, 3.46, 3.56, 3.66]);      // Today I will show
  near(comeIn(cap(3.96, 4.72, 4.02, 4.18, 4.38, 4.50)), [4.02, 4.18, 4.34, 4.42]);
  near(comeIn(cap(1, 4, 0.98, 1.4, 2)), [1, 1.4, 2]);                                   // time enough: as spoken
  near(comeIn(cap(1, 1.2, 1, 1.05, 1.1, 1.15)), [1, 1, 1.03, 1.11]);                    // hardly any time: never before the caption
});
for (const id of BIG) test(`${id}: a long word does not make the big line much smaller while another word fits`, () => {
  const full = bigSize(id, said('we saw it', 1));
  for (const [text, hi] of [['this is internationalization now', 2], ['we saw internationalization and it', 2]]) assert.ok(bigSize(id, said(text, hi)) >= full * 0.68, text);
});
for (const id of BIG) test(`${id}: stays inside the frame`, () => {
  for (const text of ['internationalization', 'professional typography matters', 'you can really improve everything', 'ಪ್ರೊಟಕ್ಷನ್ ಇದೆ ಹಾಗೆ ಹಂಡ್ರೆಡ್', 'ಇರುತ್ತ ಇದಲ್ಲಿ ಇಕೋ ಇಂಜಿನಿಯರಿಂಗ್']) {
    const { px } = drawn(id, { ...said(text), end: 6 }, 4, { shadowOn: false, glowOn: false });
    for (let y = 0; y < H; y++) for (const x of [2, W - 3]) assert.ok(px[(y * W + x) * 4 + 3] < 128, `${text}: at the edge`);
  }
});
test('Elegant, Headline and Editorial have a Sentence version: one line whole, then the other, then the same picture as the Word version', () => {
  assert.deepEqual(WHOLE.map((id) => STYLES[id].name), ['Elegant-Sentence', 'Headline-Sentence', 'Editorial-Sentence']);
  const c = { ...said('we really loved it', 3), end: 4 }, all = ['it', 'loved', 'really', 'we'], first = { pairfrauncesline: 'small', pairdrukline: 'small', pairdyadisline: 'big' };
  for (const id of WHOLE) {
    const line = wordPlaces(createCanvas(8, 8).getContext('2d'), STYLES[id], c, W, H, STYLES[id].defaults).filter((p) => p.main === (first[id] === 'big')).map((p) => p.text).sort();
    const word = id.slice(0, -4), at = (i, t) => drawn(i, c, t);
    assert.deepEqual(STYLES[id].defaults, STYLES[word].defaults);
    assert.equal(at(id, 0.98).out.size, 0, `${id}: there before the caption`);
    assert.ok(line.length && line.length < 4);
    for (const t of [1.08, 1.2]) assert.deepEqual([...at(id, t).out].sort(), line, `${id}: the first line, whole and alone`);
    assert.deepEqual([...at(id, 1.33).out].sort(), all, `${id}: the second line, whole`);
    assert.deepEqual([...drawn(id, said('stop', 0, 1.6), 1.08).out], ['stop'], `${id}: a caption of one line does not wait`);
    const still = Buffer.from(at(id, 1.65).px.buffer);
    assert.ok(still.equals(Buffer.from(at(id, 3.5).px.buffer)), `${id}: moves after it came in`);
    assert.ok(still.equals(Buffer.from(at(word, 3.5).px.buffer)), `${id}: looks different from ${word}`);
  }
});
// how big any word gets while the caption comes in, frame by frame at 50 fps, and what they end at
const scales = (id) => {
  const c = { ...said('we really loved it', 3), end: 5 }, out = [];
  for (let t = 1; t < 3; t += 0.02) {
    const g = createCanvas(W, H).getContext('2d'), fill = g.fillText.bind(g);
    let z = 0;
    g.fillText = (s, ...a) => { z = Math.max(z, g.getTransform().a); fill(s, ...a); };
    STYLES[id].draw(g, c, t, W, H, { ...STYLES[id].defaults, shadowOn: false, glowOn: false });
    if (z) out.push(z);
  }
  return { most: Math.max(...out), last: out.at(-1) };
};
const LOUD = ['garagrad', 'garaover', 'pairdruk', 'pairdrukline', 'pairwendy'];
for (const id of BIG) test(`${id}: the big word ${LOUD.includes(id) ? 'bounces in' : 'does not bounce'}, then is still`, () => {
  const { most, last } = scales(id);
  assert.equal(last, 1);
  if (LOUD.includes(id)) assert.ok(most > 1.07 && most < 1.12, `${most}`); else assert.ok(most < 1.02, `${most}`);
});
test('elegant: the small line comes closer over low letters', () => {
  const gap = (text) => { const p = wordPlaces(createCanvas(8, 8).getContext('2d'), STYLES.pairfraunces, said(text), W, H, STYLES.pairfraunces.defaults); return (p.at(-1).y - p[0].y) / p.at(-1).h; };
  assert.ok(gap('this is moon') < 0.7, `${gap('this is moon')}`); assert.ok(gap('this is moon') > 0.45); assert.ok(gap('this is hill') > gap('this is moon') + 0.1);
});

// Stagger: words typed in capitals are the big ones, lines come and go at once, whole.
const placed = (text, o) => wordPlaces(createCanvas(8, 8).getContext('2d'), STYLES.stagger, said(text), W, H, { ...STYLES.stagger.defaults, ...o });
const bigIn = (text) => placed(text).filter((p) => p.text === p.text.toUpperCase() && p.text !== p.text.toLowerCase()).map((p) => p.text);
test('stagger: the words typed in capitals are big, else the ones that say something, never side by side', () => {
  assert.deepEqual(bigIn('when FREEDOM felt like SUMMER holidays'), ['FREEDOM', 'SUMMER']);
  assert.deepEqual(bigIn('when love was served hot'), ['LOVE', 'HOT']);
  assert.deepEqual(bigIn('when buckets brimmed with care'), ['BUCKETS', 'CARE']);
  assert.deepEqual(bigIn('stop'), ['STOP']);
  assert.equal(bigIn('it was all for you').length, 1);
});
test('stagger: how the words are put on lines', () => {
  const by = (text) => { const ys = []; for (const p of placed(text)) (ys.find((l) => Math.abs(l.y - p.y) < W * 0.015) ?? ys[ys.push({ y: p.y, t: [] }) - 1]).t.push(p.text); return ys.map((l) => l.t.join(' ')); };
  assert.deepEqual(by('when LOVE was served HOT'), ['when', 'LOVE', 'was served', 'HOT']);
  assert.deepEqual(by('when FREEDOM felt like SUMMER holidays'), ['when', 'FREEDOM', 'felt like SUMMER', 'holidays']);
  assert.deepEqual(by('when SLEEP came with the smell of burning COIL'), ['when', 'SLEEP', 'came with the smell of', 'burning COIL']);
  assert.deepEqual(by('when every shower was a MUSICAL CONCERT'), ['when every', 'shower was a', 'MUSICAL', 'CONCERT']);
});
test('stagger: no animation: a line is there whole or not at all, they all go at once, and all are in in time to be read', () => {
  const c = { ...said('when LOVE was served HOT'), end: 5 }, at = (t, k = c) => [...drawn('stagger', k, t).out].sort().join(' ');
  assert.equal(at(1.1), 'when'); assert.equal(at(1.35), 'love when'); assert.equal(at(1.65), 'love served was when'); assert.equal(at(2.25), 'hot love served was when');
  const still = Buffer.from(drawn('stagger', c, 2.25).px.buffer);
  for (const t of [2.5, 4, 4.98]) assert.ok(still.equals(Buffer.from(drawn('stagger', c, t).px.buffer)), `moves at ${t}`);
  assert.equal(at(5), '');
  assert.equal(at(1.95, { ...c, end: 2.6 }), 'hot love served was when');
});
test('stagger: stays inside the frame', () => {
  for (const text of ['internationalization', 'professional typography matters', 'INTERNATIONALIZATION and PROFESSIONALISM', 'we saw it and they said that it was there for us all', 'ಪ್ರೊಟಕ್ಷನ್ ಇದೆ ಹಾಗೆ ಹಂಡ್ರೆಡ್']) for (const o of [{}, { size: 0.05 }]) {   // up to its own size; a larger one grows past it: bigtext.test.mjs
    const { px } = drawn('stagger', { ...said(text), end: 9 }, 7, o);
    for (let y = 0; y < H; y++) for (const x of [2, W - 3]) assert.ok(px[(y * W + x) * 4 + 3] < 128, `${text}: at the edge`);
  }
});

// Paper Cut: every word on its own paper, two on a line, and the colours go round with the captions of a sentence.
test('papercut: no animation: a word is there or not, nothing moves for the next one, they all go at once', () => {
  const c = { ...said('that we should assume'), end: 5 }, at = (t) => drawn('papercut', c, t);
  assert.equal(at(0.98).out.size, 0); assert.equal(at(5).out.size, 0);
  assert.deepEqual([1.1, 1.4, 1.7, 2].map((t) => at(t).out.size), [1, 2, 3, 4]);
  const last = at(2).px;
  assert.ok(Buffer.from(last.buffer).equals(Buffer.from(at(4.9).px.buffer)));
  for (const t of [1.1, 1.4, 1.7]) { const { px } = at(t); for (let i = 0; i < px.length; i += 4) if (px[i + 3]) assert.ok(px[i] === last[i] && px[i + 1] === last[i + 1] && px[i + 2] === last[i + 2] && px[i + 3] === last[i + 3], `something moved after ${t} s`); }
});
test('papercut: two words on a line, a pair too wide for the frame on two, each word with a capital', () => {
  const at = (text, o) => wordPlaces(createCanvas(8, 8).getContext('2d'), STYLES.papercut, said(text), W, H, { ...STYLES.papercut.defaults, ...o }), rows = (ps) => ps.map((p) => [...new Set(ps.map((q) => q.y))].indexOf(p.y));
  assert.deepEqual(rows(at('that we should assume it')), [0, 0, 1, 1, 2]);
  assert.deepEqual(rows(at('so internationalization professionalism matters')), [0, 0, 1, 1]);
  assert.deepEqual(rows(at('internationalization professionalism', { maxWidth: 0.6 })), [0, 1]);
  assert.deepEqual(at("it's (not) iPhone हम").map((p) => p.text), ["It's", '(Not)', 'IPhone', 'हम']);
  assert.deepEqual(at('It Is', { lower: true }).length, 2);
});
test('papercut: a paper is as tall as its word needs', () => {
  const tall = (text) => { const { px } = drawn('papercut', { ...said(text), end: 5 }, 4); let a = H, b = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 200) { const y = Math.floor(i / 4 / W); a = Math.min(a, y); b = Math.max(b, y); } return b - a; };
  assert.ok(Math.abs(tall('and') - tall('we')) <= 1); assert.ok(tall('going') > tall('and') * 1.1);
});

test('the templates not offered any more are still there for the captions made with them', () => {
  assert.deepEqual(HIDDEN.map((id) => STYLES[id].name), ['Signature', 'Futuristic', 'Editorial', 'Editorial-Sentence', 'Playful']);
});

// Starry: words and stars are there at once; the stars come with the big word, small ones in a group, and keep moving a little.
const stars = (t, o, c = said('we really loved it', 2, 5)) => { const a = drawn('starry', c, t, o).px, b = drawn('starry', c, t, { ...o, starOn: false }).px; let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 3] !== b[i + 3]) n++; return n; };
test('starry: the stars come with the big word, can be turned off, and move a few times a second', () => {
  assert.equal(stars(1.5), 0, 'before the big word'); assert.ok(stars(2) > 200);
  const at = (t, o) => Buffer.from(drawn('starry', said('we really loved it', 2, 5), t, o).px.buffer);
  assert.ok(!at(3).equals(at(3.2)), 'they hold still'); assert.ok(at(3).equals(at(3)));
  assert.ok(at(3, { starOn: false }).equals(at(3.2, { starOn: false })), 'the words move');
  const c = said('we really loved it', 2, 5), looks = [0, 1, 2].map((turn) => Buffer.from(drawn('starry', { ...c, turn }, 3).px.buffer));
  assert.ok(!looks[0].equals(looks[1]) && !looks[1].equals(looks[2]) && !looks[0].equals(looks[2]), 'the captions of a sentence have different groups');
});
test('starry: words and stars stay inside the frame', () => {
  for (const [text, hi] of [['internationalization', 0], ['professional typography matters', 1], ['you can really improve everything', 4], ['stop', 0], ['so internationalization now', 1]]) for (const turn of [0, 1, 2]) {
    const { px } = drawn('starry', { ...said(text, hi), end: 9, turn }, 7);
    for (let y = 0; y < H; y++) for (const x of [2, W - 3]) assert.ok(px[(y * W + x) * 4 + 3] < 128, `${text}: at the edge`);
  }
});

test('imanstars: the text is Blur-Sentence\'s own, the stars are extra', () => {
  const c = said('we really loved it', 0, 5), px = (id, o, t = 3, cap = c) => Buffer.from(drawn(id, cap, t, o).px.buffer);
  for (const t of [0.1, 0.4, 3, 4.95]) assert.ok(px('imanstars', { starOn: false }, t).equals(px('imanblurline', {}, t)), `another text at ${t}`);
  assert.ok(!px('imanstars', {}).equals(px('imanblurline', {})), 'no stars');
  assert.ok(!px('imanstars', {}, 3, { ...c, turn: 1 }).equals(px('imanstars', {})), 'always the same corner');
});
test('imanstars: the stars change from caption to caption, and stay in the frame and off the words', () => {
  const off = (c, o) => { const a = drawn('imanstars', c, 7, o).px, b = drawn('imanstars', c, 7, { ...o, starOn: false }).px; let n = 0, onText = 0, edge = 0; for (let i = 0; i < a.length; i += 4) if (a[i + 3] !== b[i + 3]) { n++; if (b[i + 3] > 200) onText++; const x = (i / 4) % W; if (x < 2 || x > W - 3) edge++; } return { n, onText, edge }; };
  for (const [text, o] of [['the secret to success', {}], ['nobody tells you this about money', {}], ['this is internationalization now', {}], ['this is internationalization now', { size: 0.1, maxWidth: 1 }]]) {
    const looks = Array.from({ length: STYLES.imanstars.turns }, (_, turn) => off({ ...said(text), end: 9, turn }, o));
    for (const [k, l] of looks.entries()) { assert.ok(l.n > 20, `${text}, ${k}: no stars`); assert.equal(l.onText, 0, `${text}, ${k}: on the words`); assert.equal(l.edge, 0, `${text}, ${k}: cut by the frame`); }
    assert.ok(Math.max(...looks.map((l) => l.n)) > 2 * Math.min(...looks.map((l) => l.n)), 'always as many');
  }
});
