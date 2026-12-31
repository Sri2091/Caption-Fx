// Shared helpers for styles. Canvas 2D API only, so the same code draws in the panel and in the renderer.
import { STANDINS } from '../bundled.js';
import { lettersMark, spareCanvas } from './letters.js';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);
export const easeOutBack = (x, s = 1.7) => { x = clamp(x) - 1; return 1 + (s + 1) * x * x * x + s * x * x; };
export const lerp = (a, b, k) => a + (b - a) * k;

// Lay words out in centred lines no wider than maxWidth. Returns each word's box at scale 1.
// align / valign: where (cx, cy) sits on the text block. Left: lines start at cx; right: they end at cx;
// top: the first line starts at cy; bottom: the last line ends at cy. Default: centred on both.
// Per-word size: a word's `size` (multiplier, set in the Studio's on-screen editor) draws it at fontAt(size);
// a line with a bigger word gets taller. Each box carries its own k (multiplier), font and lh (its line's height).
export function layoutWords(ctx, words, { font, fontAt, spacingAt, maxWidth, lineHeight, gap, cx, cy, align = 'center', valign = 'middle', transform = (s) => s }) {
  ctx.font = font;
  // letter spacing is set for every word, never read back: the server canvas's getter isn't reliable
  const lsBase = spacingAt ? spacingAt(1, null) : undefined;
  if (lsBase !== undefined) ctx.letterSpacing = lsBase;
  const space = gap ?? ctx.measureText(' ').width;
  const items = words.map((w) => {
    // a word's own character settings (Studio: select words on the video, then Properties): size, font, weight,
    // italic, tracking, faux bold, super- / subscript. fontAt / spacingAt give its font string and letter spacing; without them, the caption's.
    const own = fontAt && hasOwnChars(w), k = own ? wordScale(w) : 1, f = own ? fontAt(k, w) : font;
    const ls = own && spacingAt ? spacingAt(k, w) : lsBase;
    ctx.font = f; if (ls !== undefined) ctx.letterSpacing = ls;
    const width = ctx.measureText(text0(transform, w)).width;
    if (lsBase !== undefined) ctx.letterSpacing = lsBase;
    return { text: text0(transform, w), k, font: f, ls, w: width };
  });
  ctx.font = font;
  const lines = [[]];
  let width = 0;
  items.forEach((it, i) => {
    const add = (lines.at(-1).length ? space : 0) + it.w;
    if (lines.at(-1).length && width + add > maxWidth) { lines.push([]); width = 0; }
    width += (lines.at(-1).length ? space : 0) + it.w;
    lines.at(-1).push(i);
  });
  const lhs = lines.map((line) => lineHeight * Math.max(1, ...line.map((i) => items[i].k)));
  const height = lhs.reduce((a, b) => a + b, 0);
  const top = valign === 'top' ? cy : valign === 'bottom' ? cy - height : cy - height / 2;
  const boxes = new Array(items.length);
  let y = top;
  lines.forEach((line, li) => {
    const lw = line.reduce((n, i, k) => n + items[i].w + (k ? space : 0), 0);
    let x = align === 'left' ? cx : align === 'right' ? cx - lw : cx - lw / 2;
    for (const i of line) {
      boxes[i] = { text: items[i].text, x, y: y + lhs[li] / 2, w: items[i].w, line: li, k: items[i].k, font: items[i].font, ls: items[i].ls, lh: lhs[li] };
      x += items[i].w + space;
    }
    y += lhs[li];
  });
  return { boxes, lines: lines.length, height };
}

