// Iman Gadzhi Blur-Word: lowercase white words that come into focus as they are spoken (blur, fade, a small rise and
// settle), then the whole caption blurs away at its end.
import { easeOutCubic, clamp, lerp, layoutCaption, drawWord, setBlur, wordColor, shadowOpts, dropShadow } from './common.js';

// Blur the word drawn next at y, px in frame pixels, and keep the canvas to the part its letters, shadow and blur can
// reach: a filter otherwise works through the whole frame for every word. Call inside save()/restore().
export function blurWord(ctx, px, b, y, size, strokeW, sh) {
  setBlur(ctx, px);
  if (!(px > 0)) return;
  ctx.font = b.font; ctx.letterSpacing = b.ls;
  const far = sh ? sh.blur * 1.5 + sh.grow + Math.hypot(sh.dx, sh.dy) : 0;   // how far the shadow reaches
  const m = ctx.measureText(b.text), pad = px * 3 + far + size * 0.05 + strokeW;   // a blur reaches 3 × its size
  const x0 = b.x - Math.max(0, m.actualBoundingBoxLeft) - pad, x1 = b.x + Math.max(b.w, m.actualBoundingBoxRight) + pad;
  const y0 = y - m.actualBoundingBoxAscent - pad, y1 = y + Math.max(m.actualBoundingBoxDescent, size * (b.k || 1) * 0.48) + pad;   // 0.48: the underline
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
}

export default {
  id: 'imanblur',
  name: 'Iman Gadzhi Blur-Word',
  stillAt: 'end',                                                // Studio tile: words appear one by one, so hold on the last
  fonts: [],
  defaults: {
    font: 'Montserrat', weight: 500, italic: false, upper: false, lower: true, underline: false,
    size: 0.0638, tracking: -20, lead: 1.22,
    x: 0.5, y: 0.70, maxWidth: 0.8,
    color: '#FFFFFF', colorOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(40, 0.18, 0.03),
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    ctx.save();
    const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.22);
    const out = clamp((cap.end - t) / 0.16);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0, shadow = dropShadow(o, size);
    cap.words.forEach((w, i) => {
      const p = clamp((t - (w.start - 0.08)) / 0.42);              // starts just before the word is said
      if (p <= 0 || out <= 0) return;
      const k = easeOutCubic(p), b = L.boxes[i], mx = b.x + b.w / 2, s = lerp(1.06, 1, k);
      ctx.save();
      ctx.globalAlpha = clamp(p / 0.35) * out;
      ctx.translate(mx, b.y + (1 - k) * size * 0.22); ctx.scale(s, s); ctx.translate(-mx, -b.y);
      blurWord(ctx, size * Math.max(0.26 * (1 - k), 0.1 * (1 - out)), b, b.y + size * 0.04, size, strokeW, shadow);
      drawWord(ctx, b, b.y + size * 0.04, size, {
        fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
        shadow,
      });
      ctx.restore();
    });
    ctx.restore();
  },
};
