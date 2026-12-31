// The bounce of a big highlighted word (Headline, Playful, Big Word Gradient, Big Word Overlap): it shoots up past its size,
// dips a little under it and is still after BOUNCE seconds. Only for loud templates: the calm ones ease in, and
// Bubbles, Punch, Hormozi and Devin Jatho have their own overshoot. In its own file, so that changing it
// re-renders the captions of these templates only.
const BOUNCE = 0.35, FROM = 0.65;
// g: seconds since the word came in → its scale: FROM, 1.1 after 0.12 s, 0.98 after 0.26 s, then 1
export const bounce = (g) => { const x = Math.max(0, g / BOUNCE); return x >= 1 ? 1 : 1 - (1 - FROM) * Math.exp(-3.5 * x) * Math.cos(2.5 * Math.PI * x); };
