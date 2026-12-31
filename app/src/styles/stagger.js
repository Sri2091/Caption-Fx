// Stagger: tight white Inter, the key words in big
// capitals on lines of their own, the little words smaller between them, every line starting somewhere else. No animation:
// a line is there from the frame its first word is spoken, and at the end they all go at once.
// Every number is in font sizes of the big lines.
// Which words are big: those typed in capitals ("when LOVE was served HOT"); in a caption without any, bigOnes() picks.
import { clamp, fontString, wordOpts, wordScale, wordColor, drawWord, shadowOpts, dropShadow, wholeSize } from './common.js';
import { roomFor, unsized } from './lines.js';

const SMALL = 0.79, LEAST = 0.62;                                   // small lines ÷ big ones; a long one is set smaller, down to LEAST
const LONG = 6.8;                                                   // a small line is no wider than this, else it gets smaller, then two lines
const ABOVE = 0.11, BELOW = 0.07;                                   // room above a big line, and above a small one
const STEP = 0.5;                                                   // one step to the right
const JOIN = 0.09, RAISE = 0.1, NEAR = 0.89;                        // "felt like SUMMER" on one line: the room between, the small part's height and size

const STOP = new Set(('a an the to of in on at by for from with and or but so if as is are was were be been am do does did has have had will would can could should '
  + 'i you he she it we they me him her us them my your his its our their this that these those there here when then than what which who how why where while every all some any '
  + 'not no just very really also too up out off into over about after before felt like came come get got go goes went let').split(' '));
