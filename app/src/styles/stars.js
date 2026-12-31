// Hand-drawn stars and sparkles, for Starry and Iman Gadzhi Stars. A star is drawn again a few times a second, each time a
// little different (one of four drawings), as in a hand-drawn film.
import { setBlur, underShadow } from './common.js';

// the same row of numbers, -1 to 1, for the same drawing: on every PC, in the Studio and in the clip
export function noise(seed) { let s = (seed * 7919 + 13) % 2147483647; return () => { s = (s * 16807) % 2147483647; return s / 1073741823.5 - 1; }; }
const at = (k, r, n = 5) => { const a = (k / n - 0.5) * Math.PI; return [Math.cos(a) * r, Math.sin(a) * r]; };   // k: half points round, from the top
// kind: star (an outline), dot (small, filled) or spark (small, filled, four points). grow: that much bigger all round, for an
// edge or a shadow; line: an outline's thickness ÷ R
export function shape(g, kind, R, grow, rnd, line = 0.17) {
  g.lineJoin = g.lineCap = 'round';
  const shaky = (k, r, n) => { const [x, y] = at(k, r, n); return [x + rnd() * R * 0.055, y + rnd() * R * 0.055]; };
  g.beginPath();
  if (kind === 'spark') {
    const p = [0, 1, 2, 3].map((k) => shaky(k * 2, k % 2 ? R * 0.78 : R, 4)), c = R * 0.12;
    g.moveTo(...p[0]);
    for (let k = 0; k < 4; k++) { const [ex, ey] = p[(k + 1) % 4], [mx, my] = at(k * 2 + 1, c, 4); g.quadraticCurveTo(mx, my, ex, ey); }
    g.closePath(); g.lineWidth = R * 0.14 + grow * 2; g.stroke(); g.fill();
    return;
  }
  const p = Array.from({ length: 10 }, (_, k) => shaky(k, k % 2 ? R * 0.5 : R, 5));
  p.forEach((q, k) => (k ? g.lineTo(...q) : g.moveTo(...q)));
  g.closePath();
  g.lineWidth = (kind === 'dot' ? R * 0.35 : R * line) + grow * 2;
  g.stroke();
  if (kind === 'dot') g.fill();
}

// ---------- a few thin outline stars around a caption (Iman Gadzhi Stars) ----------
// They come into focus like the words, one after the other. A group: its place, then its stars, each [out, away, radius, turn]:
// how far out past the end of the line and away from the text (up over it, down under it), in font sizes; the turn in degrees.
// Places: tl, tr, bl, br: the text's corners. over, under: along the first or last line, a part of its width from the left.
const ONE = [[0, 0, 0.2, 10]], BIG = [[0.04, 0.02, 0.3, -10]], PAIR = [[0, 0, 0.24, -10], [0.36, 0.2, 0.135, 12]];
const TRIO = [[0.05, 0.02, 0.28, -8], [0.44, 0.26, 0.15, 14], [-0.12, 0.44, 0.115, -14]], TINY = [[0, 0, 0.15, -8], [0.28, 0.12, 0.1, 12]];
const SETS = [
  [['tr', TRIO], ['bl', ONE]],                                      // also the Studio's tile
  [['tr', PAIR]],
  [['tl', ONE], ['br', PAIR]],
  [['bl', TRIO], ['tr', PAIR]],
  [['tr', BIG]],
  [['tl', PAIR], ['under', TINY, 0.72]],
  [['tl', TRIO], ['br', TINY]],
  [['over', TINY, 0.3], ['tr', PAIR], ['bl', ONE]],
];
export const STAR_SETS = SETS.length;
const OFF = { x: 0.34, y: 0.42, line: 0.84 }, WAIT = 0.09;          // from the text's end and the line's middle to a group; seconds from one star to the next
const POSES = 5, TILT = [0, 3, -2, 2], LINE = 0.15;
// cap.turn says which set. boxes: layoutCaption's → the stars, in frame pixels: { x, y, R, turn }
export function starsAround(cap, boxes, size, W) {
  const last = Math.max(...boxes.map((b) => b.line)), out = [];
  for (const [place, stars, part] of SETS[(cap.turn || 0) % SETS.length]) {
    const top = place[0] === 't' || place === 'over', line = boxes.filter((b) => b.line === (top ? 0 : last)), up = top ? -1 : 1;
    const x0 = line[0].x, x1 = line.at(-1).x + line.at(-1).w, y = line[0].y, dir = place.endsWith('l') ? -1 : 1, corner = part == null;
    let gx = corner ? (dir < 0 ? x0 - OFF.x * size : x1 + OFF.x * size) : x0 + (x1 - x0) * part, gy = y + up * (corner ? OFF.y : OFF.line) * size;
    // no room beside the line: back over (or under) its end
    const reach = Math.max(...stars.map(([dx, , r]) => dx + r * 1.15)) * size, past = dir < 0 ? reach - gx : gx + reach - W;
    if (past > 0) { gx -= dir * past; gy = y + up * OFF.line * size; }
    for (const [dx, dy, r, turn] of stars) out.push({ x: gx + dir * dx * size, y: gy + up * dy * size, R: r * size, turn: turn * dir });
  }
  return out;
}
// g: seconds since they began to come in. focus(g) → { k: 0…1 how far in focus, alpha, blur in px }
export function drawStars(ctx, stars, size, g, o, focus, { strokeW, shadow }) {
  stars.forEach(({ x, y, R, turn }, n) => {
    const age = g - n * WAIT, f = focus(age); if (!(f.alpha > 0)) return;
    const pose = (Math.floor(age * POSES + n) % 4 + 4) % 4;
    const paint = (q, grow) => { q.save(); q.translate(x, y); q.rotate((turn + TILT[pose]) * Math.PI / 180); shape(q, 'star', R, grow, noise(n * 7 + pose + 1), LINE); q.restore(); };
    ctx.save();
    ctx.globalAlpha *= f.alpha;
    const z = 1.06 - 0.06 * f.k; ctx.translate(x, y + (1 - f.k) * size * 0.22); ctx.scale(z, z); ctx.translate(-x, -y);
    setBlur(ctx, f.blur);
    const far = R * 1.2 + strokeW;
    if (f.blur > 0) { const p = far + f.blur * 3 + (shadow ? shadow.blur * 1.5 + shadow.grow + Math.hypot(shadow.dx, shadow.dy) : 0) + size * 0.05; ctx.beginPath(); ctx.rect(x - p, y - p, p * 2, p * 2); ctx.clip(); }
    if (strokeW) { ctx.fillStyle = ctx.strokeStyle = o.stroke; paint(ctx, strokeW); }
    ctx.fillStyle = ctx.strokeStyle = o.star; paint(ctx, 0);
    if (shadow) underShadow(ctx, shadow, [x - far, y - far, x + far, y + far], (q, more) => paint(q, strokeW + more));
    ctx.restore();
  });
}
