// English: Whisper hears the words, but its word times touch each other, so the words around a pause come early or late.
// Caption Fx's own speech engine (engine/time_english.py: wav2vec2 alignment) finds where each word really is, in the
// runtime's Python. The words stay as Whisper wrote them. The user downloads it once (server/models.js); until then, and
// whenever it fails, the times stay Whisper's.
// Speech in another language that Whisper wrote in English (Translated to English, or English picked for it) has no such
// words in it: there the words are spread over the voice in each sentence instead (engine/cfx_engine/spread.py).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelsDir } from '../../src/runtime.js';
import { log } from '../core.js';
import { enginePython } from './indic.js';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'engine', 'time_english.py');
export const ENGLISH_MODEL = 'wav2vec2-large-960h-lv60-self';

// { python, models, card, cpu } as indicEngine's, or null when the runtime has no Python or no English wav2vec2 model
// (translated speech needs no model)
export function englishAligner({ translate = false } = {}) {
  const py = enginePython(), models = modelsDir();
  return py && (translate || fs.existsSync(path.join(models, ENGLISH_MODEL, 'pytorch_model.bin'))) ? { ...py, models } : null;
}

// The same words with better times, and what happened: aligned (the words are in the audio), spread (how many
// words are not, and were spread over the voice), why. Neither: the times are still Whisper's.
// run(cmd, args, job, onLine, env) is the server's.
// placed: the sentences are phrases whose time is known exactly (translate.js): nothing is looked for, the words are spread inside them.
// hear(files): Whisper on several files, each on its own → per file its words. With it, speech that Whisper left out (it often
// writes a line said three times only once) is heard again and taken in where it fits the sound (engine/cfx_engine/takes.py);
// info.found is how many of those spots gave words.
export async function timeEnglish(run, job, aligner, { wav, words, work, placed = false, hear = null }) {
  const heard = path.join(work, 'heard.json'), out = path.join(work, 'times.json');
  fs.writeFileSync(heard, JSON.stringify(words.map(({ text, start, end, sentence }) => ({ text, start, end, sentence }))));
  // -s -E: only the runtime's own packages, whatever else this PC has
  const slow = { CFX_DEVICE: 'cpu' };
  const time = async (...how) => {
    const go = (env) => run(aligner.python, ['-s', '-E', '-X', 'utf8', '-u', SCRIPT, wav, heard, aligner.models, out, ...how], job, undefined, env);
    try { await go(aligner.cpu ? slow : undefined); } catch (e) {      // the graphics card is full (Premiere uses it too): the processor does it
      if (job.cancel || !aligner.card) throw e;
      log('English word times failed on the graphics card, now on the processor:', e.message);
      await go(slow);
    }
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  };
  const timed = ({ times, again, from, used, ...info }, of) => {
    if (!info.aligned && !info.spread) return { words, info };
    if (times.length !== of.length) throw new Error(`${times.length} times for ${of.length} words`);
    return { words: of.map((w, i) => ({ ...w, start: times[i][0], end: times[i][1] })), info };
  };
  const first = await time(...(placed ? ['placed'] : hear ? ['listen'] : [])), done = timed(first, words), spots = first.again || [];
  if (!spots.length) return done;
  try {
    const answers = (await hear(spots.map((s) => s.wav))).map((ws, n) => ws.map((w) => ({ ...w, start: w.start + spots[n].at, end: w.end + spots[n].at })));
    const file = path.join(work, 'answers.json');
    fs.writeFileSync(file, JSON.stringify(answers.map((ws) => ws.map(({ text, start, end }) => ({ text, start, end })))));
    const second = await time('again', file);
    if (!second.used) return done;
    const r = timed(second, second.from.map((f) => (Array.isArray(f) ? answers[f[0]][f[1]] : words[f])));
    return { ...r, info: { ...r.info, found: second.used } };
  } catch (e) {                                      // the captions as they were are better than none
    if (job.cancel) throw e;
    log(`${spots.length} spots with skipped words could not be heard again:`, e.message);
    return done;
  }
}
