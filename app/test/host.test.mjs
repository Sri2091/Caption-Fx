// The Premiere side of Send (cfx_sync in panel/host/index.jsx) on a made-up timeline: captions are never placed twice, and
// other people's clips are never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './lib.mjs';

const FRAME = 10160640000;                                                          // 25 fps
const list = (a, count) => new Proxy(a, { get: (t, k) => (k === count ? t.length : t[k]) });
function track(...clips) {
  const t = { name: '', all: [], mute: 0, isMuted: () => t.mute, setMute: (v) => { t.mute = v; } };
  t.put = (name, frame) => { const c = { name, start: { ticks: String(frame * FRAME) }, end: { ticks: '0' }, inPoint: { ticks: '0' }, remove: () => t.all.splice(t.all.indexOf(c), 1) }; t.all.push(c); };
  t.clips = list(t.all, 'numItems'); t.overwriteClip = (item, time) => t.put(item.name, +time.ticks / FRAME);
  t.names = () => t.all.map((c) => c.name);
  clips.forEach((n, i) => t.put(n, i * 10));
  return t;
}
function premiere(...tracks) {
  const fail = { import: false, place: false };
  const seq = { sequenceID: 'S', timebase: String(FRAME), end: '0', videoTracks: list(tracks, 'numTracks'), audioTracks: list([], 'numTracks') };
  const bin = [];
  const app = { enableQE() {}, project: { path: 'D:\\Job\\Reel – हिन्दी "1".prproj', activeSequence: seq, sequences: list([seq], 'numSequences'), importFiles: (files) => { if (!fail.import) files.forEach((f) => bin.push({ name: path.basename(f) })); } } };
  const box = vm.createContext({ app, qe: { project: { getActiveSequence: () => ({ addTracks: () => { const t = track(), put = t.overwriteClip; t.overwriteClip = (...a) => { if (fail.place) throw new Error('busy'); put(...a); }; tracks.push(t); } }) } }, Time: class { ticks = '0'; }, File: class { constructor(f) { this.fsName = f; } } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'panel/host/index.jsx'), 'utf8'), box);
  box.cfx_bin = () => ({ children: list(bin, 'numItems') });
  return { tracks, box, fail, send: (names, trackIndex, was = [], project = undefined) => JSON.parse(box.cfx_sync(JSON.stringify({ sequenceId: 'S', project, bin: 'x', trackIndex, was, trackName: 'Captions',
    clips: names.map((name, i) => ({ name, file: 'C:/clips/' + name, startFrame: i * 10 })) }))) };
}
const clip = (n, key) => `cap_${String(n).padStart(4, '0')}_${key.padStart(8, '0')}.mov`, keys = (names) => names.map((n) => n.slice(9, 17));
const OLD = ['a1', 'a2', 'a3'].map((k, i) => clip(i + 1, k)), NEW = [OLD[0], clip(2, 'b2'), OLD[2]];       // one caption edited

