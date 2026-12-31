// Node side: the fonts in fonts/, loaded into the renderer so every machine draws the templates the same.
// loadFontsFromDir, not registerFromPath: that one draws every weight of a family with the one newest file.
import { GlobalFonts } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMOS, demosInUse } from './bundled.js';
import { DATA } from './runtime.js';

export const BUNDLED_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'fonts');
export const OWN_DIR = path.join(DATA, 'fonts');                   // the user's own fonts: kept when Caption Fx is updated
for (const dir of [BUNDLED_DIR, OWN_DIR]) {
  try { if (fs.existsSync(dir)) GlobalFonts.loadFontsFromDir(dir); } catch (e) { console.error('Fonts not loaded:', dir, e.message); }
}

// Where font files are looked for: ours first, then the two Windows font folders.
export const FONT_DIRS = [BUNDLED_DIR, OWN_DIR, path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Fonts')];

// the demo fonts (bundled.js) this PC has, where the full font isn't there: family → file
export const DEMO_FILES = {};
for (const [fam, demo] of Object.entries(DEMOS)) {
  const file = !GlobalFonts.has(fam) && FONT_DIRS.map((d) => path.join(d, demo.file)).find((f) => fs.existsSync(f));
  if (file && GlobalFonts.registerFromPath(file, fam)) { DEMO_FILES[fam] = file; demosInUse.add(fam); }
}
