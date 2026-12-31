// Ali Abdaal-No Box: Ali Abdaal's animation without the white card. Words not yet spoken are grey; each one turns
// white as it is said. (Black text needs the card: on footage it would be lost.)
import paper, { drawPaper } from './paper.js';
import { shadowOpts } from './common.js';

const { box, boxOn, boxPad, ...text } = paper.defaults;            // no card, so no card settings in Properties

export default {
  id: 'paperplain',
  name: 'Ali Abdaal-No Box',
  fonts: [],
  defaults: { ...text, color: '#FFFFFF', boxText: '#A3A3A3', ...shadowOpts(55, 0.2, 0.035) },
  labels: { color: 'Spoken', boxText: 'Upcoming' },
  features: ['align'],
  draw(ctx, cap, t, W, H, o) { drawPaper(ctx, cap, t, W, H, o, false); },
};
