// Caption Studio: a window beside Premiere for editing captions against a playable copy of the timeline.
// It shares each sequence's caption state with the panel through the local server; the panel does the Premiere work.
import * as C from '/src/captions.js';
import { STYLES, HIDDEN } from '/src/styles/index.js';
import { baseFrame, makeFields } from './fields.js';
import { wordOpts, wordScale, wordColor } from '/src/styles/common.js';
import * as Places from '/src/places.js';
import { BUNDLED_FONTS, STANDINS, demosInUse } from '/src/bundled.js';
import { GRADIENTS, GRAD_KEYS, gradOpts, gradCss } from '/src/gradients.js';

const API = location.origin;
const SEQ = new URLSearchParams(location.search).get('seq') || '';
const START_TAB = new URLSearchParams(location.search).get('tab') || '';          // the panel's Generate SRT / Load SRT
const $ = (id) => document.getElementById(id);

const S = {
  ctx: null, st: null, preview: null, panel: false,
  look: null,                   // the templates' code and the fonts the renderer draws with (src/look.js)
  sel: -1, picked: false, playing: false, clockT: 0, clockAt: 0,   // picked: the user chose sel (not the playhead)
  chosen: new Set(),            // the captions the user selected (click, Ctrl/Shift-click, a box on the timeline)
  pps: 0, x0: 0,                // timeline: pixels per second, first visible second
  wave: null, drag: null, job: null, remoteWhileDragging: null,
  undo: [], redo: [],
};

// ---------- helpers ----------
const fmt = (t) => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(2).padStart(5, '0'); };
const fps = () => (S.ctx && S.ctx.fps) || 30;
const dur = () => Math.max(1, (S.ctx && S.ctx.duration) || 1, ...(S.st ? S.st.caps.map((c) => c.end) : [0]));
const snap = (t) => Math.round(t * fps()) / fps();
const style = () => STYLES[S.st && S.st.styleId] || STYLES.bubbles;
const opts = () => C.mergeOpts(style(), S.st && S.st.opts);
const turned = (c, i = caps().indexOf(c)) => (style().turns && i >= 0 ? { ...c, turn: C.turnOf(caps(), i, style()) } : c);   // a template whose captions take turns (Paper Cut): this one's place
const keyOf = (c) => C.captionKey(turned(c), style().id, opts(), fps(), { ...S.look, width: S.ctx.width, height: S.ctx.height, duration: S.ctx.duration });   // as renderer.js does
const capOpts = (c) => (c && c.opts ? { ...opts(), ...c.opts } : opts());   // the template's settings with this caption's own on top
const caps = () => (S.st ? S.st.caps : []);
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), ms); }
function block(msg) { $('blockMsg').textContent = msg; $('blocker').classList.toggle('hidden', !msg); }

// ---------- loading screen ----------
// Covers the Studio while there is something to wait for: 'open' (reading the session and the timeline), 'encode' (Premiere
// renders the preview, and is frozen meanwhile) and 'video' (its first frame). "Open without the video" hides it for this
// encode; the encode goes on and shows in the header.
const L = { why: new Set(['open']), at: { open: Date.now() }, job: '', note: '' };
function wait(why, on = true) {
  if (on === L.why.has(why)) return;
  if (on) { L.why.add(why); L.at[why] = Date.now(); if (S.playing) play(false); } else L.why.delete(why);
  showLoading();
}
function showLoading() {
  const on = L.why.size > 0, enc = L.why.has('encode'), sec = Math.max(0, Math.floor((Date.now() - L.at.encode) / 1000));
  $('loading').classList.toggle('hidden', !on);
  $('app').inert = on;
  if (!on) return;
  $('loadTitle').textContent = enc ? 'Encoding the video' : L.why.has('video') ? 'Loading the video' : 'Opening the Studio';
  $('loadTime').textContent = enc ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '';
  $('loadSub').textContent = enc ? `Premiere is rendering your timeline so it can play here${L.note}. The Studio opens by itself when it is done.` : '';
  $('loadSkip').classList.toggle('hidden', !enc && Date.now() - L.at.open < 4000);
}
setInterval(() => {
  if (!L.why.size) return;
  // the first frame is there, there is none at this time, it can't play, or it takes too long
  if (L.why.has('video') && (!P.el || P.el.readyState >= 2 || P.el.error || Date.now() - L.at.video > 8000)) wait('video', false);
  showLoading();
}, 200);
$('loadSkip').onclick = () => { L.why.clear(); showLoading(); };
window.addEventListener('keydown', (e) => { if (L.why.size) e.stopImmediatePropagation(); }, true);   // no shortcuts behind it
async function api(p, method = 'GET', body) {
  const r = await fetch(API + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({ ok: false, error: 'Bad answer from the server' }));
  if (!r.ok && j.ok !== false) j.ok = false;
  return j;
}

// ---------- state in/out ----------
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  return api(`/session/${SEQ}/state`, 'PUT', toSave()).then((r) => { if (r.reopen) reopen(); return r; });
}
const toSave = () => ({ state: S.st, from: 'studio', project: S.ctx.projectPath });
// Premiere has another project open with a sequence of the same id (a copy of this one): show its captions. Nothing is
// saved on the way out, these captions belong to the other project.
function reopen() { clearTimeout(saveTimer); saveTimer = null; location.reload(); }
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); }
const undoStep = () => JSON.stringify({ caps: S.st.caps, opts: S.st.opts, styleId: S.st.styleId, maxWords: S.st.maxWords, grouped: grouped(), lanes: S.st.lanes || 1, check: checks() });
const grouped = () => S.st.grouped || S.st.maxWords || 4;      // the Words / caption the captions were last arranged with
function snapshot() { S.undo.push(undoStep()); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
function restore(from, to) {
  if (!from.length) return;
  to.push(undoStep());
  const idx = chosenIdx(), was = S.st.styleId;
  Object.assign(S.st, JSON.parse(from.pop()));
  if (S.st.styleId !== was) buildTiles();                        // mark the template that came back
  rechoose(idx);
  S.sel = Math.min(S.sel, S.st.caps.length - 1);
  edited(true);
}
// every edit ends here: redraw, rebuild what depends on it, push to the server
function edited(rebuildList = true) {
  if (rebuildList) buildList(); else refreshList();
  buildControls(); buildCheck(); updateSend(); drawTimeline(); drawOverlay(true);
  save();
}

// ---------- load ----------
async function load() {
  if (!SEQ) { block('Open the Studio from the Caption Fx panel in Premiere.'); return false; }
  const r = await api(`/session/${SEQ}`).catch(() => ({ ok: false, error: 'The Caption Fx server is not running. Open the panel in Premiere.' }));
  if (!r.ok) { block(r.error && /Unknown sequence/.test(r.error) ? 'Waiting for Premiere: open this sequence with the Caption Fx panel showing…' : r.error); return false; }
  if (!r.look) { block('The Caption Fx server still running is an older version. Restart it; the Studio then opens by itself.'); return false; }
  block('');
  S.ctx = r.ctx; S.st = r.state; S.panel = r.panel; S.look = r.look; S.noSpeech = r.speech || ''; S.ai = !!r.ai;
  api('/models').then(showModels).catch(() => {});
  S.st.caps = S.st.caps || []; S.st.opts = S.st.opts || {}; S.st.placedKeys = S.st.placedKeys || [];
  nameSeq(); showOther(); showGen();
  setPreview(r.preview);
  setLink(); layoutStage(); buildTiles(); buildControls(); buildList(); buildCheck(); updateGen(); updateSend();
  if (!tabs.left) leftTab(START_TAB || (caps().length ? 'captions' : 'generate'));
  if (!S.pps) fit();
  drawTimeline(); drawOverlay(true);
  refreshSources(true).finally(() => wait('open', false));
  if (r.warning) toast(r.warning, 20000);
  return true;
}
function nameSeq() {
  $('seqName').textContent = S.ctx.sequence;
  $('seqName').title = `${S.ctx.width}×${S.ctx.height} · ${Math.round(fps() * 100) / 100} fps · ${fmt(S.ctx.duration)}`;
  document.title = 'Caption Fx Studio · ' + S.ctx.sequence;
}
// the sequence's size, length or name changed in Premiere
function setCtx(ctx) { S.ctx = ctx; nameSeq(); showOther(); layoutStage(); drawTimeline(); updateGen(); updateSend(); refreshList(); }
async function boot() { while (!(await load())) await new Promise((r) => setTimeout(r, 3000)); }

// ---------- live events ----------
function connect() {
  const es = new EventSource(`${API}/events?client=studio&seq=${encodeURIComponent(SEQ)}`);
  es.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === 'hello' || ev.type === 'presence') {
      const was = S.panel;
      if (ev.type === 'hello') S.active = ev.active;
      S.panel = ev.panel; setLink(); updateSend(); showOther();
      if (S.panel && !was) refreshSources(true);
      // (re)connected: the server says which jobs are really running. A job we still think runs but the
      // server doesn't (it restarted, or we missed its end) must not keep the buttons locked.
      if (ev.type === 'hello') {
        if (S.st) { S.look = ev.look; updateSend(); refreshList(); }   // a restarted server may draw with newer templates
        const live = (ev.jobs || []).find((j) => j.seq === SEQ);
        if (live) showJob(live);
        else if (S.job) showJob({ ...S.job, state: 'failed', error: 'That job was lost (the server restarted). Try again.' });
      }
    }
    else if (ev.type === 'state' && ev.seq === SEQ && ev.from !== 'studio' && S.ctx) {   // before load(): it reads the newest state itself
      if (S.drag) { S.remoteWhileDragging = ev.state; return; }
      applyRemote(ev.state);
    }
    // Send to Premiere finished: only what is in Premiere changed. The captions here may be newer than the ones it sent.
    else if (ev.type === 'placed' && ev.seq === SEQ && S.st) { S.st.track = ev.track; S.st.placedKeys = ev.placedKeys || []; S.look = ev.look; updateSend(); refreshList(); }
    else if (ev.type === 'ctx' && ev.seq === SEQ && S.ctx) setCtx(ev.ctx);
    else if (ev.type === 'active') { S.active = ev.active; showOther(); }
    else if (ev.type === 'switch') goTo(ev.seq, ev.tab);
    else if (ev.type === 'notice' && ev.seq === SEQ) toast(ev.text, 8000);
    else if (ev.type === 'reopen' && ev.seq === SEQ) reopen();
    else if (ev.type === 'preview' && ev.seq === SEQ) { setPreview(ev.preview); toast('Rendered timeline is ready.'); }
    else if (ev.type === 'job' && ev.job.seq === SEQ) showJob(ev.job);
    else if (ev.type === 'models') showModels(ev.models);
    else if (ev.type === 'reload') { (saveTimer ? saveNow() : Promise.resolve()).catch(() => {}).finally(() => location.reload()); }
    else if (ev.type === 'focus') { window.focus(); if (ev.tab && (!ev.seq || ev.seq === SEQ)) leftTab(ev.tab); }
  };
  es.onerror = () => { S.panel = false; setLink(); updateSend(); showOther(); };
}
// The Studio edits the sequence it was opened for, also when another one is opened in Premiere: it says so then.
function showOther() {
  const a = S.active, on = !!(S.panel && S.ctx && a && a.seq !== SEQ);
  $('other').classList.toggle('hidden', !on);
  if (!on) return;
  $('other').querySelector('span').textContent = `Premiere has ${a.name} open`;
  $('other').title = `You are editing the captions of ${S.ctx.sequence}. Premiere has ${a.name} open: its captions are not changed here.`;
}
// This window goes over to another sequence. What was done here is saved first, for the sequence it was done on.
async function goTo(seq, tab = '') {
  const el = document.activeElement;
  if (el && el.blur) el.blur();                                             // what is being typed counts too
  if (S.ctx) {
    const r = await saveNow().catch((e) => ({ ok: false, error: e.message }));
    if (r.ok === false && !r.reopen) return toast(`Not switched, as your last edits here could not be saved: ${r.error}`, 9000);
  }
  location.replace(`?seq=${encodeURIComponent(seq)}${tab ? '&tab=' + encodeURIComponent(tab) : ''}`);
}
$('otherBtn').onclick = () => goTo(S.active.seq);
function applyRemote(st) {
  const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('.cap');
  const idx = chosenIdx();
  S.st = { ...st, caps: st.caps || [], opts: st.opts || {}, placedKeys: st.placedKeys || [] };
  rechoose(idx);
  S.sel = Math.min(S.sel, S.st.caps.length - 1);
  if (focused) refreshList(); else buildList();
  buildTiles(); buildControls(); buildCheck(); updateSend(); drawTimeline(); drawOverlay(true);
}
function setLink() {
  $('link').classList.toggle('on', !!S.panel);
  $('link').setAttribute('aria-label', S.panel ? 'Premiere connected' : 'Premiere not connected');
  $('link').title = S.panel ? 'The Caption Fx panel in Premiere is open' : 'Open the Caption Fx panel in Premiere (Window › Extensions)';
}

// ---------- jobs (preview export, render + place) ----------
function showJob(j) {
  if (S.lastJob && S.lastJob.id === j.id && S.lastJob.state !== 'running') return;   // late update of a job that already ended
  S.lastJob = j;
  S.job = j.state === 'running' ? j : null;
  S.jobSeen = Date.now();
  if (j.kind === 'preview') {
    if (j.state !== 'running') { if (L.why.size && j.state === 'done') wait('open'); wait('encode', false); }   // 'open': until the timeline is read again, below
    else if (L.job !== j.id) { L.job = j.id; wait('encode'); L.at.encode = jobStart(j); }   // once: not again after "Open without the video"
  }
  const box = $('job');
  box.classList.remove('hidden', 'fail');
  $('jobCancel').classList.toggle('hidden', j.state !== 'running');
  box.querySelector('b').style.width = (j.pct || 0) + '%';
  const what = j.kind === 'place' ? 'Send' : j.kind === 'srt' ? 'SRT' : j.kind === 'generate' ? 'Generate' : 'Preview';
  if (j.state === 'running') box.querySelector('span').textContent = `${what}: ${j.msg || ''}`;
  else if (j.state === 'failed') { box.classList.add('fail'); box.querySelector('span').textContent = `${what} failed: ${j.error}`; toast(j.error, 6000); }
  else {
    box.querySelector('span').textContent = j.kind === 'place'
      ? `On Premiere: ${j.result.placed} new, ${j.result.kept} kept, ${j.result.removed} removed`
      : j.kind === 'srt' ? `SRT: ${j.result.captions} on a caption track`
      : j.kind === 'generate' ? `${j.result.captions} captions · ${j.result.check} to check`
      : (j.result && j.result.fresh ? `Preview exported in ${Math.round(j.result.seconds)} s` : 'Preview already matches the timeline');
    setTimeout(() => { if (!S.job) box.classList.add('hidden'); }, 6000);
    if (j.kind === 'preview') { refreshCtx(); refreshSources(true).finally(() => wait('open', false)); }
    if (j.kind === 'place' && (j.result.left || []).length) toast(`There are also captions on ${j.result.left.map((x) => 'V' + (x.track + 1)).join(', ')} in Premiere. If they are old ones, delete them there, or they show twice.`, 15000);
    if (j.kind === 'srt') toast(`${j.result.captions} caption${j.result.captions > 1 ? 's' : ''} added to Premiere on a new caption track.` + (j.result.again ? ' Delete the older caption track there if you no longer need it.' : ''), j.result.again ? 9000 : 5000);
    if (j.kind === 'generate' && j.state === 'done') { S.sel = -1; S.chosen = new Set(); toast(`Generated ${j.result.captions} captions.` + (j.result.check ? ` ${j.result.check} words to check.` : '')); }
  }
  if (j.kind === 'generate') genShowJob(j);
  if (j.state !== 'running' && (j.kind === 'place' || j.kind === 'srt')) { const was = S.sent; S.sent = ''; if (was && j.state === 'done') setTimeout(() => closeSent(was), 1000); }
  updateSend(); updateGen();
}
// A send from this window has finished: close the Studio, the panel in Premiere says how it went. It stays open when
// something was changed since the click (was = stateNow() then) or is being typed or dragged.
function closeSent(was) {
  const el = document.activeElement;
  if (stateNow() === was && !S.job && !S.drag && TL.typing < 0 && !(el && (el.isContentEditable || /INPUT|SELECT|TEXTAREA/.test(el.tagName)))) closeStudio();
}
// safety net: while a job runs, ask the server about it if no news came for a while (missed event, server gone)
setInterval(async () => {
  if (!S.job || Date.now() - (S.jobSeen || 0) < 5000) return;
  const id = S.job.id;
  let j;
  try { j = await api(`/jobs/${id}`); } catch { j = { ok: false, error: 'The Caption Fx server is not answering.' }; }
  if (!S.job || S.job.id !== id) return;
  if (j && j.id) { if (j.state !== 'running') showJob(j); else S.jobSeen = Date.now(); }
  else showJob({ ...S.job, state: 'failed', error: (j && j.error) || 'That job was lost. Try again.' });
}, 3000);
async function cancelJob() {
  if (!S.job) return;
  const j = await api(`/jobs/${S.job.id}/cancel`, 'POST').catch(() => null);
  if (j && j.id) { if (j.state !== 'running') showJob(j); else toast('Stopping after the current step…'); }
  else showJob({ ...S.job, state: 'failed', error: 'Cancelled.' });
}
async function refreshCtx() {                         // sequence length may have changed in Premiere
  const r = await api(`/session/${SEQ}`);
  if (r.ok) setCtx(r.ctx);
}
async function sync(force) {
  if (!S.panel) return toast('Open the Caption Fx panel in Premiere first.');
  wait('encode');
  const j = await api(`/session/${SEQ}/preview`, 'POST', { force: !!force }).catch((e) => ({ ok: false, error: e.message }));
  if (j.ok === false) { wait('encode', false); return toast(j.error); }
  showJob(j);
}
async function startSend(what, body) {
  const was = stateNow(), saved = await saveNow();    // the server sends what it has: the latest edits first
  if (saved.ok === false) return toast(saved.error);
  S.sent = was;                                       // before asking: the end of a quick one can be here before the answer
  const j = await api(`/session/${SEQ}/${what}`, 'POST', body).catch((e) => ({ ok: false, error: e.message }));
  if (!j.id) { S.sent = ''; return toast(j.error); }
  showJob(j);
}
async function send() {
  if (!S.panel) return toast('Open the Caption Fx panel in Premiere first.');
  if (!caps().length) return;
  const list = caps(), over = list.some((c, i) => list.some((q, j) => j > i && (q.lane || 0) !== (c.lane || 0) && q.start < c.end - 1e-6 && q.end > c.start + 1e-6));
  if (over && !confirm('Some text blocks overlap on different lanes. Premiere gets every block on one track for now, so a later block will cover the one under it there. Send anyway?')) return;
  startSend('place', { forceAll: false });
}
// The captions' text as an SRT on a caption track of Premiere's own: the selected captions when there are several, else all of them
const srtOnly = () => { const k = chosenIdx(); return k.length > 1 ? k : null; };
async function sendSrt() {
  if (!S.panel) return toast('Open the Caption Fx panel in Premiere first.');
  if (!caps().length) return;
  startSend('srt', { only: srtOnly() });
}
function updateSrt() {
  const only = S.st && srtOnly(), mw = S.st ? C.regroupTo(S.st) : 0, sel = $('maxWords').selectedOptions[0];
  $('srtBtn').textContent = only ? `Send ${only.length} as SRT` : 'Send as SRT';
  $('srtBtn').disabled = !!S.job || !S.panel || !S.st || !caps().length;
  $('srtBtn').title = !S.panel ? 'Open the Caption Fx panel in Premiere'
    : `Add ${only ? `the ${only.length} selected captions` : 'all captions'} to Premiere as plain subtitles, on a new caption track` + (mw ? ` (Words / caption: ${sel ? sel.textContent : mw})` : '');
}
function updateSend() {
  updateSrt();
  const n = S.st ? C.pendingChanges(caps(), S.st.placedKeys, keyOf) : 0;
  const busy = !!S.job;
  $('sendTxt').textContent = n ? `Send to Premiere (${n})` : 'Up to date in Premiere';   // the button also holds the Premiere link dot
  $('sendBtn').disabled = busy || !S.panel || !n || !caps().length;
  $('prepBtn').disabled = busy || !S.panel;
  $('rearrangeBtn').disabled = !caps().length;
  $('sendBtn').title = !S.panel ? 'Open the Caption Fx panel in Premiere' : n ? `${n} caption${n > 1 ? 's' : ''} changed or missing on the timeline: update the caption track` : 'Premiere already has these captions';
}