const bare = (w) => String(w.text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const shouted = (w) => { const s = String(w.text).replace(/[^\p{L}]/gu, ''); return s.length > 1 && s === s.toUpperCase() && s !== s.toLowerCase(); };

// The big words, as a Set of places. On its own the template takes long words that say something, never two side by side,
// and rather with two small words between them than one.
function bigOnes(cap) {
  const ws = cap.words, N = ws.length, typed = ws.flatMap((w, i) => (shouted(w) ? [i] : []));
  if (N === 1) return new Set([0]);
  if (typed.length && typed.length < N) return new Set(typed);
  const best = [];                                                  // the best choice whose last big word is i
  ws.forEach((w, i) => {
    const s = bare(w);
    if (!s || STOP.has(s)) return;
    let from = null;
    for (const b of best) { const v = b.sum - (i - b.i === 2 ? 4 : 0); if (i - b.i > 1 && v > 0 && (!from || v > from.v)) from = { b, v }; }
    best.push({ i, sum: Math.min([...s].length, 9) + (i === N - 1 ? 1 : 0) + (from ? from.v : 0), all: [...(from ? from.b.all : []), i] });
  });
  if (!best.length) return new Set([cap.emphasis >= 0 && cap.emphasis < N ? cap.emphasis : N - 1]);
  return new Set(best.reduce((a, b) => (b.sum > a.sum ? b : a)).all);
}

// words from … to-1 as one piece of a line at size s: its word boxes from x = 0, its width, how far it reaches up and down
function piece(ctx, cap, from, to, o, s, big) {
  const it = [], P = { from, big, s, it, w: 0, up: 0, down: 0 };
  let x = 0, tail = 0;
  for (let i = from; i < to; i++) {
    const w = cap.words[i], wo = wordOpts(o, w), k = wordScale(w), z = s * k, ls = ((wo.tracking || 0) / 1000) * z;
    const b = { i, k, font: fontString(wo, z), ls: `${ls}px`, text: (big && !o.smallcaps && !o.lower) || o.upper ? w.text.toUpperCase() : w.text };
    ctx.font = b.font; ctx.letterSpacing = b.ls;
    if (it.length) x += ctx.measureText(' ').width;
    const m = ctx.measureText(b.text), h = ctx.measureText(big || o.upper ? 'H' : 'd');
    b.x = x; b.w = m.width; x += b.w; tail = ls;
    P.up = Math.max(P.up, h.actualBoundingBoxAscent, m.actualBoundingBoxAscent - z * 0.06);   // round letters reach over a little: that doesn't count
    P.down = Math.max(P.down, m.actualBoundingBoxDescent - z * 0.22);                          // nor do Latin tails: the lines lie that close
    it.push(b);
  }
  P.w = x - tail;                                                   // without the spacing after the last letter
  const own = unsized(cap.words);
  P.own = own === cap.words ? P.w : piece(ctx, { ...cap, words: own }, from, to, o, s, big).w;   // as wide as it is without sizes of its own
  return P;
}

// The caption's lines: [{ parts: [{ p, x, dy }], x, y, w }], x from the block's left edge, y of the baseline from its top.
function layout(ctx, cap, o, S) {
  const N = cap.words.length, big = bigOnes(cap), lines = [];
  const set = (from, to, s) => piece(ctx, cap, from, to, o, s, false), small = S * SMALL;
  const long = LONG * S * SMALL / LEAST;                            // the widest a small line can be before it is set smaller
  // runs: one big word, or the small words between two of them
  const runs = [];
  for (let i = 0; i < N; i++) {
    const b = big.has(i), last = runs.at(-1);
    if (!b && last && !last.big) last.to = i + 1; else runs.push({ big: b, from: i, to: i + 1 });
  }
  const put = (parts, x) => { const last = parts.at(-1), L = { parts, x, w: last.x + last.p.w }; lines.push(L); return L; };
  const alone = (p, x) => put([{ p, x: 0, dy: 0 }], x);
  const fit = (p, w) => piece(ctx, cap, p.from, p.from + p.it.length, o, p.s * w / p.w, p.big);
  const right = (L) => L.x + L.w;

  for (let r = 0; r < runs.length; r++) {
    const R = runs[r], next = runs[r + 1], prev = lines.at(-1);
    if (R.big) {
      let p = piece(ctx, cap, R.from, R.to, o, S, true);
      if (!prev) { alone(p, 0); continue; }
      const k = p.w / prev.w;
      if (prev.parts.at(-1).p.big) {                                // two big words: the same width if they nearly are, else a step
        if (k > 0.88 && k < 1.14 && p.own === p.w) { p = fit(p, prev.w); alone(p, prev.x); } else alone(p, prev.x + prev.w * 0.35);
      } else if (lines.length === 1) {                              // under the caption's first small line
        if (k < 1.3) alone(p, prev.x + STEP * S);
        else {
          alone(p, prev.x);
          const after = next && !next.big && set(next.from, next.to, small).w;
          if (k > 2.25 && !(after && after < p.w * 0.7)) prev.x += S * 0.85;   // a short line over a long one steps in instead
        }
      } else alone(p, k < 1 ? right(prev) - p.w : prev.x);          // flush with the small line's end, or its start
      continue;
    }
    // small words: one line, or two when they are too many
    const two = runs[r + 1] && !(runs[r + 2] && runs[r + 2].big);   // one big word follows, not a pair of them
    let cuts = [[R.from, R.to]];
    if (R.to - R.from > 1 && set(R.from, R.to, small).w > long) {
      let cut = R.to - 1;
      if (!two || !prev || set(R.from, cut, small).w > long) {      // in the middle, unless the last word can go in front of the big one
        let least = Infinity;
        for (let c = R.from + 1; c < R.to; c++) { const d = Math.max(set(R.from, c, small).w, set(c, R.to, small).w); if (d < least) { least = d; cut = c; } }
      }
      cuts = [[R.from, cut], [cut, R.to]];
    }
    cuts.forEach(([a, b], n) => {
      const before = lines.at(-1), last = n === cuts.length - 1, joined = !!before && before.parts.length > 1;
      let p = set(a, b, joined ? S * NEAR : small);
      p.on = cap.words[R.from].start;
      if (before && last && two && p.w < before.w * 0.7) {          // short: the big word goes on the same line
        p = set(a, b, S * NEAR);
        const B = piece(ctx, cap, next.from, next.to, o, S, true), bx = p.w + JOIN * S;
        if (bx + B.w < 9.5 * S) {
          put([{ p, x: 0, dy: -RAISE * S }, { p: B, x: bx, dy: 0 }], before.x + (n ? 1.6 * S : 0));
          r++;
          return;
        }
        p = Object.assign(set(a, b, small), { on: cap.words[R.from].start });
      }
      if (p.own > LONG * S) p = Object.assign(piece(ctx, cap, a, b, o, p.s * LONG * S / p.own, false), { on: p.on });
      if (!before) { alone(p, 0); return; }
      const k = p.w / before.w;
      if (joined) alone(p, Math.max(before.x, right(before) + STEP * S - p.w));                      // steps out under the big word
      else if (n || !before.parts[0].p.big) alone(p, before.x);
      else if (k > 0.85 && k < 1.3 && p.own === p.w) alone(Object.assign(fit(p, before.w), { on: p.on }), before.x);   // as wide as the big word over it
      else alone(p, before.x + (k < 0.7 ? before.w * 0.28 : 0));
    });
  }
  let y = 0;
  lines.forEach((L, i) => {
    const up = Math.max(...L.parts.map(({ p, dy }) => p.up - dy)), over = lines[i - 1];
    y += up + (over ? Math.max(0, ...over.parts.map(({ p }) => p.down)) + S * (L.parts.some(({ p }) => p.big) ? ABOVE : BELOW) : 0);
    L.y = y;
  });
  const x0 = Math.min(...lines.map((L) => L.x)), x1 = Math.max(...lines.map(right));
  lines.forEach((L) => { L.x -= x0; });
  return { lines, w: x1 - x0, h: y };
}

const READ = 0.7, PART = 0.55;                                      // the last words are up at least this long, in a short caption for this part of it

const SIZE = 0.0638;

export default {
  id: 'stagger',
  name: 'Stagger',
  stillAt: 'end', tileSize: 0.22,
  fonts: [],
  defaults: {
    font: 'Inter', weight: 800, italic: false, upper: false, underline: false,
    size: SIZE, tracking: -25, lead: 1,
    x: 0.5, y: 0.22, maxWidth: 0.9,
    color: '#FFFFFF', colorOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(45, 0.14, 0.03),
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    if (t < cap.start || t >= cap.end || !cap.words.length) return;
    [cap, o] = wholeSize(cap, o);
    const M = Math.min(W, H);
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const own = { ...cap, words: unsized(cap.words) }, max = roomFor(o, W, SIZE), wide = layout(ctx, own, o, o.size * M).w;
    const S = o.size * M * Math.min(1, max / wide), B = layout(ctx, cap, o, S);
    const more = S * ((o.lead || 1) - 1), n = B.lines.length, h = B.h + more * (n - 1);
    const cx = (o.x ?? 0.5) * W, cy = o.y * H;
    const X = o.align === 'left' ? cx : o.align === 'right' ? cx - B.w : cx - B.w / 2;
    const Y = o.valign === 'top' ? cy : o.valign === 'bottom' ? cy - h : cy - h / 2;
    const len = cap.end - cap.start, late = cap.end - Math.min(READ, len * PART);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * M : 0, shadow = dropShadow(o, S), show = o.colorOn !== false;
    B.lines.forEach((L, i) => {
      for (const { p, x, dy } of L.parts) {
        const on = clamp(p.on ?? cap.words[p.from].start, cap.start, late);
        if (t < on - 0.02 && p.from > 0) continue;
        const y = Y + L.y + dy + more * i;
        for (const b of p.it) {
          const w = cap.words[b.i], at = { ...b, x: X + L.x + x + b.x }, fill = wordColor(w, o.color);
          drawWord(ctx, at, y, p.s, { fill, show, strokeW, stroke: o.stroke, shadow });
          if (o.underline && show) { ctx.fillStyle = fill; ctx.fillRect(at.x, y + p.s * b.k * 0.08, b.w, Math.max(1, p.s * b.k * 0.06)); }
        }
      }
    });
    ctx.restore();
  },
};
