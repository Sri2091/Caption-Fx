// Shared by the templates that place their words themselves (the font pairs, IJ, Big Word): setting a line of words,
// how far its letters reach, and putting the finished block where the caption goes. Changing anything here re-renders the
// captions of every template that uses it. A line is { it: [word boxes], size, w }, its boxes measured from x = 0.
import { clamp, fontString, wordOpts, wordScale } from './common.js';

// When each word comes in: as it is spoken. The next caption often starts right after the last word, which would only flash
// by: it is up for at least READ seconds, in a very short caption for the last PART of it. The words before it make way,
// APART seconds each, so they still come in one by one.
const READ = 0.3, PART = 0.45, APART = 0.08;
export function comeIn(cap) {
  let late = cap.end - Math.min(READ, (cap.end - cap.start) * PART);
  return cap.words.map((w) => w.start).reduceRight((on, start) => {
    on.unshift(Math.max(cap.start, Math.min(start, late))); late = on[0] - APART;
    return on;
  }, []);
}

// one word at a line's font size, with the word's own font, size and tracking: its box, without a place yet
export function wordBox(ctx, w, i, o, size, shapes = (text) => text) {
  const wo = wordOpts(o, w), k = wordScale(w), s = size * k;
  const b = { i, k, font: fontString(wo, s), ls: `${((wo.tracking || 0) / 1000) * s}px`, text: shapes(o.upper ? w.text.toUpperCase() : w.text, wo.font) };
  ctx.font = b.font; ctx.letterSpacing = b.ls; b.w = ctx.measureText(b.text).width;
  return b;
}
const dotless = (text, font) => (font === 'Dune Rise' ? text.replace(/E/g, 'e').replace(/o/g, 'O') : text);   // the shapes without a dot in them

// Fitting is for the template's own size: a long word is set smaller there. A larger size is the user's choice, and the text
// grows with it, also past the frame. So the widest a line may be grows along from the template's own size (own) on, and a
// size given to single words doesn't count when a line is fitted (unsized).
export const roomFor = (o, W, own) => o.maxWidth * W * Math.max(1, o.size / own);
export const unsized = (words) => (words.some((w) => wordScale(w) > 1) ? words.map((w) => (wordScale(w) > 1 ? { ...w, size: undefined } : w)) : words);

// words (the caption's, from index `from` on) set in one line; a line wider than max is set smaller
export function setLine(ctx, words, from, o, size, max = Infinity) {
  const plain = max < Infinity ? unsized(words) : words;
  if (plain !== words) return setLine(ctx, words, from, o, setLine(ctx, plain, from, o, size, max).size);
  ctx.font = fontString(o, size); ctx.letterSpacing = '0px';
  const space = words.length > 1 ? Math.min(ctx.measureText(' ').width, size * 0.3) : 0;
  let x = 0;
  const it = words.map((w, j) => {
    const b = wordBox(ctx, w, from + j, o, size, dotless);
    if (j) x += space;
    b.x = x; x += b.w;
    return b;
  });
  return x > max ? setLine(ctx, words, from, o, size * max / x) : { it, size, w: x };
}

// the big line, no wider than max by its ink, from l to r: slanted letters lean out over their width, some scripts a lot
export function setBig(ctx, words, from, o, size, max = Infinity) {
  const plain = max < Infinity ? unsized(words) : words;
  if (plain !== words) return setBig(ctx, words, from, o, setBig(ctx, plain, from, o, size, max).size);
  const L = setLine(ctx, words, from, o, size, max);
  L.l = 0; L.r = L.w;
  for (const b of L.it) {
    ctx.font = b.font; ctx.letterSpacing = b.ls;
    const m = ctx.measureText(b.text);
    L.l = Math.min(L.l, b.x - m.actualBoundingBoxLeft); L.r = Math.max(L.r, b.x + m.actualBoundingBoxRight);
  }
  const w = L.r - L.l;
  return w > max * 1.001 ? setBig(ctx, words, from, o, L.size * max / w) : L;
}

