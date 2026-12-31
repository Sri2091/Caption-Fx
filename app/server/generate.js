// Captions from speech (Whisper, or IndicConformer for India's other languages) and from caption files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { wordsFromWhisper, wordsFromSrt, buildCaptions, checkItems, renumber } from '../src/captions.js';
import { PRESETS, TEMP, log, withServer } from './core.js';
import { ffmpegBin, whisperBin, whisperModel } from '../src/runtime.js';
import { broadcast, panelCmd, view } from './live.js';
import { setState } from './sessions.js';
import { writeRoman, openRouterKey, NO_KEY } from './speech/roman.js';
import { translateWords } from './speech/translate.js';
import { fixSpelling } from './speech/spelling.js';
import { INDIC, UNSURE_BELOW, indicEngine, hearIndic } from './speech/indic.js';
import { englishAligner, timeEnglish } from './speech/english.js';

// whisper.cpp's own default is 4: more is faster on a processor with more cores, all of them would leave Premiere none
const THREADS = Math.max(4, Math.min(8, Math.floor(os.availableParallelism() / 2)));

function run(cmd, args, job, onLine, env = {}) {
  return new Promise((resolve, reject) => {
    const p = withServer(spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...env } }));
    let tail = '';
    const feed = (d) => { const s = String(d); tail = (tail + s).slice(-2000); s.split(/\r?\n/).forEach((l) => onLine && onLine(l)); };
    p.stdout.on('data', feed); p.stderr.on('data', feed);
    const timer = setInterval(() => { if (job.cancel) p.kill(); }, 300);
    p.on('error', (e) => { clearInterval(timer); reject(e); });
    p.on('close', (code) => { clearInterval(timer); if (job.cancel) reject(new Error('Cancelled.')); else if (code) reject(new Error(`${path.basename(cmd)} failed:\n${tail.slice(-600)}`)); else resolve(); });
  });
}

