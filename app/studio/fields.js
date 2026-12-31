// The numbers in Properties. They are the px of a small frame, its short side 540 (as in
// other caption apps: 24 is a small caption, 34 the usual one; on a 1080p timeline 1 is 2 px), whatever the timeline's own size: the same
// number looks the same on a 1080p and a 4K timeline. Saved are parts of the frame, so the templates draw them at the
// timeline's full size (test/scale.test.mjs), and nothing that was saved before changes its look.
const BASE = 540;
export const baseFrame = (w, h) => ({ w: w * BASE / Math.min(w, h), h: h * BASE / Math.min(w, h) });

// frame: () => { w, h } from baseFrame. Each field: shown value ↔ option
export function makeFields(frame) {
  const W = () => frame().w, H = () => frame().h, px = (o) => o.size * BASE;
  return {
    tracking: { key: 'tracking', get: (o) => o.tracking || 0, set: (v) => ({ tracking: v }), min: -200, max: 800, step: 5 },
    leading: { key: 'lead', get: (o) => o.lead * px(o), set: (v, o) => ({ lead: v / px(o) }), min: (o) => px(o) * 0.5, max: (o) => px(o) * 3, step: 0.5 },
    size: { key: 'size', get: px, set: (v) => ({ size: v / BASE }), min: 4, max: 300, step: 0.5 },               // the big-word templates start at up to 95
    x: { key: 'x', get: (o) => (o.x ?? 0.5) * W(), set: (v) => ({ x: v / W() }), min: 0, max: W, step: 0.5 },
    y: { key: 'y', get: (o) => o.y * H(), set: (v) => ({ y: v / H() }), min: 0, max: H, step: 0.5 },
    maxWidth: { key: 'maxWidth', get: (o) => o.maxWidth * W(), set: (v) => ({ maxWidth: v / W() }), min: 25, max: W, step: 1 },
    boxPad: { key: 'boxPad', get: (o) => (o.boxPad ?? 0.22) * px(o), set: (v, o) => ({ boxPad: v / px(o) }), min: 0, max: (o) => px(o) * 2, step: 0.5 },
    strokeWidth: { key: 'strokeWidth', get: (o) => o.strokeWidth * BASE, set: (v) => ({ strokeWidth: v / BASE }), min: 0, max: 20, step: 0.25 },
    shadowOpacity: { key: 'shadowOpacity', get: (o) => o.shadowOpacity, set: (v) => ({ shadowOpacity: v }), min: 0, max: 100, step: 1 },
    shadowAngle: { key: 'shadowAngle', get: (o) => o.shadowAngle, set: (v) => ({ shadowAngle: v }), min: 0, max: 360, step: 1 },
    shadowDist: { key: 'shadowDist', get: (o) => o.shadowDist * px(o), set: (v, o) => ({ shadowDist: v / px(o) }), min: 0, max: 100, step: 0.25 },
    shadowSize: { key: 'shadowSize', get: (o) => o.shadowSize * px(o), set: (v, o) => ({ shadowSize: v / px(o) }), min: 0, max: 50, step: 0.25 },
    shadowBlur: { key: 'shadowBlur', get: (o) => o.shadowBlur * px(o), set: (v, o) => ({ shadowBlur: v / px(o) }), min: 0, max: 125, step: 0.5 },
  };
}
