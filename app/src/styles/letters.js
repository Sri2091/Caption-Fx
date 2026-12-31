// Faux bold, small caps, superscript, subscript and all lowercase, for every template (Studio: Properties › Text). Drawn here, not by the
// canvas: few fonts have these letters, and the browser and the renderer make up different ones.
// The template knows nothing of it. fontString() adds a made-up last family to the font ("cfx-letters-…"), which goes along
// wherever the font goes, and while such a caption is drawn, measuring and painting text looks for it.
export const LETTERS = { bold: false, smallcaps: false, script: '', lower: false };       // in every template's defaults; script: '' | 'super' | 'sub'
export const lettersMark = (o) => {
  const m = (o.bold ? 'b' : '') + (o.smallcaps ? 'c' : '') + (o.script === 'super' ? 'u' : o.script === 'sub' ? 'd' : '');
  return m && `, "cfx-letters-${m}"`;
};
export const hasLetters = (cap, o) => !!(o.bold || o.smallcaps || o.script || cap.words.some((w) => w.bold || w.script));

const FAUX = 0.018;                                                 // faux bold: how far the letters grow on every side, × the font size
const CAPS = 0.76;                                                  // small caps, next to the capitals
const SCRIPT = 0.583, SHIFT = 0.333;                                // superscript and subscript: size, and how far off the line (Adobe's)
const SIZE = /([\d.]+)px/;

function marks(font) {
  const m = /cfx-letters-([bcud]+)/.exec(font); if (!m) return null;
  const size = parseFloat(SIZE.exec(font)[1]), has = (c) => m[1].includes(c), script = has('u') || has('d');
  return { font, size, caps: has('c'), k: script ? SCRIPT : 1, shift: has('u') ? -SHIFT : has('d') ? SHIFT : 0, grow: has('b') ? FAUX * size * (script ? SCRIPT : 1) : 0 };
}
// how a word at this font sits on its line: its size and how far down, both × the font size (places.js)
export const lettersPlace = (font) => { const p = marks(font); return p ? { k: p.k, shift: p.shift } : { k: 1, shift: 0 }; };

// the text in stretches of one size; an accent stays with its letter
function stretches(text, caps) {
  if (!caps) return [[text, 1]];
  const out = [];
  for (const ch of text) {
    const up = ch.toUpperCase(), small = up !== ch, last = out.at(-1);
    if (last && (/\p{M}/u.test(ch) || (last[1] < 1) === small)) last[0] += up; else out.push([up, small ? CAPS : 1]);
  }
  return out;
}
// each stretch's font and place from the word's, and the word's measures. measure: the canvas's own measureText
function lay(ctx, measure, p, text) {
  // small letters stand on the same line as the others: with another baseline than the letters' own, it is an H's foot
  const foot = (font) => { if (ctx.textBaseline === 'alphabetic') return 0; ctx.font = font; return measure('H').actualBoundingBoxDescent; };
  const runs = [], M = { width: 0, actualBoundingBoxLeft: -Infinity, actualBoundingBoxRight: -Infinity, actualBoundingBoxAscent: -Infinity, actualBoundingBoxDescent: -Infinity };
  const base = p.k < 1 || p.caps ? foot(p.font) : 0;
  for (const [s, q] of stretches(text, p.caps)) {
    const k = q * p.k, font = k < 1 ? p.font.replace(SIZE, `${p.size * k}px`) : p.font, dx = M.width, dy = p.shift * p.size + (k < 1 ? base - foot(font) : 0);
    ctx.font = font;
    const m = measure(s);
    runs.push({ s, font, dx, dy });
    M.actualBoundingBoxLeft = Math.max(M.actualBoundingBoxLeft, m.actualBoundingBoxLeft - dx + p.grow);
    M.actualBoundingBoxRight = Math.max(M.actualBoundingBoxRight, dx + m.actualBoundingBoxRight + p.grow);
    M.actualBoundingBoxAscent = Math.max(M.actualBoundingBoxAscent, m.actualBoundingBoxAscent - dy + p.grow);
    M.actualBoundingBoxDescent = Math.max(M.actualBoundingBoxDescent, m.actualBoundingBoxDescent + dy + p.grow);
    M.width += m.width;
  }
  ctx.font = p.font;
  return { runs, M: runs.length ? M : measure(text) };
}
export function measureLetters(ctx, measure, text) {
  const p = marks(ctx.font);
  return p ? lay(ctx, measure, p, text).M : measure(text);
}

