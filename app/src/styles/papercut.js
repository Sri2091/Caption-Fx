// Paper Cut: every word on a piece of coloured paper of its own, in letters that look cut out, two words on a line. No
// animation: a word and its paper are there from the frame it is spoken, all go at once, and nothing moves to make room.
// The colours come in three sets of four. A sentence's first caption has the first set, the next one the second, and so on
// (turns: captions.js, inTurn, gives each caption its place as cap.turn).
import { clamp, wordColor, drawWord, shadowOpts, dropShadow, underShadow, wholeSize } from './common.js';
import { comeIn, wordBox, blockAt } from './lines.js';
import { spareCanvas } from './letters.js';

// [paper, letters] of a caption's words
const SETS = [
  [['pink', 'brown'], ['green', 'cream'], ['cream', 'green'], ['brown', 'pink']],
  [['moss', 'cream'], ['cream', 'rose'], ['rose', 'cream'], ['cream', 'moss']],
  [['rose', 'cream'], ['red', 'cream'], ['cream', 'red'], ['cream', 'rose']],
];
const ROW = 2;                                                      // words on a line
const GAP = 0.39, TALLER = 1.15, TAIL = 0.12;                       // × the font size: between two papers; padding above and below ÷ beside; what counts as a tail (g, y)

export default {
  id: 'papercut',
  name: 'Paper Cut',
  stillAt: 'end', tileSize: 0.15,
  turns: SETS.length,
  fonts: [],
  defaults: {
    font: 'Piedra', weight: 400, italic: false, upper: false, underline: false,
    size: 0.0565, tracking: 0, lead: 1.67,
    x: 0.5, y: 0.64, maxWidth: 0.88, boxPad: 0.145,
    color: '#FFFFFF', colorOn: false,                              // one colour for all the letters; off: each paper's own
    pink: '#EAB3BA', brown: '#8F452C', green: '#2B5A34', cream: '#EBE19E', moss: '#58594F', rose: '#CB757C', red: '#AB3534',
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(45, 0.14, 0.06),
  },
  labels: { color: 'All letters' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    if (t < cap.start || t >= cap.end || !cap.words.length) return;
    [cap, o] = wholeSize(cap, o);
    const M = Math.min(W, H), size = o.size * M, pad = (o.boxPad ?? 0.145) * size, padY = pad * TALLER;
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const words = cap.words.map((w, i) => {
      const b = wordBox(ctx, w, i, o, size, o.lower ? undefined : capital), m = ctx.measureText(b.text), s = size * b.k;
      // as wide and as tall as its letters, and never less than a capital, so papers without a tail are all one height
      b.left = Math.max(0, m.actualBoundingBoxLeft); b.wide = b.left + Math.max(b.w * 0.5, m.actualBoundingBoxRight) + pad * 2;
      b.up = Math.max(ctx.measureText('H').actualBoundingBoxAscent, m.actualBoundingBoxAscent);
      b.down = m.actualBoundingBoxDescent > s * TAIL ? m.actualBoundingBoxDescent : 0;
      return b;
    });
    // two on a line; too wide together: each on its own
    const rows = [], width = (r) => r.reduce((x, b) => x + b.wide, 0) + GAP * size * (r.length - 1);
    for (let i = 0; i < words.length; i += ROW) {
      const r = words.slice(i, i + ROW);
      if (width(r) > o.maxWidth * W) rows.push(...r.map((b) => [b])); else rows.push(r);
    }
    let y = 0, was = 0;
    const lines = rows.map((r) => {
      const k = Math.max(...r.map((b) => b.k)), w = width(r);
      if (was) y += size * (o.lead || 1.67) * Math.max(k, was);
      was = k;
      return { r, y, w, x: o.align === 'left' ? 0 : o.align === 'right' ? -w : -w / 2 };
    });
    const { X, Y } = blockAt(o, W, H, Math.min(...lines.map((l) => l.x)), Math.max(...lines.map((l) => l.x + l.w)), -Math.max(...rows[0].map((b) => b.up)) - padY, y + padY);

    const on = comeIn(cap), set = SETS[(cap.turn || 0) % SETS.length], sh = dropShadow(o, size), strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0;
    for (const l of lines) {
      let x = X + l.x;
      for (const b of l.r) {
        const { i } = b, [paper, ink] = set[i % set.length], x0 = Math.round(x), x1 = Math.round(x + b.wide), base = Y + l.y;
        x += b.wide + GAP * size;
        if (i && t < on[i] - 0.02) continue;
        const y0 = Math.round(base - b.up - padY), y1 = Math.round(base + b.down + padY), w = x1 - x0, h = y1 - y0;
        ctx.fillStyle = o[paper]; ctx.fillRect(x0, y0, w, h);
        grain(ctx, x0, y0, w, h, size, i + (cap.turn || 0) * 5);
        if (sh) underShadow(ctx, sh, [x0, y0, x1, y1], (g, n) => g.fillRect(x0 - n, y0 - n, w + n * 2, h + n * 2));
        const at = { ...b, x: x0 + pad + b.left }, fill = wordColor(cap.words[i], o.colorOn ? o.color : o[ink]);
        drawWord(ctx, at, base, size, { fill, strokeW, stroke: o.stroke });
        strips(ctx, at, base, size, x0, y0, w, h, i);
        if (o.underline) { ctx.fillStyle = fill; ctx.fillRect(at.x, base + size * b.k * 0.07, b.w, Math.max(1, size * b.k * 0.05)); }
      }
    }
    ctx.restore();
  },
};
// every word starts with a capital
const capital = (text) => text.replace(/^([^\p{L}\p{N}]*)(\p{Ll})/u, (m, a, b) => a + b.toUpperCase());

