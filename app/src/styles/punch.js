// Punch: big uppercase words with a thick black outline and a hard drop shadow. The caption snaps in; the word being
// spoken turns the highlight colour and pops up a little bigger.
import { easeOutBack, clamp, lerp, layoutCaption, drawWord, activeWord, wordColor, shadowOpts, dropShadow } from './common.js';

export default {
  id: 'punch',
  name: 'Punch',
  fonts: [],
  defaults: {
    font: 'Helvetica Neue', weight: 900, italic: false, upper: true, underline: false,
    size: 0.0765, tracking: -10, lead: 1.08,
    x: 0.5, y: 0.68, maxWidth: 0.82,
    color: '#FFFFFF', colorOn: true,
    box: '#FFE11A', boxOn: true,                                   // Highlight: the spoken word's colour
    stroke: '#000000', strokeOn: true, strokeWidth: 0.0075,
    ...shadowOpts(85, 0, 0.07, { shadowOn: true }),                                    // hard, straight down
  },
  features: ['align'],

  draw(ctx, cap, t, W, H, o) {
    const tin = t - cap.start;
    const fade = clamp(tin / 0.05) * clamp((cap.end - t) / 0.06);
    if (fade <= 0) return;
    ctx.save();
    const { size, L, cx, cy } = layoutCaption(ctx, cap, W, H, o, 1.08, 0.42);   // wide word gap: room for the pop
    const s = lerp(0.7, 1, easeOutBack(tin / 0.16, 2.6));          // snappy entry with overshoot
    ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);
    ctx.globalAlpha = fade;
    const a = activeWord(cap, t);
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    const shadow = dropShadow(o, size);
    const order = cap.words.map((_, i) => i).filter((i) => i !== a); // active word last, so its pop sits on top
    if (a >= 0) order.push(a);
    for (const i of order) {
      const b = L.boxes[i], y = b.y + size * 0.03;
      const on = i === a && o.boxOn !== false;
      const pop = on ? lerp(1, 1.1, easeOutBack((t - cap.words[i].start) / 0.14, 3)) : 1;
      const mx = b.x + b.w / 2;
      ctx.save();
      ctx.translate(mx, b.y); ctx.scale(pop, pop); ctx.translate(-mx, -b.y);
      drawWord(ctx, b, y, size, {
        fill: on ? o.box : wordColor(cap.words[i], o.color), show: on || o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline, shadow,
      });
      ctx.restore();
    }
    ctx.restore();
  },
};
