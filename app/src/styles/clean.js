// Clean Motion-Word: plain bold white text; each word rises and fades in as it is spoken, the caption fades out at its end.
import { easeOutCubic, clamp, layoutCaption, drawWord, wordColor, shadowOpts, dropShadow } from './common.js';

export default {
  id: 'clean',
  name: 'Clean Motion-Word',
  stillAt: 'end',                                                // Studio tile: words appear one by one, so hold on the last
  fonts: [],
  // Same option units as Bubbles: size, strokeWidth × the frame's short side; x, maxWidth × width; y × height.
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
    ctx.save();
    const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.2);
    const out = clamp((cap.end - t) / 0.12);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    cap.words.forEach((w, i) => {
      const k = easeOutCubic((t - (w.start - 0.05)) / 0.22);    // word in over 0.22 s, slightly before it is said
      if (k <= 0) return;
      ctx.globalAlpha = k * out;
      const b = L.boxes[i];
      drawWord(ctx, b, b.y + size * 0.04 + (1 - k) * size * 0.35, size, {
        fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
        shadow: dropShadow(o, size),
      });
    });
    ctx.restore();
  },
};