const text0 = (transform, w) => transform(w.text);
// per-word character settings a word can carry (Studio: select words on the video, then change them in Properties)
export const CHAR_KEYS = ['size', 'font', 'weight', 'italic', 'tracking', 'color', 'bold', 'script'];
export const hasOwnChars = (w) => !!w && (w.size != null || w.font != null || w.weight != null || w.italic != null || w.tracking != null || w.bold != null || w.script != null);
// the caption's text options with one word's own font / weight / italic / tracking laid over them
export const wordOpts = (o, w) => (w && hasOwnChars(w) ? { ...o, font: w.font ?? o.font, weight: w.weight ?? o.weight, italic: w.italic ?? o.italic, tracking: w.tracking ?? o.tracking, bold: w.bold ?? o.bold, script: w.script ?? o.script } : o);
// a word's own size multiplier, kept to what Font size can ask for: from its smallest over the largest template's size to
// its largest over the smallest one's (studio/fields.js: 4 to 300)
export const MOST = 75;
export const wordScale = (w) => Math.min(MOST, Math.max(1 / MOST, +(w && w.size) || 1));
// a caption whose words were all made larger is one with a larger Font size: [caption, options] with it moved there,
// so the gaps, boxes and shadows grow along
export function wholeSize(cap, o) {
  const k = Math.min(...cap.words.map(wordScale));
  return k > 1 ? [{ ...cap, words: cap.words.map((w) => ({ ...w, size: wordScale(w) / k })) }, { ...o, size: o.size * k }] : [cap, o];
}
// a word's own colour if it has one (Studio on-screen editor), else the template's text colour
export const wordColor = (w, fallback) => (w && /^#[0-9a-f]{6}$/i.test(w.color || '') ? w.color : fallback);

// CSS font string from style options: family, weight, italic (Studio Properties › Text)
export function fontString(o, size) {
  const fam = String(o.font || 'Helvetica Neue').replace(/"/g, '');
  const standin = STANDINS[fam] ? `"${STANDINS[fam]}", ` : '';        // drawn only where fam isn't installed
  return `${o.italic ? 'italic ' : ''}${o.weight || 800} ${size}px "${fam}", ${standin}"Segoe UI", Arial, sans-serif${lettersMark(o)}`;
}

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// index of the word being spoken at time t (the last one already started), -1 before the first
export function activeWord(cap, t) {
  let k = -1;
  cap.words.forEach((w, i) => { if (t >= w.start - 0.02) k = i; });
  return k;
}

// mix two #rrggbb colours: k = 0 → a, 1 → b
export function mixHex(a, b, k) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16) || 0);
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(lerp(v, B[i], clamp(k))).toString(16).padStart(2, '0')).join('');
}

// Lay out a caption from the shared Properties options (font, size, tracking, lead, x, y, maxWidth, align, upper).
// Leaves ctx.letterSpacing set; call inside ctx.save()/restore().
export function layoutCaption(ctx, cap, W, H, o, lead = 1.2, gapEm) {
  [cap, o] = wholeSize(cap, o);
  const size = o.size * Math.min(W, H);
  const cx = (o.x ?? 0.5) * W, cy = o.y * H;
  ctx.letterSpacing = `${((o.tracking || 0) / 1000) * size}px`;
  const L = layoutWords(ctx, cap.words, {
    font: fontString(o, size), fontAt: (k, w) => fontString(wordOpts(o, w), size * k), spacingAt: (k, w) => `${((wordOpts(o, w).tracking || 0) / 1000) * size * k}px`, maxWidth: o.maxWidth * W, lineHeight: size * (o.lead || lead), cx, cy, align: o.align, valign: o.valign,
    gap: gapEm != null ? gapEm * size : undefined,
    transform: o.upper ? (s) => s.toUpperCase() : o.lower ? (s) => s.toLowerCase() : undefined,
  });
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  return { size, cx, cy, L };
}

// Blur what is drawn next, px in frame pixels (0 = sharp). The canvas filter ignores the canvas scale, so the Studio's
// small preview would look blurrier than the render; scaling it here keeps the two the same. Call inside save()/restore().
export function setBlur(ctx, px) {
  const r = px * canvasScale(ctx);
  ctx.filter = r > 0.1 ? `blur(${r.toFixed(2)}px)` : 'none';
}
const canvasScale = (ctx) => Math.abs(ctx.getTransform().a) || 1;
// A drawWord shadow in frame pixels. Canvas shadows ignore the canvas scale too: same reason as setBlur.
export const softShadow = (ctx, colour, blur, dy = 0) => { const k = canvasScale(ctx); return [colour, blur * k, dy * k]; };

