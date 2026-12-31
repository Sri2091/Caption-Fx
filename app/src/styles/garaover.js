// Big Word Overlap (Inter + Garamond): three sizes stacked into each other. The
// highlighted word is big, in gradient-filled, glowing Apple Garamond Bold Italic, and lies over the others. The words
// before it are in Inter Black, start left of it and run down behind its letters; the words after it are smaller and hang
// off its lower right end. The big word throws a soft shadow on them and catches small glints on its edges.
// Numbers are in big-word font sizes, measured by fitting the fonts to the still. Gradients: src/gradients.js.
import { easeOutCubic, clamp, lerp, drawWord, softShadow, wordColor, shadowOpts, dropShadow, shadowChanged, wholeSize } from './common.js';
import { comeIn, setLine, letters, bigWord, blockAt, roomFor, unsized } from './lines.js';
import { bounce } from './bounce.js';
import { gradOpts, gradFill, glintFill } from '../gradients.js';

const TOP = { ratio: 0.589, track: -48, out: 0.272 };              // out: how far it starts left of the big word
const LOW = { ratio: 0.35, track: -30, out: 0.075, drop: 0.221 };  // out: how far it ends right of the big word; drop: baseline below
const TALL = 0.55, BEHIND = { tall: 0.215, low: 0.08 };            // how deep the top words go behind tall letters (as in the still) and behind low ones, which hide more

const SHADOW = shadowOpts(45, 0.082, 0.018, { shadowOn: true });                       // the small words', in big-word sizes as well

const height = (ctx, L, ch) => { ctx.font = L.it[0].font; return ctx.measureText(ch).actualBoundingBoxAscent; };

// the three lines at a size of the big word, placed from its pen position (0, 0); x0…y1 is the block they take up
function layout(ctx, cap, hi, o, S, max) {
  const N = cap.words.length, small = (P) => ({ ...o, font: o.font2, weight: o.weight2, tracking: P.track, italic: false });
  const big = setLine(ctx, [cap.words[hi]], hi, o, S), ink = letters(ctx, big), lead = o.lead || 1;
  big.x = big.y = 0;
  const right = Math.max(...ink.map((i) => i.x1));
  // a long line is set smaller, to about the big word's width, but not under 60% of its size, unless the frame is too narrow
  // for that: a long small line must not make the big word smaller
  const line = (a, b, P) => {
    if (b <= a) return null;
    const L = setLine(ctx, unsized(cap.words.slice(a, b)), a, small(P), S * P.ratio), room = Math.max(right * 1.08, S * 1.6);
    return setLine(ctx, cap.words.slice(a, b), a, small(P), S * P.ratio * (L.w > room ? Math.max(0.6, room / L.w) : 1), max - 0.16 * S);
  };
  const top = line(0, hi, TOP), low = line(hi + 1, N, LOW), over = (L, x) => ink.filter((i) => i.x0 < x + L.w && i.x1 > x);
  if (top) {
    top.x = Math.min(-TOP.out * S, (right - top.w) / 2 - 0.1 * S);
    if (top.w > right) top.x = (right - top.w) / 2 - 0.08 * S;
    top.y = -Math.max(0.3 * S, ...over(top, top.x).map((i) => i.up - (i.up > TALL * S ? BEHIND.tall : BEHIND.low) * S)) * lead;
  }
  if (low) {                                                        // lower right; along to where no tail hangs down, else under the tails
    const xh = height(ctx, low, 'x'), up = Math.max(...low.it.map((b) => { ctx.font = b.font; return ctx.measureText(b.text).actualBoundingBoxAscent; }));
    // low enough that tall letters (f, i, t…) keep their tops; a line without them sits as in the still
    const need = (x) => Math.max(LOW.drop * S, up + 0.015 * S, ...over(low, x).map((i) => (i.down > 0.1 * S ? i.down + xh - 0.05 * S : 0)));
    const home = low.w > right ? (right - low.w) / 2 + 0.08 * S : right + LOW.out * S - low.w;
    low.x = home; low.y = need(home);
    for (let k = 1; k <= 10 && low.w < right; k++) { const x = lerp(home, 0, k / 10), n = need(x); if (n < low.y - 0.05 * S) { low.x = x; low.y = n; } }
    low.y *= lead;
  }
  const L = [top, low, big].filter(Boolean);                        // the big word is drawn last, over the others
  return {
    L, big, S, right,
    x0: Math.min(ink[0].x0, ...L.map((l) => l.x)), x1: Math.max(right, ...L.map((l) => l.x + l.w)),
    y0: Math.min(-Math.max(...ink.map((i) => i.up)), top ? top.y - height(ctx, top, 'H') : 0),
    y1: Math.max(0, ...ink.map((i) => i.down), low ? low.y : 0),
  };
}

