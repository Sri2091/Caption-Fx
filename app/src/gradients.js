// Text gradients a template can be filled with (Studio: Properties › Gradient). Shared by the styles and the Studio.
// g1, g2: the letters' colours; g3: the bright band across them, which stays still; glow: the light around them. stops: where each
// colour sits along the word, 0 = left end, 1 = right end. Add one: add a line here.
const ACROSS = [[0, 'g1'], [0.16, 'g1'], [0.29, 'g2'], [0.39, 'g3'], [0.48, 'g2'], [0.74, 'g2'], [1, 'g1']];
const TWICE = [[0, 'g1'], [0.1, 'g1'], [0.2, 'g3'], [0.31, 'g1'], [0.62, 'g2'], [0.84, 'g1'], [0.95, 'g3'], [1, 'g1']];
export const GRADIENTS = [
  { id: 'violet', name: 'Violet', g1: '#9500FF', g2: '#7800FF', g3: '#FF00FC', glow: '#3A12FF', stops: TWICE },
  { id: 'shine', name: 'Shine', g1: '#FF660E', g2: '#FFA80D', g3: '#FFF20F', glow: '#D92A00', stops: ACROSS },
  { id: 'green', name: 'Green', g1: '#00D60A', g2: '#00EA00', g3: '#3CFF46', glow: '#00A814', stops: TWICE },
  { id: 'ocean', name: 'Ocean', g1: '#0A4DFF', g2: '#00A3FF', g3: '#8CFFF4', glow: '#0038FF', stops: ACROSS },
  { id: 'rose', name: 'Rose', g1: '#FF1456', g2: '#FF5C9A', g3: '#FFE3D1', glow: '#E0003C', stops: ACROSS },
  { id: 'lime', name: 'Lime', g1: '#00B35A', g2: '#3DE64B', g3: '#F4FF4D', glow: '#008F3C', stops: ACROSS },
];
export const GRAD_KEYS = ['g1', 'g2', 'g3', 'glow'];
export const gradOpts = (id) => { const g = GRADIENTS.find((x) => x.id === id) || GRADIENTS[0]; return { grad: g.id, g1: g.g1, g2: g.g2, g3: g.g3, glow: g.glow }; };
const stopsOf = (o) => (GRADIENTS.find((x) => x.id === o.grad) || GRADIENTS[0]).stops;
export const gradCss = (o) => `linear-gradient(50deg, ${stopsOf(o).map(([p, k]) => `${o[k]} ${p * 100}%`).join(', ')})`;

const SLANT = 50 * Math.PI / 180;                                  // the band leans down to the right
// Canvas fill for letters from x to x + w whose middle is at height y
export const gradFill = (ctx, o, x, w, y) => slanted(ctx, stopsOf(o).map(([p, k]) => [p, o[k]]), x, w, y);
// White glints on the edges of the same letters: clear except in two narrow bands (stroke the text with it)
const GLINTS = [[0, 0], [0.11, 0], [0.18, 0.95], [0.25, 0], [0.85, 0], [0.92, 0.6], [0.98, 0], [1, 0]].map(([p, a]) => [p, `rgba(255,255,255,${a})`]);
export const glintFill = (ctx, x, w, y) => slanted(ctx, GLINTS, x, w, y);
function slanted(ctx, stops, x, w, y) {
  const nx = Math.sin(SLANT), ny = -Math.cos(SLANT), len = Math.max(1, w) * nx;
  const g = ctx.createLinearGradient(x, y, x + nx * len, y + ny * len);
  for (const [p, c] of stops) g.addColorStop(p, c);
  return g;
}
