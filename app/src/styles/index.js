// Styles the panel offers, in Template-tab order. Add a style: write src/styles/<id>.js and list it here.
import bubbles from './bubbles.js';
import paper from './paper.js';
import paperplain from './paperplain.js';
import papercut from './papercut.js';
import highlighter from './highlighter.js';
import clean from './clean.js';
import cleanline from './cleanline.js';
import simple from './simple.js';
import simpleline from './simpleline.js';
import glow from './glow.js';
import punch from './punch.js';
import punchpoppins from './punchpoppins.js';
import hormozi from './hormozi.js';
import iman from './iman.js';
import imanblur from './imanblur.js';
import imanblurline from './imanblurline.js';
import imanstars from './imanstars.js';
import devin from './devin.js';
import devinline from './devinline.js';
import ij from './ij.js';
import garamond from './garamond.js';
import garagrad from './garagrad.js';
import garaover from './garaover.js';
import stagger from './stagger.js';
import starry from './starry.js';
import { pairs } from './pairs.js';
import { LETTERS, withLetters } from './letters.js';

// Default text size: fonts draw at different heights for the same number, so templates are matched on the height of their
// capitals, as a part of the frame's short side: 0.045 for a normal template (49 px at 1080 wide), 0.055 for one in all caps
// (60 px). size = that ÷ the font's capital height in font sizes; test/styles.test.mjs holds the templates to it. Left out:
// Hormozi (its narrow letters look small at 0.055) and the templates with one big word, which are sized by hand.
export const CAPITALS = { normal: 0.045, upper: 0.055, byHand: ['hormozi', 'ij', 'garamond', 'garagrad', 'garaover', 'stagger', 'starry', ...pairs.map((p) => p.id)] };
export const STYLES = { simple, simpleline, clean, cleanline, bubbles, highlighter, paper, paperplain, papercut, glow, punch, punchpoppins, hormozi, iman, imanblur, imanblurline, imanstars, devin, devinline, ij, garamond, garagrad, garaover, stagger, starry, ...Object.fromEntries(pairs.map((p) => [p.id, p])) };
// Not offered in the Template tab: Signature, Futuristic, Editorial (both) and Playful. They stay in STYLES, so captions made
// with them still open, look the same and can be sent; the Studio shows one of them only while it is the template in use.
export const HIDDEN = ['pairmodern', 'pairdune', 'pairdyadis', 'pairdyadisline', 'pairwendy'];
for (const s of Object.values(STYLES)) { s.defaults = { ...LETTERS, ...s.defaults }; s.draw = withLetters(s.draw); }   // every template can have these
// Words / caption each template starts with, found on a 9:16 frame: 3–4, on one line, or a big line with a small one. 5–6 where
// the caption comes in as a whole and needs time to be read (without a third line or a smaller big line), where words light
// up along a longer line (Ali Abdaal), and where the lines are the design (IJ, Stagger).
const LONGER = ['simpleline', 'cleanline', 'paper', 'paperplain', 'imanblurline', 'imanstars', 'ij', 'stagger', 'pairfrauncesline'];
for (const s of Object.values(STYLES)) s.words = LONGER.includes(s.id) ? 6 : 4;
export const styleList = () => Object.values(STYLES).map((s) => ({ id: s.id, name: s.name }));