// ---------- player: preview video + live caption overlay ----------
// The timeline plays as a list of segments { start, end, inPoint, url, scale, pos }:
//  quick  = the timeline's own media files, read from Premiere and played directly (instant, no export:
//           the way the Higgsfield panel previews a timeline clip);
//  export = one file Premiere rendered of the whole timeline (exact: effects, titles, music), kept in temp.
// Two <video> elements take turns so the next clip is already loaded at a cut.
const els = [$('vidA'), $('vidB')], over = $('over'), og = over.getContext('2d'), lg = document.createElement('canvas').getContext('2d');
const P = { mode: '', key: '', segs: [], cur: -2, el: null };
function previewSeg() {
  const p = S.preview;
  return { start: 0, end: Math.max(dur(), p.duration || 0), inPoint: 0, url: p.url + '&m=' + encodeURIComponent(p.made || '') };
}
// pick what to play: a rendered preview that matches the timeline > the quick preview > an old render > nothing
function choose() {
  const src = S.sources, p = S.preview;
  const fresh = p && (!src || p.fingerprint === src.fingerprint);
  const quickOk = src && src.simple && !S.quickBroken;
  if (fresh) useSegs('export', [previewSeg()], 'Rendered timeline (exact)');
  else if (quickOk) useSegs('quick', src.segs, 'Quick preview: original clips' + (src.notes.length ? ' · not shown: ' + src.notes.join(', ') : ''));
  else if (p) useSegs('export', [previewSeg()], 'Rendered timeline · out of date');
  else useSegs('', [], '');
  // the quick preview cannot show this timeline: have Premiere render it (into the temp folder)
  if (src && !fresh && !quickOk && S.panel && !S.job && !S.autoRendered) {
    S.autoRendered = true;
    const why = S.quickBroken ? 'these clips do not play in the browser' : 'the timeline has ' + src.reasons.join(', ');
    L.note = ' (' + why + ')';
    sync(false);
  }
}
function useSegs(mode, segs, label) {
  const key = mode + JSON.stringify(segs);
  $('mode').textContent = label;
  $('mode').classList.toggle('hidden', !label);
  $('noPreview').classList.toggle('hidden', segs.length > 0);
  $('noPreviewMsg').textContent = S.panel ? 'No video yet: captions play over black.' : 'No video: open the Caption Fx panel in Premiere.';
  if (key === P.key) return;
  const t = now();
  P.mode = mode; P.key = key; P.segs = segs; P.cur = -2; P.el = null;
  els.forEach((e) => { e.pause(); e.style.visibility = 'hidden'; e.dataset.seg = ''; });
  S.clockT = t; S.clockAt = performance.now();
  follow(); loadWave(); drawOverlay(true); drawTimeline();
  if (mode === 'quick') checkFiles(key, [...new Set(segs.map((g) => g.url))]);
  if (segs.length && L.why.size) wait('video');                     // already behind the loading screen: stay until a frame shows
}
function loadWave() {
  S.wave = null;
  const q = P.mode === 'quick' ? '?src=1' : P.mode === 'export' ? '' : null;
  if (q == null) return;
  const key = P.key;
  fetch(`${API}/session/${SEQ}/waveform${q}`).then((r) => (r.ok ? r.json() : null))
    .then((w) => { if (P.key === key) { S.wave = w; drawTimeline(); } }).catch(() => {});
}
// put segment i into a video element (the other one when loading ahead)
function loadInto(i) {
  const g = P.segs[i];
  let el = els.find((e) => e.dataset.seg === String(i) && e.dataset.url === g.url);
  if (el) return el;
  el = els.find((e) => e !== P.el) || els[0];
  el.dataset.seg = String(i);
  if (el.dataset.url !== g.url) { el.dataset.url = g.url; el.src = g.url; }
  else if (el.readyState >= 1) { el.currentTime = g.inPoint; fitEl(el, g); }
  return el;
}
function onMeta(e) {
  const el = e.target, i = +el.dataset.seg, g = P.segs[i];
  if (!g || el.dataset.seg === '') return;
  if (P.mode === 'quick' && !el.videoWidth) return unplayable();
  el.currentTime = i === P.cur ? g.inPoint + (now() - g.start) : g.inPoint;
  fitEl(el, g);
  if (i === P.cur && S.playing) el.play().catch(() => {});
}
function onError(e) {
  if (P.mode === 'quick' && e.target.getAttribute('src')) unplayable();
}
function unplayable() { S.quickBroken = true; choose(); }
// ProRes, DNxHR, HEVC on some PCs…: the browser plays the sound, shows no picture and calls it no error. Look at every
// file of the timeline at the start, one after the other: a clip further on must not stop the playing halfway
async function checkFiles(key, urls) {
  const v = document.createElement('video');
  v.muted = true; v.preload = 'metadata';
  for (const url of urls) {
    const ok = await new Promise((r) => { v.onloadedmetadata = () => r(v.videoWidth > 0); v.onerror = () => r(false); setTimeout(r, 15000, true); v.src = url; });
    if (P.key !== key) break;
    if (!ok) { unplayable(); break; }
  }
  v.onloadedmetadata = v.onerror = null; v.removeAttribute('src'); v.load();
}
els.forEach((el) => { el.addEventListener('loadedmetadata', onMeta); el.addEventListener('error', onError); });
// keep the video elements on the clock: switch clips at cuts, load the next one ahead, fix drift
function follow() {
  const t = now(), i = P.segs.findIndex((g) => t >= g.start && t < g.end);
  if (i !== P.cur) {
    const old = P.el;
    P.cur = i;
    P.el = i >= 0 ? loadInto(i) : null;
    if (old && old !== P.el) { old.pause(); old.style.visibility = 'hidden'; }
    if (P.el) { P.el.style.visibility = 'visible'; fitEl(P.el, P.segs[i]); }
    if (i >= 0 && P.segs[i + 1]) loadInto(i + 1);
  }
  const g = P.segs[i], el = P.el;
  if (!g || !el || el.readyState < 1) return;
  const want = g.inPoint + (t - g.start);
  if (!el.seeking && Math.abs(el.currentTime - want) > (S.playing ? 0.3 : 0.01)) el.currentTime = want;
  if (S.playing && el.paused) el.play().catch(() => {});
  if (!S.playing && !el.paused) el.pause();
}
// a clip's size and place in the frame, from its Motion scale and position (quick preview only)
function fitEl(el, g) {
  if (!S.ctx) return;
  if (P.mode !== 'quick' || !el.videoWidth) { el.style.left = '0'; el.style.top = '0'; el.style.width = '100%'; el.style.height = '100%'; return; }
  const k = $('stage').clientWidth / S.ctx.width, sc = (g.scale || 100) / 100;
  let [px, py] = g.pos || [0.5, 0.5];
  if (px > 2 || py > 2) { px /= S.ctx.width; py /= S.ctx.height; }            // pixels, not 0–1
  const w = el.videoWidth * sc * k, h = el.videoHeight * sc * k;
  el.style.width = w + 'px'; el.style.height = h + 'px';
  el.style.left = (px * S.ctx.width * k - w / 2) + 'px'; el.style.top = (py * S.ctx.height * k - h / 2) + 'px';
}
function setPreview(p) { S.preview = p || null; choose(); }
// read the timeline from Premiere (fast): which clips, and whether the quick preview can show it
let lastSources = 0;
async function refreshSources(force) {
  if (!S.panel || !S.st || (!force && Date.now() - lastSources < 3000)) return;
  lastSources = Date.now();
  const r = await api(`/session/${SEQ}/sources`).catch((e) => ({ ok: false, error: e.message }));
  if (!r.ok) { console.warn(r.error); return; }
  if (S.sources && S.sources.fingerprint !== r.fingerprint) { S.autoRendered = false; S.quickBroken = false; }
  S.sources = r;
  choose();
}
window.addEventListener('focus', () => refreshSources(false));
// one clock: the playing clip's while it plays smoothly, otherwise our own (gaps, black, no video)
function now() {
  if (S.playing) {
    const g = P.segs[P.cur], el = P.el;
    if (g && el && !el.paused && !el.seeking && el.readyState >= 3) {
      const t = g.start + (el.currentTime - g.inPoint);
      if (t >= g.start - 0.05 && t < g.end + 0.1) { S.clockT = t; S.clockAt = performance.now(); return t; }
    }
    return Math.min(dur(), S.clockT + (performance.now() - S.clockAt) / 1000);
  }
  return S.clockT;
}
function seek(t) {
  t = Math.max(0, Math.min(dur(), t));
  S.clockT = t; S.clockAt = performance.now();
  follow(); drawOverlay(true); drawTimeline(); markNow();
}
function play(on = !S.playing) {
  if (on && now() >= dur() - 0.05) seek(0);
  S.clockT = now(); S.clockAt = performance.now();
  S.playing = on;
  if (!on) els.forEach((e) => e.pause());
  follow();
  $('playBtn').innerHTML = on ? ICON_PAUSE : ICON_PLAY;
  $('playBtn').setAttribute('aria-label', on ? 'Pause' : 'Play');
}

const ICON_PLAY = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>';
const ICON_PAUSE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';
// the player column takes the sequence's shape: as tall as the window allows, at most 45% of the width, and never so wide that
// the other two columns (240 and 300 at least, studio.css) no longer fit beside it
function sizePlayer() {
  if (!S.ctx) return;
  const h = window.innerHeight - 2 - 56 - 1 - 38;
  const w = Math.round(Math.max(260, Math.min(window.innerWidth * 0.45, window.innerWidth - 544, h * S.ctx.width / S.ctx.height)));
  if (document.documentElement.style.getPropertyValue('--pw') !== w + 'px') document.documentElement.style.setProperty('--pw', w + 'px');
}
let safeOn = localStorage.getItem('cfx.safe') === '1';
function layoutStage() {
  if (!S.ctx) return;
  sizePlayer();
  const wrap = $('stageWrap'), aw = wrap.clientWidth, ah = wrap.clientHeight;
  // Safe zone: how the video sits on Instagram's 9:16 screen; a wide one (16:9) is not for Reels and gets the usual margins
  const wide = S.ctx.width / S.ctx.height >= 1.5, reel = safeOn && !wide;
  const fw = reel ? Math.max(S.ctx.width, S.ctx.height * 9 / 16) : S.ctx.width, fh = reel ? fw * 16 / 9 : S.ctx.height;
  const k = Math.min(aw / fw, ah / fh);
  for (const id of ['phone', 'safe']) { $(id).classList.toggle('hidden', !reel); $(id).style.width = fw * k + 'px'; $(id).style.height = fh * k + 'px'; }
  $('margins').classList.toggle('hidden', !(safeOn && wide));
  $('safeBtn').title = wide ? 'Safe margins: 5% and 10% from the edges' : "Instagram Reels safe zone. Solid: under Instagram's buttons and texts. Lighter: Meta also asks to keep the bottom 35% free in ads";
  const w = Math.max(40, Math.floor(S.ctx.width * k)), h = Math.max(40, Math.floor(S.ctx.height * k));
  const st = $('stage'); st.style.width = w + 'px'; st.style.height = h + 'px';
  const dpr = window.devicePixelRatio || 1;
  over.width = Math.round(w * dpr); over.height = Math.round(h * dpr);
  if (P.el && P.segs[P.cur]) fitEl(P.el, P.segs[P.cur]);
  drawOverlay(true);
}
let lastDrawT = -1;
// While Font size is changed on a paused video, the caption there is shown whole, also the words not spoken yet: it grows from
// the middle of all its lines, and with some of them hidden it would look as if it moved away. Until the playhead moves.
let wholeAt = -1;
function drawOverlay(force) {
  if (!S.ctx || !S.st) return;
  const t = now();
  if (!force && t === lastDrawT) return;
  lastDrawT = t;
  if (S.playing || t !== wholeAt) wholeAt = -1;
  og.setTransform(1, 0, 0, 1, 0, 0);
  og.clearRect(0, 0, over.width, over.height);
  const k = over.width / S.ctx.width;
  caps().map((c, i) => [c, i]).filter(([c, i]) => (t >= c.start && t < c.end) || i === TL.typing)
    .sort((p, q) => (p[0].lane || 0) - (q[0].lane || 0)).forEach(([c, i], n) => {
      const [cap, at] = i === TL.typing ? Places.settled(TL.cap) : wholeAt >= 0 ? Places.settled(c) : [c, t];   // the one being typed: as typed so far, every word in
      if (!cap.words.length) return;
      let g = og;
      if (n) {                                                   // shown together with another one: a layer of its own, as its clip is in Premiere, so its shadow falls on the one below
        g = lg; lg.canvas.width = over.width; lg.canvas.height = over.height;
      }
      g.save(); g.scale(k, k);
      try { style().draw(g, turned(cap, i), at, S.ctx.width, S.ctx.height, capOpts(c)); } catch (e) { console.error(e); }
      g.restore();
      if (n) og.drawImage(lg.canvas, 0, 0);
    });
  $('time').textContent = fmt(t);
  $('dur').textContent = ' / ' + fmt(dur());
  placeLayerBox();
}

// ---------- caption list ----------
function buildList() {
  const box = $('list');
  box.innerHTML = '<div id="listIn"></div>';                  // rows go in an inner box, so the glide can move them all at once
  const list = $('listIn');
  box.classList.toggle('none', !caps().length);               // empty: one message in the middle of the pane
  if (!caps().length) { $('dotNote').classList.add('hidden'); list.innerHTML = '<div class="listEmpty">No captions yet. Use Generate to make them.</div>'; return; }
  caps().forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'cap'; row.dataset.i = i;
    row.innerHTML = '<div class="in"><div class="tm"><span></span><span></span></div><textarea rows="1" spellcheck="false"></textarea><b></b></div>';
    const inp = row.querySelector('textarea');
    inp.value = c.words.map((w) => w.text).join(' ');
    inp.addEventListener('focus', () => select(i, true));
    inp.addEventListener('keydown', (e) => {                 // Enter keeps the text, Escape goes back to what it was, as when typing on the video
      if (e.key === 'Escape') inp.value = c.words.map((w) => w.text).join(' ');
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); inp.blur(); }
      e.stopPropagation();
    });
    inp.addEventListener('input', () => { if (/[\r\n]/.test(inp.value)) inp.value = inp.value.replace(/\s*[\r\n]+\s*/g, ' '); });      // pasted lines: a caption's text is one
    inp.addEventListener('change', () => {
      const v = inp.value.trim();
      if (!v || v === c.words.map((w) => w.text).join(' ')) { inp.value = c.words.map((w) => w.text).join(' '); return; }
      snapshot(); C.setCaptionText(c, v); edited(false);
    });
    row.addEventListener('mousedown', (e) => {           // Ctrl-click: add / take away; Shift-click: everything in between
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); const c = caps()[i], s = new Set(chosen()); if (s.has(c)) s.delete(c); else s.add(c); return setChosen([...s], s.has(c) ? i : -1); }
      if (e.shiftKey && S.sel >= 0) { e.preventDefault(); return setChosen(caps().slice(Math.min(S.sel, i), Math.max(S.sel, i) + 1), i); }
      if (e.target !== inp) select(i, true);
    });
    list.appendChild(row);
  });
  refreshList();
}
function refreshList() {
  const t = now(), rows = $('list').querySelectorAll('.cap');
  const placed = new Set((S.st && S.st.placedKeys) || []), out = caps().filter((c) => !placed.has(keyOf(c))).length;
  $('dotNote').classList.toggle('hidden', !out);              // what the yellow dots mean
  $('dotNote').lastChild.textContent = `${out} not in Premiere yet`;
  rows.forEach((row) => {
    const i = +row.dataset.i, c = caps()[i];
    if (!c) return;
    row.classList.toggle('sel', S.chosen.has(c));
    row.classList.toggle('now', t >= c.start && t < c.end);
    const tm = row.querySelectorAll('.tm span');
    tm[0].textContent = fmt(c.start); tm[1].textContent = fmt(c.end);
    row.querySelector('.tm').dataset.lane = c.lane ? 'V' + (c.lane + 2) : '';
    const ok = placed.has(keyOf(c)), dot = row.querySelector('b');
    dot.className = ok ? 'ok' : '';
    dot.title = ok ? 'In Premiere' : 'Not in Premiere: changed, or no longer on the timeline';
    const inp = row.querySelector('textarea');
    if (document.activeElement !== inp) inp.value = c.words.map((w) => w.text).join(' ');
  });
}
let nowIdx = -2;
function markNow() {
  const t = now(), i = capAt(t);
  if (i === nowIdx) return;
  nowIdx = i;
  $('list').querySelectorAll('.cap').forEach((row) => row.classList.toggle('now', +row.dataset.i === i));
  // the highlight follows the playhead, also after a row was clicked; not while typing in the list or dragging a block.
  // Like Premiere's caption list: the list glides so the caption under the playhead sits in the middle.
  if (i >= 0 && !S.drag && !$('list').contains(document.activeElement)) {
    if (i !== S.sel) select(i, false, true);
    centreRow(i);
  }
}
// The list glides like Premiere's: the scroll jumps to where it ends up, the rows are shifted back by the same amount,
// then a GPU transform slides that shift to zero. The transform runs off the main thread and moves in sub-pixels,
// so the glide stays even while the video and timeline are drawing (animating scrollTop itself steps in whole pixels).
function centreRow(i) {
  const list = $('list'), inner = $('listIn'), row = list.querySelector(`.cap[data-i="${i}"]`);
  if (!row || !inner || !list.clientHeight) return;
  const lr = list.getBoundingClientRect(), r = row.getBoundingClientRect();
  const cur = (() => { const t = getComputedStyle(inner).transform; return t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0; })();
  // where the row will be once the current glide (if any) has finished
  const target = Math.round(Math.max(0, Math.min(list.scrollHeight - list.clientHeight,
    list.scrollTop + (r.top - cur - lr.top) - (lr.height - r.height) / 2)));
  const from = list.scrollTop;
  if (Math.abs(target - from) < 1) return;
  inner.style.transition = 'none';
  list.scrollTop = target;
  inner.style.transform = `translate3d(0, ${list.scrollTop - from + cur}px, 0)`;
  void inner.offsetHeight;                                     // commit the shifted start before sliding
  inner.style.transition = 'transform 700ms cubic-bezier(.3, 0, .2, 1)';
  inner.style.transform = 'translate3d(0, 0, 0)';
}
function select(i, seekTo, following) {
  S.sel = i;
  S.picked = !following;                                    // the timeline highlights only a caption the user picked
  const c = caps()[i];
  if (!following) S.chosen = new Set(c ? [c] : []);        // following the playhead leaves the selection alone
  $('list').querySelectorAll('.cap').forEach((row) => row.classList.toggle('sel', S.chosen.has(caps()[+row.dataset.i])));
  const row = $('list').querySelector(`.cap[data-i="${i}"]`);
  if (row && !following) row.scrollIntoView({ block: 'nearest' });              // following: markNow centres it smoothly
  if (c && seekTo) { const t = now(); if (t < c.start || t >= c.end) seek(snap(c.start + Math.min(0.25, (c.end - c.start) / 2))); reveal(c); linkPlayhead(); }
  drawTimeline();
  if (!following) scopeChanged();
}
// ---------- selection: Properties change the selected captions only; with nothing selected, the template (all of them) ----------
const chosen = () => caps().filter((c) => S.chosen.has(c));
const chosenIdx = () => caps().map((c, i) => (S.chosen.has(c) ? i : -1)).filter((i) => i >= 0);
function rechoose(idx) { S.chosen = new Set(idx.map((i) => caps()[i]).filter(Boolean)); }
const primary = () => { const sc = chosen(); return !sc.length ? -1 : S.chosen.has(caps()[S.sel]) ? S.sel : caps().indexOf(sc[0]); };
function setChosen(list, p) {
  S.chosen = new Set(list);
  S.sel = p != null && p >= 0 ? p : list.length ? caps().indexOf(list[0]) : -1;
  S.picked = list.length > 0;
  refreshList(); drawTimeline(); drawOverlay(true);
  scopeChanged();
}
function scopeChanged() { updateSrt(); if (S.st && $('props').dataset.style) updateProps(); updateScope(); }
function updateScope() {
  const box = $('scope'); if (!box) return;
  const n = TL.typing >= 0 ? 0 : chosen().length;
  box.classList.toggle('on', TL.typing >= 0 || n > 0);
  const own = !n && TL.typing < 0 ? caps().filter(hasOwn).length : 0;
  $('scopeTxt').textContent = TL.typing >= 0 ? (TL.ks && TL.ks.length ? 'Editing the selected words' : 'Editing this caption')
    : n ? `Editing ${n} selected caption${n > 1 ? 's' : ''}` : own ? `Editing all captions · overrides ${own} with their own settings` : 'Editing all captions';
  $('scopeTxt').title = own ? `${own} caption${own > 1 ? 's have' : ' has'} settings of their own. A change made now applies to every caption and replaces those.` : '';
  $('scopeAll').classList.toggle('hidden', !n);
}
function tool(act) {
  if (!S.st) return;
  if (act === 'undo') return restore(S.undo, S.redo);
  if (act === 'redo') return restore(S.redo, S.undo);
  if (act === 'razor') return setRazor(!TLX.razor);
  if (act === 'snap') return setSnapping(!TLX.snapOn);
  if (act === 'lane') return addLane();
  if (act === 'add') return addCaption();
  const i = primary();
  if (i < 0 || !caps()[i]) return toast('Select a caption first.');
  if (act === 'delete' && S.chosen.size > 1) {               // several selected: delete them all
    snapshot();
    S.st.caps = caps().filter((c) => !S.chosen.has(c)); C.renumber(S.st.caps);
    S.chosen = new Set(); S.sel = -1; return edited(true);
  }
  snapshot();
  if (act === 'split') { if (caps()[i].words.length < 2) { S.undo.pop(); return toast('One word: nothing to split.'); } C.splitCaption(S.st.caps, i); }
  if (act === 'merge') {                              // with the next block on the same lane
    const c = caps()[i], j = caps().findIndex((q, k) => k > i && (q.lane || 0) === (c.lane || 0));
    if (j < 0) { S.undo.pop(); return toast('No caption after this one on its lane.'); }
    const b = caps()[j], words = [...c.words, ...b.words];
    S.st.caps.splice(j, 1);
    S.st.caps.splice(i, 1, { ...c, words, end: b.end, emphasis: C.pickEmphasis(words) });
    C.renumber(S.st.caps);
  }
  if (act === 'delete') { S.st.caps.splice(i, 1); C.renumber(S.st.caps); S.sel = Math.min(i, caps().length - 1); }
  if (act === 'back1' || act === 'fwd1') {
    const list = caps(), c = list[i], f = (act === 'fwd1' ? 1 : -1) / fps();
    const same = list.filter((q, k) => k !== i && (q.lane || 0) === (c.lane || 0));
    const lo = Math.max(0, ...same.filter((q) => q.end <= c.start + 1e-6).map((q) => q.end));
    const hi = Math.min(Math.max(dur(), c.end + 1), ...same.filter((q) => q.start >= c.end - 1e-6).map((q) => q.start));
    if (c.start + f < lo - 1e-6 || c.end + f > hi + 1e-6) { S.undo.pop(); return toast(f < 0 ? 'It already touches the caption before.' : 'It already touches the caption after.'); }
    c.start = snap(c.start + f); c.end = snap(c.end + f);
    c.words = c.words.map((w) => ({ ...w, start: w.start + f, end: w.end + f }));
  }
  edited(true);
}
document.querySelector('#timeline .tlBar').addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) tool(b.dataset.act); });