test('the first send makes a track on top, the next one updates it', () => {
  const p = premiere(track('interview.mp4')), a = p.send(OLD, -1);
  assert.deepEqual([a.trackIndex, a.placed, a.left], [1, 3, []]);
  const b = p.send(NEW, a.trackIndex, keys(OLD));
  assert.deepEqual([b.trackIndex, b.placed, b.kept, b.removed], [1, 1, 2, 1]);
  assert.deepEqual(p.tracks.map((t) => t.all.length), [1, 3]);
});
for (const [what, under] of [['an empty track', []], ['a track with a clip', ['broll.mp4']]]) test(`${what} added under the captions: they are updated where they are now`, () => {
  const p = premiere(track('interview.mp4'), track(...under), track(...OLD)), r = p.send(NEW, 1, keys(OLD));
  assert.deepEqual([r.trackIndex, r.placed, r.kept, r.removed, r.left], [2, 1, 2, 1, []]);
  assert.deepEqual(p.tracks[1].names(), under);
  assert.deepEqual(p.tracks[2].names().sort(), [...NEW].sort());
});
test('a track deleted under the captions', () => {
  const p = premiere(track(...OLD)), r = p.send(NEW, 1, keys(OLD));
  assert.deepEqual([r.trackIndex, r.kept, p.tracks.length], [0, 2, 1]);
});
test('captions next to other clips are left alone and reported', () => {
  const p = premiere(track('interview.mp4'), track(...OLD, 'logo.png')), r = p.send(NEW, 1, keys(OLD));
  assert.deepEqual([r.trackIndex, r.placed, r.left], [2, 3, [{ track: 1, clips: 3 }]]);
  assert.deepEqual(p.tracks[1].names(), [...OLD, 'logo.png']);
});
test('a double set from before this fix is reported', () => {
  const p = premiere(track('interview.mp4'), track(...OLD), track(...OLD)), r = p.send(NEW, 1, keys(OLD));
  assert.deepEqual([r.trackIndex, r.left], [1, [{ track: 2, clips: 3 }]]);
});
test('captions this sequence never sent are not taken over, but reported', () => {
  const other = [clip(1, 'c1'), clip(2, 'c2')], p = premiere(track('interview.mp4'), track(...other)), r = p.send(NEW, -1);
  assert.deepEqual([r.trackIndex, r.left], [2, [{ track: 1, clips: 2 }]]);
  assert.deepEqual(p.tracks[1].names(), other);
});
test('the timeline check skips the caption track after it moved, not the one at its old place', () => {
  const p = premiere(track('interview.mp4'), track('broll.mp4'), track(...OLD)), print = () => JSON.parse(p.box.cfx_fingerprint('S', 1)).fingerprint, a = print();
  p.send(NEW, 1, keys(OLD)); p.tracks[2].setMute(1);
  assert.equal(print(), a);
  p.tracks[1].put('more.mp4', 50);
  assert.notEqual(print(), a);
});
test('a duplicated sequence: the captions it came with are found, and updated in place', () => {
  const p = premiere(track('interview.mp4'), track(...OLD)), c = JSON.parse(p.box.cfx_captionClips('S'));
  assert.deepEqual([c.track, c.keys], [1, keys(OLD)]);
  const r = p.send(NEW, c.track, c.keys);
  assert.deepEqual([r.trackIndex, r.placed, r.kept, r.removed, r.left, p.tracks.length], [1, 1, 2, 1, [], 2]);
  assert.deepEqual(JSON.parse(premiere(track('interview.mp4')).box.cfx_captionClips('S')), { ok: true, track: -1, keys: [] });
});
test('clips deleted in Premiere: the check tells which are left, and Send puts only the others back', () => {
  const p = premiere(track('interview.mp4')), look = (more) => JSON.parse(p.box.cfx_captionClips('S', JSON.stringify({ trackIndex: 1, was: keys(OLD), ...more })));
  p.send(OLD, -1);
  assert.deepEqual(look(), { ok: true, track: 1, keys: keys(OLD), sent: true });
  p.tracks[1].clips[1].remove();
  assert.deepEqual(look().keys, [keys(OLD)[0], keys(OLD)[2]]);
  let r = p.send(OLD, 1, look().keys);
  assert.deepEqual([r.trackIndex, r.placed, r.kept, r.removed, p.tracks.length], [1, 1, 2, 0, 2]);
  while (p.tracks[1].all.length) p.tracks[1].clips[0].remove();
  assert.deepEqual([look().track, look().keys], [1, []]);
  r = p.send(OLD, 1, []);                                                           // on the track they were on, not a new one
  assert.deepEqual([r.trackIndex, r.placed, p.tracks.length], [1, 3, 2]);
  assert.equal(look({ project: 'D:\\Job\\Other.prproj' }).ok, false);
});
test('clips deleted in Premiere: older captions on another track are not taken for them', () => {
  const other = [clip(1, 'c1'), clip(2, 'c2'), clip(3, 'c3')], p = premiere(track('interview.mp4'), track(OLD[0]), track(...other));
  const look = () => JSON.parse(p.box.cfx_captionClips('S', JSON.stringify({ trackIndex: 1, was: keys(OLD) })));
  assert.deepEqual([look().track, look().keys], [1, [keys(OLD)[0]]]);
  p.tracks[1].clips[0].remove();
  assert.deepEqual([look().track, look().keys], [1, []]);
});
test('a logo on the caption track, or a caption moved to another track: nothing counts as deleted', () => {
  const look = (p) => JSON.parse(p.box.cfx_captionClips('S', JSON.stringify({ trackIndex: 1, was: keys(OLD) }))).keys.sort();
  assert.deepEqual(look(premiere(track('interview.mp4'), track(...OLD, 'logo.png'))), keys(OLD));
  assert.deepEqual(look(premiere(track('interview.mp4', OLD[2]), track(OLD[0], OLD[1], OLD[1]))), keys(OLD));   // [1] cut in two
});
test('clips that cannot be imported: the timeline stays as it was, however often it is tried', () => {
  const first = premiere(track('interview.mp4')), again = premiere(track('interview.mp4'), track(...OLD));
  first.fail.import = again.fail.import = true;
  for (let i = 0; i < 3; i++) {
    assert.match(first.send(NEW, -1).error, /did not import cap_0001/);
    assert.match(again.send(NEW, 1, keys(OLD)).error, /did not import cap_0002/);
  }
  assert.equal(first.tracks.length, 1);
  assert.deepEqual(again.tracks.map((t) => t.names()), [['interview.mp4'], OLD]);
  first.fail.import = false;
  assert.deepEqual([first.send(NEW, -1).trackIndex, first.tracks.length], [1, 2]);
});
test('clips that cannot be placed: the next send uses the track that was made', () => {
  const p = premiere(track('interview.mp4'));
  p.fail.place = true;
  let at = -1;
  for (let i = 0; i < 3; i++) { const r = p.send(NEW, at); assert.equal(r.ok, false); at = r.trackIndex ?? at; }
  assert.equal(p.tracks.length, 2);
  p.fail.place = false;
  assert.deepEqual([p.send(NEW, at).placed, p.tracks.length], [3, 2]);
});
test('nothing is placed in another project that has the same sequence ids', () => {
  const p = premiere(track('interview.mp4'), track(...OLD)), here = JSON.parse(p.box.cfx_json(p.box.app.project.path));
  assert.match(p.send(NEW, 1, keys(OLD), 'E:\\Copy\\Reel.prproj').error, /Another project is open/);
  assert.deepEqual(p.tracks[1].names(), OLD);
  assert.equal(p.send(NEW, 1, keys(OLD), here).ok, true);
});

