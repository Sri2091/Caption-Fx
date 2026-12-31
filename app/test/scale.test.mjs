// The Studio's numbers are the px of a frame 540 wide on every timeline (studio/fields.js). For that a 4K timeline has to get
// the same picture as a 1080p one, only larger: every size in a template is a part of the frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import '../src/fonts.js';
import { STYLES } from '../src/styles/index.js';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './lib.mjs';
import { baseFrame, makeFields } from '../studio/fields.js';

const W = 1080, H = 1920;
const cap = { id: 1, start: 0, end: 2.4, emphasis: 2, words: ['this', 'is', 'Growth', 'for', 'you'].map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.38 })) };
// how much each px of the 1080p frame is covered, and the edges of what is drawn
function look(style, t, k, o) {
  const g = createCanvas(W * k, H * k).getContext('2d');
  style.draw(g, cap, t, W * k, H * k, { ...style.defaults, ...o });
  const d = g.getImageData(0, 0, W * k, H * k).data, cover = new Float32Array(W * H);
  for (let y = 0, i = 3; y < H * k; y++) { const row = Math.floor(y / k) * W; for (let x = 0; x < W * k; x++, i += 4) if (d[i]) cover[row + Math.floor(x / k)] += d[i] / (255 * k * k); }
  let ink = 0, l = W, r = 0, top = H, bottom = 0;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { const v = cover[i]; if (!v) continue; ink += v; if (v > 0.5) { l = Math.min(l, x); r = Math.max(r, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } }
  return { ink, edges: [l, r, top, bottom] };
}
for (const [id, style] of Object.entries(STYLES)) test(`${id}: the same on a 4K timeline as on a 1080p one`, () => {
  for (const [t, o] of [[0.9, {}], [2.2, { size: style.defaults.size * 0.5, strokeOn: true, strokeWidth: 0.006, shadowOn: true }]]) {
    const a = look(style, t, 1, o), b = look(style, t, 2, o);
    a.edges.forEach((e, i) => assert.ok(Math.abs(e - b.edges[i]) <= 4, `edges ${a.edges} and ${b.edges} at ${t} s`));
    assert.ok(Math.abs(a.ink / b.ink - 1) < 0.05, `ink ${a.ink} and ${b.ink} at ${t} s`);
  }
});

const fields = (w, h) => makeFields(() => baseFrame(w, h));
test('the same number in the Studio is the same setting on a 1080p and a 4K timeline', () => {
  const hd = fields(1080, 1920), uhd = fields(2160, 3840);
  for (const s of Object.values(STYLES)) for (const f of Object.keys(hd)) {
    if (!(hd[f].key in s.defaults)) continue;
    const v = uhd[f].get(s.defaults), back = uhd[f].set(v, s.defaults)[hd[f].key];
    assert.ok(Math.abs(v - hd[f].get(s.defaults)) < 1e-9, `${s.id} ${f}`);
    assert.ok(Math.abs(back - (s.defaults[hd[f].key] || 0)) < 1e-9, `${s.id} ${f}`);
  }
  assert.equal(Math.round(uhd.size.get(STYLES.garagrad.defaults)), 95);
  assert.equal(hd.size.set(24).size * 1080, 48);          // 24 is 48 px on a 1080p timeline
});
test('every template\'s own size can be set in the Studio, with room to make it larger', () => {
  const F = fields(2160, 3840);
  for (const s of Object.values(STYLES)) assert.ok(F.size.get(s.defaults) * 1.5 <= F.size.max, `${s.id} ${F.size.get(s.defaults)}`);
});
test('frames of other shapes: the short side is 540', () => {
  assert.deepEqual([baseFrame(3840, 2160), baseFrame(2160, 2160), baseFrame(2160, 2700), baseFrame(720, 1280)], [{ w: 960, h: 540 }, { w: 540, h: 540 }, { w: 540, h: 675 }, { w: 540, h: 960 }]);
});
test('the Studio and the panel have no syntax errors: nothing else here loads their scripts', () => {
  for (const f of ['studio/studio.js', 'studio/fields.js', 'panel/client/main.js']) {
    const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
});