// ---------- style: Template / Properties tabs, words-per-caption footer ----------
const tabs = { left: '', style: localStorage.getItem('cfx.styleTab') || 'template' };
function leftTab(name) {
  tabs.left = name;
  document.querySelectorAll('#left .tabs3 button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $('paneGenerate').classList.toggle('hidden', name !== 'generate');
  $('paneCheck').classList.toggle('hidden', name !== 'check');
  $('paneCaptions').classList.toggle('hidden', name !== 'captions');
  if (name === 'captions') { const row = $('list').querySelector('.cap.sel'); row && row.scrollIntoView({ block: 'nearest' }); }
  if (name === 'generate' && S.st) refreshCtx();                 // audio tracks may have changed in Premiere
}
function styleTab(name) {
  tabs.style = name; localStorage.setItem('cfx.styleTab', name);
  document.querySelectorAll('#style .tabs2 button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.stab === name)));
  $('tiles').classList.toggle('hidden', name !== 'template');
  $('props').classList.toggle('hidden', name !== 'props');
  $('scope').classList.toggle('hidden', name !== 'props');
  $('tileView').classList.toggle('hidden', name !== 'template');
}
// templates one under the other, or two in a row
function tileView(grid) {
  localStorage.setItem('cfx.tileGrid', grid ? '1' : '0');
  $('tiles').classList.toggle('grid', grid);
  document.querySelectorAll('#tileView button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.view === 'grid') === grid)));
}
document.querySelectorAll('#tileView button').forEach((b) => { b.onclick = () => tileView(b.dataset.view === 'grid'); });
tileView(localStorage.getItem('cfx.tileGrid') === '1');
document.querySelectorAll('#left .tabs3 button').forEach((b) => { b.onclick = () => leftTab(b.dataset.tab); });
document.querySelectorAll('#style .tabs2 button').forEach((b) => { b.onclick = () => styleTab(b.dataset.stab); });
$('scopeAll').onclick = () => setChosen([]);
styleTab(tabs.style);

const SAMPLE = (() => {
  const ws = ['Your', 'captions', 'look', 'like', 'this'];
  let t = 0.15;
  const words = ws.map((w) => { const o = { text: w, start: t, end: t + 0.32 }; t += 0.36; return o; });
  return { id: 0, start: 0, end: t + 0.6, words, emphasis: 1 };
})();
// What a hovered tile plays, over and over. It starts again soon after the last thing moved, or the tile looks as if it had
// played once and stopped. The Sentence templates bring the caption in whole, or line by line, so their round is shorter.
const LOOP_GAP = 0.3;                                           // seconds empty between rounds
const LOOP_WORDS = { ...SAMPLE, end: SAMPLE.words[SAMPLE.words.length - 1].end + 0.3 };
const LOOP_SENTENCE = { ...SAMPLE, end: 1.2, words: SAMPLE.words.map((w) => ({ ...w, start: w.start * 0.5, end: w.end * 0.5 })) };
const SENTENCE = new Set(['cleanline', 'simpleline', 'imanblurline', 'imanstars', 'devinline', 'pairfrauncesline', 'pairdrukline', 'pairdyadisline']);
const tileLoop = (sty) => (SENTENCE.has(sty.id) ? LOOP_SENTENCE : LOOP_WORDS);
let tileCanvases = [];
const wordsLabel = (n) => $('maxWords').querySelector(`[value="${n}"]`).textContent;
// a new template brings its own Words / caption; a plain one leaves a number picked by hand
const wordsFor = (sty) => (PLAIN.includes(sty.id) && (S.st.maxWords || 4) !== style().words ? S.st.maxWords || 4 : sty.words);
const PLAIN = ['simple', 'simpleline'];
const PLACE = ['x', 'y', 'align', 'valign', 'maxWidth'];
const ownLookOff = (c) => { delete c.opts; for (const w of c.words) for (const k of Object.keys(CHAR)) delete w[k]; };   // the caption follows the template again
function buildTiles() {
  const box = $('tiles');
  box.innerHTML = '';
  tileCanvases = [];
  Object.values(STYLES).filter((sty) => !HIDDEN.includes(sty.id) || sty.id === style().id).forEach((sty) => {
    const tile = document.createElement('button');
    tile.className = 'tile' + (sty.id === style().id ? ' on' : '');
    tile.setAttribute('aria-pressed', String(sty.id === style().id));
    tile.innerHTML = '<canvas></canvas><span class="nm"></span>';
    tile.lastChild.textContent = sty.name;
    tile.onclick = () => {
      if (sty.id === style().id) return;
      const size = opts().size, words = wordsFor(sty), other = caps().length && words !== grouped(), again = other && C.asBuilt(caps(), grouped());
      if (again && TL.typing >= 0) stopTyping(true);
      snapshot(); S.st.styleId = sty.id;
      // every caption takes the new template's look: fonts, sizes, colours and the rest set by hand go. Where it was put stays.
      // A plain template (PLAIN) has hardly a look of its own: there they stay, also those set for all captions at once
      const plain = PLAIN.includes(sty.id); let own = !plain && Object.keys(S.st.opts || {}).length > 0;
      S.st.opts = plain ? Object.fromEntries(Object.entries(S.st.opts || {}).filter(([k]) => k in sty.defaults)) : {};
      if (plain) for (const c of caps()) for (const w of c.words) if (w.size) w.size = Math.round(w.size * size / opts().size * 10000) / 10000;   // it counts from the template's size: as large as before
      for (const c of plain ? [] : caps()) {
        const place = Object.fromEntries(Object.entries(c.opts || {}).filter(([k]) => PLACE.includes(k)));
        if (c.words.some(ownWord) || Object.keys(c.opts || {}).length > Object.keys(place).length) own = true;
        ownLookOff(c);
        if (Object.keys(place).length) c.opts = place;
      }
      // and the number of words that suits it. Captions split, joined or timed by hand stay as they are, until Rearrange
      S.st.grouped = S.st.maxWords = words;                      // both: an SRT is not grouped again either
      if (again) regroup(words);
      const said = [own && `All captions now look like ${sty.name}. Undo brings your own fonts and styles back.`, other && !again && `You changed the captions by hand, so they stay as they are. Rearrange captions gives them ${wordsLabel(words)} words.`].filter(Boolean);
      if (said.length) toast(said.join(' '), 6000);
      if (TL.typing >= 0) renderTypeBox();
      buildTiles(); edited(!!again);
    };
    const entry = { cv: tile.firstChild, sty, hover: 0, drawn: '' };   // hover: when the pointer came in (ms), 0 = still; drawn: what its canvas shows
    entry.cv.addEventListener('contextrestored', () => { entry.drawn = ''; });   // the browser emptied the canvas (graphics reset)
    tile.onmouseenter = () => { entry.hover = performance.now(); };
    tile.onmouseleave = () => { entry.hover = 0; };
    tileCanvases.push(entry);
    ensureFont(sty.defaults.font); ensureFont(sty.defaults.font2);
    box.appendChild(tile);
  });
  const soon = document.createElement('div');
  soon.className = 'tile soon'; soon.textContent = 'More templates coming soon';
  box.appendChild(soon);
}
// Tiles hold still on a frame that shows the highlight; the animation plays (and loops) only while hovered.
// A style whose words appear one by one (stillAt: 'end') holds on its last word, so the whole sample shows.
// A still tile is drawn once, and again only when its picture would change: its size, the selected template's settings, or
// a font that finished loading.
const tileStill = (sty) => { const w = SAMPLE.words[sty.stillAt === 'end' ? SAMPLE.words.length - 1 : 1]; return w.start + 0.25; };
let fontsReady = 0;                                             // goes up each time a font finishes loading
function drawTiles(ms) {
  if (tabs.style !== 'template') return;
  const dpr = window.devicePixelRatio || 1;
  for (const entry of tileCanvases) {
    const { cv, sty, hover } = entry, on = sty.id === style().id;
    const cw = Math.round(cv.clientWidth * dpr), ch = Math.round(cv.clientHeight * dpr);
    if (!cw || !ch) continue;
    const want = hover ? '' : `${cw}x${ch} ${fontsReady} ${on ? JSON.stringify(opts()) : ''}`;
    if (want && want === entry.drawn) continue;
    entry.drawn = want;
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const g = cv.getContext('2d'), H = Math.max(600, 1150 * ch / cw), W = H * cw / ch, k = ch / H;   // a narrow tile (grid) shows the text smaller, in two lines at most
    const cap = hover ? tileLoop(sty) : SAMPLE;
    const t = hover ? Math.max(0, (ms - hover) / 1000) % (cap.end + LOOP_GAP) : tileStill(sty);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cw, ch);                                   // the tile's own background shows through
    if (t >= cap.end) continue;
    const o = on ? opts() : { ...sty.defaults };
    g.save(); g.scale(k, k);
    try { sty.draw(g, cap, t, W, H, { ...o, x: 0.5, y: H > 600 ? 0.62 : 0.58, size: (sty.tileSize || 0.2) * 600 / Math.min(W, H), maxWidth: 0.92 }); } catch (e) { /* a style bug should not stop the page */ }
    g.restore();
  }
}

// Properties, laid out like Premiere's Essential Graphics: values are blue numbers you drag sideways or click to type.
// Values show in pixels of the sequence frame; the style keeps them as fractions so a look fits any frame size.
// Fonts: every font installed on this PC (Windows fonts and the user's own fonts folder), as the renderer sees them,
// each with the weights it really has. Loaded from the server; until then only the current font is listed.
let FONTLIST = null;
const WEIGHT_NAMES = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black', 950: 'ExtraBlack' };
const ALL_WEIGHTS = [900, 800, 700, 600, 500, 400, 300, 200, 100];
const fontInfo = (fam) => FONTLIST && FONTLIST.find((f) => f.family.toLowerCase() === String(fam || '').toLowerCase());
const weightsOf = (fam) => { const f = fontInfo(fam) || fontInfo(STANDINS[fam]); return f && f.weights.length ? f.weights : ALL_WEIGHTS; };
const nearestWeight = (fam, w) => weightsOf(fam).reduce((best, x) => (Math.abs(x - w) < Math.abs(best - w) ? x : best));
const escHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);      // inside a quoted attribute too
function fillFonts(sel, cur) {
  if (!sel) return;
  const list = FONTLIST ? FONTLIST.map((f) => f.family) : [];
  const missing = cur && !fontInfo(cur);
  sel.innerHTML = (missing ? `<option value="${escHtml(cur)}">${escHtml(cur)}${FONTLIST ? (STANDINS[cur] ? ` (not installed, using ${STANDINS[cur]})` : ' (not installed)') : ''}</option>` : '')
    + list.map((f) => `<option value="${escHtml(f)}">${escHtml(f)}${fontInfo(f).demo ? ' (demo)' : ''}</option>`).join('');
  sel.dataset.filled = FONTLIST ? 'all' : 'one';
  sel.value = cur;
}
function fillWeights(sel, fam, cur) {
  const tag = `${fam}|${cur}|${FONTLIST ? 1 : 0}`;
  if (!sel || sel.dataset.fam === tag) return;
  const ws = weightsOf(fam).slice();
  if (cur && !ws.includes(+cur)) ws.push(+cur);                // a weight the font doesn't have still shows (it draws the nearest)
  sel.innerHTML = ws.sort((a, b) => b - a).map((w) => `<option value="${w}">${WEIGHT_NAMES[w] || w}</option>`).join('');
  sel.value = String(cur);                                      // the new list starts at its first weight, not at the one just picked
  sel.dataset.fam = tag;
}
// The preview draws in this browser, which can't find some installed fonts by name (Windows lists them under another
// family here). For those, load the font's own files from the server once, under the name the renderer uses.
const fontLoads = {};
const browserHasFont = (() => {
  const g = document.createElement('canvas').getContext('2d'), probe = 'mmmmmmmmmmlli WQ@#abc123';
  const w = (f) => { g.font = `40px ${f}`; return g.measureText(probe).width; };
  const mono = w('monospace'), serif = w('serif');
  return (name) => w(`"${name}", monospace`) !== mono || w(`"${name}", serif`) !== serif;
})();
function ensureFont(fam) {
  if (!fam || fontLoads[fam] || (!BUNDLED_FONTS.includes(fam) && browserHasFont(fam))) return;   // bundled fonts: always ours, with every weight
  fontLoads[fam] = fetch('/fontfaces?family=' + encodeURIComponent(fam)).then((r) => r.json()).then((faces) => (ensureFont(STANDINS[fam]), Promise.all(faces.map((f) => {          // the stand-in too: it draws the characters a font lacks
    const ff = new FontFace(fam, `url(${f.url})`, { weight: String(f.weight), style: f.italic ? 'italic' : 'normal' });
    return ff.load().then(() => document.fonts.add(ff)).catch(() => {});
  })))).then(() => { fontsReady++; if (S.st) drawOverlay(true); }).catch(() => {});
}
fetch('/fonts').then((r) => r.json()).then((list) => {
  if (!Array.isArray(list) || !list.length) return;
  FONTLIST = list;
  for (const f of list) if (f.demo) demosInUse.add(f.family);
  fontsReady++;                                                      // tiles and captions drawn before this: again
  const sel = document.querySelector('#props [data-opt=font]');
  if (sel && S.st) { fillFonts(sel, viewOpts().font); updateProps(); }
}).catch(() => { /* server too old: keep the current font only */ });
const hdFrame = () => baseFrame((S.ctx && S.ctx.width) || 1080, (S.ctx && S.ctx.height) || 1920), FIELDS = makeFields(hdFrame);
const lim = (x, o) => (typeof x === 'function' ? x(o) : x);
const COLOURS = [['g1', 'g1On', 'Colour 1'], ['g2', 'g2On', 'Colour 2'], ['g3', 'g3On', 'Bright band'], ['glow', 'glowOn', 'Glow'], ['color', 'colorOn', 'Text'], ['color2', 'color2On', 'Small line'], ['box', 'boxOn', 'Highlight'], ['boxText', 'boxTextOn', 'Box text'], ['card', 'cardOn', 'Card'], ['star', 'starOn', 'Stars'], ['pink', '', 'Pink'], ['brown', '', 'Brown'], ['green', '', 'Green'], ['cream', '', 'Cream'], ['moss', '', 'Grey-green'], ['rose', '', 'Rose'], ['red', '', 'Red'], ['stroke', 'strokeOn', 'Stroke', 'strokeWidth']];
// Shadow, as in Premiere's Essential Graphics: these open under it while it is on
const SI = (inner) => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">${inner}</svg>`;
const SHADOWS = [
  ['shadowOpacity', 'Opacity', SI('<g fill="currentColor" stroke="none"><path d="M1 1h3v3H1zM7 1h3v3H7zM4 4h3v3H4zM10 4h3v3h-3zM1 7h3v3H1zM7 7h3v3H7zM4 10h3v3H4zM10 10h3v3h-3z"/></g>')],
  ['shadowAngle', 'Angle', SI('<path d="M11 2L2 12h11M8.6 12a5 5 0 0 0-1.7-4.6"/>'), '°'],
  ['shadowDist', 'Distance', SI('<path d="M1.5 1.5h8v8h-8z"/><path d="M12 4.5V12H4.5" stroke-width="1.8"/>')],
  ['shadowSize', 'Size', SI('<path d="M1.5 1.5h11v11h-11z"/><path d="M4.5 4.5h5v5h-5z" stroke-width="1.8"/>')],
  ['shadowBlur', 'Blur', SI('<path d="M2 12V2h6v10z" fill="currentColor" stroke="none"/><path d="M9.5 3v9M11.2 5.5V12M12.8 8.5V12" stroke-width="1"/>')],
];
const SBTNS = [['Faux bold', '<b>T</b>', 'bold'], ['Italic', '<i>T</i>', 'italic'], ['All caps', 'TT', 'upper'], ['All lowercase', 'tt', 'lower'], ['Small caps', 'T<span style="font-size:11px">T</span>', 'smallcaps'],
  ['Superscript', '<span>T<sup style="font-size:9px;line-height:0">1</sup></span>', 'script', 'super'], ['Subscript', '<span>T<sub style="font-size:9px;line-height:0">1</sub></span>', 'script', 'sub'], ['Underline', '<u>T</u>', 'underline']];
const ICON_TRACK = '<svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true"><text x="11" y="9" text-anchor="middle" font-family="Inter, sans-serif" font-size="9" font-weight="700" fill="#8b8b93">VA</text><path d="M3 14h16M3 14l2.5-2M3 14l2.5 2M19 14l-2.5-2M19 14l-2.5 2" stroke="#8b8b93" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>';
const ICON_LEAD = '<svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true"><text x="14" y="7.5" text-anchor="middle" font-family="Inter, sans-serif" font-size="7.5" font-weight="700" fill="#8b8b93">A</text><text x="14" y="16.5" text-anchor="middle" font-family="Inter, sans-serif" font-size="7.5" font-weight="700" fill="#8b8b93">A</text><path d="M5 2v14M5 2l-2 2.2M5 2l2 2.2M5 16l-2-2.2M5 16l2-2.2" stroke="#8b8b93" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>';
const ICON_DROP = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 22l1-1h3l9-9M3 21v-3l9-9"/><path fill="currentColor" d="M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4z"/></svg>';

// Align (Premiere Essential Graphics): to the title-safe area (10% in from each edge). Each button sets the anchor
// side and moves Position there; left/right also keep Max width inside the safe area.
const SAFE = 0.1;
const AL = (bars, line) => `<svg width="15" height="15" viewBox="0 0 15 15" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><g opacity=".6">${bars}</g>${line}</svg>`;
// Premiere-style: two bars of different length lined up on a 1px guide line (drawn on top, so it shows through)
const ALIGNS = [
  ['left', 'Align left', AL('<rect x="3" y="3" width="10" height="3"/><rect x="3" y="9" width="6" height="3"/>', '<rect x="1" y="1" width="1" height="13"/>'), { align: 'left' }],
  ['hcenter', 'Align centre', AL('<rect x="2" y="3" width="11" height="3"/><rect x="4" y="9" width="7" height="3"/>', '<rect x="7" y="1" width="1" height="13"/>'), { align: 'center' }],
  ['right', 'Align right', AL('<rect x="2" y="3" width="10" height="3"/><rect x="6" y="9" width="6" height="3"/>', '<rect x="13" y="1" width="1" height="13"/>'), { align: 'right' }],
  ['top', 'Align top', AL('<rect x="3" y="3" width="3" height="10"/><rect x="9" y="3" width="3" height="6"/>', '<rect x="1" y="1" width="13" height="1"/>'), { valign: 'top' }],
  ['vcenter', 'Align middle', AL('<rect x="3" y="2" width="3" height="11"/><rect x="9" y="4" width="3" height="7"/>', '<rect x="1" y="7" width="13" height="1"/>'), { valign: 'middle' }],
  ['bottom', 'Align bottom', AL('<rect x="3" y="2" width="3" height="10"/><rect x="9" y="6" width="3" height="6"/>', '<rect x="1" y="13" width="13" height="1"/>'), { valign: 'bottom' }],
];
function alignPatch(id, o) {
  const mw = Math.min(o.maxWidth, 1 - 2 * SAFE);
  return {
    left: { align: 'left', x: SAFE, maxWidth: mw }, hcenter: { align: undefined, x: 0.5 }, right: { align: 'right', x: 1 - SAFE, maxWidth: mw },
    top: { valign: 'top', y: SAFE }, vcenter: { valign: undefined, y: 0.5 }, bottom: { valign: 'bottom', y: 1 - SAFE },
  }[id];
}

const num = (f, label, unit = '') => `<span class="num"><span class="v" role="spinbutton" tabindex="0" data-f="${f}" aria-label="${label}"></span>${unit ? `<span class="u">${unit}</span>` : ''}</span>`;
const prow = (label, right) => `<div class="prow"><span class="pl">${label}</span>${right}</div>`;
function buildProps() {
  const box = $('props'), d = style().defaults, has = (k) => k in d, small = (style().labels || {}).color2 || 'Small line';
  box.innerHTML = `
    <span class="lbl">Text</span>
    ${has('font') ? `<select class="psel" data-opt="font" aria-label="Font" title="Fonts installed on this PC"></select>` : ''}
    <div class="fontRow">
      ${has('weight') ? `<select class="psel" data-opt="weight" aria-label="Font style" style="width:112px;margin-right:8px"></select>` : ''}
      <span class="sbtns">${SBTNS.map(([n, g, k, v]) => `<button class="sbtn" title="${n}${CHAR[k] ? ' (for some words only: double-click the caption on the video and select them)' : ''}" aria-label="${n}" data-toggle="${k}"${v ? ` data-val="${v}"` : ''} aria-pressed="false">${g}</button>`).join('')}</span>
    </div>
    ${has('font2') ? `<div class="prow"><span class="pl" style="flex:none">${small}</span>
      <select class="psel" data-opt="font2" aria-label="${small} font" title="${small} font: the template's second font" style="flex:1;min-width:0"></select>
      <select class="psel" data-opt="weight2" aria-label="${small} font style" title="${small} weight" style="width:112px"></select></div>` : ''}
    <div class="tl2">
      ${has('tracking') ? `<span title="Tracking (1/1000 em)">${ICON_TRACK}${num('tracking', 'Tracking')}</span>` : ''}
      ${has('lead') ? `<span title="Leading: line to line. Type 0 or Auto for automatic">${ICON_LEAD}${num('leading', 'Leading', 'px')}<button class="autoBtn" data-auto="lead" title="Automatic leading: the template's own line spacing">Auto</button></span>` : ''}
    </div>
    <div style="display:flex;flex-direction:column;gap:2px">
      <div title="In px of a frame 540 wide, on every timeline: 24 here is 48 px on a 1080p one. A 4K timeline gets it at its full size: the same look, just as sharp.">${prow('Font size', num('size', 'Font size', 'px'))}</div>
      <div class="slider" data-slide="size" role="slider" tabindex="0" aria-label="Font size"><i></i></div>
    </div>
    <div class="hr"></div>
    <div class="cols2">
      <div class="col">
        <span class="lbl">Position</span>
        ${(style().features || []).includes('align') ? prow('Align', `<span class="sbtns aligns">${ALIGNS.map(([id, n, svg]) => `<button class="sbtn" data-align="${id}" title="${n} (to the title-safe area)" aria-label="${n}" aria-pressed="false">${svg}</button>`).join('')}</span>`) : ''}
        ${prow('Position', `<span style="display:flex;gap:14px">${has('x') ? num('x', 'Centre X', 'X') : ''}${num('y', 'Centre Y', 'Y')}</span>`)}
        ${prow('Max width', num('maxWidth', 'Max width', 'px'))}
        ${has('boxPad') ? prow('Box padding', num('boxPad', 'Box padding', 'px')) : ''}
      </div>
      <div class="col">
        ${has('grad') ? `<span class="lbl">Gradient</span>
        <div class="grads" role="group" aria-label="Gradient">${GRADIENTS.map((g) => `<button class="gradBtn" data-grad="${g.id}" title="${g.name}" aria-label="${g.name} gradient" aria-pressed="false"><i style="background:${gradCss(gradOpts(g.id))}"></i><span>${g.name}</span></button>`).join('')}</div>` : ''}
        <span class="lbl">Colour</span>
        ${COLOURS.filter(([k]) => has(k)).map(([k, on, label, extra]) => [k, on, (style().labels || {})[k] || label, extra]).map(([k, on, label, extra]) => `<div class="prow">
          ${has(on) ? `<input type="checkbox" data-check="${on}" aria-label="${label} on">` : ''}
          <span class="pl">${label}</span>
          ${extra && has(extra) ? num(extra, label + ' width', 'px') : ''}
          <span class="swatch" title=""><input type="color" data-colour="${k}" aria-label="${label} colour"></span>
          <button class="pick" data-pick="${k}" title="Pick from the video" aria-label="Pick ${label} colour from the video">${ICON_DROP}</button>
        </div>`).join('')}
      </div>
      ${has('shadowOn') ? `<div class="col" data-shadow>
        <span class="lbl">Shadow</span>
        <div class="prow">
          <input type="checkbox" data-check="shadowOn" aria-label="Drop shadow on">
          <span class="pl">Drop shadow</span>
          <span class="swatch" title=""><input type="color" data-colour="shadow" aria-label="Shadow colour"></span>
          <button class="pick" data-pick="shadow" title="Pick from the video" aria-label="Pick Shadow colour from the video">${ICON_DROP}</button>
        </div>
        <div class="shRows">${SHADOWS.map(([f, label, icon, unit]) => `<div class="prow" title="${label}"><span class="shIcon">${icon}</span><div class="slider" data-slide="${f}" role="slider" tabindex="0" aria-label="Shadow ${label.toLowerCase()}"><i></i></div>${num(f, 'Shadow ' + label.toLowerCase(), unit)}</div>`).join('')}</div>
      </div>` : ''}
    </div>`;
  box.dataset.style = style().id;
}
// one undo step per drag, typed value or colour pick
// the captions Properties change: the one being typed in, else the selected ones; none = every caption (the template)
function scopeCaps() { const tgt = charTarget(); return tgt ? [tgt.c] : chosen(); }
function setCapOpts(list, patch) {                          // a caption's own settings; a value equal to the template's is dropped
  const base = opts();
  for (const c of list) {
    const n = { ...(c.opts || {}) };
    for (const k in patch) { const v = patch[k]; if (v === undefined || JSON.stringify(v) === JSON.stringify(base[k])) delete n[k]; else n[k] = v; }
    if (Object.keys(n).length) c.opts = n; else delete c.opts;
  }
}
function setOpts(patch, undoable = true) {
  if (undoable) snapshot();
  if (TL.typing >= 0) commitTyped();                         // first the text typed so far: the change is for its words
  const tgt = charTarget(), scope = scopeCaps(), chars = {}, rest = {};
  // With two fonts, the main font's settings belong to the caption, not to each of its words: those would reach the small
  // words too. Selected words do get their own, and Font size is for all of them.
  const perWord = (k) => CHAR[k] && (k === 'size' || !twoFonts() || (tgt && TL.ks));
  if (scope.length) {
    for (const k in patch) (perWord(k) ? chars : rest)[k] = patch[k];
    if (Object.keys(chars).length) { if (tgt) applyChars(tgt, chars); else for (const c of scope) applyChars({ c, ks: c.words.map((_, k) => k) }, chars); }
    if (Object.keys(rest).length) { clearChars(scope, rest); setCapOpts(scope, rest); }
  } else {
    clearChars(caps(), patch);                               // the whole text: every word follows the template again
    for (const c of caps()) if (c.opts) { const n = { ...c.opts }; for (const k in patch) delete n[k]; if (Object.keys(n).length) c.opts = n; else delete c.opts; }
    S.st.opts = { ...S.st.opts, ...patch };                  // text settings too: they are the template's now
    for (const k in S.st.opts) if (S.st.opts[k] === undefined) delete S.st.opts[k];   // undefined = back to the template's own value (Auto)
  }
  if (tgt) renderTypeBox();
  if ('size' in patch && !S.playing) wholeAt = now();
  updateProps(); updateScope(); updateSend(); refreshList(); drawTimeline(); drawOverlay(true); save();
}
const fmtNum = (v, f) => (FIELDS[f].step < 1 ? (Math.round(v * 10) / 10).toString() : String(Math.round(v)));
function updateProps() {
  const box = $('props'), o = viewOpts(), mx = o._mixed || {};
  box.querySelectorAll('[data-f]').forEach((el) => { if (!el.querySelector('input')) el.textContent = mx[FIELDS[el.dataset.f].key] ? '–' : fmtNum(FIELDS[el.dataset.f].get(o), el.dataset.f); });
  const sc = !S.st ? [] : scopeCaps().length ? scopeCaps() : caps(), leadOf = (c) => (c && c.opts && 'lead' in c.opts ? c.opts.lead : S.st && S.st.opts ? S.st.opts.lead : null);
  const leadAuto = !S.st || (sc.length ? sc.every((c) => leadOf(c) == null) : leadOf(null) == null), lv = box.querySelector('[data-f=leading]');
  if (lv) { if (leadAuto && !lv.querySelector('input')) lv.textContent = 'Auto'; lv.parentNode.classList.toggle('auto', leadAuto); }
  box.querySelectorAll('[data-auto]').forEach((el) => el.classList.toggle('hidden', leadAuto));
  const fs = box.querySelector('[data-opt=font]');
  if (fs && document.activeElement !== fs && ((!mx.font && fs.value !== o.font) || !fs.dataset.filled || (FONTLIST && fs.dataset.filled !== 'all'))) fillFonts(fs, o.font);
  fillWeights(box.querySelector('[data-opt=weight]'), o.font, o.weight);
  ensureFont(o.font);
  const f2 = box.querySelector('[data-opt=font2]');            // a pairing's second font (styles/pairs.js)
  if (f2 && document.activeElement !== f2 && (f2.value !== o.font2 || !f2.dataset.filled || (FONTLIST && f2.dataset.filled !== 'all'))) fillFonts(f2, o.font2);
  fillWeights(box.querySelector('[data-opt=weight2]'), o.font2, o.weight2);
  ensureFont(o.font2);
  box.querySelectorAll('[data-opt]').forEach((el) => { const k = el.dataset.opt; if (document.activeElement !== el) el.value = mx[k] || (k === 'weight' && mx.font) || (k === 'weight2' && mx.font2) ? '' : String(o[k]); });   // '' shows blank: the selected words differ
  box.querySelectorAll('[data-toggle]').forEach((el) => el.setAttribute('aria-pressed', String(!mx[el.dataset.toggle] && (el.dataset.val ? o[el.dataset.toggle] === el.dataset.val : !!o[el.dataset.toggle]))));
  box.querySelectorAll('[data-align]').forEach((el) => { const want = ALIGNS.find((a) => a[0] === el.dataset.align)[3], k = Object.keys(want)[0]; el.setAttribute('aria-pressed', String((o[k] || (k === 'align' ? 'center' : 'middle')) === want[k])); });
  box.querySelectorAll('[data-check]').forEach((el) => { el.checked = o[el.dataset.check] !== false; });
  box.querySelectorAll('[data-colour]').forEach((el) => { const v = String(o[el.dataset.colour] || '#000000').toLowerCase(), m = !!mx[el.dataset.colour]; el.value = v; el.parentNode.style.background = v; el.parentNode.classList.toggle('mixed', m); el.parentNode.title = m ? 'Mixed: captions have different colours. Pick one to give them all the same.' : v.toUpperCase(); });
  box.querySelectorAll('[data-pick]').forEach((el) => el.classList.toggle('on', S.pick === el.dataset.pick));
  box.querySelectorAll('[data-grad]').forEach((el) => {         // marked while every colour is still the preset's own
    const g = gradOpts(el.dataset.grad);
    el.setAttribute('aria-pressed', String(['grad', ...GRAD_KEYS].every((k) => !mx[k] && String(o[k]).toLowerCase() === g[k].toLowerCase())));
  });
  box.querySelectorAll('[data-slide]').forEach((sl) => {
    const F = FIELDS[sl.dataset.slide], v = F.get(o), m = mx[F.key];
    sl.firstChild.style.left = m ? '50%' : Math.max(0, Math.min(100, (v - F.min) / (F.max - F.min) * 100)) + '%';
    sl.setAttribute('aria-valuemin', F.min); sl.setAttribute('aria-valuemax', F.max); sl.setAttribute('aria-valuenow', m ? '' : fmtNum(v, sl.dataset.slide));
  });
  const sh = box.querySelector('.shRows');
  if (sh) sh.classList.toggle('hidden', o.shadowOn === false && !mx.shadowOn);   // some captions have one: their settings stay in reach
}
function buildControls() {
  if (!S.st) return;
  if ($('props').dataset.style !== style().id) buildProps();
  updateProps(); updateScope();
  const mw = S.st.maxWords || 4;
  $('maxWords').title = `Best for ${style().name}: ${wordsLabel(style().words)}`;
  $('maxWords').value = String([1, 2, 4, 6].reduce((a, b) => (Math.abs(b - mw) < Math.abs(a - mw) ? b : a)));
}
// drag a blue number sideways (Shift: 10×), or click it to type
$('props').addEventListener('mousedown', (e) => {
  const el = e.target.closest('[data-f]');
  if (!el || el.querySelector('input') || !S.st) return;
  e.preventDefault();
  const F = FIELDS[el.dataset.f], o0 = viewOpts(), v0 = F.get(o0), x0 = e.clientX;
  let moved = false;
  const move = (ev) => {
    const dx = ev.clientX - x0;
    if (!moved && Math.abs(dx) < 3) return;
    const v = Math.max(lim(F.min, o0), Math.min(lim(F.max, o0), v0 + dx * F.step * (ev.shiftKey ? 10 : 1)));
    setOpts(F.set(v, o0), !moved); moved = true;
  };
  const up = () => {
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
    if (!moved) typeNumber(el);
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
});
$('props').addEventListener('click', (e) => { const a = e.target.closest('[data-align]'); if (a && S.st) setOpts(alignPatch(a.dataset.align, viewOpts())); });
$('props').addEventListener('click', (e) => { const b = e.target.closest('[data-grad]'); if (b && S.st) setOpts(gradOpts(b.dataset.grad)); });
$('props').addEventListener('click', (e) => { const b = e.target.closest('[data-auto]'); if (b && S.st) setOpts({ [b.dataset.auto]: undefined }); });
$('props').addEventListener('keydown', (e) => { const el = e.target.closest('[data-f]'); if (el && e.key === 'Enter' && !el.querySelector('input')) { e.preventDefault(); typeNumber(el); } });
function typeNumber(el) {
  const F = FIELDS[el.dataset.f], inp = document.createElement('input');
  inp.value = el.textContent; el.textContent = ''; el.appendChild(inp); inp.focus(); inp.select();
  let done = false;
  const finish = (keep) => {
    if (done) return; done = true;
    const v = parseFloat(inp.value), o = viewOpts();
    el.textContent = '';
    if (keep && F.key === 'lead' && (/^\s*(auto)?\s*$/i.test(inp.value) || v <= 0)) setOpts({ lead: undefined });
    else if (keep && isFinite(v)) setOpts(F.set(Math.max(lim(F.min, o), Math.min(lim(F.max, o), v)), o));
    updateProps();
  };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}
// sliders: Font size and the Shadow settings
$('props').addEventListener('mousedown', (e) => {
  const sl = e.target.closest('[data-slide]');
  if (!sl || !S.st) return;
  e.preventDefault();
  const F = FIELDS[sl.dataset.slide], o0 = viewOpts();
  let first = true;
  const at = (ev) => {
    const r = sl.getBoundingClientRect(), k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
    setOpts(F.set(Math.round((F.min + k * (F.max - F.min)) / F.step) * F.step, o0), first); first = false;
  };
  at(e);
  const up = () => { window.removeEventListener('mousemove', at); window.removeEventListener('mouseup', up); };
  window.addEventListener('mousemove', at); window.addEventListener('mouseup', up);
});
$('props').addEventListener('click', (e) => {
  const t = e.target.closest('[data-toggle]');
  if (t && S.st) {
    const k = t.dataset.toggle, val = t.dataset.val, on = t.getAttribute('aria-pressed') !== 'true', patch = { [k]: val ? (on ? val : '') : on };
    // letters are capitals, small caps or lower case: one of them. Off again: the others as in the template
    const cases = ['upper', 'smallcaps', 'lower'];
    if (cases.includes(k)) for (const c of cases) if (c !== k) patch[c] = on ? false : undefined;
    setOpts(patch); return;
  }
  const p = e.target.closest('[data-pick]');
  if (p) { S.pick = S.pick === p.dataset.pick ? null : p.dataset.pick; $('stage').classList.toggle('picking', !!S.pick); updateProps(); if (S.pick) toast('Click the video to pick the colour. Esc cancels.'); }
});
$('props').addEventListener('change', (e) => {
  const el = e.target;
  if (!S.st) return;
  if (el.dataset.opt === 'font') setOpts({ font: el.value, weight: nearestWeight(el.value, viewOpts().weight || 800) });   // keep the weight if the font has it, else its nearest
  else if (el.dataset.opt === 'font2') setOpts({ font2: el.value, weight2: nearestWeight(el.value, viewOpts().weight2 || 400) });
  else if (el.dataset.opt) setOpts({ [el.dataset.opt]: +el.value });                       // weight, weight2
  else if (el.dataset.check) setOpts({ [el.dataset.check]: el.checked });
  else if (el.dataset.colour) { el.dataset.armed = ''; }
});
// colour input: live while the picker is open, one undo step per pick
$('props').addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset.colour || !S.st) return;
  setOpts({ [el.dataset.colour]: el.value.toUpperCase() }, el.dataset.armed !== '1');
  el.dataset.armed = '1';
});
// eyedropper: the colour under the click, from the video frame
function pickAt(e) {
  const key = S.pick;
  S.pick = null; $('stage').classList.remove('picking'); updateProps();
  const el = P.el;
  if (!el || el.readyState < 2 || !el.videoWidth) return toast('No video frame to pick from here.');
  const r = el.getBoundingClientRect();
  const u = (e.clientX - r.left) / r.width * el.videoWidth, v = (e.clientY - r.top) / r.height * el.videoHeight;
  if (u < 0 || v < 0 || u >= el.videoWidth || v >= el.videoHeight) return toast('That spot is outside the video.');
  try {
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    g.canvas.width = g.canvas.height = 1;
    g.drawImage(el, Math.floor(u), Math.floor(v), 1, 1, 0, 0, 1, 1);
    const [R, G, B] = g.getImageData(0, 0, 1, 1).data;
    setOpts({ [key]: '#' + [R, G, B].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase() });
  } catch (err) { toast('Could not read that frame: ' + err.message); }
}
$('stage').addEventListener('click', (e) => { if (S.pick) pickAt(e); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.pick) { S.pick = null; $('stage').classList.remove('picking'); updateProps(); } });

