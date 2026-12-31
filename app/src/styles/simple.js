// Simple-Word: plain bold white text with no animation at all. Each word just appears on the frame it is spoken and stays,
// and the caption goes at its end: no pop, rise or fade. (Simple-Sentence, simpleline.js, shows the whole caption at once.)
import { layoutCaption, drawWord, wordColor, shadowOpts, dropShadow } from './common.js';

const HALF_FRAME = 0.021;                                        // a word shows on the frame nearest its start, not the one after

// byWord: words one by one as they are spoken; else the whole caption as it starts
export function drawSimple(ctx, cap, t, W, H, o, byWord) {
  ctx.save();
  const { size, L } = layoutCaption(ctx, cap, W, H, o, 1.2);
  const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
  cap.words.forEach((w, i) => {
    if (t < (byWord ? w.start : cap.start) - HALF_FRAME) return;
    const b = L.boxes[i];
    drawWord(ctx, b, b.y + size * 0.04, size, {
      fill: wordColor(w, o.color), show: o.colorOn !== false, strokeW, stroke: o.stroke, underline: o.underline,
      shadow: dropShadow(o, size),
    });
  });
  ctx.restore();
}

export default {
  id: 'simple',
  name: 'Simple-Word',
  stillAt: 'end',                                                // Studio tile: words appear one by one, so hold on the last
  fonts: [],
  // Clean Motion's look, without its motion.
  defaults: {
    font: 'Helvetica Neue', weight: 700, italic: false, upper: false, underline: false,
    size: 0.0629, tracking: 0, lead: 1.2,
    x: 0.5, y: 0.70, maxWidth: 0.80,
    color: '#FFFFFF', colorOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(45, 0.18, 0.04),
  },
  features: ['align'],
  draw(ctx, cap, t, W, H, o) { drawSimple(ctx, cap, t, W, H, o, true); },
};
