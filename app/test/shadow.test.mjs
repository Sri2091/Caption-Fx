// The drop shadow (Studio: Properties › Shadow) in every template: it can be turned off, it follows its settings, and it
// never darkens the letters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import '../src/fonts.js';
import { STYLES } from '../src/styles/index.js';

const W = 540, H = 960;
const words = ['We', 'really', 'loved', 'it'].map((text, i) => ({ text, start: 1 + i * 0.3, end: 1.3 + i * 0.3 }));
const cap = { id: 1, start: 1, end: 6, words, emphasis: 2 };
const draw = (style, o, t = 4, c = cap) => {
  const g = createCanvas(W, H).getContext('2d');
  style.draw(g, c, t, W, H, { ...style.defaults, ...o });
  return g.getImageData(0, 0, W, H).data;
};
const KEYS = ['shadow', 'shadowOn', 'shadowOpacity', 'shadowAngle', 'shadowDist', 'shadowSize', 'shadowBlur'];
// how many pixels look like the shadow colour, and their middle
function red(px) {
  let n = 0, x = 0, y = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 60 && px[i] > 200 && px[i + 1] < 40 && px[i + 2] < 40) { n++; x += (i / 4) % W; y += Math.floor(i / 4 / W); }
  return { n, x: x / n, y: y / n };
}
const HARD = { shadow: '#FF0000', shadowOn: true, shadowOpacity: 100, shadowAngle: 135, shadowDist: 0.3, shadowSize: 0, shadowBlur: 0 };
// no reds of the templates' own
const PLAIN = { color: '#FFFFFF', box: '#00FF00', glow: '#00FF00' };

test('the shadow is on from the start only where it is part of the look; every template has it to turn on', () => {
  assert.deepEqual(Object.keys(STYLES).filter((id) => STYLES[id].defaults.shadowOn).sort(), ['garaover', 'highlighter', 'paper', 'punch', 'punchpoppins']);
  for (const id in STYLES) assert.equal(typeof STYLES[id].defaults.shadowOn, 'boolean', id);
});

for (const [id, style] of Object.entries(STYLES)) {
  test(`${id}: has text colour, stroke and shadow settings`, () => {
    for (const k of [...KEYS, 'stroke', 'strokeOn', 'strokeWidth']) assert.ok(k in style.defaults, k);
    assert.ok('color' in style.defaults || 'g1' in style.defaults);
  });

  test(`${id}: shadow off leaves none, on follows colour, angle and size`, () => {
    const plain = Object.fromEntries(Object.entries(PLAIN).filter(([k]) => k in style.defaults));
    assert.equal(red(draw(style, { ...plain, ...HARD, shadowOn: false })).n, 0);
    const a = red(draw(style, { ...plain, ...HARD })), b = red(draw(style, { ...plain, ...HARD, shadowAngle: 315 })), big = red(draw(style, { ...plain, ...HARD, shadowSize: 0.1 }));
    assert.ok(a.n > 100, `${a.n} shadow pixels`);
    assert.ok(a.x > b.x && a.y > b.y, '135° falls to the lower right, 315° to the upper left');
    assert.ok(big.n > a.n * 1.1, `size: ${a.n} → ${big.n}`);
  });

  test(`${id}: a wide soft shadow never darkens the letters`, () => {
    const soft = { shadowOn: true, shadowOpacity: 100, shadowAngle: 90, shadowDist: 0.2, shadowBlur: 0.6, shadowSize: 0.05 };
    const off = draw(style, { shadowOn: false }), on = draw(style, soft);
    // a pair's small line lies over its big one and throws its shadow on it, on purpose: there, only the small line's colour
    const top = id.startsWith('pair') ? [1, 3, 5].map((k) => parseInt((style.defaults.color2 || style.defaults.color).slice(k, k + 2), 16)) : null;
    let solid = 0, worst = 0;
    for (let i = 0; i < off.length; i += 4) if (off[i + 3] === 255 && (!top || top.every((v, c) => off[i + c] === v))) { solid++; for (let c = 0; c < 3; c++) worst = Math.max(worst, off[i + c] - on[i + c]); }
    assert.ok(solid > 200);
    if (id !== 'garaover') assert.ok(worst <= 2, `${worst}/255 darker`);   // there the big word throws a shadow on the words behind it, on purpose
  });
}

// Bubbles' box grows from nothing: on a frame where the first word starts exactly, its scale is 0, and the shadow then asked
// for an endless canvas and stopped the whole render. y: off the pixel grid, as the first of two lines is (on it, nothing broke).
for (const [id, style] of Object.entries(STYLES)) test(`${id}: a frame exactly where a word starts can be drawn`, () => {
  const late = { ...cap, start: 0.94 };                             // captions start a little before their first word
  for (const w of words) assert.doesNotThrow(() => draw(style, { y: 0.7013 }, w.start, late), `at "${w.text}"`);
});

// an outline and its fill throw one shadow: no lighter middle, no darker edge
test('punch: the shadow of outlined letters is one even shape', () => {
  const one = { ...cap, words: [{ text: 'I', start: 1, end: 2 }] };
  const px = draw(STYLES.punch, { ...HARD, shadowOpacity: 50, shadowDist: 1.2, shadowAngle: 90, strokeWidth: 0.004 }, 4, one), seen = new Map();
  for (let i = 0; i < px.length; i += 4) if (px[i] > 200 && px[i + 1] < 40) seen.set(px[i + 3], (seen.get(px[i + 3]) || 0) + 1);
  const [[alpha, n]] = [...seen].sort((a, b) => b[1] - a[1]), all = [...seen.values()].reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(alpha - 128) <= 2, `${alpha}/255`);
  assert.ok(n > all * 0.75 && [...seen.keys()].every((a) => a <= 130), `${n} of ${all}`);
});