// ---------- the paper and the tape ----------
// Two sheets of fine light and dark lines, drawn once, 100 px to a font size: fibres along the paper, and the edges of the
// strips the letters are made of. The numbers come from a fixed row, so every PC and every frame gets the same lines.
const EM = 100, SHEET = { w: 1024, h: 512 };
const sheets = {};
function sheet(ctx, kind) {
  if (sheets[kind]) return sheets[kind];
  const c = typeof document === 'undefined' ? new ctx.canvas.constructor(SHEET.w, SHEET.h) : Object.assign(document.createElement('canvas'), { width: SHEET.w, height: SHEET.h });
  const g = c.getContext('2d'); let seed = kind === 'paper' ? 7 : 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  g.lineCap = 'round';
  const line = (dark, alpha, wide, pts) => { g.strokeStyle = `rgba(${dark ? '40,20,0' : '255,255,255'},${alpha})`; g.lineWidth = wide; g.beginPath(); g.moveTo(...pts[0]); g.bezierCurveTo(...pts[1], ...pts[2], ...pts[3]); g.stroke(); };
  if (kind === 'paper') {
    for (let n = 0; n < 420; n++) {
      const x = rnd() * SHEET.w * 1.2 - 120, y = rnd() * SHEET.h, len = 80 + rnd() * 320, bend = () => (rnd() - 0.5) * 16;
      line(rnd() < 0.55, 0.02 + rnd() * 0.065, 0.7 + rnd() ** 3 * 5, [[x, y], [x + len * 0.3, y + bend()], [x + len * 0.7, y + bend()], [x + len, y + bend()]]);
    }
  } else {
    for (let n = 0; n < 900; n++) {
      const x = rnd() * SHEET.w, y = rnd() * SHEET.h * 1.2 - 60, len = 30 + rnd() * 80, lean = (rnd() - 0.5) * 14;
      line(rnd() < 0.6, 0.06 + rnd() * 0.15, 0.8 + rnd() * 1.6, [[x, y], [x + lean * 0.3, y + len * 0.3], [x + lean * 0.7, y + len * 0.7], [x + lean, y + len]]);
    }
  }
  return (sheets[kind] = c);
}
// a piece of a sheet over x, y, w, h: another piece for every word n
function lay(g, c, x, y, w, h, size, n) {
  const k = Math.max(EM / size, 1e-6), sw = Math.min(SHEET.w, w * k), sh = Math.min(SHEET.h, h * k);
  g.drawImage(c, clamp((n * 0.37) % 1) * (SHEET.w - sw), clamp((n * 0.61) % 1) * (SHEET.h - sh), sw, sh, x, y, w, h);
}
function grain(ctx, x, y, w, h, size, n) {
  lay(ctx, sheet(ctx, 'paper'), x, y, w, h, size, n);
  const e = Math.max(1, size * 0.025);                              // the cut edge catches some light
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = e; ctx.strokeRect(x + e / 2, y + e / 2, w - e, h - e);
}
// the strips, only where the word's letters are: put together on a canvas of its own first
function strips(ctx, b, base, size, x, y, w, h, n) {
  const k = Math.abs(ctx.getTransform().a) || 1, W = Math.ceil(w * k), H = Math.ceil(h * k);
  if (typeof b.text !== 'string' || !(W > 0 && H > 0)) return;     // not a string: a word being looked up (places.js)
  const g = spareCanvas(ctx, 3, W, H);
  g.save();
  g.setTransform(k, 0, 0, k, -x * k, -y * k);
  g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.font = b.font; g.letterSpacing = b.ls; g.fillStyle = '#000';
  g.fillText(b.text, b.x, base);
  g.globalCompositeOperation = 'source-in';
  lay(g, sheet(ctx, 'tape'), x, y, w, h, size * b.k, n);
  g.restore();
  ctx.drawImage(g.canvas, 0, 0, W, H, x, y, W / k, H / k);
}
