// Typing on the video: where each template draws each word, and which word and letter a point of the video is on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import '../src/fonts.js';
import * as P from '../src/places.js';
import { captionKey } from '../src/captions.js';
import { STYLES } from '../src/styles/index.js';
import { demosInUse } from '../src/bundled.js';

const W = 1080, H = 1920, g = createCanvas(8, 8).getContext('2d');
const caption = (text, emphasis = 0) => ({ id: 1, start: 1, end: 2, emphasis, words: text.split(' ').map((w, i) => ({ text: w, start: 1 + i * 0.1, end: 1.1 + i * 0.1 })) });
const places = (id, cap, o) => P.wordPlaces(g, STYLES[id], cap, W, H, { ...STYLES[id].defaults, ...o });
const middle = (p) => P.toFrame(p, p.x + p.w / 2, p.top + p.h * 0.53);       // of its small letters

test('every template: each word has its own place, also when a word comes twice or is hidden', () => {
  for (const id of Object.keys(STYLES)) for (const o of [{}, { colorOn: false, color2On: false, boxTextOn: false, boxOn: false, strokeOn: false }]) {
    const cap = caption('go on and go further go', 4), ps = places(id, cap, o);
    assert.equal(ps.filter(Boolean).length, 6, `${id}: a word has no place`);
    cap.words.forEach((w, k) => assert.equal(ps[k].text.toLowerCase(), w.text));
    // a word given a font name of its own is drawn with it: that tells which of two same words is which
    for (const k of [0, 3, 5]) {
      const own = { ...cap, words: cap.words.map((w, i) => (i === k ? { ...w, font: 'Marked' } : w)) };
      assert.deepEqual(places(id, own, o).flatMap((p, i) => (p.font.includes('Marked') ? [i] : [])), [k], id);
    }
    ps.forEach((p, k) => assert.equal(P.nearest(g, ps, middle(p)).k, k, `${id}: the middle of word ${k}`));
  }
});
test('the templates with two fonts: which words are in the small one', () => {
  const small = (id, cap) => places(id, cap).flatMap((p, k) => (p.main ? [] : [k]));
  for (const id of ['garamond', 'garagrad', 'garaover']) assert.deepEqual(small(id, caption('we really loved it', 2)), [0, 1, 3], id);
  for (const id of Object.keys(STYLES).filter((i) => i.startsWith('pair'))) {
    const cap = caption('we really loved it'), s = small(id, cap), fonts = places(id, cap).map((p) => p.font);
    assert.ok(s.length > 0 && s.length < 4, id);
    fonts.forEach((f, k) => assert.equal(f.includes(STYLES[id].defaults.font2), s.includes(k), `${id}: ${f}`));
  }
});
test('elegant: the end of the caption is the big italic line, the start the small upright one', () => {
  const ps = places('pairfraunces', caption('we really loved it')), n = ps.findIndex((p) => p.main);
  assert.ok(n > 0 && ps.every((p, k) => p.main === (k >= n)));
  for (const p of ps) { assert.equal(/italic/.test(p.font), p.main, p.font); assert.ok(p.main || p.top < ps[n].top); }
});
test('elegant: one colour for both lines, also in a caption that still has a second one from another template', () => {
  const colours = (o) => { const seen = new Set(), g = createCanvas(W, H).getContext('2d'), fill = g.fillText.bind(g); g.fillText = (...a) => { seen.add(g.fillStyle); fill(...a); };
    STYLES.pairfraunces.draw(g, { ...caption('we really loved it'), end: 10 }, 9, W, H, { ...STYLES.pairfraunces.defaults, shadowOn: false, ...o }); return [...seen]; };
  assert.ok(!('color2' in STYLES.pairfraunces.defaults));
  assert.deepEqual(colours({}), ['#ffffff']);
  assert.deepEqual(colours({ color: '#ffbe34', color2: '#ff0000', color2On: false }), ['#ffbe34']);
});
test('a demo font: a caption with a character it would stamp is drawn in the stand-in', () => {
  const fam = 'Organetto Cnd', had = demosInUse.has(fam), demo = (text) => places('pairdune', caption(text)).some((p) => p.font.includes(fam));
  try {
    demosInUse.add(fam);
    assert.ok(demo('we really loved it, in 2025.'));
    for (const t of ["we really don't", 'only 4 of them', 'so good!', 'a well-known one']) assert.ok(!demo(t), t);
    demosInUse.delete(fam);                                          // the full font, or none: always asked for
    assert.ok(demo("we really don't"));
  } finally { if (had) demosInUse.add(fam); else demosInUse.delete(fam); }
});
const weight = (font) => (/\bbold\b/.test(font) ? 700 : +(/(\d+) [\d.]+px/.exec(font) || [0, 400])[1]);   // a canvas writes 700 as bold and leaves 400 out
test('the weight of the small words changes those, and makes a new clip', () => {
  const look = { width: W, height: H, code: {}, fonts: {} };
  for (const id of ['garamond', 'garagrad', 'garaover', 'pairwendy']) {
    const cap = caption('we really loved it', 2), weights = (o) => places(id, cap, o).map((p) => [p.main, weight(p.font)]), before = weights({});
    assert.deepEqual(weights({ weight2: 800 }), before.map(([main, w]) => [main, main ? w : 800]), id);
    const key = (o) => captionKey(cap, id, { ...STYLES[id].defaults, ...o }, 25, look);
    assert.notEqual(key({ weight2: 800 }), key({}));
  }
});
test('a click lands between the right letters, in Hindi between whole ones', () => {
  const [p] = places('clean', caption('Wide')), at = (n) => P.toFrame(p, p.x + P.letterX(g, p, n), p.top + 5);
  for (let n = 0; n <= 4; n++) assert.deepEqual(P.nearest(g, [p], at(n)), { k: 0, n });
  assert.deepEqual(P.nearest(g, [p], { x: 5000, y: 0 }), { k: 0, n: 4 });
  const [q] = places('clean', caption('हिन्दी'), { font: 'Poppins' }), hits = new Set();
  for (let x = 0; x <= q.w; x += 2) hits.add(P.nearest(g, [q], P.toFrame(q, q.x + x, q.top)).n);
  assert.deepEqual([...hits].filter((n) => ![0, 2, 6].includes(n)), []);
});
test('a place in the text is a word, a letter in it and the spaces after it', () => {
  const text = ' so  good ';
  assert.deepEqual([0, 1, 3, 4, 5, 7, 9, 10].map((i) => Object.values(P.spot(text, i))), [[0, 0, 0], [0, 0, 0], [0, 2, 0], [0, 2, 1], [1, 0, 0], [1, 2, 0], [1, 4, 0], [1, 4, 1]]);
  assert.deepEqual(P.spot('', 0), { k: 0, n: 0, gap: 0 });
});
