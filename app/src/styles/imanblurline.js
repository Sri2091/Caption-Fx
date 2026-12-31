// Iman Gadzhi Blur-Sentence: Iman Gadzhi Blur's look, but the whole caption comes into focus together as it starts,
// then blurs away at its end. (Iman Gadzhi Blur-Word, imanblur.js, brings the words in one by one.)
import word, { blurWord } from './imanblur.js';
import { easeOutCubic, clamp, lerp, layoutCaption, drawWord, wordColor, dropShadow } from './common.js';
import { middle } from './lines.js';

export default {
  id: 'imanblurline',
  name: 'Iman Gadzhi Blur-Sentence',
  stillAt: 'end',                                                // Studio tile: hold where the whole line is sharp
  fonts: [],
  defaults: { ...word.defaults },                                // same look as the word version
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const p = clamp((t - (cap.start - 0.04)) / 0.5), out = clamp((cap.end - t) / 0.16);
    if (p <= 0 || out <= 0) return;
    ctx.save();
    const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.22);
    const k = easeOutCubic(p), s = lerp(1.05, 1, k), { mx, my } = middle(L);   // settles around the text's own middle
    ctx.globalAlpha = clamp(p / 0.4) * out;
    ctx.translate(mx, my + (1 - k) * size * 0.22); ctx.scale(s, s); ctx.translate(-mx, -my);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0, shadow = dropShadow(o, size);
    cap.words.forEach((w, i) => {
      const b = L.boxes[i];
      ctx.save();
      blurWord(ctx, size * Math.max(0.3 * (1 - k), 0.1 * (1 - out)), b, b.y + size * 0.04, size, strokeW, shadow);
      drawWord(ctx, b, b.y + size * 0.04, size, {
        fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
        shadow,
      });
      ctx.restore();
    });
    ctx.restore();
  },
};
