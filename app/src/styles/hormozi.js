// Hormozi: tall uppercase Anton. The caption pops up from below; the word being spoken turns the highlight colour.
import { easeOutBack, clamp, lerp, layoutCaption, drawWord, activeWord, wordColor, shadowOpts, dropShadow } from './common.js';

export default {
  id: 'hormozi',
  name: 'Hormozi',
  fonts: [],
  defaults: {
    font: 'Anton', weight: 400, italic: false, upper: true, underline: false,   // Anton has one weight, already heavy
    size: 0.085, tracking: 5, lead: 1.22,
    x: 0.5, y: 0.70, maxWidth: 0.82,
    color: '#FFFFFF', colorOn: true,
    box: '#FFD300', boxOn: true,                                   // Highlight: the spoken word's colour
    stroke: '#000000', strokeOn: true, strokeWidth: 0.005,
    ...shadowOpts(60, 0.14, 0.05),
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const tin = t - cap.start;
    const fade = clamp(tin / 0.07) * clamp((cap.end - t) / 0.06);
    if (fade <= 0) return;
    ctx.save();
    const { size, L, cx, cy } = layoutCaption(ctx, cap, W, H, o, 1.22, 0.24);
    const e = easeOutBack(tin / 0.2, 2), s = lerp(0.8, 1, e);
    ctx.translate(cx, cy + (1 - e) * size * 0.9); ctx.scale(s, s); ctx.translate(-cx, -cy);   // up from below, past its place, back
    ctx.globalAlpha = fade;
    const a = activeWord(cap, t);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    cap.words.forEach((w, i) => {
      const b = L.boxes[i], on = i === a && o.boxOn !== false;
      drawWord(ctx, b, b.y + size * 0.03, size, {
        fill: on ? o.box : wordColor(w, o.color), show: on || o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
        shadow: dropShadow(o, size),
      });
    });
    ctx.restore();
  },
};
