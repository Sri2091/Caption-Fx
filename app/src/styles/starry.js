// Starry: the caption's highlighted word is big and dark red with a cream edge, like a sticker. The words before it sit small
// and slanted over its left end, the words after it under its right end, with a fine edge the other way round. In the two corners that leaves free, hand-drawn
// stars and sparkles come in, two or three together. Words and stars are there at once, without a fade; the stars then keep
// moving a little, as if drawn again every eighth of a second. Three arrangements of stars take turns (captions.js, inTurn).
// Every number is in big-word font sizes, unless it says otherwise.
import { clamp, drawWord, wordColor, shadowOpts, dropShadow, underShadow, wholeSize } from './common.js';
import { noise, shape } from './stars.js';
import { comeIn, setLine, setBig, letters, reach, tall, bigWord, blockAt, roomFor } from './lines.js';

const SIZE = 0.128, RATIO = 0.56;                                   // big word ÷ the frame's short side; small words ÷ big word
const OUT = 0.32;                                                   // how far the small lines stick out past the big word's ends
const GAP = 0.05;                                                   // between a small line and the letters it sits on

// The groups. Each star: shape, place from the group's middle, radius, turn in degrees. star: an outline; dot: a small filled
// star; spark: a small filled sparkle with four points.
const TOP = [
  [['star', -0.12, 0.02, 0.2, -12], ['dot', 0.16, -0.12, 0.07, 10], ['spark', 0.2, 0.12, 0.08, 0]],
  [['star', 0.1, 0.02, 0.19, 10], ['spark', -0.18, -0.1, 0.1, 0], ['spark', -0.12, 0.14, 0.06, 0]],
  [['star', -0.14, -0.02, 0.15, -8], ['star', 0.14, 0.06, 0.12, 16], ['spark', 0.05, -0.19, 0.075, 0]],
];
const LOW = [
  [['spark', -0.09, -0.02, 0.11, 0], ['spark', 0.1, 0.08, 0.065, 0]],
  [['star', -0.08, 0.02, 0.13, -14], ['dot', 0.14, -0.02, 0.065, 8]],
  [['dot', -0.12, 0.04, 0.07, -10], ['dot', 0.04, -0.06, 0.055, 12], ['spark', 0.13, 0.09, 0.08, 0]],
];
const EDGE = 0.55;                                                  // the small words' and the stars' edge ÷ the big word's (Stroke width)
const BIGGER = 1.25;                                                // the groups as a whole
const ROOM = 0.46;                                                  // half as wide as a group gets
const POSES = 8, TILT = [0, 5, -3, 4], NEXT = 0.07;                 // drawings a second; degrees off in each of the four; seconds from one star to the next

