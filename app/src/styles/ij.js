// IJ: cream Helvetica capitals on two lines. The small line on
// top is spread out to about the width of the big line under it; each half of the caption gets its own line.
// Words stay where they are: a small word comes in at 80% and eases up to full, a big word is simply there.
// Proportions measured on the recording: small = 0.52 of big, gap between the lines = 0.3 of the big capitals.
import { easeOutCubic, clamp, lerp, drawWord, wordColor, shadowOpts, dropShadow, wholeSize } from './common.js';
import { comeIn, wordBox, tooWide, blockAt, roomFor, unsized } from './lines.js';

const SMALL = 0.52, CAP = 0.714, GAP = 0.3, INSET = 0.06;           // CAP: capital height of Helvetica, in font sizes

const SIZE = 0.1062;

export default {
  id: 'ij',
  name: 'IJ',
  stillAt: 'end', tileSize: 0.32,
  fonts: [],
  defaults: {
    font: 'Helvetica Neue', weight: 700, italic: false, upper: true, underline: false,
    size: SIZE, tracking: 0, lead: 1,
    x: 0.5, y: 0.70, maxWidth: 0.9,
    color: '#F9EFC9', colorOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(50, 0.12, 0.02),
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    if (t < cap.start || t >= cap.end || !cap.words.length) return;
    [cap, o] = wholeSize(cap, o);
    const M = Math.min(W, H), N = cap.words.length, max = roomFor(o, W, SIZE);
    let n = N === 1 ? 0 : Math.ceil(N / 2);                          // 5 words: 3 small + 2 big; one word: big alone
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    // one line's words at a font size: each word's width, and a normal word space
    const measure = (from, to, size, words = cap.words) => {
      const it = words.slice(from, to).map((w, j) => wordBox(ctx, w, from + j, o, size));
      const space = size * (from === n ? 0.16 : 0.26);              // tight in the big line, as recorded
      return { it, size, space, k: Math.max(1, ...it.map((b) => b.k)), w: it.reduce((a, b) => a + b.w, 0) + space * Math.max(0, it.length - 1) };
    };
    const fit = (from, to, size, max) => { const w = measure(from, to, size, unsized(cap.words)).w; return measure(from, to, w > max ? size * max / w : size); };
    // the half where the big line fits the frame: another split costs a little, a line that is too wide more
    const half = n, ws = unsized(cap.words), cost = (c) => { n = c; return 0.3 * Math.abs(c - half) + 2 * tooWide(measure(c, N, o.size * M, ws).w, max) + tooWide(measure(0, c, o.size * SMALL * M, ws).w, max); };   // a word made larger stays in its line
    let best = half, least = Infinity;
    for (let c = 1; c < N; c++) { const d = cost(c); if (d < least - 1e-6 || (c === half && d < least + 1e-6)) { least = d; best = c; } }
    n = N === 1 ? 0 : best;
    const big = fit(n, N, o.size * M, max);
    const top = n ? fit(0, n, Math.max(big.size, o.size * M * 0.75) * SMALL, max) : null;   // a long word shrinks the big line, not so much the small one
    // spread the small line to the big line's width; a lone word or a line already that wide keeps normal spaces
    if (top && top.it.length > 1) {
      const room = big.w * (1 - INSET * 2) - (top.w - top.space * (top.it.length - 1));
      const sp = room / (top.it.length - 1);
      if (sp > top.space) { top.w += (sp - top.space) * (top.it.length - 1); top.space = sp; }
    }
    const hT = top ? top.size * CAP * top.k : 0, hB = big.size * CAP * big.k, gap = top ? big.size * CAP * GAP * (o.lead || 1) : 0;
    const height = hT + gap + hB, width = Math.max(big.w, top ? top.w : 0), { X: left, Y: y0 } = blockAt(o, W, H, 0, width, 0, height);
    const times = comeIn(cap), strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0;
    const line = (L, base, small) => {
      let x = left + (width - L.w) / 2;                              // the two lines stay centred on each other
      for (const b of L.it) {
        const w = cap.words[b.i], on = Math.max(cap.start, times[b.i] - 0.02);
        b.x = x; x += b.w + L.space;
        if (t < on && b.i > 0) continue;
        ctx.save();
        ctx.globalAlpha = small ? lerp(0.8, 1, easeOutCubic(clamp((t - on) / 0.45))) : 1;
        drawWord(ctx, b, base, L.size, {
          fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: false,
          shadow: dropShadow(o, big.size),
        });
        if (o.underline && o.colorOn !== false) { ctx.fillStyle = wordColor(w, o.color); ctx.fillRect(b.x, base + L.size * b.k * 0.08, b.w, Math.max(1, L.size * b.k * 0.06)); }
        ctx.restore();
      }
    };
    if (top) line(top, y0 + hT, true);
    line(big, y0 + height, false);
    ctx.restore();
  },
};