// top: how far up the job's progress goes while it transcribes. engine: Caption Fx's own speech engine, instead of Whisper
// (speech/indic.js). With translate, the AI model puts what it heard into English (speech/translate.js; script and brand are for
// that); when that fails Whisper translates after all, and the result says why (fallback).
export async function transcribe(job, { audioPath, language = 'en', maxWords = 4, prompt = '', translate = false, top = 98, engine = null, script = '', brand = [] }) {
  const bin = whisperBin(), model = whisperModel();
  const noWhisper = !bin ? 'whisper.cpp is missing on this PC.' : !fs.existsSync(model) ? `The Whisper model is missing (${model}).` : '';
  if (!engine && noWhisper) throw new Error(noWhisper);
  if (!fs.existsSync(audioPath)) throw new Error(`Audio not found: ${audioPath}`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-tr-'));
  try {
    job.msg = 'Preparing audio'; job.pct = 3;
    const wav = path.join(work, 'audio.wav');
    await run(ffmpegBin(), ['-v', 'error', '-y', '-i', audioPath, '-ar', '16000', '-ac', '1', wav], job);
    job.msg = 'Loading the speech model'; job.pct = 8;
    let fallback, from = 10;
    if (engine && translate) {
      try {
        job.steps = 'ai';                            // the Studio lists the steps of this way
        const words = await hearIndic(run, job, engine, { wav, language, work, onPct: (x) => { job.msg = 'Transcribing'; job.pct = 10 + x * 60; } });
        if (!words.length) throw new Error('no speech was heard');
        const english = await translateWords(job, words, { language, script, brand,
          onPart: (k, n) => { job.msg = 'Translating to English' + (n > 1 ? ` (${k + 1} of ${n})` : ''); job.pct = 70 + 25 * k / n; } });
        job.msg = 'Timing the words'; job.pct = 95;
        const r = await timeEnglish(run, job, engine, { wav, words: english, work, placed: true });
        for (const w of r.words) delete w.sentence;
        log(`Translated by the AI model: ${words.length} heard words, ${r.words.length} English ones`);
        return { words: r.words, captions: buildCaptions(r.words, { maxWords }), language, timing: 'exact', source: 'transcribed', translated: true };
      } catch (e) {
        if (job.cancel) throw e;
        fallback = e.message; log('Translated by Whisper instead:', fallback);
        if (noWhisper) throw new Error(fallback);
        language = whisperLang(language); from = Math.min(70, Math.max(10, job.pct)); delete job.steps;
      }
    } else if (engine) {
      const words = await hearIndic(run, job, engine, { wav, language, work, onPct: (x) => { job.msg = 'Transcribing'; job.pct = 10 + x * (top - 10); } });
      if (!words.length) throw new Error('No speech found in the sequence audio.');
      return { words, captions: buildCaptions(words, { maxWords }), language, timing: 'exact', source: 'transcribed' };
    }
    const base = path.join(work, 'words'), aligner = englishAligner({ translate });
    const heardAt = aligner && (translate || language === 'en' || language === 'auto') ? top - 8 : top;
    let on = '', said = '';                            // where Whisper ran: whisper.cpp goes to the processor without a word when it can't use the card
    const hear = (exe) => run(exe, ['-m', model, '-f', wav, '-l', language, '-t', String(THREADS), '--output-json-full', '--output-file', base,
      '--max-len', '1', '--split-on-word', '-dtw', 'large.v3', '--no-flash-attn', '--print-progress',
      ...(translate ? ['--translate'] : []), ...(prompt ? ['--prompt', prompt] : [])], job, (l) => {
      if (!on && said.length < 50000 && /using CUDA\d* backend/.test(said += l)) on = 'card';
      const m = l.match(/progress\s*=\s*(\d+)%/);
      if (m) { job.msg = 'Transcribing'; job.pct = from + +m[1] * Math.max(0, heardAt - from) / 100; }
    });
    // A card that is new to it, or a new driver: it makes its programs first, once, and says nothing for up to two minutes
    const wait = setTimeout(() => { if (on === 'card' && job.msg !== 'Transcribing') job.msg = 'Getting the graphics card ready: only the first time, up to 2 minutes'; }, 15000);
    try { await hear(bin); } catch (e) {                    // the graphics card is full (Premiere uses it too), or its driver changed: the processor can always do it
      const slow = whisperBin(true);
      if (job.cancel || !slow || slow === bin) throw e;
      log('whisper on the graphics card failed, now on the processor:', e.message);
      job.msg = 'Transcribing'; job.pct = from; on = said = ''; await hear(slow);
      if (!on) on = 'failed';
    } finally { clearTimeout(wait); }
    on = on || 'processor'; log('Whisper ran on the', on === 'card' ? 'graphics card' : 'processor');
    const heard = JSON.parse(fs.readFileSync(base + '.json', 'utf8')), spoken = (heard.result && heard.result.language) || language;
    let words = wordsFromWhisper(heard, { sentences: true });
    if (!words.length) throw new Error('No speech found in the sequence audio.');
    if (aligner && (translate || spoken === 'en')) {
      job.msg = 'Timing the words'; job.pct = heardAt;
      try {
        // speech Whisper left out: heard again, every spot on its own, without the text of the others or the script in sight
        const again = async (files) => {
          job.msg = 'Listening again to skipped words'; job.pct = heardAt + 3;
          const out = [];
          for (let n = 0; n < files.length; n += 50) {       // Windows limits the length of a command
            const part = files.slice(n, n + 50), go = (exe) => run(exe, ['-m', model, '-l', 'en', '-t', String(THREADS), ...part.flatMap((f) => ['-f', f, '--output-file', f]), '--output-json-full',
              '--max-len', '1', '--split-on-word', '-dtw', 'large.v3', '--no-flash-attn', '--max-context', '0'], job);
            try { await go(bin); } catch (e) { const slow = whisperBin(true); if (job.cancel || !slow || slow === bin) throw e; await go(slow); }
            out.push(...part.map((f) => wordsFromWhisper(JSON.parse(fs.readFileSync(f + '.json', 'utf8')))));
          }
          job.msg = 'Timing the words'; job.pct = heardAt + 6;
          return out;
        };
        const r = await timeEnglish(run, job, aligner, { wav, words, work, hear: translate ? null : again });
        words = r.words;
        log('English word times:', r.info.aligned ? `${words.length} words aligned, moved ${r.info.moved} s (median), ${r.info.spread} not heard and spread over the voice${r.info.found ? `, skipped words found in ${r.info.found} spots` : ''}`
          : r.info.spread ? `${words.length} words spread over the voice, ${r.info.why}` : `Whisper's kept, ${r.info.why}`);
      } catch (e) {                                  // captions with Whisper's times are better than none
        if (job.cancel) throw e;
        log('English word times: Whisper\'s kept,', e.message);
      }
    }
    for (const w of words) delete w.sentence;
    return { words, captions: buildCaptions(words, { maxWords }), language: spoken, timing: 'exact', source: 'transcribed', fallback, on };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Studio › Generate: Premiere exports the sequence audio (through the panel), whisper transcribes it with the
// brand words and the script's opening as a spelling hint, and the Check list is made from the result.
// The Studio's languages that whisper.cpp has no model for: let it detect the language instead.
const WHISPER_NO = new Set(['brx', 'doi', 'ks', 'kok', 'mai', 'mni', 'or', 'sat']);
const whisperLang = (l) => (!l ? 'en' : WHISPER_NO.has(l) ? 'auto' : l);
export async function generate(job, s, b) {
  const brand = String(b.brand || '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const script = String(b.script || '');
  const maxWords = +b.maxWords || 4, roman = b.out === 'roman';
  if (roman && b.language !== 'en' && !openRouterKey()) throw new Error(NO_KEY);      // said before Premiere exports anything
  const prompt = [brand.join(', '), script.split(/\s+/).slice(0, 120).join(' ')].filter(Boolean).join('. ').slice(0, 900);
  const mp3 = path.join(TEMP, `audio_${s.id}_${Date.now()}.mp3`);
  fs.mkdirSync(path.dirname(mp3), { recursive: true });
  const solo = b.track == null || b.track === 'mix' ? -1 : +b.track;
  job.msg = solo >= 0 ? `Premiere is exporting audio track A${solo + 1}…` : 'Premiere is exporting the sequence audio…';
  job.pct = 1; broadcast({ type: 'job', job: view(job) });
  // no sequence id on purpose: Generate uses the sequence that is active on Premiere's timeline
  const ex = await panelCmd('exportAudio', { outPath: mp3, presetPath: path.join(PRESETS, 'audio-mp3.epr'), solo }, 30 * 60000);
  if (!ex || !ex.ok) throw new Error((ex && ex.error) || 'Premiere did not export the audio.');
  if (job.cancel) throw new Error('Cancelled.');
  try {
    const tick = setInterval(() => broadcast({ type: 'job', job: view(job) }), 1000);
    // India's other languages: translated, the AI model puts what the engine heard into English. No key: nobody to do that, so Whisper does it all
    const regional = INDIC.has(b.language), english = regional && b.out === 'english', key = !!openRouterKey();
    const found = regional ? indicEngine() : null, engine = english && !key ? null : found;
    let caps, fallback, on, translated = false, spelled = null, noSpelling = '';
    try {
      const r = await transcribe(job, { audioPath: ex.path, language: engine ? b.language : whisperLang(b.language), maxWords, prompt, translate: b.out === 'english' && b.language !== 'en', top: roman ? 80 : 98, engine, script, brand });
      caps = r.captions; fallback = r.fallback; on = r.on; translated = !!r.translated;
      let written = translated;                      // by the AI model
      if (roman) {                                   // the same words and times, spelled in English letters (roman.js)
        const words = await writeRoman(job, r.words, { language: !b.language || b.language === 'auto' ? r.language : b.language, script, brand,
          onPart: (k, n) => { job.msg = 'Writing in English letters' + (n > 1 ? ` (${k + 1} of ${n})` : ''); job.pct = 80 + 18 * k / n; } });
        if (job.cancel) throw new Error('Cancelled.');
        caps = buildCaptions(words, { maxWords });
        written = words !== r.words;
      }
      if (!written && openRouterKey()) {             // the others were written by the AI model already
        job.msg = 'Checking the spelling'; job.pct = 98;
        try {
          spelled = await fixSpelling(job, r.words, { language: b.out === 'english' ? 'en' : !b.language || b.language === 'auto' ? r.language : b.language, script, brand, doubtful: engine && !fallback ? UNSURE_BELOW : undefined });
          if (spelled.fixed.length || spelled.open.length) caps = buildCaptions(spelled.words, { maxWords });
          log('spelling:', spelled.fixed.map((f) => `${f.heard} → ${f.text}`).join(', ') || 'nothing corrected', '·', spelled.open.length, 'to check');
        } catch (e) {                                // the captions as they were heard are better than none
          if (job.cancel) throw e;
          noSpelling = e.message;
          log('spelling not checked:', e.message);
        }
        if (job.cancel) throw new Error('Cancelled.');
      }
    } finally { clearInterval(tick); }
    renumber(caps);
    const check = checkItems(caps, { brand, script: translated ? '' : script, unsure: engine && !fallback ? UNSURE_BELOW : undefined });
    for (const c of caps) for (const w of c.words) { delete w.note; delete w.offScript; }      // only the Check list needs them
    setState(s, { ...(s.state || {}), caps, timing: 'exact', source: 'transcribed', maxWords, grouped: maxWords, check,
      gen: { language: b.language, out: b.out || 'native', track: b.track || 'mix', brand: brand.join(', '), scriptName: b.scriptName || '' } }, 'server');
    return { captions: caps.length, check: check.length, on, ...(spelled && spelled.fixed.length ? { spelled: spelled.fixed.length } : {}), ...(noSpelling ? { noSpelling } : {}), weak: regional && !found && (!english || key),      // weak: heard by Whisper, for lack of the model for these languages
      ...(english && found && !translated ? { whisper: engine ? fallback : 'There is no OpenRouter key: run the Caption Fx setup again to add it.' } : {}) };      // whisper: why it translated, not the AI model
  } finally {
    fs.rmSync(ex.path, { force: true });
  }
}

export function loadSrt(srtPath, maxWords = 4) {
  if (!fs.existsSync(srtPath)) throw new Error(`File not found: ${srtPath}`);
  const words = wordsFromSrt(fs.readFileSync(srtPath, 'utf8'));
  if (!words.length) throw new Error('No captions found in that SRT.');
  return { captions: buildCaptions(words, { maxWords }), words, timing: 'estimated', source: 'srt' };
}
