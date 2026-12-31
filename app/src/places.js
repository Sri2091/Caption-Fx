// Where a template puts a caption's words, read from the template's own drawing: its draw() runs on a context that notes
// every word instead of painting it, so it works for every template and none has to describe its layout.
// Used by the Studio for typing on the video (cursor, selection, clicks), and to tell which words a template with two
// fonts sets in the small one. Runs in the browser and in Node (tests).

import { lettersPlace, measureLetters } from './styles/letters.js';

// a word's text that still knows which word it is after the template changed its letters (capitals, other shapes)
class Word extends String {
  constructor(text, i) { super(text); this.i = i; }
  toUpperCase() { return new Word(super.toUpperCase(), this.i); }
  toLowerCase() { return new Word(super.toLowerCase(), this.i); }
  replace(...a) { return new Word(super.replace(...a), this.i); }
}

// the caption as it looks once every word is in and nothing moves any more, and the moment to draw it at
export function settled(cap) {
  const t = (cap.words.length ? cap.words.at(-1).start : cap.start) + 2;
  return [{ ...cap, end: t + 5 }, t];
}

const MAIN = '#010203', SMALL = '#040506';                         // stand in for the template's main colour and the small line's, to see which words get which
// For each word: its text as drawn, font, letter spacing (ls), place (x, baseline y) and width w, the box a cursor fills
// (top, h), the matrix m they are drawn through, and main: drawn as a main word, not a small one. In frame pixels.
// Small caps and the like (styles/letters.js) are measured as they are drawn.
export function wordPlaces(g, style, cap, W, H, o) {
  const out = [], measure = g.measureText.bind(g), [still, t] = settled(cap);
  const note = (text, x, y, fill) => {
    if (!(text instanceof Word)) return;
    const { a, b, c, d, e, f } = g.getTransform(), size = parseFloat(/([\d.]+)px/.exec(g.font)[1]), at = lettersPlace(g.font);
    const p = out[text.i] ??= { text: String(text), font: g.font, ls: g.letterSpacing, x, y, w: measureLetters(g, measure, String(text)).width, main: false,
      top: y + size * ((g.textBaseline === 'alphabetic' ? 0 : 0.28) + at.shift - 0.78 * at.k), h: size * at.k, m: [a, b, c, d, e, f] };
    if (fill && g.fillStyle === MAIN) p.main = true;
  };
  g.measureText = (s) => measure(String(s));
  g.fillText = (s, x, y) => note(s, x, y, true);
  g.strokeText = (s, x, y) => note(s, x, y);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  try {
    style.draw(g, { ...still, words: cap.words.map((w, i) => ({ ...w, text: new Word(w.text, i), color: undefined })) }, t, W, H,
      { ...o, color: MAIN, mark2: SMALL, glow: MAIN, colorOn: true, color2On: true, boxTextOn: true, glowOn: true, shadowOn: false });   // a hidden word has a place too
  } finally {
    g.restore();
    delete g.measureText; delete g.fillText; delete g.strokeText;
  }
  return out;
}

// the steps a cursor makes through a word: whole letters, also where one is several characters (Hindi, emoji)
const steps = (text) => [...new Intl.Segmenter().segment(text)].map((s) => s.index).concat(text.length);
// how far into the word character n is, from its left end
export function letterX(g, p, n) {
  g.save(); g.font = p.font; g.letterSpacing = p.ls;
  const x = measureLetters(g, (s) => g.measureText(s), p.text.slice(0, n)).width;
  g.restore();
  return x;
}
export const toFrame = ({ m: [a, b, c, d, e, f] }, x, y) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
// the word and the character in it nearest to a point of the frame. A line counts before the place along it. Lines can
// overlap (Big Word, Signature), so a word is where its small letters are, not its whole box; where
// that still leaves two, the smaller one.
export function nearest(g, places, pt) {
  let best = null, near = Infinity;
  places.forEach((p, k) => {
    const [a, b, c, d, e, f] = p.m, det = a * d - b * c, X = pt.x - e, Y = pt.y - f, x = (d * X - c * Y) / det, y = (a * Y - b * X) / det;
    const off = Math.max(p.x - x, 0, x - p.x - p.w) + 4 * Math.max(p.top + p.h * 0.28 - y, 0, y - p.top - p.h * 0.78), far = (off + p.h / 1000) * Math.hypot(a, b);
    if (far < near) { near = far; best = { k, x: x - p.x }; }
  });
  if (!best) return null;
  const p = places[best.k], n = steps(p.text).reduce((q, s) => (Math.abs(letterX(g, p, s) - best.x) < Math.abs(letterX(g, p, q) - best.x) ? s : q), 0);
  return { k: best.k, n };
}

// the words of a text being typed: [start, end] in it, the same words setCaptionText makes of it
export const spans = (text) => [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]);
// position `at` in the text → its word, the character in it, and the spaces typed after it
export function spot(text, at) {
  const all = spans(text), k = Math.max(0, all.findLastIndex(([a]) => a <= at)), [a, b] = all[k] || [0, 0];
  return { k, n: Math.max(0, Math.min(at, b) - a), gap: all.length ? Math.max(0, at - b) : 0 };
}
