// Font pairings: a big line in one font and a small line in another, in caption order from top
// to bottom. Every number in PAIRS is in big-line font sizes, measured on the design file.
//   ratio  small size ÷ big size          drop   small baseline below (+) or above (-) the big baseline
//   shift  small line's centre, right of the big line's, ÷ big width        want  big width ÷ small width (picks the split)
//   clear  the small line keeps off the big line's tall letters or tails (else it overlaps them, as designed)
//   color2 the small line's colour; without it both lines have the one colour (places.js tells them apart with mark2)
//   tuck   the small line lies this far off the big letters under it, letter by letter: closer over low ones (drop is then the least)
//   apart  the small line's shadow stays behind the big letters (else it falls on them)
//   sentence  there is also a -Sentence version: the same look, but each line comes in whole, this one ('big' or 'small') first
//   bounce  the big line bounces in (else it eases in)
import { easeOutCubic, easeOutBack, clamp, lerp, drawWord, wordColor, fontString, shadowOpts, dropShadow, wordShadow, wholeSize } from './common.js';
import { comeIn, setLine, setBig, letters, reach, tall, tooWide, blockAt, roomFor, unsized } from './lines.js';
import { bounce } from './bounce.js';
import { demoFont } from '../bundled.js';

const WHITE = '#FFFFFF', YELLOW = '#FFBE34';
const PAIRS = [
  { id: 'pairfraunces', name: 'Elegant', font: 'Fraunces 72pt', weight: 600, italic: true, font2: 'Inter', weight2: 500, color: WHITE,   // one colour for both lines
    size: 0.1445, ratio: 0.36, drop: -0.5, shift: 0, want: 1.9, clear: true, tuck: 0.08, apart: true, sentence: 'small' },
  { id: 'pairmodern', name: 'Signature', font: 'MODERNIZ', weight: 900, upper: true, font2: 'Constanley', weight2: 400, color: WHITE, color2: '#FFAE00',
    size: 0.1062, ratio: 1.752, drop: 0.592, shift: 0, want: 1.26, write: true },
  { id: 'pairdruk', name: 'Headline', font: 'Druk Text Wide', weight: 900, font2: 'Helvetica Neue', weight2: 700, color: YELLOW, color2: WHITE,
    size: 0.17, ratio: 0.36, drop: -0.619, shift: 0.032, want: 2.2, clear: true, sentence: 'small', bounce: true },
  { id: 'pairdune', name: 'Futuristic', font: 'Dune Rise', weight: 400, upper: true, font2: 'Organetto Cnd', weight2: 900, upper2: true, color: WHITE, color2: YELLOW,
    size: 0.17, ratio: 0.52, drop: 0.414, shift: 0, want: 1.45 },
  { id: 'pairdyadis', name: 'Editorial', font: 'Dyadis ITC', weight: 500, font2: 'Intrepid', weight2: 400, color: YELLOW, color2: WHITE,
    size: 0.17, ratio: 0.52, drop: 0.442, shift: 0.14, want: 1.67, clear: true, sentence: 'big' },
  { id: 'pairwendy', name: 'Playful', font: 'Wendy One', weight: 400, font2: 'Kalam', weight2: 300, color: YELLOW, color2: WHITE,
    size: 0.1275, ratio: 0.898, drop: 0.369, shift: 0.054, want: 2, bounce: true },
];