// ---------- the drop shadow (Studio: Properties › Shadow) ----------
// A template's shadow, as options in its defaults: Opacity in %, Angle in degrees clockwise from straight up (180 = straight
// down), and Distance, Size (how far it reaches past the letters) and Blur, all × the font size.
// Off, but ready to be turned on, unless it is part of the template's look: that one passes { shadowOn: true }.
export const shadowOpts = (opacity, blur, dist, more) => ({
  shadow: '#000000', shadowOn: false, shadowOpacity: opacity, shadowAngle: 180, shadowDist: dist, shadowSize: 0, shadowBlur: blur, ...more,
});
// set by the user, so no longer the template's own. A glowing word has no shadow of its own, but does get one the user made.
export const shadowChanged = (o, own) => Object.keys(own).some((k) => o[k] !== own[k]);
// the shadow at a font size in frame pixels, for drawWord or underShadow; null = none. by: × the options, for a shape whose
// shadow differs from the words' (Bubbles' box).
export function dropShadow(o, size, by = {}) {
  const alpha = clamp((o.shadowOpacity || 0) / 100 * (by.opacity ?? 1));
  if (o.shadowOn === false || !alpha) return null;
  const d = (o.shadowDist || 0) * size * (by.dist ?? 1), a = (o.shadowAngle ?? 180) * Math.PI / 180;
  return { colour: o.shadow, alpha, blur: (o.shadowBlur || 0) * size * (by.blur ?? 1), grow: (o.shadowSize || 0) * size, dx: Math.sin(a) * d, dy: -Math.cos(a) * d };
}
// Lay the shadow of a shape under everything drawn so far, so it never darkens the letters beside it (sh.over: on top of
// it, for words that lie over others and throw their shadow on them). paint(g, grow) draws
// the shape in the colour already set, grow pixels bigger all round; x0…y1: its bounds without that. The shape is put
// together on a canvas of its own first: an outline and its fill then throw one shadow, not two on top of each other.
export function underShadow(ctx, sh, [x0, y0, x1, y1], paint) {
  const m = ctx.getTransform(), k = canvasScale(ctx), pad = sh.grow + sh.blur * 1.5 + 2 / k;   // a blur reaches 3 × its sigma, which is half of it
  // start on a whole canvas pixel: a shadow without blur keeps its sharp edges
  const X = (Math.floor(m.a * (x0 - pad + sh.dx) + m.e) - m.e) / m.a - sh.dx, Y = (Math.floor(m.d * (y0 - pad + sh.dy) + m.f) - m.f) / m.d - sh.dy;
  const w = Math.ceil((x1 + pad - X) * k), h = Math.ceil((y1 + pad - Y) * k);
  if (!(w > 0 && h > 0)) return;
  let g = spareCanvas(ctx, 0, w, h);
  g.save();
  g.setTransform(k, 0, 0, k, -X * k, -Y * k);
  g.fillStyle = g.strokeStyle = sh.colour; g.lineJoin = 'round';
  paint(g, sh.grow);
  g.restore();
  const sigma = sh.blur / 2 * k;
  if (sigma > 0.1) {
    const soft = spareCanvas(ctx, 1, w, h);
    soft.filter = `blur(${sigma.toFixed(2)}px)`;
    soft.drawImage(g.canvas, 0, 0, w, h, 0, 0, w, h);
    soft.filter = 'none';
    g = soft;
  }
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha *= sh.alpha;
  if (!sh.over) ctx.globalCompositeOperation = 'destination-over';
  ctx.drawImage(g.canvas, 0, 0, w, h, X + sh.dx, Y + sh.dy, w / k, h / k);
  ctx.restore();
}
// one word's shadow alone; drawWord does this for a word that gets a dropShadow()
export function wordShadow(ctx, b, y, sh, { show = true, strokeW = 0 }) {
  if (!sh || (!show && !(strokeW > 0))) return;
  ctx.save();
  if (b.font) ctx.font = b.font;
  if (b.ls !== undefined) ctx.letterSpacing = b.ls;
  const text = String(b.text), m = ctx.measureText(text), s = Math.max(0, strokeW);
  underShadow(ctx, sh, [b.x - Math.max(0, m.actualBoundingBoxLeft) - s, y - m.actualBoundingBoxAscent - s,
    b.x + Math.max(b.w, m.actualBoundingBoxRight) + s, y + m.actualBoundingBoxDescent + s], (g, grow) => {
    g.font = ctx.font; g.letterSpacing = ctx.letterSpacing; g.textBaseline = ctx.textBaseline; g.textAlign = ctx.textAlign;
    if (b.ls !== undefined) g.letterSpacing = b.ls;               // the server canvas doesn't read it back reliably
    if (s + grow > 0) { g.lineWidth = (s + grow) * 2; g.strokeText(text, b.x, y); }
    if (show) g.fillText(text, b.x, y);
  });
  ctx.restore();
}

// One word: optional outline (under the fill), fill, underline.
// shadow: a dropShadow(), a glow [colour, blur, offsetY] (softShadow), or null.
export function drawWord(ctx, b, y, size, { fill, show = true, strokeW = 0, stroke = '#000', shadow = null, underline = false }) {
  ctx.save();
  if (b.font) ctx.font = b.font;                                   // a word's own size / font (Studio)
  if (b.ls !== undefined) ctx.letterSpacing = b.ls;
  size *= b.k || 1;
  if (shadow && !Array.isArray(shadow)) { wordShadow(ctx, b, y, shadow, { show, strokeW }); shadow = null; }
  if (shadow) { ctx.shadowColor = shadow[0]; ctx.shadowBlur = shadow[1]; ctx.shadowOffsetY = shadow[2] || 0; }
  if (strokeW > 0) {
    ctx.lineJoin = 'round'; ctx.lineWidth = strokeW * 2; ctx.strokeStyle = stroke;
    ctx.strokeText(b.text, b.x, y);
    ctx.shadowColor = 'transparent';
  }
  if (show) {
    ctx.fillStyle = fill; ctx.fillText(b.text, b.x, y);
    if (underline) { ctx.shadowColor = 'transparent'; ctx.fillRect(b.x, y + size * 0.42, b.w, Math.max(1, size * 0.06)); }
  }
  ctx.restore();
}