// every letter of a line: its cell (x, w) and its ink, from x0 to x1, up above and down below the baseline
export function letters(ctx, L) {
  return L.it.flatMap((b) => {
    ctx.font = b.font; ctx.letterSpacing = b.ls;
    return [...b.text].map((ch, n, all) => {
      const x = b.x + ctx.measureText(all.slice(0, n).join('')).width, m = ctx.measureText(ch);
      return { x, w: m.width, x0: x - m.actualBoundingBoxLeft, x1: x + m.actualBoundingBoxRight, up: m.actualBoundingBoxAscent, down: m.actualBoundingBoxDescent };
    });
  });
}
// how far the letters between x0 and x1 reach above (up) or below the baseline. By each letter's ink, not its cell: italic
// tails and tall strokes lean out over their neighbours.
export const reach = (ink, x0, x1, up, pad = 0) => ink.reduce((r, l) => (l.x0 < x1 + pad && l.x1 > x0 - pad ? Math.max(r, up ? l.up : l.down) : r), 0);
// how far a whole line reaches above / below its own baseline; above is never less than a capital
export function tall(ctx, L, up) {
  let r = 0;
  for (const b of L.it) { ctx.font = b.font; ctx.letterSpacing = b.ls; const m = ctx.measureText(up ? b.text + 'H' : b.text); r = Math.max(r, up ? m.actualBoundingBoxAscent : m.actualBoundingBoxDescent); }
  return r;
}

// a small line's place along the big one: `home`, or where the big letters leave clearly more room. need(x) = how far off the
// big baseline the small line has to be at x.
export function place(L, big, home, need) {
  const room = big.w - L.w;
  if (room <= 0) return { x: room / 2, n: need(room / 2) };
  let x = clamp(home, 0, room), n = need(x);
  for (let k = 0; k <= 12; k++) { const q = room * k / 12, m = need(q); if (m < n - big.size * 0.05) { x = q; n = m; } }
  return { x, n };
}

// Big text keeps its size from caption to caption: it is set smaller only when nothing else helps, because the eye sees every
// change. A word that would end up under KEEP of its size leaves the big place to another one, and the templates with a big
// line split the caption where that line fits (tooWide).
const KEEP = 0.7;
export const tooWide = (w, max) => Math.max(0, Math.log(w / max));
// The caption's big word: its highlighted one, `emphasis` (pickEmphasis in captions.js), else the last one. When that is far
// too long for the frame: the widest word that keeps its size, else the shortest. width(word, i) = how wide word i is at
// full size; a size the user gave a word doesn't count, or making it bigger could hand its place to another.
export function bigWord(cap, width, max) {
  const hi = cap.emphasis >= 0 && cap.emphasis < cap.words.length ? cap.emphasis : cap.words.length - 1;
  const w = cap.words.map((x, i) => width({ ...x, size: undefined }, i)), fits = (i) => w[i] * KEEP <= max;
  if (fits(hi)) return hi;
  return w.reduce((b, x, i) => (fits(i) === fits(b) ? (fits(i) ? x > w[b] : x < w[b]) : fits(i)) ? i : b, hi);
}

// where the origin of a block that spans x0…x1 and y0…y1 goes, for the caption's position and Align
export function blockAt(o, W, H, x0, x1, y0, y1) {
  const cx = (o.x ?? 0.5) * W, cy = o.y * H;
  return {
    X: o.align === 'left' ? cx - x0 : o.align === 'right' ? cx - x1 : cx - (x0 + x1) / 2,
    Y: o.valign === 'top' ? cy - y0 : o.valign === 'bottom' ? cy - y1 : cy - (y0 + y1) / 2,
  };
}

// the middle of a caption laid out by layoutCaption, whatever its Align (to grow or settle around)
export function middle({ boxes }) {
  const x0 = Math.min(...boxes.map((b) => b.x)), x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y0 = Math.min(...boxes.map((b) => b.y - b.lh / 2)), y1 = Math.max(...boxes.map((b) => b.y + b.lh / 2));
  return { mx: (x0 + x1) / 2, my: (y0 + y1) / 2 };
}
