// Bubbles: white bold caption pops in; a green rounded box slides behind the word being spoken.
import { layoutWords, easeOutBack, easeOutCubic, clamp, lerp, roundRect, activeWord, fontString, wordColor, wordOpts, drawWord, shadowOpts, dropShadow, underShadow, wholeSize } from './common.js';

const BOX = { opacity: 0.35 / 0.55, blur: 0.25 / 0.16, dist: 0.05 / 0.04 };   // the box's shadow next to the words'

export default {
  id: 'bubbles',
  name: 'Bubbles',
  fonts: [],
  // Sizes are fractions so one look fits 9:16 and 16:9: size, strokeWidth = × the frame's short side;
  // x, maxWidth = × width; y = × height; boxPad = × size; lead = line height ÷ size; tracking = 1/1000 em.
  defaults: {
    font: 'Helvetica Neue', weight: 800, italic: false, upper: false, underline: false,
    size: 0.0629, tracking: 0, lead: 1.32,
    x: 0.5, y: 0.70, maxWidth: 0.84, boxPad: 0.22,
    color: '#FFFFFF', colorOn: true,
    box: '#3DBE7A', boxOn: true,
    boxText: '#FFFFFF', boxTextOn: true,
    stroke: '#000000', strokeOn: false, strokeWidth: 0.002,
    ...shadowOpts(55, 0.16, 0.04),
  },
  // Studio › Properties › Align: options align ('left' | 'center' | 'right') and valign ('top' | 'middle' | 'bottom').
  // Not in defaults, so captions made before Align keep their keys; missing = centred.
  features: ['align'],
  // the panel builds its style controls from this list (the Studio has its own Properties layout)
  controls: [
    { key: 'size', label: 'Size', type: 'range', min: 0.04, max: 0.12, step: 0.002 },
    { key: 'y', label: 'Position', type: 'range', min: 0.1, max: 0.92, step: 0.01 },
    { key: 'maxWidth', label: 'Width', type: 'range', min: 0.5, max: 0.95, step: 0.01 },
    { key: 'color', label: 'Text', type: 'color' },
    { key: 'box', label: 'Box', type: 'color' },
    { key: 'boxText', label: 'Box text', type: 'color' },
    { key: 'upper', label: 'Uppercase', type: 'check' },
  ],

  draw(ctx, cap, t, W, H, o) {
    [cap, o] = wholeSize(cap, o);
    const size = o.size * Math.min(W, H);                       // same look in 9:16 and 16:9
    const cx = (o.x ?? 0.5) * W, cy = o.y * H;
    ctx.save();
    ctx.letterSpacing = `${((o.tracking || 0) / 1000) * size}px`;
    const L = layoutWords(ctx, cap.words, {
      font: fontString(o, size), fontAt: (k, w) => fontString(wordOpts(o, w), size * k), spacingAt: (k, w) => `${((wordOpts(o, w).tracking || 0) / 1000) * size * k}px`, maxWidth: o.maxWidth * W, lineHeight: size * (o.lead || 1.32), cx, cy, align: o.align, valign: o.valign,
      transform: o.upper ? (s) => s.toUpperCase() : undefined,
    });
    const tin = t - cap.start;
    const pop = easeOutBack(tin / 0.22, 2.2);                   // caption scale-in with overshoot
    const fade = clamp(tin / 0.08) * clamp((cap.end - t) / 0.1);
    if (fade <= 0) { ctx.restore(); return; }

    ctx.globalAlpha = fade;
    const s = lerp(0.82, 1, pop);
    ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);

    // box: glides from the previous active word to the current one over 0.12 s
    const a = activeWord(cap, t);
    if (a >= 0 && o.boxOn !== false) {
      const cur = L.boxes[a];
      const prev = L.boxes[Math.max(0, a - 1)];
      const k = a === 0 || prev.line !== cur.line ? 1 : easeOutCubic((t - cap.words[a].start) / 0.12);
      const sz = size * lerp(prev.k || 1, cur.k || 1, k);          // per-word size: the box grows with a bigger word
      const padX = sz * (o.boxPad ?? 0.22), padY = sz * 0.10, h = sz * 1.12;
      const bx = lerp(prev.x, cur.x, k), bw = lerp(prev.w, cur.w, k);
      const grow = a === 0 ? easeOutBack((t - cap.words[0].start) / 0.18, 2) : 1;
      ctx.save();
      ctx.translate(bx + bw / 2, cur.y); ctx.scale(grow, grow); ctx.translate(-(bx + bw / 2), -cur.y);
      const x = bx - padX, y = cur.y - h / 2 - padY * 0.2, w = bw + padX * 2, tall = h + padY * 0.4, sh = dropShadow(o, size, BOX);
      // at scale 0 (the first word starts exactly on this frame) there is no box yet, and its shadow would divide by 0
      if (sh && grow > 0) underShadow(ctx, sh, [x, y, x + w, y + tall], (g, n) => { roundRect(g, x - n, y - n, w + n * 2, tall + n * 2, sz * 0.2 + n); g.fill(); });
      ctx.fillStyle = o.box;
      roundRect(ctx, x, y, w, tall, sz * 0.2);
      ctx.fill();
      ctx.restore();
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const strokeW = o.strokeOn ? (o.strokeWidth || 0) * Math.min(W, H) : 0;
    cap.words.forEach((w, i) => {
      const b = L.boxes[i];
      const on = i === a && o.boxOn !== false;
      const own = wordColor(w, o.color);                          // a word's own colour replaces Text
      const fill = on ? (o.boxTextOn !== false ? o.boxText : own) : own;
      const show = on ? (o.boxTextOn !== false || o.colorOn !== false) : o.colorOn !== false;
      const ws = size * (b.k || 1);
      drawWord(ctx, b, b.y + ws * 0.04, size, {                    // the spoken word sits on the box, which has the shadow
        fill, show, strokeW, stroke: o.stroke, underline: o.underline, shadow: on ? null : dropShadow(o, ws),
      });
    });
    ctx.restore();
  },
};
