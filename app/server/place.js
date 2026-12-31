// Render the captions and place them on the timeline (the panel button and the Studio's Send to Premiere), or send their
// text as an SRT to a caption track of Premiere's own (the Studio's Send as SRT).
import fs from 'node:fs';
import path from 'node:path';
import { regroupTo, srtCaptions, toSrt } from '../src/captions.js';
import { renderCaptions } from '../src/renderer.js';
import { STYLES } from '../src/styles/index.js';
import { broadcast, panelCmd, view } from './live.js';
import { keepSent, setPlaced } from './sessions.js';

export async function place(job, s, forceAll) {
  const st = s.state, style = STYLES[st.styleId] || STYLES.bubbles;
  if (!st.caps.length) throw new Error('No captions to place.');
  const opts = { ...style.defaults, ...(st.opts || {}) };
  job.msg = 'Rendering';
  const clips = await renderCaptions({ captions: st.caps, styleId: style.id, opts, width: s.ctx.width, height: s.ctx.height, fps: s.ctx.fps,
    outDir: path.join(s.dir, 'clips'), duration: s.ctx.duration, prefix: 'cap' },
  (d, n) => { job.pct = (d / n) * 88; job.msg = `Rendering ${d} / ${n}`; broadcast({ type: 'job', job: view(job) }); }, () => job.cancel);
  job.msg = 'Placing on the timeline'; job.pct = 92; broadcast({ type: 'job', job: view(job) });
  const r = await panelCmd('sync', { spec: { sequenceId: s.id, project: s.ctx.projectPath, bin: 'Caption Fx/' + String(s.ctx.sequence).split('/').join('-'),
    trackIndex: s.state.track, was: s.state.placedKeys, forceAll: !!forceAll, trackName: 'Captions - ' + style.name,
    clips: clips.map((c) => ({ name: path.basename(c.file), file: c.file, startFrame: c.startFrame })) } }, 300000);
  const track = r.trackIndex ?? s.state.track;
  if (!r.ok) { setPlaced(s, { track }); throw new Error(r.error || 'Placing failed.'); }
  setPlaced(s, { track, placedKeys: clips.map((c) => c.key) });
  keepSent(s, { ...st, track, placedKeys: s.state.placedKeys });
  return { placed: r.placed, kept: r.kept, removed: r.removed, track, left: r.left || [] };
}

// Every send is a new file and a new caption track: Premiere has the earlier files linked, and gives scripts no way to find
// or change a caption track that is there. only: the places of the captions to send (none: all of them).
export async function placeSrt(job, s, only) {
  const st = s.state, list = srtCaptions(st.caps, { only, maxWords: regroupTo(st), duration: s.ctx.duration, fps: s.ctx.fps });
  if (!list.length) throw new Error('No captions to send.');
  const dir = path.join(s.dir, 'srt'), base = (String(s.ctx.sequence).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 80).trim() || 'Sequence') + ' captions ';
  fs.mkdirSync(dir, { recursive: true });
  const n = 1 + Math.max(0, ...fs.readdirSync(dir).map((f) => (f.startsWith(base) && +(/^(\d+)[.]srt$/.exec(f.slice(base.length)) || [])[1]) || 0));
  const file = path.join(dir, base + n + '.srt');
  fs.writeFileSync(file, toSrt(list), { flag: 'wx' });
  job.msg = 'Adding the caption track'; job.pct = 50; broadcast({ type: 'job', job: view(job) });
  const r = await panelCmd('srt', { spec: { sequenceId: s.id, project: s.ctx.projectPath, bin: 'Caption Fx/' + String(s.ctx.sequence).split('/').join('-'), file } }, 120000);
  if (!r.ok) {
    if (!r.keep) fs.rmSync(file, { force: true });       // Premiere never took it in
    throw new Error(/^Unknown command/.test(r.error) ? 'Close the Caption Fx panel in Premiere, open it again, then send the SRT once more.' : r.error || 'Premiere did not add the SRT.');
  }
  return { captions: list.length, file, again: n > 1 };
}