// The product was called Caption Styler until 2026-12-14
function project(...bins) {
  const made = (name, ...kids) => ({ name, type: 2, children: list(kids, 'numItems'), createBin: (n) => { const b = made(n); kids.push(b); return b; }, renameBin(n) { this.name = n; return 0; } });
  const root = made('root', ...bins.map(([name, ...kids]) => made(name, ...kids.map((k) => made(k)))));
  const box = vm.createContext({ app: { project: { rootItem: root } }, ProjectItemType: { BIN: 2 } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'panel/host/index.jsx'), 'utf8'), box);
  return { box, names: () => Array.from({ length: root.children.numItems }, (_, i) => root.children[i]).map((b) => [b.name, ...Array.from({ length: b.children.numItems }, (_, i) => b.children[i].name)]) };
}
test('the old "Caption Styler" bin is renamed, with what is in it; nothing else is', () => {
  for (const [bins, after] of [
    [[['Footage', 'A'], ['Caption Styler', 'Reel']], [['Footage', 'A'], ['Caption Fx', 'Reel']]],
    [[['Caption Fx', 'Reel'], ['Caption Styler', 'Old']], [['Caption Fx', 'Reel'], ['Caption Styler', 'Old']]],      // both: left alone
    [[['Footage', 'A']], [['Footage', 'A']]],
  ]) {
    const p = project(...bins);
    p.box.cfx_renameOldBin();
    assert.deepEqual(p.names(), after);
    p.box.cfx_bin('Caption Fx/Reel', true);                              // what Send asks for: found, not made again
    assert.equal(p.names().filter((b) => b[0] === 'Caption Fx').length, 1);
    if (after.some((b) => b[0] === 'Caption Fx')) assert.deepEqual(p.names(), after);
  }
});
test('the captions folder: Caption Fx, but a project that has a Caption Styler folder keeps it', () => {
  const src = fs.readFileSync(path.join(ROOT, 'panel/client/main.js'), 'utf8').match(/function captionsDir[\s\S]*?\n  }/)[0];
  const up = path.resolve('job'), pick = (...there) => path.basename(new Function('N', src + '; return captionsDir')({ path, fs: { existsSync: (p) => there.some((n) => p === path.join(up, n)) } })(up));
  assert.equal(pick(), 'Caption Fx');
  assert.equal(pick('Caption Styler'), 'Caption Styler');
  assert.equal(pick('Caption Fx'), 'Caption Fx');
  assert.equal(pick('Caption Fx', 'Caption Styler'), 'Caption Fx');
});