// from here on this canvas draws text with these letters where its font asks for them
export function giveLetters(ctx) {
  const measure = ctx.measureText.bind(ctx), fill = ctx.fillText.bind(ctx), stroke = ctx.strokeText.bind(ctx);
  const each = (p, runs, x, y, paint) => { for (const r of runs) { ctx.font = r.font; paint(r.s, x + r.dx, y + r.dy); } ctx.font = p.font; };
  const outline = (p, runs, x, y, more) => { const w = ctx.lineWidth; ctx.lineWidth = w + more; each(p, runs, x, y, stroke); ctx.lineWidth = w; };
  const bold = (g, p) => { g.strokeStyle = g.fillStyle; g.lineJoin = 'round'; g.lineWidth = p.grow * 2; };
  ctx.measureText = (text) => measureLetters(ctx, measure, String(text));
  ctx.strokeText = (text, x, y) => {
    const p = typeof text === 'string' && marks(ctx.font); if (!p) return stroke(text, x, y);   // not a string: a word being looked up (places.js)
    outline(p, lay(ctx, measure, p, text).runs, x, y, p.grow * 2);
  };
  ctx.fillText = (text, x, y) => {
    const p = typeof text === 'string' && marks(ctx.font); if (!p) return fill(text, x, y);
    const { runs, M } = lay(ctx, measure, p, text);
    if (!p.grow) return each(p, runs, x, y, fill);
    const m = ctx.getTransform(), k = Math.abs(m.a) || 1, seeThrough = ctx.globalAlpha < 1 || ctx.shadowBlur > 0 || (ctx.filter && ctx.filter !== 'none');
    if (!seeThrough || m.b || m.c || m.a < 0 || m.d < 0) {
      ctx.save(); bold(ctx, p); each(p, runs, x, y, fill); each(p, runs, x, y, stroke); ctx.restore();
      return;
    }
    // faded, blurred or glowing: letters and their thicker edge are put together first, or the edge would show through twice
    const pad = 2 / k, X = (Math.floor(m.a * (x - M.actualBoundingBoxLeft - pad) + m.e) - m.e) / m.a, Y = (Math.floor(m.d * (y - M.actualBoundingBoxAscent - pad) + m.f) - m.f) / m.d;
    const w = Math.ceil((x + M.actualBoundingBoxRight + pad - X) * m.a), h = Math.ceil((y + M.actualBoundingBoxDescent + pad - Y) * m.d);
    if (!(w > 0 && h > 0)) return;
    const g = spareCanvas(ctx, 2, w, h);
    g.save();
    g.setTransform(m.a, 0, 0, m.d, -X * m.a, -Y * m.d);
    g.textBaseline = ctx.textBaseline; g.textAlign = ctx.textAlign; g.font = p.font; g.letterSpacing = '0px'; g.fillStyle = ctx.fillStyle;
    // the server canvas doesn't say its letter spacing: it is what makes the same letters wider here than there
    g.letterSpacing = `${(ctx.measureText('HHHH').width - g.measureText('HHHH').width) / 4}px`;
    g.fillText(text, x, y);
    g.restore();
    ctx.drawImage(g.canvas, 0, 0, w, h, X, Y, w / m.a, h / m.d);
  };
}
// a template's draw(), with these letters for the captions that have them
export const withLetters = (draw) => function (ctx, cap, t, W, H, o) {
  if (o.lower) cap = { ...cap, words: cap.words.map((w) => ({ ...w, text: w.text.toLowerCase() })) };
  if (!hasLetters(cap, o)) return draw.call(this, ctx, cap, t, W, H, o);
  const names = ['measureText', 'fillText', 'strokeText'], was = names.map((n) => Object.getOwnPropertyDescriptor(ctx, n));
  giveLetters(ctx);
  try { return draw.call(this, ctx, cap, t, W, H, o); } finally { names.forEach((n, i) => { if (was[i]) Object.defineProperty(ctx, n, was[i]); else delete ctx[n]; }); }
};

// canvases to put something together on before it goes on the frame
const spare = [];
export function spareCanvas(ctx, n, w, h) {
  w = Math.ceil(w / 64) * 64; h = Math.ceil(h / 64) * 64;          // about the word's size: a canvas left big after one big shape slows every word after it
  let g = spare[n];
  if (!g) {
    const c = typeof document === 'undefined' ? new ctx.canvas.constructor(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    g = spare[n] = c.getContext('2d');
    giveLetters(g);
  } else if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
  return g;
}
