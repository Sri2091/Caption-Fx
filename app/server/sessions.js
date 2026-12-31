// One session per sequence: its captions, saved beside the Premiere project, shared live by the panel and the Studio.
import fs from 'node:fs';
import path from 'node:path';
import { PREVIEW_ROOT, log } from './core.js';
import { broadcast, jobs, panelClient, panelCmd } from './live.js';
import { lookNow } from '../src/look.js';
import { captionKey, inTurn } from '../src/captions.js';
import { STYLES } from '../src/styles/index.js';

export const sessions = new Map();               // seqId → { ctx, dir, state, rev, warning, preview }
export function loadJson(f, fallback) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } }
const STATE = 'state.json', BACKUP = 'state.backup.json';                   // every save keeps the one before it as the backup
const SENT = 'sent.json';                                                   // what the last sends were made from (keepSent)
function readState(file) {                                                  // undefined: no such file · null: damaged
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
  try { const v = JSON.parse(text); if (v && typeof v === 'object') return v; } catch {}
  return null;
}
// A sequence's saved captions: { state, warning }, or null when the folder has none. A damaged file is set aside under
// another name, so the next save can't overwrite it.
function loadState(dir) {
  const saved = readState(path.join(dir, STATE));
  if (saved) return { state: saved };
  const back = readState(path.join(dir, BACKUP)), aside = [];
  if (saved === undefined && back === undefined) return null;
  for (const [name, v] of [[STATE, saved], [BACKUP, back]]) if (v === null) {
    const to = name.replace('.json', `.damaged-${Date.now()}.json`);
    fs.renameSync(path.join(dir, name), path.join(dir, to)); aside.push(to);
  }
  const kept = aside.length ? ` The damaged file is kept as ${aside.join(' and ')} in ${dir}.` : '';
  log('damaged or missing state in', dir, back ? '· backup used' : '· no backup', aside.join(' '));
  return back ? { state: back, warning: 'The saved captions could not be read, so the save before that was opened. Check your last edit.' + kept }
    : { state: null, warning: 'The saved captions are damaged and there is no backup, so this sequence opens empty.' + kept };
}
const samePath = (a, b) => path.relative(a, b) === '';
// A sequence's folder is <name>_<first 8 of its id>, beside those of the project's other sequences. Renaming the sequence
// gives it another folder and leaves the old one, so there can be several: the captions are in the one saved last.
function savedFolder(id, dir) {                                             // '' when it has none
  const up = path.dirname(dir), end = '_' + id.slice(0, 8), found = [];
  try {
    for (const n of fs.readdirSync(up)) {
      const d = path.join(up, n), f = path.join(d, STATE);
      if (!n.endsWith(end) || !fs.existsSync(f)) continue;
      if (samePath(d, dir) || (readState(f) || {}).sequenceId === id) found.push({ d, at: fs.statSync(f).mtimeMs });
    }
  } catch {}
  return found.length ? found.sort((a, b) => b.at - a.at)[0].d : '';
}
export function openSession(ctx, dir) {
  let s = sessions.get(ctx.sequenceId);
  // A copy of a project has the same sequence ids. Captions saved beside it are its own, not a place to put the other
  // project's; with none there, this is the same project saved elsewhere, and the captions come along.
  const copy = !!s && !samePath(path.dirname(s.dir), path.dirname(dir)) && !!savedFolder(s.id, dir);
  if (copy && s.unsaved) saveNow(s);
  if (!s || copy) {
    s = { id: ctx.sequenceId, dir, rev: 0 };
    const old = loadState(savedFolder(s.id, dir) || dir);
    s.fresh = !old;                                                         // never had captions: it may be a duplicate (takeOriginal)
    s.state = (old && old.state) || { version: 1, caps: [], styleId: 'bubbles', opts: {}, maxWords: 4, track: -1, placedKeys: [] };
    s.warning = old ? old.warning : undefined;
    s.pdir = path.join(PREVIEW_ROOT, String(ctx.sequenceId).replace(/[^\w-]/g, ''));
    s.preview = loadJson(path.join(s.pdir, 'preview.json'), null);
    if (s.preview && !fs.existsSync(path.join(s.pdir, 'preview.mp4'))) s.preview = null;
    sessions.set(ctx.sequenceId, s);
    if (copy) tell(s, { type: 'reopen' });
  }
  const was = s.ctx, moved = s.dir !== dir;
  s.ctx = ctx; s.dir = dir;
  if (!was && !fs.existsSync(path.join(dir, SENT)) && isAsSent(s)) keepSent(s, s.state);   // sent before sends were kept
  if (moved && s.state.caps.length) saveSoon(s);                            // renamed, or the project was saved elsewhere
  if (was && ['width', 'height', 'fps', 'duration', 'sequence', 'projectPath'].some((k) => was[k] !== ctx[k])) tell(s, { type: 'ctx', ctx });   // changed in Premiere
  return s;
}
// News of a session for its windows. A job can still be running for a project that is no longer open: its captions are
// saved where they belong, but the windows show the other project's by now.
export const tell = (s, ev) => { if (sessions.get(s.id) === s) broadcast({ ...ev, seq: s.id }); };
// A sequence duplicated in Premiere is a new one, without captions here but with the original's clips on its timeline:
// it starts with a copy of the original's captions, and Send updates the clips it has instead of adding a second set.
export function takeOriginal(s) {
  if (s.fresh && !s.asking && panelClient()) s.asking = askOriginal(s).finally(() => { s.asking = null; });
}
async function askOriginal(s) {
  try {
    const r = await panelCmd('captionClips', { sequenceId: s.id }, 10000);
    const from = s.fresh && r.ok && r.keys.length && originalOf(r.keys, path.dirname(s.dir));
    s.fresh = false;
    if (from) { log('duplicate of', from.sequence, '→', s.ctx.sequence); setState(s, { ...from, track: r.track, placedKeys: r.keys }, 'server'); }
  } catch {}                                                                // Premiere did not answer: asked again with its next report
}
// The saved captions that most of these clips were made from. The original can have been changed, or sent with another look,
// since it was duplicated: what it was sent with goes before what it is now, and of its sends the one with the fewest others.
function originalOf(keys, up) {
  let best = null, top = [0];
  const look = (st, sent) => {
    const k = new Set(st && st.placedKeys), rank = [keys.filter((x) => k.has(x)).length, sent, -k.size];
    if (rank[0] && (rank[0] - top[0] || rank[1] - top[1] || rank[2] - top[2]) > 0) { best = st; top = rank; }
  };
  for (const n of fs.existsSync(up) ? fs.readdirSync(up) : []) {
    for (const st of sends(path.join(up, n))) look(st, 1);
    look(readState(path.join(up, n, STATE)), 0);
  }
  return best;
}
const sends = (dir) => { const v = readState(path.join(dir, SENT)); return Array.isArray(v) ? v : []; };
// Keeps the state the clips on the timeline were made from, for the last 10 different sends, newest first.
export function keepSent(s, state) {
  const file = path.join(s.dir, SENT), id = (st) => String(st.placedKeys), list = [state, ...sends(s.dir).filter((x) => id(x) !== id(state))].slice(0, 10);
  try {
    fs.mkdirSync(s.dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(list)); fs.renameSync(file + '.tmp', file);
  } catch (e) { log('the send could not be kept for duplicates:', e.message); }
}
function isAsSent(s) {                                                      // nothing was changed since the last send
  const st = s.state, style = STYLES[st.styleId], placed = new Set(st.placedKeys);
  if (!placed.size || !style || st.caps.length !== placed.size) return false;
  const opts = { ...style.defaults, ...st.opts }, look = { ...lookNow(), width: s.ctx.width, height: s.ctx.height, duration: s.ctx.duration };
  return inTurn(st.caps, style).every((c) => placed.has(captionKey(c, style.id, opts, s.ctx.fps, look)));
}
export function setState(s, state, from) {
  s.warning = undefined; s.fresh = false;
  s.state = { ...state, version: 1, sequenceId: s.id, sequence: s.ctx.sequence };
  s.rev++;
  tell(s, { type: 'state', rev: s.rev, from, state: s.state });
  saveSoon(s);
}
// What is in Premiere now (track, placedKeys). Only the server changes these, and nothing else of the state: the captions
// may have been edited while the clips were rendering.
export function setPlaced(s, placed) {
  if (placed.placedKeys) s.sent = placed.placedKeys;
  s.placings = (s.placings || 0) + 1;
  s.state = { ...s.state, ...placed };
  s.rev++;
  tell(s, { type: 'placed', track: s.state.track, placedKeys: s.state.placedKeys, look: lookNow() });
  saveSoon(s);
}
// The user can delete caption clips in Premiere, and bring them back with Undo. While the Studio is open the timeline is looked
// at with each of the panel's reports, so that Send offers what is missing there. Nothing is put back by itself: it may have
// been deleted on purpose.
export async function lookAtTimeline(s) {
  const busy = () => [...jobs.values()].some((j) => j.state === 'running');   // Premiere is at work, or a send is changing the timeline
  const was = s.state.placedKeys || [], sent = s.sent || was, placings = s.placings, t0 = Date.now();
  if (!(s.state.track >= 0) || s.looking || t0 < (s.lookNext || 0) || busy() || !panelClient()) return;
  s.looking = true;
  try {
    // the track is found by the clips of the last send, also when all of them were gone the last time
    const r = await panelCmd('captionClips', { sequenceId: s.id, sent: { project: s.ctx.projectPath, trackIndex: s.state.track, was: sent } }, 10000);
    if (!r.ok || busy() || s.placings !== placings) return;                // a send began or ended meanwhile: this answer is old
    if (!r.sent) return;                                                     // a panel opened before this was added only knows its own track
    const there = new Set(r.keys), had = new Set(was), gone = [...had].filter((k) => !there.has(k)).length, back = [...there].filter((k) => !had.has(k)).length;
    const track = r.track < 0 ? s.state.track : r.track;
    if (!gone && !back && track === s.state.track) return;
    setPlaced(s, { track, placedKeys: r.keys });
    s.sent = sent;
    log('timeline of', s.ctx.sequence, '·', gone, 'caption clips gone,', back, 'back');
    if (gone) tell(s, { type: 'notice', text: `${gone} caption clip${gone > 1 ? 's are' : ' is'} no longer on the timeline. Send to Premiere puts ${gone > 1 ? 'them' : 'it'} back.` });
  } catch {} finally { s.looking = false; s.lookNext = Date.now() + Math.min(30000, (Date.now() - t0) * 20); }   // a slow answer: asked less often, so Premiere never notices
}
// Saved at once, then at most every 250 ms: the timer of the last save picks up what changed meanwhile
function saveSoon(s) { s.unsaved = true; if (!s.saveTimer) saveNow(s); }
function saveNow(s) {
  const file = path.join(s.dir, STATE);
  let next = 250;
  try {
    fs.mkdirSync(s.dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(s.state, null, 1), { flush: true });
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(s.dir, BACKUP));
    fs.renameSync(file + '.tmp', file);                                     // whole or not at all, also when the PC goes off
    s.unsaved = false; s.saveError = '';
  } catch (e) {                                                             // a full disk, or another program has the file open
    next = 1000;
    if (!s.saveError) { log('save failed:', e.message); tell(s, { type: 'notice', text: `Your captions could not be saved, trying again: ${e.message}` }); }
    s.saveError = e.message;
  }
  clearTimeout(s.saveTimer);
  s.saveTimer = setTimeout(() => { s.saveTimer = null; if (s.unsaved) saveNow(s); }, next);
}
process.on('exit', () => { for (const s of sessions.values()) if (s.unsaved) saveNow(s); });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => process.exit(0));
export const sessionView = (s) => ({ ok: true, seq: s.id, ctx: s.ctx, state: s.state, rev: s.rev, panel: !!panelClient(), warning: s.warning,
  preview: s.preview && { ...s.preview, folder: s.pdir, url: `/media/${s.id}/preview.mp4?v=${s.preview.fingerprint}` } });
export const need = (id) => { const s = sessions.get(id); if (!s) throw Object.assign(new Error('Unknown sequence. Open it in Premiere with the Caption Fx panel.'), { code: 404 }); return s; };
