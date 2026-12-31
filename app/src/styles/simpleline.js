// Simple-Sentence: Simple-Word's look, but the whole caption appears at once as it starts and goes at its end.
// No animation. (Simple-Word, simple.js, shows the words one by one.)
import word, { drawSimple } from './simple.js';

export default {
  id: 'simpleline',
  name: 'Simple-Sentence',
  stillAt: 'end',
  fonts: [],
  defaults: { ...word.defaults },                                // same look as the word version
  features: ['align'],
  draw(ctx, cap, t, W, H, o) { drawSimple(ctx, cap, t, W, H, o, false); },
};