$('resetBtn').onclick = () => {                            // selected captions: back to the template; nothing selected: the template's own settings
  if (!S.st) return;
  const sc = scopeCaps(); snapshot();
  if (!sc.length) S.st.opts = {};
  for (const c of sc.length ? sc : caps()) ownLookOff(c);
  if (TL.typing >= 0) renderTypeBox();
  edited(false);
};
$('maxWords').onchange = () => { if (!S.st) return; S.st.grouped = grouped(); S.st.maxWords = +$('maxWords').value; updateSrt(); save(); };
$('rearrangeBtn').onclick = () => {
  if (!caps().length) return;
  snapshot();
  regroup(+$('maxWords').value); edited(true);
  toast(`Rearranged into ${caps().length} captions.`);
};
function regroup(n) {
  S.st.maxWords = S.st.grouped = n;
  const old = caps().slice();
  S.st.caps = C.renumber(C.buildCaptions(C.flatWords(caps()), { maxWords: S.st.maxWords }));
  for (const c of caps()) {                                  // a caption's own settings go with its first word
    const w = c.words[0], o = w && old.find((q) => q.opts && w.start >= q.start - 1e-6 && w.start < q.end);
    if (o) c.opts = { ...o.opts };
  }
  S.chosen = new Set(); S.sel = -1;
}

// ---------- Generate: Premiere exports the audio, the speech model writes the captions ----------
// Languages: India's 22 + English. whisper.cpp knows most of them;
// for the ones it doesn't (WHISPER_NO), the server lets it detect the language.
const LANGS = [['as', 'Assamese', 'অসমীয়া'], ['bn', 'Bengali', 'বাংলা'], ['brx', 'Bodo', 'बड़ो'], ['doi', 'Dogri', 'डोगरी'],
  ['gu', 'Gujarati', 'ગુજરાતી'], ['hi', 'Hindi', 'हिन्दी'], ['kn', 'Kannada', 'ಕನ್ನಡ'], ['ks', 'Kashmiri', 'کٲشُر'],
  ['kok', 'Konkani', 'कोंकणी'], ['mai', 'Maithili', 'मैथिली'], ['ml', 'Malayalam', 'മലയാളം'], ['mni', 'Manipuri', 'ꯃꯤꯇꯩꯂꯣꯟ'],
  ['mr', 'Marathi', 'मराठी'], ['ne', 'Nepali', 'नेपाली'], ['or', 'Odia', 'ଓଡ଼ିଆ'], ['pa', 'Punjabi', 'ਪੰਜਾਬੀ'],
  ['sa', 'Sanskrit', 'संस्कृतम्'], ['sat', 'Santali', 'ᱥᱟᱱᱛᱟᱲᱤ'], ['sd', 'Sindhi', 'सिन्धी'], ['ta', 'Tamil', 'தமிழ்'],
  ['te', 'Telugu', 'తెలుగు'], ['ur', 'Urdu', 'اردو']];
const WHISPER_NO = new Set(['brx', 'doi', 'ks', 'kok', 'mai', 'mni', 'or', 'sat']);
const langOpt = ([c, n, nat]) => `<option value="${c}"${WHISPER_NO.has(c) ? ' title="The speech model detects this one itself"' : ''}>${n} · ${nat}</option>`;
$('genLang').innerHTML = '<option value="auto">Detect</option>'
  + `<optgroup label="Indian languages">${[LANGS.find((l) => l[0] === 'hi'), ...LANGS.filter((l) => l[0] !== 'hi')].map(langOpt).join('')}</optgroup>`
  + '<optgroup label="English"><option value="en">English</option></optgroup>';

