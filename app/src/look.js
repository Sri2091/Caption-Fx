// Node side: what a caption looks like besides its text and settings: the template's code, and the fonts this PC draws it
// with. Both are part of captionKey, so a clip rendered with an older template or another font is never reused.
// The Studio gets the same values from the server (GET /session/:id, and the 'hello' and 'placed' events).
import { GlobalFonts } from '@napi-rs/canvas';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STANDINS } from './bundled.js';
import { DEMO_FILES } from './fonts.js';                          // registers the packaged fonts first

const SRC = path.dirname(fileURLToPath(import.meta.url)), STYLES_DIR = path.join(SRC, 'styles');
const BUNDLED = path.join(SRC, 'bundled.js');                     // left out of the code: its stand-ins are in the fonts below
const hash = (s) => createHash('md5').update(s).digest('hex').slice(0, 8);

// a style's file and every file it imports. Comment lines don't count: editing one must not re-render anything.
function source(file, seen = new Set()) {
  if (seen.has(file) || file === BUNDLED) return '';
  seen.add(file);
  const code = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^\s*\/\//.test(l)).join('\n');
  return code + [...code.matchAll(/\bfrom\s+'(\.[^']+)'/g)].map((m) => source(path.resolve(path.dirname(file), m[1]), seen)).join('');
}
// style id → its code, read once: this is the code the running server draws with, whatever happens to the files later
const CODE = {};
for (const f of fs.readdirSync(STYLES_DIR).filter((n) => n.endsWith('.js') && n !== 'index.js' && n !== 'common.js')) {
  const file = path.join(STYLES_DIR, f);
  try {
    const styles = Object.values(await import(pathToFileURL(file).href)).flat().filter((s) => s && s.id && typeof s.draw === 'function');   // pairs.js holds several
    if (styles.length) { const h = hash(source(file)); for (const s of styles) CODE[s.id] = h; }
  } catch { /* a template still being written: it can't be rendered either */ }
}

// { code: { styleId: hash }, fonts: { 'family in lower case': hash } }; a missing font has its stand-in's
export function lookNow() {
  const fonts = {};
  for (const f of GlobalFonts.families) fonts[f.family.toLowerCase()] = hash([...new Set((f.styles || []).map((s) => `${s.weight} ${s.width} ${s.style}`))].sort().join());
  for (const fam of Object.keys(DEMO_FILES)) fonts[fam.toLowerCase()] = `demo ${fonts[fam.toLowerCase()]}`;   // the full font makes new clips
  for (const [fam, alt] of Object.entries(STANDINS)) fonts[fam.toLowerCase()] ??= `${alt} ${fonts[alt.toLowerCase()] || ''}`;
  return { code: CODE, fonts };
}
