// Big Word Gradient (Inter + Garamond): the caption's highlighted word is big, in
// Apple Garamond Bold Italic, filled with a gradient that has a bright band across it, and glows. The other words are in
// Inter Black, white shading to grey: the ones before it on top, tucked a little behind its letters, with a short last one
// (a, to, my…) beside its first letter; the ones after it under its right end. Numbers are in big-word font sizes,
// measured by fitting the two fonts to the still. Gradients: src/gradients.js.
import { easeOutCubic, clamp, lerp, mixHex, drawWord, softShadow, wordColor, shadowOpts, dropShadow, shadowChanged, wholeSize } from './common.js';
import { comeIn, setLine, setBig, letters, reach, tall, place, bigWord, blockAt, roomFor, unsized } from './lines.js';
import { bounce } from './bounce.js';
import { gradOpts, gradFill } from '../gradients.js';

const RATIO = 0.472;                                               // small size ÷ big size
const TOP = { drop: 0.43, shift: 0.045, under: 0.04 };             // baseline above the big one; centre, right of the big word's; tucked behind it
const SIDE = { drop: 0.154, in: 0.043 };                           // the word beside it: baseline above the big one; how far it goes in past an upright stem
const LOW = { inset: 0.04, gap: 0.03 };
const SHADOW = shadowOpts(45, 0.066, 0.014);                       // the small words', in big-word sizes as well

const SIZE = 0.1768;

export default {
  id: 'garagrad',
  name: 'Big Word Gradient',
  stillAt: 'end', tileSize: 0.36,
  fonts: [],
  defaults: {
    font: 'Apple Garamond', weight: 700, italic: true, upper: false, underline: false,
    font2: 'Inter', weight2: 900,
    size: SIZE, tracking: -34, lead: 1,
    x: 0.5, y: 0.70, maxWidth: 0.9,
    ...gradOpts('violet'), glowOn: true,
    color2: '#FFFFFF', color2On: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...SHADOW,
  },
  labels: { color2: 'Small words' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const N = cap.words.length;
    if (t < cap.start || t >= cap.end || !N) return;
    [cap, o] = wholeSize(cap, o);
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const M = Math.min(W, H), max = roomFor(o, W, SIZE), size = o.size * M, lead = o.lead || 1;
    const hi = bigWord(cap, (w, i) => setLine(ctx, [w], i, o, size).w, max);
    const o2 = { ...o, font: o.font2, weight: o.weight2, tracking: 0, italic: false };
    const beside = hi > 0 && cap.words[hi - 1].text.length <= 2 ? hi - 1 : -1;
    const set = (s, ws) => { const big = setBig(ctx, [ws[hi]], hi, o, s); return { big, side: beside >= 0 ? setLine(ctx, [ws[beside]], beside, o2, s * RATIO) : null }; };
    const own = set(size, unsized(cap.words)), wide = own.big.r + (own.side ? own.side.w : -own.big.l);
    const { big, side } = set(wide > max ? size * max / wide : size, cap.words);
    const S = big.size, s2 = Math.max(S, size * 0.7) * RATIO, ink = letters(ctx, big);
    const line = (a, b) => (b > a ? setLine(ctx, cap.words.slice(a, b), a, o2, s2, max) : null);
    const top = line(0, beside >= 0 ? beside : hi), low = line(hi + 1, N);
    big.x = 0; big.y = 0;
    if (side) {
      const stem = /^[BDEFHIKLMNPRbhkl]/.test(big.it[0].text);      // an italic stem leans away and leaves room at its foot
      side.x = (stem ? SIDE.in : -0.03) * S - side.w; side.y = -SIDE.drop * S;
    }
    if (top) {
      const p = place(top, big, (big.w - top.w) / 2 + TOP.shift * big.w, (x) => reach(ink, x, x + top.w, true) + Math.max(-TOP.under * S, tall(ctx, top, false) - 0.1 * S));
      top.x = p.x; top.y = -Math.max(TOP.drop * S, p.n) * lead;
      if (side && top.x < side.x + side.w + 0.1 * S) top.y = Math.min(top.y, side.y - tall(ctx, side, true) - tall(ctx, top, false) - 0.04 * S);
    }
    if (low) {
      const p = place(low, big, big.w - LOW.inset * S - low.w, (x) => reach(ink, x, x + low.w, false, S * 0.03) + tall(ctx, low, true) + LOW.gap * S);
      low.x = p.x; low.y = p.n * lead;
    }

    // the whole block on the caption's position
    const L = [top, side, low, big].filter(Boolean);                // the big word is drawn last, over the others
    const x0 = Math.min(big.l, ...L.map((l) => l.x)), x1 = Math.max(big.r, ...L.map((l) => l.x + l.w));
    const y0 = Math.min(...L.map((l) => l.y - tall(ctx, l, true))), y1 = Math.max(tall(ctx, big, false), low ? low.y : 0);
    const { X, Y } = blockAt(o, W, H, x0, x1, y0, y1);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0, fade = clamp((cap.end - t) / 0.1), on = comeIn(cap);

    for (const l of L) {
      const isBig = l === big;
      for (const b of l.it) {
        const w = cap.words[b.i], g = t - Math.max(cap.start, on[b.i] - 0.04);
        if (g < 0) continue;
        const s = l.size * b.k, x = X + l.x + b.x, y = Y + l.y, show = isBig || o.color2On !== false;
        const k = easeOutCubic(g / (isBig ? 0.2 : 0.16)), z = isBig ? bounce(g) : lerp(0.9, 1, easeOutCubic(g / 0.2));
        ctx.save();
        ctx.globalAlpha = fade * k;
        const mx = x + b.w / 2, my = y - s * 0.3;
        ctx.translate(mx, my); ctx.scale(z, z); ctx.translate(-mx, -my);
        let fill;
        if (isBig) {
          const own = wordColor(w, null);                           // a colour given to this word alone replaces the gradient
          fill = own || gradFill(ctx, o, x, b.w, my);
          if (o.glowOn !== false) for (const r of [0.11, 0.04]) drawWord(ctx, { ...b, x }, y, l.size, { fill: own || o.glow, shadow: softShadow(ctx, own || o.glow, s * r) });
        } else {
          const c = wordColor(w, o.color2);
          fill = ctx.createLinearGradient(0, y - s * 0.62, 0, y);
          fill.addColorStop(0, c); fill.addColorStop(1, mixHex(c, '#000000', 0.2));
        }
        drawWord(ctx, { ...b, x }, y, l.size, { fill, show, strokeW, stroke: o.stroke, shadow: isBig && o.glowOn !== false && !shadowChanged(o, SHADOW) ? null : dropShadow(o, isBig ? s : s / RATIO) });
        if (o.underline && show) { ctx.fillStyle = fill; ctx.fillRect(x, y + s * 0.08, b.w, Math.max(1, s * 0.05)); }
        ctx.restore();
      }
    }
    ctx.restore();
  },
};