export default {
  id: 'starry',
  name: 'Starry',
  stillAt: 'end', tileSize: 0.24,
  turns: TOP.length,
  italic2: true,                                                    // the small words are slanted (studio.js)
  fonts: [],
  defaults: {
    font: 'Caprasimo', weight: 400, italic: false, upper: false, underline: false,
    font2: 'DM Serif Display', weight2: 400,
    size: SIZE, tracking: 0, lead: 1,
    x: 0.5, y: 0.68, maxWidth: 0.86,
    color: '#801024', colorOn: true, color2: '#FCFCB4', color2On: true, star: '#FCFCB4', starOn: true,
    stroke: '#FCFCB4', strokeOn: true, strokeWidth: 0.0065,
    ...shadowOpts(40, 0.09, 0.015),
  },
  labels: { color: 'Big word', color2: 'Small words' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const N = cap.words.length;
    if (t < cap.start || t >= cap.end || !N) return;
    [cap, o] = wholeSize(cap, o);
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const M = Math.min(W, H), max = roomFor(o, W, SIZE), size = o.size * M, lead = o.lead || 1;
    const hi = bigWord(cap, (w, i) => setLine(ctx, [w], i, o, size).w, max);
    const o2 = { ...o, font: o.font2, weight: o.weight2, tracking: 0, italic: true };
    const big = setBig(ctx, [cap.words[hi]], hi, o, size, max), S = big.size, ink = letters(ctx, big), wide = big.r - big.l;
    const s2 = Math.max(S, size * 0.8) * RATIO;                     // a long word shrinks; the small words barely do
    const top = hi > 0 ? setLine(ctx, cap.words.slice(0, hi), 0, o2, s2, max) : null;
    const low = hi < N - 1 ? setLine(ctx, cap.words.slice(hi + 1), hi + 1, o2, s2, max) : null;
    // the small lines stick out, as far as Max width lets the whole block be
    const out = OUT * S;
    let l = big.l, r = big.r;
    if (top) { top.x = Math.max(Math.min(big.l - out, big.r - top.w), r - max); r = Math.max(r, top.x + top.w); l = Math.min(l, top.x); }
    if (low) { low.x = Math.max(l, r - max, Math.min(Math.max(big.r + out, big.l + low.w), l + max) - low.w); }
    if (top) top.y = -(reach(ink, top.x, top.x + top.w, true, S * 0.03) + Math.min(tall(ctx, top, false), s2 * 0.24) + GAP * S) * lead;
    if (low) low.y = (reach(ink, low.x, low.x + low.w, false, S * 0.03) + tall(ctx, low, true) + GAP * S * 2.2) * lead;
    big.x = 0; big.y = 0;

    const L = [big, top, low].filter(Boolean);
    const x0 = Math.min(big.l, ...L.map((q) => q.x)), x1 = Math.max(big.r, ...L.map((q) => q.x + q.w));
    const upBig = tall(ctx, big, true), y0 = Math.min(-upBig, top ? top.y - tall(ctx, top, true) : 0), y1 = Math.max(tall(ctx, big, false), low ? low.y + tall(ctx, low, false) : 0);
    const { X, Y } = blockAt(o, W, H, x0, x1, y0, y1);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0, on = comeIn(cap), sh = dropShadow(o, S);

    for (const q of L) {
      const isBig = q === big, show = isBig ? o.colorOn !== false : o.color2On !== false;
      for (const b of q.it) {
        if (b.i && t < on[b.i] - 0.02) continue;
        const w = cap.words[b.i], s = q.size * b.k, x = X + q.x + b.x, y = Y + q.y, fill = wordColor(w, isBig ? o.color : o.color2);
        drawWord(ctx, { ...b, x }, y, q.size, { fill, show, strokeW: isBig ? strokeW : strokeW * EDGE, stroke: isBig ? o.stroke : o.color, shadow: sh });
        if (o.underline && show) { ctx.fillStyle = fill; ctx.fillRect(x, y + s * 0.1, b.w, Math.max(1, s * 0.05)); }
      }
    }

    if (o.starOn !== false) {
      const turn = (cap.turn || 0) % TOP.length, room = ROOM * S, edge = (x) => clamp(x, Math.min(W * 0.02 + room - X, 0), Math.max(W * 0.98 - room - X, big.w));
      // over the big word's right end, beside the small line; under its left end, beside the other one
      const ax = edge(Math.max(big.r - room * 0.8, top ? top.x + top.w + room * 1.05 : 0)), clearA = top && ax - room < top.x + top.w;
      const ay = clearA ? top.y - tall(ctx, top, true) - room * 0.75 : -reach(ink, ax - room, ax + room, true) - room * 0.8;
      group(ctx, TOP[turn], X + ax, Y + ay, S * BIGGER, t - on[hi], turn, o, strokeW * EDGE, sh);
      const bx = edge(Math.min(big.l + room * 0.7, low ? low.x - room * 0.9 : Infinity)), clearB = low && bx + room * 0.7 > low.x;
      const by = clearB ? low.y + room * 0.95 : reach(ink, bx - room, bx + room, false) + room * 0.72;
      group(ctx, LOW[turn], X + bx, Y + by, S * BIGGER, t - on[low ? hi + 1 : hi], turn + 5, o, strokeW * EDGE, sh);
    }
    ctx.restore();
  },
};

// ---------- the stars ----------
// g: seconds since the group's word came in. The stars come one right after the other.
function group(ctx, stars, x, y, S, g, seed, o, edge, sh) {
  stars.forEach(([kind, dx, dy, rad, turn], n) => {
    const age = g - n * NEXT + 0.02;
    if (age < 0) return;
    const pose = Math.floor(age * POSES + n) % 4, R = rad * S, cx = x + dx * S, cy = y + dy * S, a = (turn + TILT[pose] * (n % 2 ? -1 : 1)) * Math.PI / 180;
    const paint = (c, grow) => { c.save(); c.translate(cx, cy); c.rotate(a); shape(c, kind, R, grow, noise(seed * 31 + n * 7 + pose)); c.restore(); };
    if (edge) { ctx.fillStyle = ctx.strokeStyle = o.color; paint(ctx, edge); }
    ctx.fillStyle = ctx.strokeStyle = o.star;
    paint(ctx, 0);
    if (sh) underShadow(ctx, sh, [cx - R * 1.3 - edge, cy - R * 1.3 - edge, cx + R * 1.3 + edge, cy + R * 1.3 + edge], (c, more) => paint(c, edge + more));
  });
}
