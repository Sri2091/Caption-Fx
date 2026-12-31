// Paper (id 'paper'): the caption sits on a white rounded card. Words not yet spoken are light grey; each one turns black as it
// is said. It fades in, without a bounce. Clean, lower-third, no outline.
import { easeOutCubic, clamp, mixHex, roundRect, layoutCaption, drawWord, wordColor, shadowOpts, dropShadow, underShadow } from './common.js';

export default {
  id: 'paper',
  name: 'Ali Abdaal',
  fonts: [],
  defaults: {
    font: 'Century Gothic', weight: 700, italic: false, upper: false, underline: false,
    size: 0.0629, tracking: -10, lead: 1.2,
    x: 0.5, y: 0.74, maxWidth: 0.78, boxPad: 0.55,
    color: '#111111', colorOn: true,                               // spoken words
    box: '#FFFFFF', boxOn: true,                                   // the card
    boxText: '#BDBDBD', boxTextOn: true,                           // words not yet spoken
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(22, 0.5, 0.08, { shadowOn: true }),                                  // the card's; the words' own without the card
  },
  // Studio › Properties › Colour labels for this template
  labels: { color: 'Spoken', box: 'Card', boxText: 'Upcoming' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) { drawPaper(ctx, cap, t, W, H, o, true); },
};

// card: false = Ali Abdaal-No Box (paperplain.js): the text alone, with its own shadow in place of the card's
export function drawPaper(ctx, cap, t, W, H, o, card) {
  const tin = t - cap.start;
  const fade = clamp(tin / 0.1) * clamp((cap.end - t) / 0.1);
  if (fade <= 0) return;
  ctx.save();
  const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.2);
  ctx.globalAlpha = fade;

  const carded = card && o.boxOn !== false, strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
  if (carded) {                                       // one card around the whole caption
    const x0 = Math.min(...L.boxes.map((b) => b.x)), x1 = Math.max(...L.boxes.map((b) => b.x + b.w));
    const y0 = Math.min(...L.boxes.map((b) => b.y - b.lh / 2)), y1 = Math.max(...L.boxes.map((b) => b.y + b.lh / 2));
    const padX = size * (o.boxPad ?? 0.55), padY = size * 0.28;
    const x = x0 - padX, y = y0 - padY, w = x1 - x0 + padX * 2, h = y1 - y0 + padY * 2, sh = dropShadow(o, size);
    if (sh) underShadow(ctx, sh, [x, y, x + w, y + h], (g, n) => { roundRect(g, x - n, y - n, w + n * 2, h + n * 2, size * 0.32 + n); g.fill(); });
    ctx.fillStyle = o.box;
    roundRect(ctx, x, y, w, h, size * 0.32);
    ctx.fill();
  }

  cap.words.forEach((w, i) => {
    const b = L.boxes[i];
    const k = easeOutCubic((t - (w.start - 0.03)) / 0.1);        // grey → black over 0.1 s as the word is said
    const spoken = o.colorOn !== false, upcoming = o.boxTextOn !== false;
    if (!(k > 0 ? spoken || upcoming : upcoming)) return;
    const own = wordColor(w, o.color);                          // a word's own colour replaces Spoken
    const from = upcoming ? o.boxText : own, to = spoken ? own : o.boxText;
    ctx.save();
    if (!upcoming) ctx.globalAlpha = fade * k;                   // upcoming hidden: words appear as they are said
    if (!spoken) ctx.globalAlpha = fade * (1 - k);
    drawWord(ctx, b, b.y + size * 0.02, size, { fill: mixHex(from, to, k), strokeW, stroke: o.stroke, underline: o.underline, shadow: carded ? null : dropShadow(o, size) });
    ctx.restore();
  });
  ctx.restore();
}