const SIZE = 0.1768;

export default {
  id: 'garaover',
  name: 'Big Word Overlap',
  stillAt: 'end', tileSize: 0.36,
  fonts: [],
  defaults: {
    font: 'Apple Garamond', weight: 700, italic: true, upper: false, underline: false,
    font2: 'Inter', weight2: 900,
    size: SIZE, tracking: -45, lead: 1,
    x: 0.5, y: 0.70, maxWidth: 0.9,
    ...gradOpts('green'), glowOn: true,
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
    const M = Math.min(W, H), max = roomFor(o, W, SIZE), hi = bigWord(cap, (w, i) => setLine(ctx, [w], i, o, o.size * M).w + (i ? TOP.out * o.size * M : 0), max);   // the small words stick out beside it
    const own = { ...cap, words: unsized(cap.words) }, A = layout(ctx, own, hi, o, o.size * M, max), wide = A.x1 - A.x0;
    const B = wide > max || own.words !== cap.words ? layout(ctx, cap, hi, o, A.S * Math.min(1, max / wide), max) : A;   // everything scales with the big word
    const { L, big, S, x0, x1, y0, y1 } = B;
    const { X, Y } = blockAt(o, W, H, x0, x1, y0, y1);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0, fade = clamp((cap.end - t) / 0.1), on = comeIn(cap);

    for (const l of L) {
      const isBig = l === big;
      for (const b of l.it) {
        const w = cap.words[b.i], g = t - Math.max(cap.start, on[b.i] - 0.04);
        if (g < 0) continue;
        const s = l.size * b.k, x = X + l.x + b.x, y = Y + l.y, at = { ...b, x }, show = isBig || o.color2On !== false;
        const k = easeOutCubic(g / (isBig ? 0.2 : 0.16)), z = isBig ? bounce(g) : lerp(0.9, 1, easeOutCubic(g / 0.2));
        const mx = x + b.w / 2, my = y - s * 0.3;
        ctx.save();
        ctx.globalAlpha = fade * k;
        ctx.translate(mx, my); ctx.scale(z, z); ctx.translate(-mx, -my);
        let fill = wordColor(w, isBig ? null : o.color2);            // a colour given to this word alone replaces the gradient
        if (isBig) {
          const own = fill;
          fill = own || gradFill(ctx, o, x, b.w, my);
          const sh = dropShadow(o, S);
          if (sh) for (const r of [0.2, 0.12]) drawWord(ctx, at, y, l.size, { fill: '#000000', shadow: softShadow(ctx, 'rgba(0,0,0,0.8)', S * r) });   // its shadow on the words behind
          if (o.glowOn !== false) for (const r of [0.07, 0.025]) drawWord(ctx, at, y, l.size, { fill: own || o.glow, shadow: softShadow(ctx, own || o.glow, S * r) });
          drawWord(ctx, at, y, l.size, { fill, strokeW, stroke: o.stroke, shadow: shadowChanged(o, SHADOW) ? sh : null });
          ctx.font = b.font; ctx.letterSpacing = b.ls; ctx.lineJoin = 'round';
          ctx.lineWidth = S * 0.011; ctx.strokeStyle = glintFill(ctx, x, b.w, my); ctx.strokeText(b.text, x, y);
        } else drawWord(ctx, at, y, l.size, { fill, show, strokeW, stroke: o.stroke, shadow: dropShadow(o, s / TOP.ratio) });
        if (o.underline && show) { ctx.fillStyle = fill; ctx.fillRect(x, y + s * 0.08, b.w, Math.max(1, s * 0.05)); }
        ctx.restore();
      }
    }
    ctx.restore();
  },
};
