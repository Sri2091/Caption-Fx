// Devin Jatho-Sentence: Devin Jatho's look (white capitals, coloured halo), but the whole caption pops in
// together and no word is singled out. (Devin Jatho-Word, devin.js, brings the words in one by one.)
import word, { drawDevin } from './devin.js';

export default {
  id: 'devinline',
  name: 'Devin Jatho-Sentence',
  stillAt: 'end',                                                // Studio tile: hold where the whole line is in
  fonts: [],
  defaults: { ...word.defaults },                                // same look as the word version
  labels: word.labels,
  features: ['align'],
  draw(ctx, cap, t, W, H, o) { drawDevin(ctx, cap, t, W, H, o, false); },
};
