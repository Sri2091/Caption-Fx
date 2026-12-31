// CLI for testing the renderer without Premiere.
// node src/render.js --words test/words.json --style bubbles --out renders/x [--format png|prores] [--w 1080 --h 1920 --fps 30]
import fs from 'node:fs';
import path from 'node:path';
import { wordsFromWhisper, wordsFromSrt, buildCaptions, toSrt } from './captions.js';
import { renderCaptions } from './renderer.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const src = fs.readFileSync(args.words, 'utf8');
const caps = buildCaptions(args.words.endsWith('.srt') ? wordsFromSrt(src) : wordsFromWhisper(JSON.parse(src)));
const outDir = path.resolve(args.out || 'renders/cli');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'captions.srt'), toSrt(caps));

const t0 = Date.now();
const clips = await renderCaptions({
  captions: caps, styleId: args.style || 'bubbles', opts: args.opts ? JSON.parse(args.opts) : {},
  width: +(args.w || 1080), height: +(args.h || 1920), fps: +(args.fps || 30), outDir, format: args.format || 'png',
});
const secs = (Date.now() - t0) / 1000, frames = clips.reduce((n, c) => n + c.frames, 0);
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ clips }, null, 2));
console.log(`${caps.length} captions, ${frames} frames in ${secs.toFixed(1)} s (${(frames / secs).toFixed(0)} fps)`);
