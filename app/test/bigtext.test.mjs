// Font size always does something: from a template's own size up to the largest in the Studio, a larger number is larger text,
// also where that runs past the frame. Up to its own size a template may set a long line smaller, to fit Max width.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import '../src/fonts.js';
import { STYLES } from '../src/styles/index.js';
import { wordPlaces } from '../src/places.js';
import { baseFrame, makeFields } from '../studio/fields.js';

const g = createCanvas(8, 8).getContext('2d');
const said = (text, emphasis) => ({ id: 1, start: 1, end: 6, emphasis, words: text.split(' ').map((s, i) => ({ text: s, start: 1 + i * 0.3, end: 1.2 + i * 0.3 })) });
const CAPS = [said('azhaga amaidhi oru vaazhkai vaazhapparende', 4), said('internationalization', 0), said('we saw internationalization and it', 2), said('Today I will show', 3)];
const FRAMES = [[1440, 1080], [1080, 1920], [1920, 1080]];
const sized = (c, k, only) => ({ ...c, words: c.words.map((w, i) => (only == null || i === only ? { ...w, size: k } : w)) });

for (const [id, style] of Object.entries(STYLES)) {
  const own = style.defaults.size, most = makeFields(() => baseFrame(1080, 1920)).size, top = most.set(most.max).size;
  const sizes = [1, 1.3, 1.8, 2.5, 3.5, 5].map((k) => own * k).filter((s) => s < top).concat(top);
  const at = (c, o, [W, H]) => wordPlaces(g, style, c, W, H, { ...style.defaults, ...o });
  test(`${id}: every word grows with Font size, up to ${most.max}`, () => {
    for (const c of CAPS) for (const f of FRAMES) {
      const first = at(c, {}, f);
      for (const size of sizes) at(c, { size }, f).forEach((p, i) => assert.ok(p.h / first[i].h > size / own * 0.97, `"${p.text}" in ${f}: ${p.h / first[i].h} × at ${size / own} × the size`));
    }
  });
  test(`${id}: a size given to a whole caption looks like the same size given to the template`, () => {
    for (const c of CAPS) for (const size of sizes) {
      const a = at(c, { size }, FRAMES[0]), b = at(sized(c, size / own), {}, FRAMES[0]);
      a.forEach((p, i) => { for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(p[k] - b[i][k]) < p.h * 0.01 + 1, `"${p.text}" ${k}: ${p[k]} and ${b[i][k]}`); });
    }
  });
  test(`${id}: one word made larger grows, whatever the line it is in`, () => {
    for (const c of CAPS) c.words.forEach((w, i) => {
      let was = 0;
      for (const k of [1, 1.5, 2.5, 4, 8].filter((x) => x < top / own * 0.9).concat(top / own)) { const { h } = at(sized(c, k, i), {}, FRAMES[0])[i]; assert.ok(h > was * 1.05, `"${w.text}" of "${c.words.map((x) => x.text).join(' ')}": ${h} at ${k} ×, was ${was}`); was = h; }
    });
  });
}

// The middle of all the lines is where the caption is placed: a larger size grows from there to all sides.
test('a caption grows from its middle', () => {
  const W = 216, H = 162, K = 5, middle = (id, c, size) => {
    const x = createCanvas(W * K, H * K).getContext('2d'); x.translate(W * 2, H * 2);
    STYLES[id].draw(x, c, 5, W, H, { ...STYLES[id].defaults, shadowOn: false, glowOn: false, cardOn: false, boxOn: false, starOn: false, x: 0.5, y: 0.5, size });
    const d = x.getImageData(0, 0, W * K, H * K).data, b = [Infinity, -1, Infinity, -1];
    for (let j = 0; j < H * K; j++) for (let i = 0; i < W * K; i++) if (d[(j * W * K + i) * 4 + 3] > 100) { b[0] = Math.min(b[0], i); b[1] = Math.max(b[1], i); b[2] = Math.min(b[2], j); b[3] = Math.max(b[3], j); }
    return [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2];
  };
  for (const id in STYLES) for (const c of [said('azhaga amaidhi oru vaazhkai', 1), said('Today I will show', 3)]) {
    const own = STYLES[id].defaults.size, a = middle(id, c, own);
    for (const size of [0.2, 0.33].filter((s) => s > own)) middle(id, c, size).forEach((m, i) => assert.ok(Math.abs(m - a[i]) < size * H * 0.2, `${id} at ${size}: the middle moved ${m - a[i]} px ${i ? 'down' : 'right'}, the letters are ${size * H} px`));
  }
});
