// Highlighter: small soft letters on a white card, and a pink marker box that moves to
// the word being said. Captions follow each other without a fade, so the card doesn't blink between them.
import { easeOutCubic, clamp, lerp, roundRect, layoutCaption, drawWord, activeWord, wordColor, shadowOpts, dropShadow, underShadow } from './common.js';

const GAP = 0.34;                                                  // between words: room for the marker's ends
const MARK = { pad: 0.2, high: 1.26, round: 0.2 };                 // the marker, × the font size
const CARD = { padY: 0.25, round: 0.44 };                          // the card: padY × the side padding, round × the font size

export default {
  id: 'highlighter',
  name: 'Highlighter',
  fonts: [],
  defaults: {
    font: 'Fredoka', weight: 600, italic: false, upper: false, underline: false,
    size: 0.0638, tracking: 0, lead: 1.34,
    x: 0.5, y: 0.62, maxWidth: 0.78, boxPad: 0.62,
    color: '#14141A', colorOn: true,
    box: '#F6B0CA', boxOn: true,                                   // the marker
    boxText: '#14141A', boxTextOn: true,                           // the word on it
    card: '#FFFFFF', cardOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(16, 0.5, 0.08, { shadowOn: true }),                                  // the card's; without the card, the marker's and the words' own
  },
  labels: { box: 'Highlight', boxText: 'Spoken word' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    if (t < cap.start || t >= cap.end) return;
    ctx.save();
    const { size, L, cx, cy } = layoutCaption(ctx, cap, W, H, o, 1.34, GAP);
    const s = lerp(0.94, 1, easeOutCubic((t - cap.start) / 0.12));
    ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);

    const carded = o.cardOn !== false, sh = dropShadow(o, size);
    if (carded) {                                                  // one card around the whole caption
      const padX = size * (o.boxPad ?? 0.62), padY = padX * CARD.padY;
      const x = Math.min(...L.boxes.map((b) => b.x)) - padX, y = Math.min(...L.boxes.map((b) => b.y - b.lh / 2)) - padY;
      const w = Math.max(...L.boxes.map((b) => b.x + b.w)) + padX - x, h = Math.max(...L.boxes.map((b) => b.y + b.lh / 2)) + padY - y;
      block(ctx, x, y, w, h, size * CARD.round, o.card, sh);
    }

    const a = activeWord(cap, t), marked = a >= 0 && o.boxOn !== false;
    if (marked) {                                                  // slides along the line; a new line or the first word: there at once
      const cur = L.boxes[a], prev = L.boxes[Math.max(0, a - 1)], tw = t - cap.words[a].start;
      const k = a === 0 || prev.line !== cur.line ? 1 : easeOutCubic((tw + 0.02) / 0.1);
      const sz = size * lerp(prev.k || 1, cur.k || 1, k), pad = sz * MARK.pad, h = sz * MARK.high;
      ctx.save();
      if (a === 0) ctx.globalAlpha = clamp((tw + 0.06) / 0.08);
      block(ctx, lerp(prev.x, cur.x, k) - pad, cur.y - h / 2, lerp(prev.w, cur.w, k) + pad * 2, h, sz * MARK.round, o.box, carded ? null : sh);
      ctx.restore();
    }

    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    cap.words.forEach((w, i) => {
      const b = L.boxes[i], on = i === a && marked, own = wordColor(w, o.color);   // a word's own colour replaces Text
      const ws = size * (b.k || 1);
      drawWord(ctx, b, b.y + ws * 0.03, size, {
        fill: on && o.boxTextOn !== false ? o.boxText : own, show: o.colorOn !== false || (on && o.boxTextOn !== false),
        strokeW, stroke: o.stroke, underline: o.underline, shadow: carded || on ? null : dropShadow(o, ws),
      });
    });
    ctx.restore();
  },
};

function block(ctx, x, y, w, h, r, colour, sh) {
  if (sh) underShadow(ctx, sh, [x, y, x + w, y + h], (g, n) => { roundRect(g, x - n, y - n, w + n * 2, h + n * 2, r + n); g.fill(); });
  ctx.fillStyle = colour;
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
}
