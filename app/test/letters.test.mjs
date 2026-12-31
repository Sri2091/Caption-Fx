// Faux bold, small caps, superscript, subscript and all lowercase (styles/letters.js) in every template.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import '../src/fonts.js';
import { STYLES } from '../src/styles/index.js';
import { fontString } from '../src/styles/common.js';
import { giveLetters } from '../src/styles/letters.js';
import { wordPlaces, letterX } from '../src/places.js';
import * as C from '../src/captions.js';

const W = 540, H = 960;
const words = ['We', 'really', 'loved', 'it'].map((text, i) => ({ text, start: 1 + i * 0.3, end: 1.3 + i * 0.3 }));
const cap = { id: 1, start: 1, end: 6, words, emphasis: 2 };
const draw = (style, o, t = 4, c = cap) => {
  const g = createCanvas(W, H).getContext('2d');
  style.draw(g, c, t, W, H, { ...style.defaults, ...o });
  return g.getImageData(0, 0, W, H).data;
};
const same = (a, b) => Buffer.compare(Buffer.from(a.buffer), Buffer.from(b.buffer)) === 0;
const SMALLCAPS = { smallcaps: true, upper: false, lower: false };

for (const [id, style] of Object.entries(STYLES)) test(`${id}: each of them changes the caption, alone or on one word, and none stays behind`, () => {
  const plain = draw(style, {});
  for (const o of [{ bold: true }, SMALLCAPS, { script: 'super' }, { script: 'sub' }]) {
    assert.ok(!same(draw(style, o), plain), JSON.stringify(o));
    for (const t of [1, 1.05, 2, 5.9]) assert.doesNotThrow(() => draw(style, { ...o, shadowOn: true, strokeOn: true }, t));
  }
  for (const own of [{ bold: true }, { script: 'super' }]) assert.ok(!same(draw(style, {}, 4, { ...cap, words: words.map((w, i) => (i === 1 ? { ...w, ...own } : w)) }), plain), JSON.stringify(own));
  if (!style.defaults.lower && id !== 'pairmodern') assert.ok(!same(draw(style, { lower: true, upper: false }), plain), 'lower');   // Signature's font (MODERNIZ) has only capitals
  const small = { ...cap, words: words.map((w) => ({ ...w, text: w.text.toLowerCase() })) };
  assert.ok(same(draw(style, { lower: true, upper: false }), draw(style, { lower: true, upper: false }, 4, small)), 'all of it lower case');
  assert.ok(same(draw(style, {}), plain));
});

const ctx = (o, baseline = 'alphabetic') => { const g = createCanvas(600, 300).getContext('2d'); giveLetters(g); g.textBaseline = baseline; g.font = fontString({ font: 'Inter', weight: 700, ...o }, 100); return g; };
const ink = (g) => {
  const { data } = g.getImageData(0, 0, 600, 300); let n = 0, sum = 0, x0 = 600, x1 = 0, y0 = 300, y1 = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 128) { const p = (i - 3) / 4, x = p % 600, y = Math.floor(p / 600); n++; sum += data[i]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { n, x0, x1, y0, y1 };
};
const put = (o, text, baseline) => { const g = ctx(o, baseline); g.fillText(text, 50, 150); return { ...ink(g), m: g.measureText(text) }; };

for (const line of ['alphabetic', 'middle']) test(`small caps stand on the line of the capitals, and what is measured is what is drawn (${line})`, () => {
  const H1 = put({}, 'H', line), sc = put({ smallcaps: true }, 'Hh', line), h = put({ smallcaps: true }, 'h', line);
  assert.ok(Math.abs(h.y1 - H1.y1) <= 1, `${h.y1} and ${H1.y1}`);
  assert.ok(Math.abs((h.y1 - h.y0) / (H1.y1 - H1.y0) - 0.76) < 0.03);
  for (const p of [sc, put({ script: 'super' }, 'Hg', line), put({ bold: true }, 'Hg', line)]) {
    assert.ok(Math.abs(50 - p.m.actualBoundingBoxLeft - p.x0) <= 2 && Math.abs(50 + p.m.actualBoundingBoxRight - p.x1) <= 2, 'left, right');
    assert.ok(Math.abs(150 - p.m.actualBoundingBoxAscent - p.y0) <= 2 && Math.abs(150 + p.m.actualBoundingBoxDescent - p.y1) <= 2, 'top, bottom');
  }
});
test('superscript is small and high, subscript small and low, faux bold thicker', () => {
  const H1 = put({}, 'H'), up = put({ script: 'super' }, 'H'), low = put({ script: 'sub' }, 'H');
  assert.ok(up.y1 < H1.y1 - 25 && low.y1 > H1.y1 + 25 && Math.abs((up.y1 - up.y0) / (H1.y1 - H1.y0) - 0.583) < 0.03);
  assert.ok(put({ bold: true }, 'H').n > H1.n * 1.12);
});
test('faux bold, half see-through: one even tone, no darker edge', () => {
  const g = ctx({ bold: true }); g.globalAlpha = 0.5; g.fillText('H', 50, 150);
  const { data } = g.getImageData(0, 0, 600, 300); let most = 0; for (let i = 3; i < data.length; i += 4) most = Math.max(most, data[i]);
  assert.ok(Math.abs(most - 128) <= 2, `${most}/255`);
});
test('faux bold, half see-through, keeps the letter spacing', () => {
  const at = (alpha) => { const g = ctx({ bold: true }); g.letterSpacing = '20px'; g.globalAlpha = alpha; g.fillText('HIH', 50, 150); const i = ink({ getImageData: (...a) => { const d = g.getImageData(...a); for (let k = 3; k < d.data.length; k += 4) d.data[k] = Math.min(255, d.data[k] / alpha); return d; } }); return [i.x0, i.x1]; };
  const [a, b] = [at(1), at(0.5)];
  assert.ok(Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1, `${a} and ${b}`);
});
test('typing on the video: the cursor steps through the letters as they are drawn', () => {
  // the browser says a canvas's letter spacing, the server canvas doesn't: here it does too
  const g = createCanvas(8, 8).getContext('2d'), set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(g), 'letterSpacing').set, { save, restore } = g, was = []; let ls = '0px';
  Object.defineProperty(g, 'letterSpacing', { get: () => ls, set: (v) => { ls = v; set.call(g, v); } });
  g.save = () => { was.push(ls); save.call(g); }; g.restore = () => { ls = was.pop(); restore.call(g); };
  for (const id in STYLES) for (const o of [{}, { bold: true }, { lower: true, upper: false }, SMALLCAPS, { script: 'super' }]) {
    const places = wordPlaces(g, STYLES[id], cap, W, H, { ...STYLES[id].defaults, ...o });
    assert.equal(places.filter(Boolean).length, words.length, id);
    for (const p of places) assert.ok(Math.abs(letterX(g, p, p.text.length) - p.w) < 0.6, `${id} ${JSON.stringify(o)}: ${p.text}`);
  }
});
test('a clip is made again when a word gets one of them', () => {
  const look = { width: W, height: H, duration: 10, code: {}, fonts: {} }, key = (c) => C.captionKey(c, 'simple', STYLES.simple.defaults, 25, look), with1 = (own) => ({ ...cap, words: words.map((w, i) => (i ? w : { ...w, ...own })) });
  assert.equal(new Set([key(cap), key(with1({ bold: true })), key(with1({ script: 'super' })), key(with1({ script: 'sub' }))]).size, 4);
});