// Captions in: three choices. Written in English = the spoken words in English letters, spelled by an AI model
// (server/speech/roman.js).
$('genScript').innerHTML = '<option value="roman" title="The words as spoken, in English letters: main ghar ja raha hoon. Sends the words, the script and the brand words to OpenRouter, not the audio.">Written in English</option>'
  + '<option value="english" title="The meaning in English: I am going home. For Kannada, Tamil, Telugu and India\'s other languages (not Hindi) it sends the heard words, the script and the brand words to OpenRouter, not the audio.">Translated to English</option><option value="native" title="The words as spoken, in the language\'s own letters">As spoken</option>';

// Each sequence keeps its own settings. One without any starts with what its captions were generated with (a duplicate has
// its original's), else with what was picked last on another one.
const GEN_KEY = 'cfx.gen.' + SEQ;
const gen = Object.assign({ script: '', scriptName: '', track: 'mix' }, JSON.parse(localStorage.getItem(GEN_KEY) || '{}'));
const saveGen = () => localStorage.setItem(GEN_KEY, JSON.stringify(gen));
const genNow = (k) => gen[k] ?? (S.st && S.st.gen && S.st.gen[{ lang: 'language' }[k] || k]) ?? localStorage.getItem('cfx.' + k) ?? '';
const setGen = (k, v) => { gen[k] = v; localStorage.setItem('cfx.' + k, v); saveGen(); };
$('scriptText').value = gen.script;
// audio tracks from Premiere: the sequence mix first, then A1, A2 … (tracks with no clips can't be picked)
let trackKey = '';
function fillTracks() {
  const tr = (S.ctx && S.ctx.audioTracks) || [], key = JSON.stringify(tr);
  if (key === trackKey) return;
  trackKey = key;
  $('genTrack').innerHTML = '<option value="mix">All audio (mix)</option>' + tr.map((t) =>
    `<option value="${t.index}"${t.clips ? '' : ' disabled'}>A${t.index + 1} · ${escHtml(t.name)} (${t.clips} clip${t.clips === 1 ? '' : 's'})</option>`).join('');
  const ok = gen.track === 'mix' || tr.some((t) => String(t.index) === String(gen.track) && t.clips);
  $('genTrack').value = ok ? String(gen.track) : 'mix';
}
function updateGen() {
  const d = (S.ctx && S.ctx.duration) || 0;
  $('genRange').textContent = `In 0:00 → Out ${fmt(d).replace(/\.\d+$/, '')} · ${Math.round(d)} s`;
  fillTracks();
  const busy = !!S.job;
  modelNote();
  $('genBtn').disabled = busy || !S.panel || !!S.noSpeech;
  $('genBtn').title = S.noSpeech ? S.noSpeech : !S.panel ? 'Open the Caption Fx panel in Premiere' : busy ? 'Wait for the current job to finish'
    : 'Premiere exports the audio (Premiere is busy for a moment), then the speech model writes the captions';
}
// A speech model this PC doesn't have yet: the server downloads it (server/models.js), as in the panel (main.js). Without the
// first there is no Generate; the one for India's languages is offered with those (translated only with an OpenRouter key, without it Whisper translates), and Whisper hears them until it is there;
// the one for exact word times is offered with English, and can be turned down.
const gb = (n) => (n / 1e9).toFixed(1);
function showModels(ms) {
  const was = S.models; S.models = ms;
  if (ms.speech && S.noSpeech) toast('The speech model is ready: Generate works now.');
  if (was && was.indic.state !== 'ready' && ms.indic.state === 'ready') toast("The model for India's languages is ready.");
  if (was && was.english.state !== 'ready' && ms.english.state === 'ready') toast('English captions now follow every word exactly.');
  S.noSpeech = ms.speech ? '' : 'Generate needs the speech model: download it once.';
  updateGen();
}
function modelNote() {
  const ms = S.models, lang = LANGS.find((l) => l[0] === $('genLang').value && l[0] !== 'hi');
  const id = !ms ? '' : !ms.speech ? 'whisper' : lang && ($('genScript').value !== 'english' || S.ai) && ms.indic.state !== 'ready' ? 'indic'
    : $('genLang').value === 'en' && ms.english.state !== 'ready' && (ms.english.state !== 'none' || !localStorage.getItem('cfx.noEnglish')) ? 'english' : '';
  $('genNote').classList.toggle('hidden', !id);
  if (!id) return;
  const m = ms[id], run = ['downloading', 'checking', 'unpacking', 'trying'].includes(m.state), it = m.name;
  const turn = ms.all.on && !run && !m.refused && m.state !== 'error';      // the panel is downloading them all: this one comes by itself
  const left = m.left == null ? '' : m.left < 60 ? ' · less than a minute left' : m.left < 5400 ? ` · ${Math.round(m.left / 60)} min left` : ` · ${(m.left / 3600).toFixed(1)} hours left`;
  $('gnText').textContent = turn ? `${it} is on its way: the speech models are downloading, one after the other.` : m.state === 'error' ? m.error : m.state === 'paused' ? `${it}: paused at ${m.pct}%` : m.state === 'checking' ? `Checking ${it}… ${m.pct}%`
    : m.state === 'unpacking' ? `Unpacking ${it}…` : m.state === 'trying' ? `Trying out ${it}…`
    : m.offline ? `No connection. ${it} goes on downloading by itself once there is one.` : m.copy ? `Copying ${it}… ${m.pct}%`
    : run ? `Downloading ${it}… ${m.pct}% · ${gb(m.got)} of ${gb(m.size)} GB${left}`
    : id === 'whisper' ? `${it}: Generate needs it. Download it once (${gb(m.size)} GB); you can go on working meanwhile.`
    : id === 'english' ? `${it}: exact word times for English, so captions stay with the voice, also after a pause. Download it once (${gb(m.size)} GB).`
    : `${it}: Whisper can miss or repeat words in ${lang[1]}. This model hears it better: download it once (${gb(m.size)} GB).`;
  $('gnBar').classList.toggle('hidden', turn || m.state === 'none' || m.state === 'error'); $('gnFill').style.width = m.pct + '%';
  $('gnNo').classList.toggle('hidden', id !== 'english' || run || turn); $('gnGo').classList.toggle('hidden', turn);
  $('gnNo').onclick = () => { localStorage.setItem('cfx.noEnglish', '1'); api('/models/english/drop', 'POST', {}).then((r) => (r.ok ? showModels(r.models) : toast(r.error))); };
  $('gnGo').textContent = run ? (m.copy ? 'Cancel' : 'Pause') : m.state === 'paused' ? 'Go on' : m.state === 'error' ? 'Try again' : 'Download';
  $('gnGo').onclick = () => api(`/models/${id}/${run ? 'pause' : 'start'}`, 'POST', {}).then((r) => (r.ok ? showModels(r.models) : toast(r.error)));
}
const scriptText = (name, text) => (/\.srt$/i.test(name)
  ? text.replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.split('\n').filter((l) => !/^\d+$/.test(l.trim()) && !l.includes('-->')).join(' ')).join('\n')
  : text);
function takeScript(file) {
  if (!file) return;
  if (file.size > 2e6) return toast('That script is too big (over 2 MB).');
  const r = new FileReader();
  r.onload = () => {
    gen.script = scriptText(file.name, String(r.result)).trim(); gen.scriptName = file.name;
    $('scriptText').value = gen.script; saveGen();
  };
  r.readAsText(file);
}
const st = $('scriptText');
st.addEventListener('input', () => { gen.script = st.value; gen.scriptName = st.value.trim() ? (gen.scriptName || 'pasted') : ''; saveGen(); });
['dragenter', 'dragover'].forEach((ev) => st.addEventListener(ev, (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); st.classList.add('over'); } }));
['dragleave', 'drop'].forEach((ev) => st.addEventListener(ev, () => st.classList.remove('over')));
st.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); takeScript(e.dataTransfer.files[0]); } });
for (const ta of [st, $('brandText')]) ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') ta.blur(); });
$('brandText').addEventListener('input', () => setGen('brand', $('brandText').value));
$('genScript').onchange = () => { setGen('out', $('genScript').value); modelNote(); };
// English speech is already in English letters: Written in English and Translated to English are hidden then. The saved
// choice stays, so another language picked later gets it back.
function syncCaptionsIn() {
  const en = $('genLang').value === 'en';
  for (const o of $('genScript').options) if (o.value !== 'native') { o.hidden = en; o.disabled = en; }
  const saved = genNow('out');
  $('genScript').value = en ? 'native' : ['roman', 'english', 'native'].includes(saved) ? saved : 'native';
}
$('genLang').onchange = () => { setGen('lang', $('genLang').value); localStorage.removeItem('cfx.noEnglish'); syncCaptionsIn(); modelNote(); };
function showGen() {
  $('genLang').value = genNow('lang') || 'en';
  if (!$('genLang').value) $('genLang').value = 'en';
  if (document.activeElement !== $('brandText')) $('brandText').value = genNow('brand');
  syncCaptionsIn();
}
showGen();
$('genTrack').onchange = () => { gen.track = $('genTrack').value; saveGen(); };
$('genBtn').onclick = async () => {
  if (!S.st) return;
  if (!S.panel) return toast('Open the Caption Fx panel in Premiere first.');
  if (caps().length && !confirm(`Replace the ${caps().length} captions with new ones made from the audio? (Undo brings them back.)`)) return;
  await saveNow();
  snapshot();
  genErr('');
  const j = await api(`/session/${SEQ}/generate`, 'POST', {
    language: $('genLang').value, out: $('genScript').value, track: $('genTrack').value, brand: $('brandText').value,
    script: gen.script, scriptName: gen.scriptName, maxWords: +$('maxWords').value,
  });
  if (j.ok === false) { S.undo.pop(); return toast(j.error); }
  G.info = genInfo(); G.started = jobStart(j);
  showJob(j);
};

// ---------- Generate views: form → Processing → Done ----------
// Processing shows the job's % and a step list built from the server's pct ranges (server.js generate/transcribe).
// Done stays on screen (Generate tab) until New captions brings the form back.
const G = { view: 'form', started: 0, info: null };
const GEN_STEPS = (info) => [['Exporting audio from Premiere', 0, 3], ['Preparing audio', 3, 8], ['Loading the speech model', 8, 10],
  [info && info.translate && !info.ai ? 'Transcribing & translating' : 'Transcribing', 10, info && info.ai ? 70 : info && info.roman ? 80 : 98],
  ...(info && info.ai ? [['Translating to English', 70, 95], ['Timing the words', 95, 98]] : []),
  ...(info && info.roman ? [['Writing in English letters', 80, 98]] : []), ['Building captions', 98, 100]];
const mmss = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const jobStart = (j) => parseInt(String(j.id).split('-').pop(), 36) || Date.now();     // job ids end in Date.now() in base 36
function genView(v) {
  G.view = v;
  $('genForm').classList.toggle('hidden', v !== 'form');
  $('genProc').classList.toggle('hidden', v !== 'proc');
  $('genDone').classList.toggle('hidden', v !== 'done');
}
function genErr(msg, soft) {
  $('genErr').textContent = msg || '';
  $('genErr').classList.toggle('hidden', !msg);
  $('genErr').classList.toggle('soft', !!soft);
}
function genInfo() {                                  // what was picked, for the Processing and Done screens
  const t = (id) => { const s = $(id); return s.options[s.selectedIndex] ? s.options[s.selectedIndex].text : ''; };
  return { lang: t('genLang'), out: t('genScript'), track: t('genTrack'), translate: $('genScript').value === 'english' && $('genLang').value !== 'en',
    roman: $('genScript').value === 'roman' && $('genLang').value !== 'en' };
}
// update step rows in place: rebuilding them on every update would replay the tick/spinner animations.
// A finished step shows how long it took (from the end of the step before it), the running one its % when it is long.
const ICON_TICK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const secs = (t) => (t < 1 ? '<1 s' : t < 60 ? Math.round(t) + ' s' : mmss(t));
function renderGenSteps(pct) {
  const steps = GEN_STEPS(G.info), box = $('genSteps'), key = steps.map((s) => s[0]).join('|');
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = steps.map((s) => `<div class="gstep"><span class="icon"></span><span class="name">${escHtml(s[0])}</span><span class="state"></span></div>`).join('');
  }
  steps.forEach((s, i) => {
    const row = box.children[i], st = pct >= s[2] ? 'done' : pct >= s[1] ? 'active' : 'wait';
    if (row.dataset.st !== st) {
      row.dataset.st = st;
      row.className = 'gstep' + (st === 'done' ? ' lit' : st === 'active' ? ' now' : '');
      row.firstChild.innerHTML = st === 'done' ? `<span class="check">${ICON_TICK}</span>` : st === 'active' ? '<span class="spin"></span>' : '<span class="wait"></span>';
      if (st === 'done') { const now = Date.now(); row.lastChild.textContent = secs((now - (G.lastStep || now)) / 1000); G.lastStep = now; }
    }
    if (st === 'active') row.lastChild.textContent = s[2] - s[1] > 5 ? Math.round((pct - s[1]) / (s[2] - s[1]) * 100) + '%' : '';
    if (st === 'wait') row.lastChild.textContent = '';
  });
}
function genShowJob(j) {
  if (j.state === 'running') {
    if (G.view !== 'proc') {
      G.info = G.info || genInfo(); G.started = G.started || jobStart(j); G.lastStep = G.started;
      $('genSteps').dataset.key = '';                 // fresh rows (and step times) for this run
      genView('proc');
    }
    const pct = j.pct || 0;
    G.info.ai = j.steps === 'ai';                     // the AI model translates (server/speech/translate.js), or Whisper does
    $('genPct').textContent = Math.floor(pct);
    $('genFill').style.width = pct + '%';
    $('genSub').textContent = /^Getting the graphics card/.test(j.msg) ? j.msg : `${G.info.lang.split(' · ')[0]} · ${G.info.out} · ${Math.round((S.ctx && S.ctx.duration) || 0)} s of audio`;
    renderGenSteps(pct);
    return;
  }
  const took = G.started ? (Date.now() - G.started) / 1000 : 0, info = G.info || genInfo();
  G.started = 0; G.info = null;
  if (j.state === 'done') {
    const n = j.result.captions, c = j.result.check;
    $('gdTitle').textContent = `${n} caption${n === 1 ? '' : 's'} ready`;
    $('gdSub').textContent = (c ? `${c} word${c === 1 ? '' : 's'} worth a listen` : 'Nothing to check') + (j.result.spelled ? ` · ${j.result.spelled} spelling${j.result.spelled === 1 ? '' : 's'} corrected` : '') + (took ? ` · took ${secs(took)}` : '')
      + (j.result.noSpelling ? `. The spelling was not checked: ${j.result.noSpelling.replace(/\.$/, '')}` : '')
      + (j.result.weak ? `. Whisper heard the ${info.lang.split(' · ')[0]}: it can miss or repeat words. The model for India's languages hears it better: download it on the Generate tab.` : '')
      + (j.result.whisper ? `. Whisper translated this one, so check the meaning: ${j.result.whisper.replace(/\.$/, '')}.` : '')
      + (j.result.slow ? `. ${j.result.slow}` : '');
    $('gdMeta').textContent = `${info.lang.split(' · ')[0]} · ${info.out} · ${info.track}`;
    $('genReview').textContent = c ? `Check ${c} word${c === 1 ? '' : 's'}` : 'Review captions';
    $('genReview').dataset.go = c ? 'check' : 'captions';
    genView('done');
  } else {
    genView('form');
    genErr(/^Cancelled/.test(j.error || '') ? 'Generate was cancelled. Your captions were not changed.' : `Generate failed: ${j.error}`, /^Cancelled/.test(j.error || ''));
  }
}
setInterval(() => { if (G.view === 'proc' && G.started) $('genElapsed').textContent = mmss((Date.now() - G.started) / 1000); }, 500);
$('genCancel').onclick = () => cancelJob();
$('genNew').onclick = () => { genErr(''); genView('form'); };
$('genReview').onclick = () => leftTab($('genReview').dataset.go || 'captions');

// ---------- Check: words to listen to (unsure, brand words, not in the script) ----------
const checks = () => (S.st && S.st.check) || [];
const ICON_PLAY_S = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>';
function buildCheck() {
  const items = checks(), open = items.filter((x) => !x.ok).length, box = $('checkList');
  const tab = document.querySelector('#left [data-tab=check]');
  tab.innerHTML = 'Check' + (open ? ` <span class="badge">${open}</span>` : '');
  const done = items.length - open;
  $('paneCheck').querySelector('.checkHead').classList.toggle('hidden', !items.length);
  box.classList.toggle('hidden', !items.length);
  $('checkEmpty').classList.toggle('hidden', !!items.length);
  $('allOk').setAttribute('aria-pressed', String(items.length > 0 && !open));
  $('allOk').querySelector('span').textContent = items.length && !open ? 'All checked' : 'All OK';
  $('checkHint').innerHTML = open ? `<b>${open}</b> to check${done ? ` · ${done} done` : ''}` : `All <b>${items.length}</b> checked`;
  if (box.contains(document.activeElement) && document.activeElement.type === 'text') return;     // don't pull the field out from under the cursor
  box.innerHTML = '';
  items.forEach((it) => {
    const el = document.createElement('div');
    el.className = 'item' + (it.ok ? ' done' : ''); el.dataset.id = it.id;
    el.innerHTML = `<div class="r1"><button class="ib" data-play title="Play from here" aria-label="Play">${ICON_PLAY_S}</button><span class="mono dim small"></span><span class="tag"></span></div>
      <span class="heard">Heard: <i></i></span>${it.maybe && !it.ok ? '<button class="maybe" data-maybe title="Put this in the caption"></button>' : ''}
      <div class="r3"><input type="text" spellcheck="false"><button class="okBtn" data-ok aria-pressed="false" title="This word is right"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 6.3l2.4 2.4 5.2-5.4"/></svg><span>OK</span></button></div>`;
    el.querySelector('.mono').textContent = fmt(it.t);
    el.querySelector('.tag').textContent = it.tag;
    el.querySelector('i').textContent = `“${it.heard}”`;
    el.querySelector('input[type=text]').value = checkValue(it);
    if (el.querySelector('[data-maybe]')) el.querySelector('[data-maybe]').textContent = `Use “${it.maybe}”`;
    el.querySelector('input[type=text]').setAttribute('aria-label', 'Caption text at ' + fmt(it.t));
    el.querySelector('[data-ok]').setAttribute('aria-pressed', String(!!it.ok));
    box.appendChild(el);
  });
}
// what an item offers: its own text, or what its words were changed to in the captions, which is newer
const checkValue = (it) => { const at = C.checkWords(caps(), it); return at && at.text !== C.checkSeen(it) ? at.text : it.value; };
// write an item's text into its caption (if it differs from what is there now); false when there is no place for it
function applyCheck(it, value) {
  const ws = value.trim().split(/\s+/), text = ws.join(' '), at = C.checkWords(caps(), it);
  if (!at) return text === C.checkSeen(it);                       // the words were taken out: right, unless there is a change to make
  if (at.text !== text) C.replaceWords(caps()[at.i], at.k, at.n, text);
  it.value = it.seen = text; it.n = ws.length;
  return true;
}
const itemOf = (el) => checks().find((x) => String(x.id) === el.closest('.item').dataset.id);
$('checkList').addEventListener('click', (e) => {
  const maybe = e.target.closest('[data-maybe]');               // the AI model's guess: into the caption, and done
  if (maybe) {
    const it = itemOf(maybe);
    snapshot();
    it.ok = applyCheck(it, it.maybe);
    if (!it.ok) toast('That caption has moved or gone: fix it in the Captions tab.');
    return edited(false);
  }
  const ok = e.target.closest('[data-ok]');
  if (ok) {
    const it = itemOf(ok), row = ok.closest('.item');
    const value = row.querySelector('input[type=text]').value.trim() || checkValue(it);
    snapshot();
    it.ok = !it.ok;
    if (it.ok && !applyCheck(it, value)) toast('That caption has moved or gone: fix it in the Captions tab.');
    return edited(false);
  }
  const b = e.target.closest('[data-play]');
  if (!b) return;
  const it = itemOf(b), at = C.locateWords(caps(), it.t);
  if (at) select(at.i, false);
  seek(Math.max(0, it.t - 0.4)); linkPlayhead(); play(true);
});
$('checkList').addEventListener('focusin', (e) => {
  if (e.target.type !== 'text') return;
  const it = itemOf(e.target), at = C.locateWords(caps(), it.t);
  if (at) { select(at.i, false); seek(snap(it.t + 0.2)); }
});
$('checkList').addEventListener('keydown', (e) => { if (e.target.type === 'text') { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); } });
$('checkList').addEventListener('change', (e) => {
  const it = itemOf(e.target), row = e.target.closest('.item');
  if (!it || e.target.type !== 'text') return;
  const value = row.querySelector('input[type=text]').value.trim() || checkValue(it);
  snapshot();
  if (!applyCheck(it, value)) toast('That caption has moved or gone: fix it in the Captions tab.');
  edited(false);
});
$('allOk').onclick = () => {
  if (!checks().length) return;
  const all = checks().some((it) => !it.ok);                     // some open: tick them all; all ticked: untick
  snapshot();
  const gone = checks().filter((it) => { it.ok = all; return all && !applyCheck(it, checkValue(it)); }).length;
  if (gone) toast(`${gone} of them moved or are gone: fix those in the Captions tab.`);
  edited(false);
};