// whole: the lines come in one after the other, each at once, not word by word: the second one GAP seconds after the caption's
// start, in a short caption after a quarter of it
const GAP = 0.25;
function drawPair(ctx, cap, t, W, H, o, P, whole) {
  if (t < cap.start || t >= cap.end || !cap.words.length) return;
  [cap, o] = wholeSize(cap, o);
  const fade = clamp((cap.end - t) / 0.08);
  ctx.save();
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const M = Math.min(W, H), max = roomFor(o, W, P.size), N = cap.words.length, above = P.drop < 0;
  const o2 = { ...o, font: demoFont(o.font2, cap.words.map((w) => w.text).join(' ')), weight: o.weight2, upper: !!P.upper2 && !o.smallcaps && !o.lower, tracking: 0, italic: false };
  const size = o.size * M, part = (n) => (above ? [cap.words.slice(n), n, cap.words.slice(0, n), 0] : [cap.words.slice(0, n), 0, cap.words.slice(n), n]);
  // where the caption splits into its two lines: the split whose widths come closest to the design's, and
  // rather another one than a line too wide for the frame, which would be set smaller
  let cut = above ? 0 : N, best = Infinity;
  for (let n = 1; n < N; n++) {
    const [bw, , sw] = part(n).map((p) => (Array.isArray(p) ? unsized(p) : p)), wB = setLine(ctx, bw, 0, o, size).w, wS = setLine(ctx, sw, 0, o2, size * P.ratio).w || 1;
    const d = Math.abs(Math.log(wB / wS / P.want)) + 3 * tooWide(wB, max) + tooWide(wS, max);
    if (d < best) { best = d; cut = n; }
  }
  const [bw, bi, sw, si] = part(cut);
  const big = setBig(ctx, bw, bi, o, size, max), S = big.size;
  const small = sw.length ? setLine(ctx, sw, si, o2, Math.max(S, size * 0.75) * P.ratio, max) : null;   // a long word shrinks the big line, not so much the small one

  // the small line's place: x from the big line's left edge, y from its baseline
  let sx = 0, sy = 0;
  if (small) {
    const sign = above ? -1 : 1, lead = o.lead || 1;
    const wide = Math.max(big.r - big.l, small.w), most = wide > max * 1.002 ? wide : max, at = (f) => clamp((big.w - small.w) / 2 + f * big.w, big.r - most, big.l + most - small.w);   // the two lines together no wider than the frame allows
    ctx.font = fontString(o2, small.size); ctx.letterSpacing = '0px';
    const capS = ctx.measureText('H').actualBoundingBoxAscent;
    sx = at(P.shift); sy = P.drop * S * lead;
    if (small.size > S * P.ratio * 1.02) sy = above ? sy : sy + (small.size - S * P.ratio) * 0.7;
    if (P.clear) {                                                  // slide to where the big line leaves the most room, then clear it
      const cells = letters(ctx, big).map((l) => ({ ...l, x0: l.x, x1: l.x + l.w }));   // by cell here, not by ink
      const ink = P.tuck && letters(ctx, big), low2 = P.tuck && letters(ctx, small);
      const need = (x) => {
        if (P.tuck) return Math.max(...low2.map((l) => reach(ink, x + l.x0, x + l.x1, true, S * 0.03) + Math.max(0, l.down))) + S * P.tuck;
        const r = reach(cells, x, x + small.w, above) + S * 0.035; return above ? r : r + capS;
      };
      let low = Infinity;
      for (const f of [P.shift, 0, -P.shift, 0.1, -0.1, 0.2, -0.2, 0.28, -0.28]) {
        const x = at(f); if (f !== P.shift && (x < 0 || x + small.w > big.w)) continue;
        const n = need(x); if (n < low - S * 0.04) { low = n; sx = x; }
      }
      sy = sign * Math.max(Math.abs(sy), low * lead);
    }
  }
  ctx.font = fontString(o, S); ctx.letterSpacing = '0px';
  const capB = ctx.measureText('H').actualBoundingBoxAscent;
  ctx.font = fontString(o2, small ? small.size : S);
  const capS = ctx.measureText('H').actualBoundingBoxAscent;
  const y0 = small ? Math.min(-capB, sy - capS) : -capB, y1 = small ? Math.max(0, sy) : 0;
  const x0 = small ? Math.min(big.l, sx) : big.l, x1 = small ? Math.max(big.r, sx + small.w) : big.r;
  const { X, Y: y } = blockAt(o, W, H, x0, x1, y0, y1);
  // tails and tall strokes reach past the block, unevenly: above the template's own size the middle of what is seen stays put
  const mid = (Math.min(-tall(ctx, big, true), small ? sy - tall(ctx, small, true) : 0) + Math.max(tall(ctx, big, false), small ? sy + tall(ctx, small, false) : 0) - y0 - y1) / 2;
  const Y = o.valign === 'top' || o.valign === 'bottom' ? y : y - mid * (1 - 1 / Math.max(1, o.size / P.size));
  const strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0, shadow = dropShadow(o, S), on = comeIn(cap);
  const second = small ? cap.start + Math.min(GAP, (cap.end - cap.start) / 4) : cap.start;

  const line = (L, lx, ly, isBig, shadowOnly) => {
    const on1 = (isBig || !P.color2 ? o.colorOn : o.color2On) !== false;
    for (const b of L.it) {
      const w = cap.words[b.i], tin = t - (whole ? (isBig === (P.sentence === 'big') ? cap.start : second) : Math.max(cap.start, on[b.i] - 0.03));
      if (tin < 0 && (whole || b.i !== 0)) continue;
      const g = Math.max(0, tin), s = L.size * b.k, x = lx + b.x, fill = wordColor(w, isBig ? o.color : P.color2 ? o.color2 : o.mark2 ?? o.color);
      ctx.save();
      ctx.globalAlpha = fade * clamp(g / 0.1 + 0.15);
      if (!isBig && P.write) {                                      // the script is written on, left to right
        const p = easeOutCubic(g / 0.35);
        if (p < 1) { ctx.beginPath(); ctx.rect(x - s * 0.4, ly - s * 1.2, (b.w + s * 0.8) * p, s * 2); ctx.clip(); }
      } else if (isBig) {
        const z = P.bounce ? bounce(g) : lerp(0.88, 1, easeOutBack(g / 0.2, 1.4)), mx = whole ? lx + (L.l + L.r) / 2 : x + b.w / 2, my = ly - (whole ? L.size : s) * 0.35;
        ctx.translate(mx, my); ctx.scale(z, z); ctx.translate(-mx, -my);
      } else ctx.translate(0, (above ? 1 : -1) * s * 0.18 * (1 - easeOutCubic(g / 0.2)));
      if (shadowOnly) { wordShadow(ctx, { ...b, x }, ly, shadow && { ...shadow, over: !P.apart }, { show: on1, strokeW }); ctx.restore(); continue; }
      drawWord(ctx, { ...b, x }, ly, L.size, { fill, show: on1, strokeW, stroke: o.stroke, shadow: isBig ? shadow : null });
      if (o.underline && on1) { ctx.fillStyle = fill; ctx.fillRect(x, ly + s * 0.08, b.w, Math.max(1, s * 0.06)); }
      ctx.restore();
    }
  };
  line(big, X, Y, true);
  if (small) {                                                         // the small line is on top and throws its shadow on the big one (not with apart)
    line(small, X + sx, Y + sy, false, true);
    line(small, X + sx, Y + sy, false);
  }
  ctx.restore();
}

const pair = (P, whole) => ({
  id: P.id + (whole ? 'line' : ''), name: P.name + (whole ? '-Sentence' : ''), stillAt: 'end', tileSize: 0.3, fonts: [],
  defaults: {
    font: P.font, weight: P.weight, italic: !!P.italic, upper: !!P.upper, underline: false,
    font2: P.font2, weight2: P.weight2,
    size: P.size, tracking: 0, lead: 1,
    x: 0.5, y: 0.70, maxWidth: 0.9,
    color: P.color, colorOn: true, ...(P.color2 && { color2: P.color2, color2On: true }),
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(45, 0.1, 0.02),
  },
  labels: P.color2 ? { color: 'Big line', color2: 'Small line' } : {},
  features: ['align'],
  draw(ctx, cap, t, W, H, o) { drawPair(ctx, cap, t, W, H, o, P, whole); },
});
export const pairs = PAIRS.flatMap((P) => (P.sentence ? [pair(P, false), pair(P, true)] : [pair(P, false)]));
