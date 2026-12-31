// Big Word (Inter + Garamond): the caption's highlighted word is big, in tight
// Apple Garamond Bold Italic. The words before it sit small on top, in the dip between its tall letters; the words after
// it sit small under its right end.
// Every number is in big-word font sizes, measured by fitting the two fonts to the still.
import { easeOutCubic, clamp, lerp, drawWord, wordColor, fontString, shadowOpts, dropShadow, wholeSize } from './common.js';
import { comeIn, setLine, setBig, letters, reach, tall, place, bigWord, blockAt, roomFor } from './lines.js';

const RATIO = 0.27;                                                // small size ÷ big size
const TRACK2 = -45;                                                // the small words' own tracking (the Tracking field sets the big word's)
const TOP = { drop: 0.515, shift: 0.05 };                          // baseline above the big one; centre, right of the big word's, ÷ its width
const LOW = { drop: 0.231, inset: 0.12 };                          // baseline below the big one; right end, in from the big word's

// the Tracking value is for wide letters, as in "Owned"; a word of narrow ones (i, l, t) is tightened less, or it clots
const WIDE = 0.547;                                                // letter width of "Owned", in font sizes
function tighten(ctx, w, o) {
  if (!(o.tracking < 0)) return o;
  ctx.font = fontString(o, 100); ctx.letterSpacing = '0px';
  const avg = ctx.measureText(w.text).width / 100 / Math.max(1, w.text.length);
  return { ...o, tracking: o.tracking * clamp((avg / WIDE) ** 2, 0.4, 1) };
}

const SIZE = 0.1768;

export default {
  id: 'garamond',
  name: 'Big Word',
  stillAt: 'end', tileSize: 0.4,
  fonts: [],
  defaults: {
    font: 'Apple Garamond', weight: 700, italic: true, upper: false, underline: false,
    font2: 'Inter', weight2: 500,
    size: SIZE, tracking: -75, lead: 1,
    x: 0.5, y: 0.70, maxWidth: 0.9,
    color: '#FFFFFF', colorOn: true, color2: '#FFFFFF', color2On: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(40, 0.09, 0.015),
  },
  labels: { color: 'Highlight', color2: 'Small words' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const N = cap.words.length;
    if (t < cap.start || t >= cap.end || !N) return;
    [cap, o] = wholeSize(cap, o);
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const M = Math.min(W, H), max = roomFor(o, W, SIZE), size = o.size * M, lead = o.lead || 1;
    const hi = bigWord(cap, (w, i) => setLine(ctx, [w], i, tighten(ctx, w, o), size).w, max);
    const o2 = { ...o, font: o.font2, weight: o.weight2, tracking: TRACK2, italic: false };
    const big = setBig(ctx, [cap.words[hi]], hi, tighten(ctx, cap.words[hi], o), size, max), S = big.size, ink = letters(ctx, big);
    const s2 = Math.max(S, size * 0.8) * RATIO;                     // a long word shrinks; the small words barely do
    const top = hi > 0 ? setLine(ctx, cap.words.slice(0, hi), 0, o2, s2, max) : null;
    const low = hi < N - 1 ? setLine(ctx, cap.words.slice(hi + 1), hi + 1, o2, s2, max) : null;
    if (top) {
      const under = tall(ctx, top, false);
      const p = place(top, big, (big.w - top.w) / 2 + TOP.shift * big.w, (x) => reach(ink, x, x + top.w, true) + Math.max(S * 0.07, under + S * 0.035));
      top.x = p.x; top.y = -Math.max(TOP.drop * S, p.n) * lead;
    }
    if (low) {
      const over = tall(ctx, low, true);
      const p = place(low, big, big.w - LOW.inset * S - low.w, (x) => reach(ink, x, x + low.w, false, S * 0.03) + over + S * 0.01);
      low.x = p.x; low.y = Math.max(LOW.drop * S, p.n) * lead;
    }
    big.x = 0; big.y = 0;

    // the whole block on the caption's position
    const L = [big, top, low].filter(Boolean);
    const x0 = Math.min(big.l, ...L.map((l) => l.x)), x1 = Math.max(big.r, ...L.map((l) => l.x + l.w));
    const y0 = Math.min(-tall(ctx, big, true), top ? top.y - tall(ctx, top, true) : 0), y1 = Math.max(tall(ctx, big, false), low ? low.y : 0);
    const { X, Y } = blockAt(o, W, H, x0, x1, y0, y1);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0, fade = clamp((cap.end - t) / 0.1), on = comeIn(cap);

    for (const l of L) {
      const isBig = l === big, show = isBig ? o.colorOn !== false : o.color2On !== false;
      for (const b of l.it) {
        const w = cap.words[b.i], g = t - Math.max(cap.start, on[b.i] - 0.04);
        if (g < 0) continue;
        const k = easeOutCubic(g / (isBig ? 0.32 : 0.22)), s = l.size * b.k, x = X + l.x + b.x, y = Y + l.y, fill = wordColor(w, isBig ? o.color : o.color2);
        ctx.save();
        ctx.globalAlpha = fade * k;
        if (isBig) {                                                // the big word settles into place, the small ones slide towards it
          const z = lerp(0.92, 1, k), mx = x + b.w / 2, my = y - s * 0.3;
          ctx.translate(mx, my); ctx.scale(z, z); ctx.translate(-mx, -my);
        } else ctx.translate(0, (l === top ? -1 : 1) * s * 0.25 * (1 - k));
        drawWord(ctx, { ...b, x }, y, l.size, { fill, show, strokeW, stroke: o.stroke, shadow: dropShadow(o, S) });
        if (o.underline && show) { ctx.fillStyle = fill; ctx.fillRect(x, y + s * 0.08, b.w, Math.max(1, s * 0.05)); }
        ctx.restore();
      }
    }
    ctx.restore();
  },
};
