// Glow: the whole caption fades up in white; the word being spoken lights up in the highlight colour with a soft
// neon glow, which eases back to white when the next word starts.
import { easeOutCubic, clamp, lerp, mixHex, layoutCaption, drawWord, activeWord, wordColor, shadowOpts, dropShadow, shadowChanged } from './common.js';

const SHADOW = shadowOpts(50, 0.16, 0.04);

export default {
  id: 'glow',
  name: 'Glow',
  fonts: [],
  defaults: {
    font: 'Helvetica Neue', weight: 800, italic: false, upper: false, underline: false,
    size: 0.0629, tracking: 0, lead: 1.22,
    x: 0.5, y: 0.70, maxWidth: 0.82,
    color: '#FFFFFF', colorOn: true,
    box: '#3DF5FF', boxOn: true,                                   // Highlight: the glowing word's colour
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...SHADOW,
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const tin = t - cap.start;
    const fade = clamp(tin / 0.12) * clamp((cap.end - t) / 0.12);
    if (fade <= 0) return;
    ctx.save();
    const { size, L, cx, cy } = layoutCaption(ctx, cap, W, H, o, 1.22);
    const s = lerp(0.94, 1, easeOutCubic(tin / 0.2));             // gentle zoom-in with the fade
    ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);
    ctx.globalAlpha = fade;
    const a = activeWord(cap, t);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    cap.words.forEach((w, i) => {
      const b = L.boxes[i], y = b.y + size * 0.04;
      // glow amount: up over 0.08 s from the word's start, back down over 0.25 s after the next word starts
      let g = 0;
      if (o.boxOn !== false && i <= a) {
        g = easeOutCubic((t - (w.start - 0.02)) / 0.08);
        const next = cap.words[i + 1];
        if (i < a && next) g *= 1 - easeOutCubic((t - (next.start - 0.02)) / 0.25);
      }
      const base = { show: o.colorOn !== false || g > 0, strokeW, stroke: o.stroke, underline: o.underline };
      if (g > 0.01) {                                              // two soft glow passes under the word
        ctx.save(); ctx.globalAlpha = fade * g;
        drawWord(ctx, b, y, size, { ...base, strokeW: 0, underline: false, fill: o.box, shadow: [o.box, size * 0.9, 0] });
        drawWord(ctx, b, y, size, { ...base, strokeW: 0, underline: false, fill: o.box, shadow: [o.box, size * 0.35, 0] });
        ctx.restore();
      }
      drawWord(ctx, b, y, size, {
        ...base, fill: o.colorOn !== false ? mixHex(wordColor(w, o.color), mixHex(o.box, '#FFFFFF', 0.35), g) : o.box,
        shadow: g > 0.5 && !shadowChanged(o, SHADOW) ? null : dropShadow(o, size),
      });
    });
    ctx.restore();
  },
};