// ---------- timeline: tracks like Premiere's ----------
// Top to bottom: the ruler, the text lanes (V2 and up, the highest on top), V1 = the video and A1 = the audio (both
// locked). A caption's lane is cap.lane (0 = V2). Blocks on one lane never overlap: dropping a block onto others
// overwrites them like Premiere (the words it covers go). Lanes only matter in the Studio for now: Send to Premiere
// still puts every block on one track.
const tl = $('tl'), tg = tl.getContext('2d');
const HEAD = 52, RULER = 22, V1_H = 28, A1_H = 46, SPLIT = 5, LANE_MAX = 8, LANE_MIN_H = 24, LANE_MAX_H = 120;
const laneH = JSON.parse(localStorage.getItem('cfx.laneH') || '{}');           // per-lane heights, like Premiere's track heights
const hOf = (k) => laneH[k] || 40;
const TLX = { snapOn: localStorage.getItem('cfx.snap') !== '0', razor: false, hover: null, rows: [], y0: 0, snapT: null, menu: null };
const laneOf = (c) => c.lane || 0;
const lanes = () => Math.min(LANE_MAX, Math.max(1, (S.st && S.st.lanes) || 1, ...caps().map((c) => laneOf(c) + 1)));
const xOf = (t) => HEAD + (t - S.x0) * S.pps;
const tOf = (x) => S.x0 + (x - HEAD) / S.pps;
const EPS = 1e-6;
function tlSize() {
  const dpr = window.devicePixelRatio || 1, r = tl.getBoundingClientRect();
  tl.width = Math.round(r.width * dpr); tl.height = Math.round(r.height * dpr);
}
function clampView() {
  const w = Math.max(1, (tl.clientWidth || 1) - HEAD), minPps = (w - 20) / dur();
  S.pps = Math.max(minPps, Math.min(800, S.pps || minPps));
  S.x0 = Math.max(0, Math.min(S.x0, dur() - w / S.pps + 0.5));
}
function fit() { S.pps = 0; S.x0 = 0; clampView(); drawTimeline(); }
function zoom(f, atX) {
  const at = atX == null ? xOf(now()) : atX, t = tOf(at);
  S.pps *= f; clampView(); S.x0 = t - (at - HEAD) / S.pps; clampView(); drawTimeline();
}
function reveal(c) {
  const w = tl.clientWidth;
  if (xOf(c.start) < HEAD || xOf(c.end) > w) { S.x0 = c.start - ((w - HEAD) / S.pps) * 0.2; clampView(); }
}
// rows from the top. Short content sits at the bottom (video tracks grow upwards from the audio, as in Premiere);
// taller content scrolls (wheel over the track headers, or Alt+wheel).
function layout(h) {
  const n = lanes(), area = h - RULER;
  let total = V1_H + 1 + SPLIT + A1_H;
  for (let k = 0; k < n; k++) total += hOf(k) + 1;
  TLX.y0 = Math.max(0, Math.min(Math.max(0, total - area), TLX.y0));
  let y = RULER + Math.max(0, area - total) - TLX.y0;
  const rows = [];
  for (let k = n - 1; k >= 0; k--) { rows.push({ kind: 'text', lane: k, y, h: hOf(k), name: 'V' + (k + 2) }); y += hOf(k) + 1; }
  rows.push({ kind: 'video', y, h: V1_H, name: 'V1', locked: true }); y += V1_H + 1 + SPLIT;
  rows.push({ kind: 'audio', y, h: A1_H, name: 'A1', locked: true });
  TLX.rows = rows;
  return rows;
}
const rowOfLane = (k) => TLX.rows.find((r) => r.kind === 'text' && r.lane === k);
const removable = (k) => k > 0 && k === lanes() - 1 && !caps().some((c) => laneOf(c) === k);
const clipSegs = () => {
  const src = S.sources && S.sources.segs && S.sources.segs.length ? S.sources.segs : null;
  if (src) return src.map((g) => ({ start: g.start, end: g.end, name: g.file || g.name || String(g.path || '').split(/[\\/]/).pop() }));
  return S.ctx && S.ctx.duration ? [{ start: 0, end: S.ctx.duration, name: S.ctx.sequence }] : [];
};
const fitText = (s, maxW) => {
  if (tg.measureText(s).width <= maxW) return s;
  let a = 0, b = s.length;
  while (a < b) { const m = (a + b + 1) >> 1; if (tg.measureText(s.slice(0, m) + '…').width <= maxW) a = m; else b = m - 1; }
  return a ? s.slice(0, a).trimEnd() + '…' : '';
};
function stripes(x, y, w, h) {                     // a locked track's clips get Premiere's diagonal lines
  tg.save(); tg.beginPath(); tg.rect(x, y, w, h); tg.clip();
  tg.strokeStyle = 'rgba(0,0,0,.22)'; tg.lineWidth = 1;
  for (let s = x - h; s < x + w; s += 7) { tg.beginPath(); tg.moveTo(s, y + h); tg.lineTo(s + h, y); tg.stroke(); }
  tg.restore();
}
function lockIcon(x, y) {
  tg.strokeStyle = '#6e6e76'; tg.fillStyle = '#6e6e76'; tg.lineWidth = 1.3;
  tg.beginPath(); tg.arc(x + 4, y + 1, 2.6, Math.PI, 0); tg.stroke();
  tg.fillRect(x, y + 1, 8, 6);
}

function drawTimeline() {
  if (!S.ctx || !S.st || !tl.width) return;
  clampView();
  const dpr = window.devicePixelRatio || 1, w = tl.width / dpr, h = tl.height / dpr;
  tg.setTransform(dpr, 0, 0, dpr, 0, 0);
  tg.fillStyle = '#0f0f10'; tg.fillRect(0, 0, w, h);
  const rows = layout(h), t1 = tOf(w);
  const F = '"JetBrains Mono", Consolas, monospace', UI = 'Inter, "Segoe UI", sans-serif';
  const d = S.drag;

  tg.save(); tg.beginPath(); tg.rect(0, RULER, w, h - RULER); tg.clip();
  // lane backgrounds
  for (const r of rows) { tg.fillStyle = r.kind === 'text' ? '#141416' : '#121214'; tg.fillRect(HEAD, r.y, w - HEAD, r.h); }

  // V1: the video clips (Premiere's blue), locked
  const v = rows.find((r) => r.kind === 'video');
  tg.font = `500 10.5px ${UI}`; tg.textBaseline = 'middle'; tg.textAlign = 'left';
  for (const g of clipSegs()) {
    const xa = Math.max(HEAD, xOf(g.start)), xb = Math.min(w, xOf(g.end));
    if (xb <= xa) continue;
    tg.fillStyle = '#4a56a8'; tg.beginPath(); tg.roundRect(xa + 1, v.y + 2, Math.max(1, xb - xa - 2), v.h - 4, 4); tg.fill();
    stripes(xa + 1, v.y + 2, xb - xa - 2, v.h - 4);
    const name = fitText(g.name || '', xb - xa - 14);
    if (name) { tg.fillStyle = '#e4e7ff'; tg.fillText(name, xa + 7, v.y + v.h / 2); }
  }

  // A1: the audio (Premiere's green) with the waveform, locked
  const a = rows.find((r) => r.kind === 'audio');
  for (const g of clipSegs()) {
    const xa = Math.max(HEAD, xOf(g.start)), xb = Math.min(w, xOf(g.end));
    if (xb <= xa) continue;
    tg.fillStyle = '#1f3a2b'; tg.beginPath(); tg.roundRect(xa + 1, a.y + 2, Math.max(1, xb - xa - 2), a.h - 4, 4); tg.fill();
  }
  if (S.wave && S.wave.peaks) {
    const p = S.wave.peaks, st = S.wave.step, mid = a.y + a.h / 2;
    tg.fillStyle = '#6cbf8a';
    for (let x = HEAD; x < w; x++) {
      const i0 = Math.max(0, Math.floor(tOf(x) / st)), i1 = Math.min(p.length, Math.max(i0 + 1, Math.floor(tOf(x + 1) / st)));
      let m = 0;
      for (let i = i0; i < i1; i++) if (p[i] > m) m = p[i];
      const hh = (m / 255) * (a.h / 2 - 4);
      if (hh > 0.3) tg.fillRect(x, mid - hh, 1, hh * 2);
    }
  } else {
    tg.fillStyle = '#55555c'; tg.font = `11px ${UI}`;
    tg.fillText(P.segs.length ? 'Reading the audio…' : 'Audio shows once the timeline video is loaded', HEAD + 10, a.y + a.h / 2);
  }
  stripes(HEAD, a.y + 2, w - HEAD, a.h - 4);
  tg.fillStyle = '#26262b'; tg.fillRect(HEAD, a.y - SPLIT + 1, w - HEAD, SPLIT - 2);      // the video | audio divider

  // text blocks: rounded boxes in Premiere's graphic/text clip colour (the Lavender label). Selected = lighter with
  // a light edge. Text only where it fits (with …); word ticks only when the block is wide enough.
  tg.font = `500 11px ${UI}`;
  const drag = d && d.kind === 'body' && d.moved ? caps()[d.i] : null;
  caps().forEach((c, i) => {
    const r = rowOfLane(laneOf(c)); if (!r) return;
    const xa = xOf(c.start), xb = xOf(c.end);
    if (xb < HEAD || xa > w) return;
    const sel = S.chosen.has(c);
    const x = xa + 1, bw = Math.max(1, xb - xa - 2), y = r.y + 2, bh = r.h - 4, rr = Math.min(6, bw / 2);
    tg.globalAlpha = drag === c ? 0.85 : 1;
    tg.fillStyle = sel ? '#a35cb3' : '#751187';
    tg.beginPath(); tg.roundRect(x, y, bw, bh, rr); tg.fill();
    if (sel) { tg.strokeStyle = '#e9c8f0'; tg.lineWidth = 1.5; tg.beginPath(); tg.roundRect(x + 0.75, y + 0.75, bw - 1.5, bh - 1.5, rr); tg.stroke(); }
    // while a block is dragged over others on its lane, the parts it will overwrite go dark
    if (drag && drag !== c && laneOf(drag) === laneOf(c) && drag.start < c.end && drag.end > c.start) {
      const oa = xOf(Math.max(drag.start, c.start)), ob = xOf(Math.min(drag.end, c.end));
      tg.fillStyle = 'rgba(0,0,0,.55)'; tg.fillRect(oa, y, ob - oa, bh);
    }
    tg.globalAlpha = 1;
    if (bw < 30) return;
    tg.save();
    tg.beginPath(); tg.rect(x, y, bw, bh); tg.clip();
    if (bh >= 28 && bw / Math.max(1, c.words.length) >= 22) {
      tg.fillStyle = sel ? 'rgba(255,255,255,.5)' : 'rgba(255,255,255,.3)';
      c.words.forEach((wd, k) => { if (k) tg.fillRect(Math.round(xOf(wd.start)) + 0.5, y + bh - 8, 1, 4); });
    }
    const text = fitText(c.words.map((q) => q.text).join(' '), bw - 14);
    tg.fillStyle = sel ? '#ffffff' : '#f1e4f4';
    if (text) tg.fillText(text, x + 7, y + bh / 2 - (bh >= 28 ? 2 : 0));
    tg.restore();
  });
  if (!caps().length) {
    const r = rowOfLane(0);
    tg.setLineDash([4, 3]); tg.strokeStyle = '#34343a'; tg.strokeRect(HEAD + 0.5, r.y + 2.5, w - HEAD - 1, r.h - 5); tg.setLineDash([]);
    tg.fillStyle = '#8b8b93'; tg.font = `12px ${UI}`; tg.textAlign = 'center';
    tg.fillText('Caption blocks appear here after Generate', HEAD + (w - HEAD) / 2, r.y + r.h / 2); tg.textAlign = 'left';
  }
  // razor: a line where the cut would go
  if (TLX.razor && TLX.hover && TLX.hover.i != null && !d) {
    const c = caps()[TLX.hover.i], r = c && rowOfLane(laneOf(c));
    if (r) { tg.fillStyle = '#ffffff'; tg.fillRect(Math.round(TLX.hover.x), r.y + 1, 1, r.h - 2); }
  }

  // track headers
  tg.fillStyle = '#0f0f10'; tg.fillRect(0, RULER, HEAD, h - RULER);
  for (const r of rows) {
    tg.fillStyle = '#19191c'; tg.fillRect(0, r.y, HEAD - 1, r.h);
    tg.fillStyle = r.locked ? '#8b8b93' : '#d4d4d8'; tg.font = `600 11px ${F}`; tg.textBaseline = 'middle';
    tg.fillText(r.name, 10, r.y + r.h / 2);
    if (r.locked) lockIcon(HEAD - 18, r.y + r.h / 2 - 3);
    else if (removable(r.lane)) {
      const hov = TLX.hover && TLX.hover.part === 'laneDel' && TLX.hover.lane === r.lane;
      tg.strokeStyle = hov ? '#f2f2f3' : '#6e6e76'; tg.lineWidth = 1.4;
      const cx = HEAD - 14, cy = r.y + r.h / 2;
      tg.beginPath(); tg.moveTo(cx - 3.5, cy - 3.5); tg.lineTo(cx + 3.5, cy + 3.5); tg.moveTo(cx + 3.5, cy - 3.5); tg.lineTo(cx - 3.5, cy + 3.5); tg.stroke();
    }
  }
  tg.fillStyle = '#26262b'; tg.fillRect(HEAD - 1, RULER, 1, h - RULER);
  // the snap line while dragging
  if (TLX.snapT != null && d) { const sx = Math.round(xOf(TLX.snapT)) + 0.5; tg.fillStyle = '#f2f2f3'; tg.fillRect(sx, RULER, 1, h - RULER); }
  tg.restore();

  // ruler (top)
  tg.fillStyle = '#0f0f10'; tg.fillRect(0, 0, w, RULER);
  tg.fillStyle = '#26262b'; tg.fillRect(0, RULER - 1, w, 1);
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = steps.find((s) => s * S.pps >= 72) || 600;
  tg.font = `10px ${F}`; tg.textBaseline = 'middle';
  tg.save(); tg.beginPath(); tg.rect(HEAD, 0, w - HEAD, RULER); tg.clip();
  for (let s = Math.floor(S.x0 / step) * step; s <= t1; s += step) {
    const x = Math.round(xOf(s)) + 0.5;
    tg.fillStyle = '#44444b'; tg.fillRect(x, RULER - 8, 1, 7);
    tg.fillStyle = '#8b8b93'; tg.fillText(step < 1 ? fmt(s) : fmt(s).replace(/\.00$/, ''), x + 4, RULER / 2 - 2);
    const sub = step / 5;
    for (let k = 1; k < 5; k++) { const xs = Math.round(xOf(s + k * sub)) + 0.5; tg.fillStyle = '#2c2c31'; tg.fillRect(xs, RULER - 4, 1, 3); }
  }
  tg.restore();
  // after the end of the sequence
  if (S.ctx.duration && xOf(S.ctx.duration) < w) { const ex = Math.max(HEAD, xOf(S.ctx.duration)); tg.fillStyle = 'rgba(0,0,0,.45)'; tg.fillRect(ex, 0, w - ex, h); }

  // drag-to-select box
  if (d && d.kind === 'marquee' && d.moved) {
    const xa = Math.max(HEAD, Math.min(d.x, d.x1)), xb = Math.max(HEAD, Math.max(d.x, d.x1)), ya = Math.max(RULER, Math.min(d.y, d.y1)), yb = Math.max(d.y, d.y1);
    tg.fillStyle = 'rgba(122,139,167,.14)'; tg.fillRect(xa, ya, xb - xa, yb - ya);
    tg.strokeStyle = '#7a8ba7'; tg.lineWidth = 1; tg.setLineDash([4, 3]); tg.strokeRect(Math.round(xa) + 0.5, Math.round(ya) + 0.5, Math.round(xb - xa), Math.round(yb - ya)); tg.setLineDash([]);
  }

  // playhead: head in the ruler, line through every track
  const px = Math.round(xOf(now()));
  if (px >= HEAD - 6 && px <= w + 6) {
    tg.save(); tg.beginPath(); tg.rect(HEAD - 7, 0, w, h); tg.clip();
    tg.fillStyle = '#7a8ba7'; tg.fillRect(px, 8, 2, h - 8);
    tg.beginPath(); tg.moveTo(px - 6, 0); tg.lineTo(px + 8, 0); tg.lineTo(px + 8, 6.6); tg.lineTo(px + 1, 12); tg.lineTo(px - 6, 6.6); tg.closePath(); tg.fill();
    tg.restore();
  }
}

// ---------- timeline edits: lanes, overwrite, cut, ripple delete, snapping ----------
function sortCaps() {                                   // keep the list in time order (then by lane), selection kept
  const sel = caps()[S.sel];
  S.st.caps.sort((p, q) => p.start - q.start || laneOf(p) - laneOf(q));
  C.renumber(S.st.caps);
  S.sel = sel ? caps().indexOf(sel) : -1;
}
function shiftCap(c, dt) { c.start += dt; c.end += dt; c.words = c.words.map((w) => ({ ...w, start: w.start + dt, end: w.end + dt })); }
// what is left of caption o once [a, b] is taken out of it: 0, 1 or 2 pieces (a word goes with the side its middle is on)
function cutAway(o, a, b) {
  const parts = [];
  if (o.start < a - EPS) {
    const W = o.words.filter((w) => (w.start + w.end) / 2 < a).map((w) => ({ ...w }));
    if (W.length) { W.at(-1).end = Math.min(W.at(-1).end, a); parts.push({ ...o, words: W, end: a, emphasis: C.pickEmphasis(W) }); }
  }
  if (o.end > b + EPS) {
    const W = o.words.filter((w) => (w.start + w.end) / 2 > b).map((w) => ({ ...w }));
    if (W.length) { W[0].start = Math.max(W[0].start, b); parts.push({ ...o, id: undefined, words: W, start: b, emphasis: C.pickEmphasis(W) }); }
  }
  return parts;
}
// Premiere's overwrite: caption c lands on its lane, and whatever it covers there is cut away
function overwrite(c) {
  const out = [];
  for (const o of caps()) {
    if (o === c || laneOf(o) !== laneOf(c) || o.end <= c.start + EPS || o.start >= c.end - EPS) out.push(o);
    else out.push(...cutAway(o, c.start, c.end));
  }
  S.st.caps = out;
}
// cut caption i at time t into two blocks; the word under the cut goes with the side its middle is on
function cutAt(i, t) {
  const c = caps()[i], f = 1 / fps();
  if (!c || t <= c.start + f / 2 || t >= c.end - f / 2) return false;
  if (c.words.length < 2) { toast('One word: nothing to cut.'); return false; }
  const k = Math.max(1, Math.min(c.words.length - 1, c.words.filter((w) => (w.start + w.end) / 2 < t).length));
  const L = c.words.slice(0, k).map((w) => ({ ...w })), R = c.words.slice(k).map((w) => ({ ...w }));
  const ct = snap(Math.max(L.at(-1).start + f, Math.min(R[0].end - f, t)));
  if (L.at(-1).end > ct) L.at(-1).end = ct;
  if (R[0].start < ct) R[0].start = ct;
  S.st.caps.splice(i, 1, { ...c, words: L, end: ct, emphasis: C.pickEmphasis(L) }, { ...c, id: undefined, words: R, start: ct, emphasis: C.pickEmphasis(R) });
  return true;
}
function cutPlayhead() {                                // Ctrl+K: cut every block under the playhead, on every lane
  const t = now(), hits = caps().map((c, i) => (t > c.start && t < c.end ? i : -1)).filter((i) => i >= 0);
  if (!hits.length) return toast('No caption under the playhead.');
  snapshot();
  let n = 0;
  for (const i of hits.reverse()) if (cutAt(i, t)) n++;
  if (!n) { S.undo.pop(); return; }
  sortCaps(); edited(true);
}
function rippleDelete(i) {                             // delete and close the gap: later blocks on that lane move up
  const c = caps()[i]; if (!c) return;
  snapshot();
  const d = c.end - c.start;
  S.st.caps.splice(i, 1);
  caps().forEach((o) => { if (laneOf(o) === laneOf(c) && o.start >= c.end - EPS) shiftCap(o, -d); });
  sortCaps(); S.sel = Math.min(i, caps().length - 1); edited(true);
}
function moveLane(dir) {                               // Alt+↑ / Alt+↓: the selected blocks up or down a lane (onto it, overwriting)
  const sc = chosen(); if (!sc.length) return toast('Select a caption first.');
  if (sc.some((c) => laneOf(c) + dir > LANE_MAX - 1)) return toast('That is the top lane.');
  if (sc.some((c) => laneOf(c) + dir < 0)) return toast('Text can\'t go on V1: the video is there.');
  snapshot();
  for (const c of sc) c.lane = laneOf(c) + dir;
  for (const c of sc) if (caps().includes(c)) overwrite(c);
  S.st.lanes = lanes(); sortCaps(); edited(true);
}
// New caption: a 3 s text block at the playhead (moved back if it would run past the end), on the lowest lane free
// there, or a new lane on top. It opens for typing on the video with its placeholder selected, so typing replaces it.
const NEW_LEN = 3;
function addCaption() {
  const D = dur(), len = Math.min(NEW_LEN, D);
  if (len < 1 / fps()) return toast('The sequence is empty.');
  const a = snap(Math.max(0, Math.min(now(), D - len))), b = snap(a + len);
  const free = (k) => !caps().some((c) => laneOf(c) === k && c.start < b - EPS && c.end > a + EPS);
  let lane = 0;
  while (lane < lanes() && !free(lane)) lane++;
  if (lane >= LANE_MAX) return toast(`Every lane is taken at the playhead (up to ${LANE_MAX}).`);
  snapshot();
  const m = a + (b - a) * 0.4;
  const words = [{ text: 'New', start: a, end: m }, { text: 'caption', start: m, end: b }];
  const c = { start: a, end: b, words, emphasis: C.pickEmphasis(words) };
  if (lane) c.lane = lane;
  S.st.caps.push(c);
  S.st.lanes = Math.max(lanes(), lane + 1);
  sortCaps();
  const i = caps().indexOf(c);
  S.chosen = new Set([c]); S.sel = i; S.picked = true;
  edited(true);
  if (now() < a || now() >= b) seek(a);
  startTyping(i);
}
function addLane() {
  if (lanes() >= LANE_MAX) return toast(`Up to ${LANE_MAX} text lanes.`);
  snapshot(); S.st.lanes = lanes() + 1; edited(false);
}
function setRazor(on) {
  TLX.razor = on;
  document.querySelector('#timeline [data-act=razor]').setAttribute('aria-pressed', String(on));
  tl.style.cursor = on ? 'crosshair' : 'default';
  drawTimeline();
}
function setSnapping(on) {
  TLX.snapOn = on; localStorage.setItem('cfx.snap', on ? '1' : '0');
  document.querySelector('#timeline [data-act=snap]').setAttribute('aria-pressed', String(on));
}
// snapping: to the playhead, the start and end of the sequence and of every other block (8 px), when it is on
function snapTimes(skip) {
  const ts = [0, now()];
  if (S.ctx.duration) ts.push(S.ctx.duration);
  caps().forEach((c, j) => { if (j !== skip) ts.push(c.start, c.end); });
  return ts;
}
function magnet(t, ts) {
  if (!TLX.snapOn) return null;
  let best = null, bd = 8 / S.pps;
  for (const s of ts) { const dd = Math.abs(s - t); if (dd < bd) { bd = dd; best = s; } }
  return best;
}

