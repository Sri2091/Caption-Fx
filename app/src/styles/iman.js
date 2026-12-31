// Iman Gadzhi: lowercase, white only. The word being spoken thickens from light to bold and thins out again after it;
// no colour change. The weight steps through the font's real weights over a few frames, so it reads as one smooth move.
import { easeOutCubic, clamp, lerp, layoutCaption, drawWord, wordColor, wordOpts, fontString, shadowOpts, dropShadow } from './common.js';

const step = (w) => Math.round(w / 100) * 100;

export default {
  id: 'iman',
  name: 'Iman Gadzhi',
  fonts: [],
  defaults: {
    font: 'Montserrat', weight: 300, italic: false, upper: false, lower: true, underline: false,   // weight: the words at rest
    size: 0.0638, tracking: -10, lead: 1.25,
    x: 0.5, y: 0.70, maxWidth: 0.8,
    color: '#FFFFFF', colorOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(65, 0.16, 0.025),
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const fade = clamp((t - cap.start) / 0.12) * clamp((cap.end - t) / 0.12);
    if (fade <= 0) return;
    ctx.save();
    const bold = (w) => Math.min(900, Math.max(700, w + 300));
    const mid = (w) => step((w + bold(w)) / 2);
    // laid out at the weight halfway between, so the words keep their places while one of them grows
    const words = cap.words.map((w) => (w.weight != null ? { ...w, weight: mid(+w.weight) } : w));
    const { size, L } = layoutCaption(ctx, { ...cap, words }, W, H, { ...o, weight: mid(+o.weight) }, 1.25, 0.3);
    ctx.globalAlpha = fade;
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    cap.words.forEach((w, i) => {
      const next = cap.words[i + 1];
      let g = easeOutCubic((t - (w.start - 0.04)) / 0.16);
      if (next) g *= 1 - easeOutCubic((t - (next.start - 0.04)) / 0.2);
      const wo = wordOpts(o, w), rest = +wo.weight, b = { ...L.boxes[i] }, k = b.k || 1;
      b.font = fontString({ ...wo, weight: step(lerp(rest, bold(rest), g)) }, size * k);
      ctx.save();
      ctx.font = b.font; if (b.ls !== undefined) ctx.letterSpacing = b.ls;
      const width = ctx.measureText(b.text).width;
      ctx.restore();
      b.x += (b.w - width) / 2; b.w = width;                       // grows from its middle
      drawWord(ctx, b, b.y + size * 0.04, size, {
        fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
        shadow: dropShadow(o, size),
      });
    });
    ctx.restore();
  },
};
