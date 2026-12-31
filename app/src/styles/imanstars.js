// Iman Gadzhi Stars: Iman Gadzhi Blur-Sentence's text, drawn by that template itself, with a few thin outline stars
// around it: how many and where changes from caption to caption (stars.js). They come into focus just after the line and blur away with it.
import line from './imanblurline.js';
import { easeOutCubic, clamp, layoutCaption, dropShadow } from './common.js';
import { STAR_SETS, starsAround, drawStars } from './stars.js';

export default {
  id: 'imanstars',
  name: 'Iman Gadzhi Stars',
  stillAt: 'end',
  turns: STAR_SETS, mixed: true,                                 // which arrangement (captions.js, turnOf)
  fonts: [],
  defaults: { ...line.defaults, star: '#FFFFFF', starOn: true },
  features: line.features,

  draw(ctx, cap, t, W, H, o) {
    line.draw(ctx, cap, t, W, H, o);
    const out = clamp((cap.end - t) / 0.16);
    if (o.starOn === false || !cap.words.length || out <= 0) return;
    ctx.save();
    const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.22);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    ctx.globalAlpha = out;
    drawStars(ctx, starsAround(cap, L.boxes, size, W), size, t - (cap.start + 0.1), o, (g) => {
      const p = clamp(g / 0.5), k = easeOutCubic(p);
      return { k, alpha: clamp(p / 0.4), blur: size * Math.max(0.3 * (1 - k), 0.1 * (1 - out)) };
    }, { strokeW, shadow: dropShadow(o, size) });
    ctx.restore();
  },
};
