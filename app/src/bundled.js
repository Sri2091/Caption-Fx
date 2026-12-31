// Font families that ship in fonts/ (open licence, see fonts/OFL-*.txt). The Studio always loads these from the server,
// even when Windows has a font of the same name: an installed copy may lack the weights the templates use.
export const BUNDLED_FONTS = ['Allison', 'Anton', 'Archivo Expanded', 'Barlow Condensed', 'Caprasimo', 'DM Serif Display', 'Dune Rise', 'Esteban', 'Fraunces 72pt', 'Fredoka', 'Inter', 'Jost', 'Kalam', 'Londrina Solid', 'Montserrat', 'Piedra', 'Poppins', 'Road Rage', 'Wendy One'];

// Paid fonts some templates are set in. We can't ship them: they come from Windows or from the user's own fonts folder
// (fonts.js). On a PC with neither, the packaged font named here is drawn instead.
export const STANDINS = {
  'Helvetica Neue': 'Inter', 'Century Gothic': 'Poppins',
  // the font pairings (styles/pairs.js)
  MODERNIZ: 'Archivo Expanded', 'Druk Text Wide': 'Archivo Expanded', Constanley: 'Allison', 'Organetto Cnd': 'Barlow Condensed',
  'Dyadis ITC': 'Esteban', Intrepid: 'Jost',
  'Apple Garamond': 'Esteban',                                     // styles/garamond.js
};

// Demo fonts used until the full font is there: family a template asks for → the demo's file, loaded under that family's
// name (fonts.js), and the characters the demo stamps with its "DEMO" mark. The full font, once installed or in
// the user's own fonts folder, is used instead; a PC with neither draws the stand-in. Demo licences cover trying a design out, not
// finished work.
export const DEMOS = {
  'Organetto Cnd': { file: 'Fontspring-DEMO-organetto-cndultrabold.otf', stamped: /[4!'"\-&%$+/()@#*=]/ },
};
export const demosInUse = new Set();                                // on this PC: filled by fonts.js, and in the Studio from /fonts
// the font to draw a text in: the stand-in where the demo would put its mark in it
export const demoFont = (fam, text) => (demosInUse.has(fam) && DEMOS[fam].stamped.test(text) ? STANDINS[fam] : fam);
