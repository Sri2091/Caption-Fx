// The Studio's preview: the timeline exported by Premiere, or its own media files played directly, and their waveforms.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PRESETS, log } from './core.js';
import { ffmpegBin } from '../src/runtime.js';
import { broadcast, panelCmd, view } from './live.js';
import { sessionView, tell } from './sessions.js';

export async function makePreview(job, s, force) {
  job.msg = 'Checking the timeline';
  const fp = await panelCmd('fingerprint', { sequenceId: s.id, hideTrack: s.state.track });
  if (!fp.ok) throw new Error(fp.error);
  const file = path.join(s.pdir, 'preview.mp4');
  if (!force && s.preview && s.preview.fingerprint === fp.fingerprint && fs.existsSync(file)) { job.msg = 'Preview is current'; return { fresh: false }; }
  job.msg = 'Premiere is exporting the timeline preview…'; job.pct = 5; broadcast({ type: 'job', job: view(job) });
  fs.mkdirSync(s.pdir, { recursive: true });
  for (const f of fs.readdirSync(s.pdir)) if (/^export_\d+\.mp4$/.test(f)) fs.rmSync(path.join(s.pdir, f), { force: true });   // leftovers
  const tmp = path.join(s.pdir, `export_${Date.now()}.mp4`);
  const t0 = Date.now();
  // Premiere gives no progress for this export (and is frozen while it runs): show the time so far instead
  const tick = setInterval(() => {
    if (job.state !== 'running') return clearInterval(tick);
    job.msg = `Premiere is exporting the timeline preview… ${Math.round((Date.now() - t0) / 1000)} s (Premiere is busy until it ends)`;
    broadcast({ type: 'job', job: view(job) });
  }, 2000);
  let ex;
  try { ex = await panelCmd('exportPreview', { sequenceId: s.id, outPath: tmp, presetPath: path.join(PRESETS, 'preview-h264.epr'), hideTrack: s.state.track }, 30 * 60000); }
  finally { clearInterval(tick); }
  log(job.id, 'export answered after', Math.round((Date.now() - t0) / 1000), 's:', ex.ok ? `${ex.bytes} bytes` : ex.error);
  if (!ex.ok) throw new Error(ex.error);
  fs.rmSync(file, { force: true });
  fs.renameSync(tmp, file);
  if (job.state === 'running') { job.msg = 'Reading the audio'; job.pct = 85; broadcast({ type: 'job', job: view(job) }); }
  const peaks = await waveform(file);
  fs.writeFileSync(path.join(s.pdir, 'waveform.json'), JSON.stringify(peaks));
  s.preview = { fingerprint: fp.fingerprint, seconds: (Date.now() - t0) / 1000, made: new Date().toISOString(), duration: s.ctx.duration };
  fs.writeFileSync(path.join(s.pdir, 'preview.json'), JSON.stringify(s.preview));
  tell(s, { type: 'preview', preview: sessionView(s).preview });
  return { fresh: true, seconds: s.preview.seconds };
}

// ---------- quick preview: play the timeline's own media files (no export), like the Higgsfield panel ----------
const VIDEO_EXT = /[.](mp4|m4v|mov|webm|mkv)$/i;
export async function readSources(s) {
  const r = await panelCmd('sources', { sequenceId: s.id, hideTrack: s.state.track }, 20000);
  if (!r.ok) throw new Error(r.error);
  const files = [];
  for (const g of r.segs) {
    let k = files.indexOf(g.path);
    if (k < 0) { k = files.length; files.push(g.path); }
    g.src = k;
    g.url = `/media/${s.id}/src/${k}?v=${r.fingerprint}`;
  }
  if (r.simple && files.some((f) => !VIDEO_EXT.test(f))) { r.simple = false; r.reasons.push('a video format the browser cannot play'); }
  if (r.simple && files.some((f) => !fs.existsSync(f))) { r.simple = false; r.reasons.push('offline media'); }
  s.sources = { ...r, files };
  return sourcesView(s);
}
const sourcesView = (s) => {
  const r = s.sources;
  return { ok: true, fingerprint: r.fingerprint, simple: r.simple, reasons: r.reasons, notes: r.notes,
    segs: r.segs.map(({ path: p, ...g }) => ({ ...g, file: path.basename(p) })),
    exportFresh: !!(s.preview && s.preview.fingerprint === r.fingerprint) };
};
// waveform of the quick preview: each clip's own audio, placed at its spot on the timeline
export async function sourceWaveform(s) {
  const r = s.sources, f = path.join(s.pdir, `waveform_src_${r.fingerprint}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const end = Math.max(s.ctx.duration || 0, ...r.segs.map((g) => g.end));
  const peaks = new Array(Math.ceil(end / 0.01)).fill(0);
  for (const g of r.segs) {
    const w = await waveform(r.files[g.src], g.inPoint, g.end - g.start).catch(() => null);
    if (!w) continue;
    const at = Math.round(g.start / 0.01);
    w.peaks.forEach((v, i) => { if (at + i < peaks.length) peaks[at + i] = Math.max(peaks[at + i], v); });
  }
  fs.mkdirSync(s.pdir, { recursive: true });
  for (const old of fs.readdirSync(s.pdir)) if (/^waveform_src_/.test(old)) fs.rmSync(path.join(s.pdir, old), { force: true });
  const out = { step: 0.01, peaks };
  fs.writeFileSync(f, JSON.stringify(out));
  return out;
}

// peak level per 10 ms, 0–255 (optionally of a part: from ss seconds, for t seconds)
export function waveform(file, ss, t) {
  return new Promise((resolve, reject) => {
    const cut = ss != null ? ['-ss', String(Math.max(0, ss)), '-t', String(Math.max(0.01, t))] : [];
    const p = spawn(ffmpegBin(), ['-v', 'error', ...cut, '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const out = [];
    let carry = Buffer.alloc(0), peak = 0, n = 0;
    p.stdout.on('data', (d) => {
      const b = Buffer.concat([carry, d]);
      const usable = b.length - (b.length % 2);
      for (let i = 0; i < usable; i += 2) {
        const v = Math.abs(b.readInt16LE(i));
        if (v > peak) peak = v;
        if (++n === 80) { out.push(Math.min(255, Math.round(Math.sqrt(peak / 32768) * 255))); peak = 0; n = 0; }
      }
      carry = b.subarray(usable);
    });
    p.on('error', reject);
    p.on('close', (code) => (code ? reject(new Error('Could not read the preview audio.')) : resolve({ step: 0.01, peaks: out })));
  });
}