// what is under the mouse
function hit(x, y) {
  if (y < RULER) return { part: 'ruler' };
  const r = TLX.rows.find((q) => y >= q.y && y < q.y + q.h + 1);
  if (x < HEAD) {
    if (r && r.kind === 'text') {
      if (y >= r.y + r.h - 3) return { part: 'laneH', lane: r.lane };
      if (removable(r.lane) && x > HEAD - 24) return { part: 'laneDel', lane: r.lane };
    }
    return { part: 'head' };
  }
  if (!r) return { part: TLX.rows.length && y < TLX.rows[0].y ? 'above' : 'gap' };
  if (r.kind !== 'text') return { part: 'locked' };
  const edge = 6;
  for (let i = 0; i < caps().length; i++) {
    const c = caps()[i];
    if (laneOf(c) !== r.lane) continue;
    const xa = xOf(c.start), xb = xOf(c.end);
    if (x < xa - edge || x > xb + edge) continue;
    if (TLX.razor) { if (x > xa && x < xb) return { i, part: 'body' }; continue; }
    if (Math.abs(x - xa) <= edge && (xb - xa > 2 * edge || x < xa)) return { i, part: 'start' };
    if (Math.abs(x - xb) <= edge) return { i, part: 'end' };
    if (x > xa && x < xb) return { i, part: 'body' };
  }
  return { part: 'lane', lane: r.lane };
}
const pos = (e) => { const r = tl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const stateNow = () => JSON.stringify({ caps: S.st.caps, opts: S.st.opts, styleId: S.st.styleId, maxWords: S.st.maxWords, grouped: grouped(), lanes: S.st.lanes });
tl.addEventListener('mousemove', (e) => {
  if (S.drag) return;
  const p = pos(e), h = hit(p.x, p.y);
  TLX.hover = { ...h, x: p.x };
  tl.style.cursor = h.part === 'laneH' ? 'ns-resize' : h.part === 'laneDel' ? 'pointer' : h.part === 'locked' || h.part === 'head' ? 'default'
    : TLX.razor ? (h.i != null ? 'crosshair' : 'default') : h.part === 'body' ? 'grab' : h.part === 'start' || h.part === 'end' ? 'ew-resize' : 'default';
  if (TLX.razor || h.part === 'laneDel' || TLX.lastHoverDel) drawTimeline();
  TLX.lastHoverDel = h.part === 'laneDel';
});
tl.addEventListener('mouseleave', () => { if (!S.drag) { TLX.hover = null; drawTimeline(); } });
tl.addEventListener('mousedown', (e) => {
  closeMenu();
  if (e.button !== 0 || !S.st) return;
  const p = pos(e), h = hit(p.x, p.y);
  if (S.playing) play(false);
  e.preventDefault();
  if (h.part === 'laneH') { S.drag = { kind: 'laneH', lane: h.lane, y: p.y, h0: hOf(h.lane) }; return; }
  if (h.part === 'laneDel') { snapshot(); S.st.lanes = lanes() - 1; edited(false); return; }
  if (h.part === 'head') return;
  // only the time ruler moves the playhead (as in Premiere); a click on empty track space just deselects
  if (h.part === 'ruler') { S.drag = { kind: 'scrub' }; seek(snap(Math.max(0, tOf(p.x)))); return; }
  if (h.i == null) {                                    // empty track space: drag a box to select (Shift/Ctrl adds); a click deselects
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    S.drag = { kind: 'marquee', x: p.x, y: p.y, x1: p.x, y1: p.y, moved: false, add, base: add ? chosen() : [] };
    return;
  }
  if (TLX.razor) {
    snapshot();
    const t = snap(tOf(p.x)), m = magnet(t, [now()]);
    if (!cutAt(h.i, m != null ? m : t)) { S.undo.pop(); return; }
    sortCaps(); edited(true); return;
  }
  const c = caps()[h.i];
  if (e.ctrlKey || e.metaKey || e.shiftKey) {           // add to / take from the selection
    const s = new Set(chosen()); if (s.has(c)) s.delete(c); else s.add(c);
    return setChosen([...s], s.has(c) ? h.i : -1);
  }
  const inGroup = S.chosen.has(c) && S.chosen.size > 1;  // a block of a selection: the whole selection moves
  if (inGroup) S.sel = h.i; else select(h.i, false);
  const before = stateNow();
  S.st.lanes = lanes();                                 // lanes stay put while a block leaves its lane
  const group = inGroup && h.part === 'body' ? chosen().filter((q) => q !== c).map((q) => ({ c: q, o: JSON.parse(JSON.stringify(q)) })) : null;
  S.drag = { kind: h.part, i: h.i, x: p.x, y: p.y, moved: false, orig: JSON.parse(JSON.stringify(c)), before, top0: lanes(), group, inGroup };
  if (h.part === 'body') tl.style.cursor = 'grabbing';
});
window.addEventListener('mousemove', (e) => {
  const d = S.drag;
  if (!d) return;
  const p = pos(e);
  if (d.kind === 'laneH') {
    laneH[d.lane] = Math.round(Math.max(LANE_MIN_H, Math.min(LANE_MAX_H, d.h0 + (p.y - d.y))));
    localStorage.setItem('cfx.laneH', JSON.stringify(laneH));
    return drawTimeline();
  }
  if (d.kind === 'marquee') {
    d.x1 = p.x; d.y1 = p.y;
    if (!d.moved && Math.abs(p.x - d.x) < 4 && Math.abs(p.y - d.y) < 4) return;
    d.moved = true;
    const ta = tOf(Math.max(HEAD, Math.min(d.x, p.x))), tb = tOf(Math.max(HEAD, Math.max(d.x, p.x)));
    const ya = Math.min(d.y, p.y), yb = Math.max(d.y, p.y);
    const ls = TLX.rows.filter((r) => r.kind === 'text' && r.y < yb && r.y + r.h > ya).map((r) => r.lane);
    S.chosen = new Set([...d.base, ...caps().filter((c) => ls.includes(laneOf(c)) && c.start < tb && c.end > ta)]);
    return drawTimeline();
  }
  if (d.kind === 'scrub') {
    if (p.x > tl.clientWidth - 10) { S.x0 += 4 / S.pps * 10; clampView(); } else if (p.x < HEAD + 10) { S.x0 -= 4 / S.pps * 10; clampView(); }
    return seek(snap(Math.max(0, tOf(p.x))));
  }
  if (!d.moved && Math.abs(p.x - d.x) < 3 && Math.abs(p.y - d.y) < 6) return;
  d.moved = true;
  const list = caps(), c = list[d.i], o = d.orig, f = 1 / fps();
  const ts = snapTimes(d.i);
  let dt = snap((p.x - d.x) / S.pps);
  TLX.snapT = null;
  if (d.kind === 'body') {
    dt = Math.max(-o.start, dt);
    const sa = magnet(o.start + dt, ts), sb = magnet(o.end + dt, ts);
    const da = sa == null ? Infinity : Math.abs(sa - (o.start + dt)), db = sb == null ? Infinity : Math.abs(sb - (o.end + dt));
    if (da <= db && sa != null) { dt = sa - o.start; TLX.snapT = sa; } else if (sb != null) { dt = sb - o.end; TLX.snapT = sb; }
    dt = Math.max(-o.start, dt);
    c.start = o.start + dt; c.end = o.end + dt;
    c.words = o.words.map((w) => ({ ...w, start: w.start + dt, end: w.end + dt }));
    // the lane under the pointer; above the top lane makes a new one (dropped there, it stays)
    const r = TLX.rows.find((q) => p.y >= q.y && p.y < q.y + q.h + 1);
    if (r && r.kind === 'text') c.lane = r.lane;
    else if (TLX.rows.length && p.y < TLX.rows[0].y && d.top0 < LANE_MAX) c.lane = d.top0;
    else if (r && r.kind !== 'text') c.lane = 0;
    if (d.group) {                                      // the rest of the selection keeps its place next to this block
      let gdt = c.start - o.start;
      const lo = Math.min(...d.group.map((g) => g.o.start));
      if (lo + gdt < 0) { gdt = -lo; c.start = o.start + gdt; c.end = o.end + gdt; c.words = o.words.map((w) => ({ ...w, start: w.start + gdt, end: w.end + gdt })); }
      const dl = laneOf(c) - (o.lane || 0);
      for (const g of d.group) {
        const q = g.c; q.start = g.o.start + gdt; q.end = g.o.end + gdt;
        q.words = g.o.words.map((w) => ({ ...w, start: w.start + gdt, end: w.end + gdt }));
        q.lane = Math.max(0, Math.min(LANE_MAX - 1, (g.o.lane || 0) + dl));
      }
    }
  } else {
    // trimming stops at the neighbours on the same lane (overwriting is for moves, as in Premiere)
    const same = list.filter((q, j) => j !== d.i && laneOf(q) === laneOf(c));
    const lo = Math.max(0, ...same.filter((q) => q.end <= o.start + EPS).map((q) => q.end));
    const hi = Math.min(Math.max(dur(), o.end), ...same.filter((q) => q.start >= o.end - EPS).map((q) => q.start));
    if (d.kind === 'start') {
      let ns = o.start + dt; const m = magnet(ns, ts); if (m != null) { ns = m; TLX.snapT = m; }
      ns = Math.max(lo, Math.min(o.words[0].end - f, ns));
      c.start = ns;
      c.words = o.words.map((w, k) => (k === 0 && ns > w.start ? { ...w, start: ns } : { ...w }));
    } else {
      let ne = o.end + dt; const m = magnet(ne, ts); if (m != null) { ne = m; TLX.snapT = m; }
      ne = Math.min(hi, Math.max(o.words.at(-1).start + f, ne));
      c.end = ne;
      c.words = o.words.map((w, k) => (k === o.words.length - 1 && ne < w.end ? { ...w, end: ne } : { ...w }));
    }
  }
  drawTimeline(); drawOverlay(true); refreshList();
});
window.addEventListener('mouseup', (e) => {
  const d = S.drag;
  if (!d) return;
  S.drag = null; TLX.snapT = null;
  tl.style.cursor = TLX.razor ? 'crosshair' : 'default';
  if (d.kind === 'laneH') return;
  if (d.kind === 'marquee') {
    if (d.moved) setChosen(chosen()); else if (!d.add && S.chosen.size) setChosen([]);
    return drawTimeline();
  }
  if (d.kind === 'scrub') { linkPlayhead(); }
  else if (d.moved) {
    S.undo.push(d.before); if (S.undo.length > 80) S.undo.shift(); S.redo = [];
    if (S.remoteWhileDragging) S.remoteWhileDragging = null;      // ours is newer
    const c = caps()[d.i];
    if (d.kind === 'body') { overwrite(c); for (const g of d.group || []) if (caps().includes(g.c)) overwrite(g.c); }
    S.st.lanes = lanes();
    S.sel = caps().indexOf(c); sortCaps();
    edited(true);
  } else if (d.inGroup) select(d.i, false);                 // a plain click on a block only selects it (just that one); the playhead stays
  if (S.remoteWhileDragging) { applyRemote(S.remoteWhileDragging); S.remoteWhileDragging = null; }
});
tl.addEventListener('dblclick', (e) => {
  const h = hit(pos(e).x, pos(e).y);
  if (TLX.razor || h.part === 'head' || h.part === 'laneH' || h.part === 'laneDel') return;
  if (h.i == null) return fit();
  leftTab('captions');
  const inp = $('list').querySelector(`.cap[data-i="${h.i}"] textarea`); inp && (inp.focus(), inp.select());
});
tl.addEventListener('wheel', (e) => {
  e.preventDefault();
  const p = pos(e);
  if (e.ctrlKey || e.metaKey) zoom(e.deltaY < 0 ? 1.25 : 0.8, Math.max(HEAD, p.x));
  else if (e.altKey || p.x < HEAD) { TLX.y0 += e.deltaY * 0.5; drawTimeline(); }
  else { S.x0 += ((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / S.pps) * 0.8; clampView(); drawTimeline(); }
}, { passive: false });
$('zoomIn').onclick = () => zoom(1.5);
setSnapping(TLX.snapOn);
$('zoomOut').onclick = () => zoom(1 / 1.5);

// right-click a block: the edits, as in Premiere's clip menu
function closeMenu() { if (TLX.menu) { TLX.menu.remove(); TLX.menu = null; } }
tl.addEventListener('contextmenu', (e) => {
  e.preventDefault(); closeMenu();
  const p = pos(e), h = hit(p.x, p.y);
  if (h.i == null || TLX.razor) return;
  if (S.chosen.has(caps()[h.i])) S.sel = h.i; else select(h.i, false);   // right-click inside a selection keeps it
  const i = h.i, t = snap(tOf(p.x)), c = caps()[i];
  const items = [
    ['Cut here', () => { snapshot(); if (cutAt(i, t)) { sortCaps(); edited(true); } else S.undo.pop(); }, c.words.length > 1],
    ['Split in half', () => tool('split'), c.words.length > 1],
    null,
    ['Delete', () => tool('delete'), true, 'Del'],
    ['Ripple delete', () => rippleDelete(i), true, 'Shift+Del'],
    null,
    ['Move up a lane', () => moveLane(1), laneOf(c) < LANE_MAX - 1, 'Alt+↑'],
    ['Move down a lane', () => moveLane(-1), laneOf(c) > 0, 'Alt+↓'],
  ];
  const m = document.createElement('div');
  m.id = 'tlMenu';
  m.innerHTML = items.map((it, k) => (it ? `<button data-k="${k}"${it[2] ? '' : ' disabled'}><span>${it[0]}</span>${it[3] ? `<kbd>${it[3]}</kbd>` : ''}</button>` : '<hr>')).join('');
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, innerWidth - r.width - 6) + 'px';
  m.style.top = Math.min(e.clientY, innerHeight - r.height - 6) + 'px';
  m.addEventListener('mousedown', (ev) => ev.stopPropagation());
  m.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; closeMenu(); items[+b.dataset.k][1](); });
  TLX.menu = m;
});
window.addEventListener('mousedown', closeMenu);
window.addEventListener('blur', closeMenu);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeMenu(); if (TLX.razor) setRazor(false); }
}, true);

// move Premiere's playhead to where you clicked (only when you stop, not while scrubbing)
let linkTimer = null;
function linkPlayhead() {
  clearTimeout(linkTimer);
  if (!S.panel) return;
  linkTimer = setTimeout(() => api(`/session/${SEQ}/seek`, 'POST', { t: now() }).catch(() => {}), 150);
}

// ---------- transport + keys ----------
function jumpCaption(dir) {
  const t = now() + 0.001, list = caps();
  const i = dir > 0 ? list.findIndex((c) => c.start > t) : list.map((c) => c.start < t - 0.25).lastIndexOf(true);
  if (i >= 0) { select(i, false); seek(list[i].start + 0.001); reveal(list[i]); linkPlayhead(); }
}
$('playBtn').onclick = () => play();
$('prevBtn').onclick = () => jumpCaption(-1);
$('nextBtn').onclick = () => jumpCaption(1);
// Sync: re-read the timeline (quick preview when it can show it, otherwise Premiere renders). Shift: render the exact timeline now.
// Prepare preview: Premiere renders the exact timeline. Shift+click: render again even if it looks current.
$('prepBtn').onclick = (e) => { L.note = ''; sync(e.shiftKey); };
$('sendBtn').onclick = send;
$('srtBtn').onclick = sendSrt;
$('jobCancel').onclick = cancelJob;
$('safeBtn').setAttribute('aria-pressed', String(safeOn));
$('safeBtn').onclick = () => { safeOn = !safeOn; localStorage.setItem('cfx.safe', safeOn ? '1' : '0'); $('safeBtn').setAttribute('aria-pressed', String(safeOn)); layoutStage(); };
// Back / Close: the edits are already saved on the server; Premiere keeps the panel. A window the browser
// did not open itself (a normal tab) cannot close itself, so say so.
async function closeStudio() { await saveNow().catch(() => {}); window.close(); setTimeout(() => toast('Your edits are saved. Close this tab to go back to Premiere.'), 300); }
$('backBtn').onclick = closeStudio;
$('closeBtn').onclick = closeStudio;
document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b) b.blur(); });   // Space stays play/pause
// The same for a dropdown, checkbox or colour once something is picked with the mouse: it would keep the keys (Space opened
// the dropdown again). Changed from the keyboard, it keeps them, so the arrows can go on through a list.
let byMouse = false;
window.addEventListener('pointerdown', () => { byMouse = true; }, true);
window.addEventListener('keydown', () => { byMouse = false; }, true);
document.addEventListener('change', (e) => { if (byMouse && e.target.matches('select, [type=checkbox], [type=color]')) e.target.blur(); });
window.addEventListener('keydown', (e) => {
  if (S.st && e.code === 'Space' && document.activeElement.tagName === 'SELECT') document.activeElement.blur();   // closed without a new pick
  if (!S.st || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const f = 1 / fps();
  if (e.code === 'Space') { e.preventDefault(); play(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); if (S.playing) play(false); seek(snap(now() - (e.shiftKey ? 1 : f))); linkPlayhead(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); if (S.playing) play(false); seek(snap(now() + (e.shiftKey ? 1 : f))); linkPlayhead(); }
  else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); moveLane(1); }
  else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); moveLane(-1); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setChosen(caps().slice()); }
  else if (e.key === 'Escape' && S.chosen.size && !TLX.menu) setChosen([]);
  else if (e.key === 'ArrowUp') { e.preventDefault(); jumpCaption(-1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); jumpCaption(1); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (e.shiftKey) rippleDelete(primary()); else tool('delete'); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); cutPlayhead(); }
  else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 's') setSnapping(!TLX.snapOn);
  else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'v') setRazor(false);
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); tool(e.shiftKey ? 'redo' : 'undo'); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); tool('redo'); }
  else if (e.key === 'Home') { seek(0); linkPlayhead(); }
  else if (e.key === '=' || e.key === '+') zoom(1.25);
  else if (e.key === '-') zoom(0.8);
  else if (e.key === '\\') fit();
});

// ---------- frame loop ----------
function frame(ms) {
  if (S.st) {
    if (S.playing) {
      const t = now();
      if (t >= dur()) play(false); else follow();
      const w = tl.clientWidth;
      if (S.pps && xOf(t) > w - 30) { S.x0 = t - 30 / S.pps; clampView(); }
      drawOverlay(); drawTimeline(); markNow();
    }
    drawTiles(ms);
  }
  requestAnimationFrame(frame);
}
new ResizeObserver(() => { layoutStage(); tlSize(); drawTimeline(); }).observe(document.body);
new ResizeObserver(() => { layoutStage(); }).observe($('stageWrap'));
new ResizeObserver(() => { tlSize(); drawTimeline(); }).observe(tl);
window.addEventListener('beforeunload', () => { if (saveTimer) fetch(`${API}/session/${SEQ}/state`, { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(toSave()) }); });

requestAnimationFrame(frame);

