// Clean Motion-Sentence: Clean Motion's look, but the whole caption rises and fades in together as it starts,
// then fades out at its end. (Clean Motion-Word, clean.js, brings the words in one by one.)
import { easeOutCubic, clamp, layoutCaption, drawWord, wordColor, shadowOpts, dropShadow } from './common.js';

export default {
  id: 'cleanline',
  name: 'Clean Motion-Sentence',
  stillAt: 'end',                                                // Studio tile: hold where the whole line is in
  fonts: [],
  // Same options as Clean Motion-Word, so switching between the two keeps every setting.
  defaults: {
    font: 'Helvetica Neue', weight: 700, italic: false, upper: false, underline: false,
    size: 0.0629, tracking: 0, lead: 1.2,
    x: 0.5, y: 0.70, maxWidth: 0.80,
    color: '#FFFFFF', colorOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(45, 0.18, 0.04),
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const k = easeOutCubic((t - (cap.start - 0.05)) / 0.3);     // the line in over 0.3 s, slightly before it is said
    if (k <= 0) return;
    ctx.save();
    const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.2);
    const out = clamp((cap.end - t) / 0.12);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    const rise = (1 - k) * size * 0.35;
    ctx.globalAlpha = k * out;
    cap.words.forEach((w, i) => {
      const b = L.boxes[i];
      drawWord(ctx, b, b.y + size * 0.04 + rise, size, {
        fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
        shadow: dropShadow(o, size),
      });
    });
    ctx.restore();
  },
};