// Send as SRT (cfx_srtTrack): a caption track of its own, and nothing else on the timeline changes
function forSrt({ there = true, api = true, works = true, takes = true } = {}) {
  const p = premiere(track('interview.mp4'), track(...OLD)), seq = p.box.app.project.sequences[0], bin = [{ name: 'same.srt', nodeId: 'a' }], made = [];
  p.box.File = function File(f) { this.fsName = f; this.exists = there; };
  p.box.Sequence = { CAPTION_FORMAT_SUBTITLE: 7 };
  p.box.cfx_bin = () => ({ children: list(bin, 'numItems') });
  p.box.app.project.importFiles = (files) => { if (takes) files.forEach((f) => bin.unshift({ name: f.split('/').pop(), nodeId: 'n' + bin.length })); };
  if (api) seq.createCaptionTrack = (item, at, format) => { made.push([item.nodeId, at, format]); return works; };
  p.box.app.project.activeSequence = { sequenceID: 'another' };
  return { ...p, bin, made, srt: (project) => JSON.parse(p.box.cfx_srtTrack(JSON.stringify({ sequenceId: 'S', project, bin: 'Caption Fx/x', file: 'C:/srt/same.srt' }))) };
}
test('SRT: the file just imported goes on a caption track at 0, on its own sequence; the video tracks stay', () => {
  const p = forSrt(), before = p.tracks.map((t) => t.names());
  assert.equal(p.srt().ok, true);
  assert.deepEqual(p.made, [['n1', 0, 7]]);                                         // not the older file with the same name
  assert.deepEqual(p.tracks.map((t) => t.names()), before);
});
test('SRT: when Premiere will not take it, the timeline is left alone and the message says what to do', () => {
  const no = (p, project) => { const r = p.srt(project); assert.equal(r.ok, false); return r; };
  let p = forSrt(); assert.match(no(p, 'D:/other.prproj').error, /Another project/); assert.deepEqual([p.bin.length, p.made.length], [1, 0]);
  p = forSrt({ there: false }); assert.match(no(p).error, /not found/); assert.equal(p.bin.length, 1);
  p = forSrt({ takes: false }); assert.match(no(p).error, /did not import/); assert.equal(p.made.length, 0);
  p = forSrt({ api: false }); const old = no(p); assert.ok(old.keep); assert.match(old.error, /C:\/srt\/same[.]srt/); assert.equal(p.bin.length, 1);
  p = forSrt({ works: false }); const drag = no(p); assert.ok(drag.keep); assert.match(drag.error, /Drag same[.]srt/);
});
