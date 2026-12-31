// Devin Jatho-Word: heavy white capitals with a soft coloured halo, no outline. Words fade in as they are spoken, the
// spoken one pops a little bigger and glows brighter.
// drawDevin also draws Devin Jatho-Sentence (devinline.js), where the whole caption pops in together.
import { easeOutBack, easeOutCubic, clamp, lerp, mixHex, layoutCaption, drawWord, softShadow, wordColor, shadowOpts, dropShadow } from './common.js';
import { middle } from './lines.js';

export default {
  id: 'devin',
  name: 'Devin Jatho-Word',
  stillAt: 'end',                                                // Studio tile: words appear one by one, so hold on the last
  fonts: [],
  defaults: {
    font: 'Montserrat', weight: 900, italic: false, upper: true, underline: false,
    size: 0.0782, tracking: -10, lead: 1.16,
    x: 0.5, y: 0.70, maxWidth: 0.84,
    color: '#FFFFFF', colorOn: true,
    box: '#FF2A2A', boxOn: true,                                   // the halo
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(75, 0.45, 0.08, { shadowAngle: 135 }),   // off: the look has a halo instead
  },
  labels: { box: 'Glow' },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) { drawDevin(ctx, cap, t, W, H, o, true); },
};

export function drawDevin(ctx, cap, t, W, H, o, byWord) {
  const tin = t - cap.start, out = clamp((cap.end - t) / 0.12);
  if (out <= 0) return;
  ctx.save();
  const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.16, byWord ? 0.42 : 0.32);   // word by word: a wide gap, room for the pop
  const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
  const inAll = easeOutCubic((tin + 0.04) / 0.16);
  if (!byWord) {                                                 // the whole caption pops in around its own middle
    const { mx, my } = middle(L), s = lerp(0.86, 1, easeOutBack((tin + 0.04) / 0.28, 2));
    ctx.translate(mx, my); ctx.scale(s, s); ctx.translate(-mx, -my);
  }
  const state = cap.words.map((w, i) => {
    if (!byWord) return { alpha: inAll * out, hot: 0.5, pop: 1 };
    const next = cap.words[i + 1], on = easeOutCubic((t - (w.start - 0.04)) / 0.16);
    const off = next ? easeOutCubic((t - (next.start - 0.04)) / 0.25) : 0;
    return { alpha: on * out, hot: on * (1 - off), pop: 1 + 0.12 * easeOutBack((t - (w.start - 0.04)) / 0.18, 2.5) * (1 - off) };
  });
  const each = (i, fn) => {                                      // draw word i at its pop size
    const b = L.boxes[i], mx = b.x + b.w / 2, s = state[i].pop;
    ctx.save(); ctx.translate(mx, b.y); ctx.scale(s, s); ctx.translate(-mx, -b.y); fn(b, b.y + size * 0.03); ctx.restore();
  };
  const base = { show: true, underline: false };
  // every halo first, then the letters, so a glow never tints the word beside it
  if (o.boxOn !== false) cap.words.forEach((w, i) => {
    const { alpha, hot } = state[i]; if (alpha <= 0) return;
    each(i, (b, y) => {
      ctx.globalAlpha = alpha * lerp(0.6, 1, hot);
      drawWord(ctx, b, y, size, { ...base, fill: o.box, shadow: softShadow(ctx, o.box, size * lerp(0.6, 0.95, hot)) });
      ctx.globalAlpha = alpha * lerp(0.45, 0.9, hot);
      drawWord(ctx, b, y, size, { ...base, fill: o.box, shadow: softShadow(ctx, o.box, size * 0.28) });
    });
  });
  cap.words.forEach((w, i) => {
    const { alpha } = state[i]; if (alpha <= 0) return;
    each(i, (b, y) => {
      ctx.globalAlpha = alpha;
      const c = wordColor(w, o.color), h = size * (b.k || 1) * 0.36, fill = ctx.createLinearGradient(0, b.y - h, 0, b.y + h);
      fill.addColorStop(0.35, c); fill.addColorStop(1, mixHex(c, '#000000', 0.16));   // light sheen: the foot of the letters a touch darker
      drawWord(ctx, b, y, size, { fill, show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline, shadow: dropShadow(o, size) });
    });
  });
  ctx.restore();
}
