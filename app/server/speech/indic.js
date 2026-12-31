// Kannada, Tamil, Telugu …: Whisper is weak in these (it skips speech and repeats itself), so Caption Fx's own speech
// engine (engine/hear.py: IndicConformer, word times by wav2vec2 alignment) hears them, in the runtime's Python.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pythonBin, modelsDir } from '../../src/runtime.js';
import { log } from '../core.js';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'engine', 'hear.py');
// The last one is the one that hears: once it is there, all is there (server/models.js puts it in its place last)
export const MODELS = ['indicwav2vec-hindi', 'indic-conformer-600m-multilingual'];
export const HOW = 'caption-fx.json';      // in the Python folder, from its trial run: { on: 'cuda' or 'cpu', only: 'cpu' where the card fails, tried: the packages it failed with }
// India's languages the engine hears, without Hindi: Whisper hears that one well
export const INDIC = new Set('as bn brx doi gu kn ks kok mai ml mni mr ne or pa sa sat sd ta te ur'.split(' '));
export const UNSURE_BELOW = 0.35;        // IndicConformer's confidence runs lower than Whisper's (0.45)

// The runtime's Python: { python, card: it runs on the NVIDIA card, cpu: it must not try to, tried: with which packages the card failed }, or null when there is none
export function enginePython() {
  const python = pythonBin();
  if (!python) return null;
  let how = { on: 'cuda' };                                // a Python set up by hand: it finds out by itself
  try { how = JSON.parse(fs.readFileSync(path.join(path.dirname(python), HOW), 'utf8')); } catch {}
  return { python, card: how.on === 'cuda', cpu: how.only === 'cpu', ...(how.tried ? { tried: how.tried } : {}) };
}
// The same with its models folder, or null when the runtime has no Python or no IndicConformer model
export function indicEngine() {
  const py = enginePython(), models = modelsDir();
  return py && fs.existsSync(path.join(models, MODELS.at(-1))) ? { ...py, models } : null;
}

// run(cmd, args, job, onLine, env) is the server's; onPct(0..1) is how much of the audio was heard
export async function hearIndic(run, job, engine, { wav, language, work, onPct }) {
  let on = '';
  // -s -E: only the runtime's own packages, whatever else this PC has
  const hear = (env) => run(engine.python, ['-s', '-E', '-X', 'utf8', '-u', SCRIPT, wav, language, work, engine.models], job, (l) => {
    const m = l.match(/^progress = ([\d.]+)/), d = l.match(/^device = (\w+)/);
    if (m) onPct(Math.min(1, Math.max(0, +m[1])));
    if (d) on = d[1];
  }, env);
  const slow = { CFX_DEVICE: 'cpu' };
  // Python's own words go to the log, the user gets plain ones
  const failed = (e) => {
    if (job.cancel) return e;
    if (/No speech was found/.test(e.message)) return new Error('No speech found in the sequence audio.');
    log('the speech engine failed:', e.message); return new Error("The model for India's languages did not run. The server log says why.");
  };
  try {
    await hear(engine.cpu ? slow : undefined);
    if (engine.card && on === 'cpu') log('the speech engine ran on the processor, not on the graphics card');
  } catch (e) {      // the graphics card is full (Premiere uses it too), or its driver changed: the processor does it
    if (job.cancel || !engine.card || /No speech was found/.test(e.message)) throw failed(e);
    log('the speech engine failed on the graphics card, now on the processor:', e.message);
    onPct(0); try { await hear(slow); } catch (e2) { throw failed(e2); }
  }
  return JSON.parse(fs.readFileSync(path.join(work, 'words.json'), 'utf8'));
}
