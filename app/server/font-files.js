// Fonts for the Studio: what the renderer can draw, and the font files a browser preview can load.
import fs from 'node:fs';
import path from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { FONT_DIRS, DEMO_FILES } from '../src/fonts.js';

// ---------- installed fonts: what the renderer can draw (Windows + the user's own fonts folder), with each one's weights
const SYMBOL_FONTS = /^(Wingdings|Webdings|Marlett|Symbol|MT Extra|Bookshelf Symbol|MS Reference Specialty|MS Outlook|Segoe (MDL2 Assets|Fluent Icons|UI Emoji|UI Symbol|UI Historic))/i;
let fontCache = null;
export function installedFonts() {
  if (fontCache && Date.now() - fontCache.at < 60000) return fontCache.list;      // re-read at most once a minute: a font installed meanwhile shows up
  try { GlobalFonts.loadSystemFonts?.(); } catch { /* older canvas builds load them on start */ }
  const list = GlobalFonts.families
    .filter((f) => f.family && !SYMBOL_FONTS.test(f.family))
    .map((f) => ({
      family: f.family,
      weights: [...new Set((f.styles || []).map((s) => s.weight))].sort((a, b) => b - a),
      italic: (f.styles || []).some((s) => s.style !== 'normal'),
      demo: f.family in DEMO_FILES,
    }))
    .sort((a, b) => a.family.localeCompare(b.family, 'en', { sensitivity: 'base' }));
  fontCache = { at: Date.now(), list };
  return list;
}

// Font files by family, so the Studio's browser preview can load a font it can't find by name (Windows lists some fonts
// under a different family there, e.g. "Berlin Sans FB Demi" = "Berlin Sans FB" bold). Reads only each file's name and
// OS/2 tables. Only files in our own fonts/ folders (first, so their faces win) and the two Windows font folders are ever served.
let fontFiles = null;
function fontFaceInfo(fd, base) {
  const rd = (pos, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, pos); return b; };
  const head = rd(base, 12), n = head.readUInt16BE(4), dir = rd(base + 12, n * 16), tables = {};
  for (let i = 0; i < n; i++) tables[dir.toString('latin1', i * 16, i * 16 + 4)] = { off: dir.readUInt32BE(i * 16 + 8), len: dir.readUInt32BE(i * 16 + 12) };
  if (!tables.name) return null;
  const nm = rd(tables.name.off, Math.min(tables.name.len, 65536)), count = nm.readUInt16BE(2), strOff = nm.readUInt16BE(4), names = {};
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12; if (r + 12 > nm.length) break;
    const plat = nm.readUInt16BE(r), lang = nm.readUInt16BE(r + 4), id = nm.readUInt16BE(r + 6), len = nm.readUInt16BE(r + 8), o = strOff + nm.readUInt16BE(r + 10);
    if (![1, 2, 4, 16, 17].includes(id) || o + len > nm.length) continue;
    let v = null;
    if (plat === 3 && (lang === 0x409 || !names[id])) { const b = Buffer.from(nm.subarray(o, o + len)); b.swap16(); v = b.toString('utf16le'); }
    else if (plat === 1 && !names[id]) v = nm.toString('latin1', o, o + len);
    if (v) names[id] = v.trim();
  }
  let weight = 400, italic = false;
  if (tables['OS/2']) { const os2 = rd(tables['OS/2'].off, 64); weight = os2.readUInt16BE(4) || 400; italic = !!(os2.readUInt16BE(62) & 1); }
  return { families: [...new Set([names[1], names[16]].filter(Boolean))], weight, italic };
}
export function fontFileIndex() {
  if (fontFiles && Date.now() - fontFiles.at < 60000) return fontFiles.map;
  const map = new Map();
  for (const dir of FONT_DIRS) {
    let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!/\.(ttf|otf)$/i.test(name)) continue;                     // .ttc collections: the browser can't pick a face out of one
      const file = path.join(dir, name);
      let fd; try {
        fd = fs.openSync(file, 'r');
        const info = fontFaceInfo(fd, 0);
        if (info) for (const fam of info.families) {
          const k = fam.toLowerCase();
          if (!map.has(k)) map.set(k, []);
          const faces = map.get(k);                                     // one face per weight/italic (a font can sit in both folders)
          if (!faces.some((f) => f.weight === info.weight && f.italic === info.italic)) faces.push({ file, weight: info.weight, italic: info.italic });
        }
      } catch { /* a broken font file: skip it */ } finally { if (fd != null) fs.closeSync(fd); }
    }
  }
  for (const [fam, file] of Object.entries(DEMO_FILES)) {               // a demo is served under the name of the font it stands for
    const face = [...map.values()].flat().find((f) => f.file === file);
    if (face && !map.has(fam.toLowerCase())) map.set(fam.toLowerCase(), [face]);
  }
  fontFiles = { at: Date.now(), map };
  return map;
}