// ---------- the caption as a text layer on the video (Premiere Program Monitor) ----------
// Click the caption: select it (box around it). Drag it: move it (the template's Position, shared by every caption,
// with a centre guide it snaps to). Double-click it: type in place, in the template's own look; the text starts
// selected, so typing replaces it. Size, colour and everything else stay in Properties.
// typing: the caption being typed in, -1 = none; cap: that caption with the text typed so far; ks: its selected words, null =
// none or all; places: where its words are drawn (src/places.js)
const TL = { on: false, typing: -1, cap: null, ks: null, places: [], drag: null, cache: new Map(), cv: null };
const capAt = (t) => {
  const on = caps().map((c, i) => (t >= c.start && t < c.end ? i : -1)).filter((i) => i >= 0);
  if (!on.length) return -1;
  return on.includes(S.sel) ? S.sel : on.reduce((b, i) => ((caps()[i].lane || 0) > (caps()[b].lane || 0) ? i : b), on[0]);
};
// the caption's bounds in sequence pixels: drawn once off screen, fully shown, and measured from its pixels,
// so it fits every template (cards, highlight boxes, glow) without each one describing its layout
function capBounds(i) {
  const c = caps()[i]; if (!c || !S.ctx) return null;
  const W = S.ctx.width, H = S.ctx.height, o = capOpts(c);
  const key = JSON.stringify([S.st.styleId, o, c.words.map((w) => [w.text, w.size, w.color, w.font, w.weight, w.italic, w.tracking, w.bold, w.script]), c.start, c.end, W, H]);
  if (TL.cache.has(key)) return TL.cache.get(key);
  const k = 0.25, cw = Math.max(8, Math.round(W * k)), ch = Math.max(8, Math.round(H * k));
  const cv = TL.cv || (TL.cv = document.createElement('canvas'));
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.setTransform(k, 0, 0, k, 0, 0);
  const last = c.words.at(-1), t = Math.max(c.start + 0.2, Math.min(c.end - 0.15, (last ? last.start : c.start) + 0.4));
  try { style().draw(g, c, Math.min(t, c.end - 0.01), W, H, { ...o, shadowOn: false }); } catch (e) { return null; }   // the box is around the letters, however far their shadow falls
  const d = g.getImageData(0, 0, cw, ch).data;
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (d[(y * cw + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const b = x1 < 0 ? null : { x: x0 / k - 4, y: y0 / k - 4, w: (x1 - x0 + 1) / k + 8, h: (y1 - y0 + 1) / k + 8 };
  if (TL.cache.size > 200) TL.cache.clear();
  TL.cache.set(key, b);
  return b;
}
const stageK = () => $('stage').clientWidth / S.ctx.width;          // sequence px → screen px
function seqPoint(e) { const r = $('stage').getBoundingClientRect(), k = r.width / S.ctx.width; return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; }
function hitCaption(e) {
  const i = capAt(now()); if (i < 0) return -1;
  const b = capBounds(i), p = seqPoint(e);
  return b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h ? i : -1;
}
let layerBox = null, guide = null;
function placeLayerBox() {
  if (!layerBox) {
    layerBox = document.createElement('div'); layerBox.id = 'layerBox'; $('stage').appendChild(layerBox);
    guide = document.createElement('div'); guide.id = 'layerGuide'; $('stage').appendChild(guide);
  }
  const i = TL.on && S.ctx ? capAt(now()) : -1, b = i >= 0 && TL.typing < 0 ? capBounds(i) : null;
  layerBox.classList.toggle('hidden', !b);
  if (b) { const k = stageK(); Object.assign(layerBox.style, { left: b.x * k + 'px', top: b.y * k + 'px', width: b.w * k + 'px', height: b.h * k + 'px' }); }
  guide.classList.toggle('hidden', !(TL.drag && TL.drag.snapX));
  if (TL.typing >= 0) placeTyping();
}
function layerOff() { if (TL.on) { TL.on = false; placeLayerBox(); } }
const busyStage = (e) => S.pick || (e && e.target.closest('#typeBox'));

$('stage').addEventListener('mousedown', (e) => {
  if (e.button !== 0 || busyStage(e) || !S.st) return;
  const i = hitCaption(e);
  if (i < 0) { layerOff(); return; }
  e.preventDefault();
  if (S.playing) play(false);
  TL.on = true; if (S.chosen.has(caps()[i])) S.sel = i; else select(i, false); placeLayerBox();
  const p = seqPoint(e), main = capOpts(caps()[i]);
  TL.drag = { p, x: main.x ?? 0.5, y: main.y, moved: false, snapX: false, items: chosen().map((c) => { const o = capOpts(c); return { c, x: o.x ?? 0.5, y: o.y }; }) };
});
window.addEventListener('mousemove', (e) => {
  const d = TL.drag; if (!d) { if (S.st && S.ctx && !busyStage(e) && e.target.closest('#stage')) $('stage').classList.toggle('overCap', hitCaption(e) >= 0); return; }
  const p = seqPoint(e), dx = p.x - d.p.x, dy = p.y - d.p.y;
  if (!d.moved && Math.hypot(dx, dy) * stageK() < 3) return;
  if (!d.moved) { d.moved = true; snapshot(); }
  let mx = dx / S.ctx.width; const my = dy / S.ctx.height;
  d.snapX = !e.altKey && Math.abs(d.x + mx - 0.5) < 0.012 && (capOpts(caps()[S.sel]).align || 'center') === 'center';
  if (d.snapX) mx = 0.5 - d.x;
  const r3 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  for (const it of d.items) setCapOpts([it.c], { x: r3(it.x + mx), y: r3(it.y + my) });   // the selected captions move, each from where it was
  drawOverlay(true);
});
window.addEventListener('mouseup', () => {
  const d = TL.drag; if (!d) return;
  TL.drag = null;
  if (d.moved) { updateProps(); updateSend(); refreshList(); drawTimeline(); save(); }
  placeLayerBox();
});
window.addEventListener('keydown', (e) => {
  if (!TL.on || TL.typing >= 0 || !S.st || /INPUT|TEXTAREA/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
  if (e.key === 'Escape') layerOff();
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (step) {                                                   // nudge like Premiere: 1 px of a 1080p frame, Shift 10 px
    e.preventDefault(); e.stopImmediatePropagation();
    const n = e.shiftKey ? 5 : 0.5, mv = (o) => ({ x: Math.round(((o.x ?? 0.5) + step[0] * n / hdFrame().w) * 10000) / 10000, y: Math.round((o.y + step[1] * n / hdFrame().h) * 10000) / 10000 });
    const sc = chosen();
    if (!sc.length) setOpts(mv(opts()));
    else { snapshot(); for (const c of sc) setCapOpts([c], mv(capOpts(c))); setOpts({}, false); }
  }
}, true);

// double-click: type in place. The template draws the caption as it is typed, so it looks as it will in Premiere. The keys
// go to an unseen text field (#typeText), which also brings undo, paste and typing in Hindi; the cursor and the selection
// are laid over the words where the template puts them.
$('stage').addEventListener('dblclick', (e) => {
  if (busyStage(e) || !S.st) return;
  const i = hitCaption(e);
  if (i >= 0) startTyping(i);
});
const measurer = document.createElement('canvas').getContext('2d');
const capText = (c) => c.words.map((w) => w.text).join(' ');
function startTyping(i) {
  const c = caps()[i]; if (!c) return;
  if (S.playing) play(false);
  select(i, false);
  const el = document.createElement('div'), inp = document.createElement('textarea');
  el.id = 'typeBox'; inp.id = 'typeText'; inp.spellcheck = false; inp.wrap = 'off'; inp.setAttribute('aria-label', 'Caption text');
  el.innerHTML = '<div id="typeMarks"></div>'; el.appendChild(inp);
  inp.value = capText(c);
  TL.on = true; TL.typing = i; TL.ks = null;
  $('stage').appendChild(el);
  renderTypeBox();
  inp.focus({ preventScroll: true });
  typeSelect(0, inp.value.length);
  inp.addEventListener('input', renderTypeBox);
  inp.addEventListener('keydown', (ev) => {
    ev.stopPropagation();                                       // Space, C, arrows… are typing here, not shortcuts
    if (ev.isComposing) return;                                 // these keys are for the Hindi (or other) keyboard's own menu
    if (ev.key === 'Enter') { ev.preventDefault(); stopTyping(true); }
    if (ev.key === 'Escape') { ev.preventDefault(); stopTyping(false); }
    if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && typeLine(ev.key === 'ArrowUp' ? -1 : 1, ev.shiftKey)) ev.preventDefault();
  });
  el.addEventListener('dblclick', (ev) => ev.stopPropagation());
  el.addEventListener('mousedown', (ev) => {                    // click: the cursor; drag or Shift: select; twice: a word; three times: everything
    ev.stopPropagation(); ev.preventDefault();
    if (ev.button !== 0) return;
    inp.focus({ preventScroll: true });
    const at = typeAt(seqPoint(ev)), word = Places.spans(inp.value)[Places.spot(inp.value, at).k];
    if (ev.detail > 2 || (ev.detail === 2 && !word)) return typeSelect(0, inp.value.length);
    if (ev.detail === 2) return typeSelect(...word);
    const from = ev.shiftKey ? (inp.selectionDirection === 'backward' ? inp.selectionEnd : inp.selectionStart) : at;
    const move = (e) => typeSelect(from, typeAt(seqPoint(e))), up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    typeSelect(from, at);
  });
}
// the position in the typed text nearest to a point of the frame
function typeAt(pt) {
  const hit = Places.nearest(measurer, TL.places, pt), word = hit && Places.spans($('typeText').value)[hit.k];
  return word ? Math.min(word[1], word[0] + hit.n) : 0;
}
function typeSelect(from, to) { $('typeText').setSelectionRange(Math.min(from, to), Math.max(from, to), to < from ? 'backward' : 'forward'); typeSelected(); }
// the cursor: its place in the text, and its line on the video: from its top to its foot, in frame pixels
function typeCursor() {
  const inp = $('typeText'), at = inp.selectionDirection === 'backward' ? inp.selectionStart : inp.selectionEnd, { k, n, gap } = Places.spot(inp.value, at), p = TL.places[k];
  if (!p) return null;
  const x = p.x + Places.letterX(measurer, p, n) + gap * p.h * 0.25;
  return { at, p, x, top: Places.toFrame(p, x, p.top), foot: Places.toFrame(p, x, p.top + p.h) };
}
// Up / Down: to the same place on the next line of the caption; false when there is none
function typeLine(dir, extend) {
  const inp = $('typeText'), c = typeCursor(); if (!c) return false;
  const mid = (p) => Places.toFrame(p, p.x, p.top + p.h / 2).y, y0 = mid(c.p), far = TL.places.map((p) => (mid(p) - y0) * dir).filter((d) => d > c.p.h * 0.3);
  if (!far.length) return false;
  const y = y0 + dir * Math.min(...far), to = typeAt({ x: c.top.x, y });
  typeSelect(extend ? (inp.selectionDirection === 'backward' ? inp.selectionEnd : inp.selectionStart) : to, to);
  return true;
}
// the typed text, in the caption's words: those that are still there keep their own settings
function commitTyped() {
  const c = caps()[TL.typing]; if (!c) return;
  const v = $('typeText').value.trim();
  if (v && v.split(/\s+/).join(' ') !== capText(c)) C.setCaptionText(c, v);
}
function stopTyping(keep) {
  const el = $('typeBox'); if (!el) return;
  const c = caps()[TL.typing], v = $('typeText').value.trim().split(/\s+/).join(' ');
  if (keep && c && v && v !== capText(c)) { snapshot(); commitTyped(); }
  TL.typing = -1; TL.cap = null; TL.ks = null; TL.places = [];
  el.remove();
  edited(false); updateScope();
}
// after a key, or a change in Properties: draw the caption as it is now
function renderTypeBox() {
  const inp = $('typeText'), c = caps()[TL.typing]; if (!inp || !c) return;
  const v = inp.value.trim();
  TL.cap = structuredClone(c);
  if (!v) TL.cap.words = [];
  else if (v.split(/\s+/).join(' ') !== capText(c)) C.setCaptionText(TL.cap, v);
  TL.cap.words.forEach((w) => ensureFont(w.font));
  typeWords();
  drawOverlay(true);
}
function typeWords() {                                          // which words the selection covers; all of them = none, it is the caption then
  const { value, selectionStart: a, selectionEnd: b } = $('typeText');
  const all = Places.spans(value), ks = a === b ? [] : all.flatMap(([from, to], k) => (from < b && to > a ? [k] : []));
  TL.ks = ks.length && ks.length < all.length ? ks : null;
}
function typeSelected() { typeWords(); placeTyping(); updateProps(); updateScope(); }
document.addEventListener('selectionchange', () => { if (TL.typing >= 0 && document.activeElement === $('typeText')) typeSelected(); });
// The frame around the words, the cursor and the selection, over the words as the template has just drawn them. The
// selection stays while the Properties panel has the focus.
function placeTyping() {
  const el = $('typeBox'), inp = $('typeText'), c = caps()[TL.typing]; if (!el || !c) return;
  const k = stageK(), W = S.ctx.width, H = S.ctx.height, o = capOpts(c), { value, selectionStart: a, selectionEnd: b } = inp;
  TL.places = TL.cap.words.length ? Places.wordPlaces(measurer, style(), TL.cap, W, H, o) : [];
  const size = o.size * Math.min(W, H), none = { x: (o.x ?? 0.5) * W, y: o.y * H };   // nothing typed: a cursor where the caption goes
  const corners = TL.places.length ? TL.places.flatMap((p) => [Places.toFrame(p, p.x, p.top), Places.toFrame(p, p.x + p.w, p.top + p.h)]) : [{ x: none.x - size, y: none.y - size / 2 }, { x: none.x + size, y: none.y + size / 2 }];
  const x0 = Math.min(...corners.map((q) => q.x)), y0 = Math.min(...corners.map((q) => q.y)), x1 = Math.max(...corners.map((q) => q.x)), y1 = Math.max(...corners.map((q) => q.y));
  Object.assign(el.style, { left: x0 * k + 'px', top: y0 * k + 'px', width: (x1 - x0) * k + 'px', height: (y1 - y0) * k + 'px' });
  const marks = a === b ? [] : Places.spans(value).flatMap(([from, to], n) => {
    const p = TL.places[n]; if (!p || from >= b || to <= a) return [];
    const l = Places.letterX(measurer, p, Math.max(0, a - from)), r = b >= to ? p.w : Places.letterX(measurer, p, b - from);
    const s = Places.toFrame(p, p.x + l, p.top), e = Places.toFrame(p, p.x + r, p.top + p.h);
    return [`<i style="left:${(s.x - x0) * k}px;top:${(s.y - y0) * k}px;width:${(e.x - s.x) * k}px;height:${(e.y - s.y) * k}px"></i>`];
  });
  const cur = typeCursor() || { top: { x: none.x, y: none.y - size / 2 }, foot: { x: none.x, y: none.y + size / 2 } };
  const at = `left:${(cur.top.x - x0) * k}px;top:${(cur.top.y - y0) * k}px;height:${(cur.foot.y - cur.top.y) * k}px`;
  $('typeMarks').innerHTML = marks.join('') + (a === b ? `<b style="${at}"></b>` : '');
  inp.style.cssText = at;                                       // under the cursor: a keyboard's own menu (Hindi, emoji) opens there
}
// typing ends on Enter / Esc, or a click anywhere but the text and the Properties panel
document.addEventListener('mousedown', (e) => {
  if (TL.typing < 0 || e.target.closest('#typeBox, #style')) return;
  stopTyping(true);
}, true);

// ---------- character settings per word (Premiere: select text on the video, then change it in Properties) ----------
// Selected words take the change; typing with nothing selected changes this caption's words; with no caption being
// typed in, the change is the template's and every word's own value for it is dropped.
const CHAR = { size: 1, font: 1, weight: 1, italic: 1, tracking: 1, color: 1, bold: 1, script: 1 };
// A template with two fonts draws some words in the small one. Those follow these settings instead of the main ones.
const SMALL = { font: 'font2', weight: 'weight2', color: 'color2', size: 'size', bold: 'bold', script: 'script' };
const smallKey = (k) => (k === 'color' && !('color2' in style().defaults) ? k : SMALL[k]);   // a template can have one colour for both fonts (Elegant)
const twoFonts = () => 'font2' in style().defaults;
const smallSeen = new Map(), NO_WORDS = new Set();
function smallWords(c) {                                       // the indexes of those words
  if (!twoFonts() || !S.ctx) return NO_WORDS;
  const o = capOpts(c), key = JSON.stringify([style().id, o.font, o.weight, o.italic, o.upper, o.lower, o.tracking, o.font2, o.weight2, o.bold, o.smallcaps, o.script, fontsReady, c.emphasis, c.words.map((w) => [w.text, w.size, w.font, w.weight, w.italic, w.tracking, w.bold, w.script])]);   // its size and place don't matter
  if (!smallSeen.has(key)) {
    if (smallSeen.size > 500) smallSeen.clear();
    smallSeen.set(key, new Set(Places.wordPlaces(measurer, style(), c, S.ctx.width, S.ctx.height, o).flatMap((p, k) => (p.main ? [] : [k]))));
  }
  return smallSeen.get(key);
}
const baseOpts = (o, small) => (small ? { ...o, font: o.font2, weight: o.weight2, color: o[smallKey('color')], italic: !!style().italic2, tracking: 0 } : o);   // what a word has when it has nothing of its own
function charTarget() {
  if (TL.typing < 0) return null;
  const c = caps()[TL.typing]; if (!c) return null;
  return { c, ks: TL.ks || TL.cap.words.map((_, k) => k) };     // in the text as typed so far
}
const wordVal = (o, w, key) => (key === 'size' ? o.size * wordScale(w) : key === 'color' ? wordColor(w, o.color) : wordOpts(o, w)[key]);
function applyChars(tgt, p) {
  const main = capOpts(tgt.c), small = smallWords(tgt.c);
  for (const k of tgt.ks) {
    const w = tgt.c.words[k], o = baseOpts(main, small.has(k)); if (!w) continue;
    const put = (key, v, same) => { if (same) delete w[key]; else w[key] = v; };
    if ('size' in p) { const m = wordScale({ size: p.size / o.size }); put('size', Math.round(m * 10000) / 10000, Math.abs(m - 1) < 0.0005); }
    if ('font' in p) {
      const wt = nearestWeight(p.font, w.weight ?? o.weight ?? 800);   // keep each word's weight if the font has it
      put('font', p.font, p.font === o.font);
      put('weight', wt, wt === o.weight);
    } else if ('weight' in p) put('weight', p.weight, p.weight === o.weight);
    if ('italic' in p) put('italic', !!p.italic, !!p.italic === !!o.italic);
    if ('bold' in p) put('bold', !!p.bold, !!p.bold === !!o.bold);
    if ('script' in p) put('script', p.script, p.script === (o.script || ''));
    if ('tracking' in p) put('tracking', p.tracking, p.tracking === (o.tracking || 0));
    if ('color' in p) put('color', p.color, String(p.color).toLowerCase() === String(o.color).toLowerCase());
  }
}
// these settings change for whole captions: a word's own value for one goes, if the setting is one the word follows
function clearChars(list, patch) {
  for (const c of list) {
    if (!c.words.some(ownWord)) continue;
    const small = smallWords(c);
    c.words.forEach((w, i) => { for (const k in CHAR) if ((small.has(i) ? smallKey(k) : k) in patch) delete w[k]; });
  }
}
// the values Properties shows: the template's, or while typing those of the selected words (_mixed: they differ)
const ownWord = (w) => !!(w.size || w.color || w.font != null || w.weight != null || w.italic != null || w.tracking != null || w.bold != null || w.script != null);
const hasOwn = (c) => !!(c.opts && Object.keys(c.opts).length) || c.words.some(ownWord);
function viewOpts() {
  // nothing selected: all captions, so what they have in common is shown also where it is not the template's own. Blank / –
  // only where they differ. A value picked then overrides them all.
  const tgt = charTarget(), scope = tgt ? [tgt.c] : chosen().length ? chosen() : caps();
  if (!tgt && !scope.some(hasOwn)) return opts();
  const os = scope.map(capOpts), v = { ...os[0], _mixed: {} }, vals = {};
  for (const key of new Set(os.flatMap((o) => Object.keys(o)))) if (!CHAR[key]) v._mixed[key] = os.some((o) => JSON.stringify(o[key]) !== JSON.stringify(os[0][key]));
  // selected words show their own values; whole captions show the main words' and, in the small words' fields, theirs
  const picked = tgt && TL.ks;
  for (const c of tgt ? [TL.cap] : scope) {
    const o = capOpts(c), small = smallWords(c);
    for (const k of tgt ? tgt.ks : c.words.keys()) {
      const isSmall = small.has(k), b = baseOpts(o, isSmall);
      for (const key in CHAR) { const shown = isSmall && !picked ? smallKey(key) : key; if (shown) (vals[shown] ??= []).push(wordVal(b, c.words[k], key)); }
    }
  }
  const norm = (key, x) => (key === 'italic' || key === 'bold' ? String(!!x) : key === 'script' ? x || '' : key === 'tracking' ? String(+x || 0) : key === 'size' ? String(Math.round(x * 1e4)) : String(x).toLowerCase());
  for (const key in vals) {
    v[key] = vals[key][0];
    v._mixed[key] = vals[key].some((x) => norm(key, x) !== norm(key, vals[key][0]));
  }
  return v;
}
$('stage').title = 'Click the caption to select it, drag to move it, double-click to type';

tlSize();
connect();
boot();
