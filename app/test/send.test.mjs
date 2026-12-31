// Send to Premiere: edits made meanwhile are kept, old clips are never reused for a new look, and only changed captions render.
// npm test   (needs ffmpeg and ffprobe; starts its own server on a free port with a made-up panel, never touches Premiere)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, fakePanel, until } from './lib.mjs';
import * as C from '../src/captions.js';
import { lookNow } from '../src/look.js';
import { renderCaptions } from '../src/renderer.js';
import { STYLES } from '../src/styles/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-send-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const cap = (text, start) => {
  const words = text.split(' ').map((w, i) => ({ text: w, start: start + i * 0.1, end: start + i * 0.1 + 0.1 }));
  return { id: 0, start, end: start + 0.4, words, emphasis: C.pickEmphasis(words) };
};
const twelve = () => C.renumber(Array.from({ length: 12 }, (_, i) => cap('word number ' + i, 2 + i)));
const render = (captions, dir, more) => renderCaptions({ captions, styleId: 'clean', width: 270, height: 480, fps: 25, outDir: path.join(tmp, dir), ...more });
const size = (f) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim();
const keyWith = (look, styleId = 'garamond', c = cap('we loved it', 1)) => C.captionKey(c, styleId, STYLES[styleId].defaults, 25, { ...lookNow(), width: 1080, height: 1920, duration: 60, ...look });

test('a new frame size renders new clips, and going back uses the old ones', async () => {
  const caps = C.renumber([cap('one two', 1)]);
  const [tall] = await render(caps, 'size'), [wide] = await render(caps, 'size', { width: 480, height: 270 }), [again] = await render(caps, 'size');
  assert.equal(size(tall.file), '270,480');
  assert.equal(size(wide.file), '480,270');
  assert.equal(again.file, tall.file);
});

test('inserting or deleting a caption renders only what changed', async () => {
  const caps = twelve(), first = await render(caps, 'insert');
  const more = C.renumber([cap('new one', 1), ...caps.map((c) => ({ ...c }))]), second = await render(more, 'insert');
  assert.equal(fs.readdirSync(path.join(tmp, 'insert')).length, 13);
  assert.deepEqual(second.slice(1).map((c) => c.file), first.map((c) => c.file));   // same names, so Premiere keeps those clips
  const third = await render(C.renumber(more.slice(2)), 'insert');
  assert.equal(fs.readdirSync(path.join(tmp, 'insert')).length, 13);
  assert.deepEqual(third.map((c) => c.file), first.slice(1).map((c) => c.file));
  for (const c of second) assert.match(path.basename(c.file), /^cap_[0-9]{4}_[0-9a-f]{8}[.]mov$/);   // CFX_CLIP in panel/host/index.jsx
});

test('the key covers the template code, the fonts, the highlighted word and a cut-off end', () => {
  const now = lookNow(), code = { ...now.code, garamond: 'changed' }, font = { ...now.fonts, 'apple garamond': 'changed' };
  for (const id of Object.keys(STYLES)) assert.ok(now.code[id], `${id} has no code hash`);
  assert.equal(keyWith({}), keyWith({}));
  assert.notEqual(keyWith({ code }), keyWith({}));
  assert.equal(keyWith({ code }, 'clean'), keyWith({}, 'clean'));                   // another template's change doesn't matter
  assert.notEqual(keyWith({ fonts: font }), keyWith({}));
  assert.equal(keyWith({ fonts: font }, 'clean'), keyWith({}, 'clean'));
  assert.notEqual(keyWith({}, 'garamond', { ...cap('we loved it', 1), emphasis: 0 }), keyWith({}));
  assert.equal(keyWith({ duration: 30 }), keyWith({}));                             // the caption ends before either end
  assert.notEqual(keyWith({ duration: 1.2 }), keyWith({}));
});

test('the Studio and the renderer make the same keys', async () => {
  const caps = twelve(), ctx = { width: 270, height: 480, duration: 13.2 }, out = await render(caps, 'keys', ctx);
  const look = JSON.parse(JSON.stringify(lookNow()));                               // as the Studio gets it
  const keyOf = (c) => C.captionKey(c, 'clean', STYLES.clean.defaults, 25, { ...look, ...ctx });
  assert.deepEqual(caps.map(keyOf), out.map((c) => c.key));
  assert.equal(C.pendingChanges(caps, out.map((c) => c.key), keyOf), 0);
});

test('edits made while Send to Premiere runs are kept', async (t) => {
  const ID = 'send-test-0001', dir = path.join(tmp, 'server'), { req } = await startServer(t);
  const caps = twelve(), edited = structuredClone(caps);
  C.setCaptionText(edited[7], 'edited during send');
  const state = (c) => ({ from: 'studio', state: { caps: c, styleId: 'clean', opts: {}, maxWords: 4, track: -1, placedKeys: [] } });
  // the panel: the edit lands after the render has started and before Premiere has answered
  const events = await fakePanel(t, req, { sync: async () => {
    await req(`/session/${ID}/state`, 'PUT', state(edited));
    return { ok: true, trackIndex: 3, placed: 12, kept: 0, removed: 0 };
  } });
  await req('/session', 'POST', { ctx: { sequenceId: ID, sequence: 'test', width: 270, height: 480, fps: 25, duration: 60 }, dir });
  await req(`/session/${ID}/state`, 'PUT', state(caps));
  const send = async () => { const j = await req(`/session/${ID}/place`, 'POST', {}); return until(async () => { const k = await req(`/jobs/${j.id}`); return k.state !== 'running' && k; }); };
  assert.equal((await send()).state, 'done');

  const s = await req(`/session/${ID}`), text = (c) => c.words.map((w) => w.text).join(' ');
  assert.equal(text(s.state.caps[7]), 'edited during send');
  assert.equal(s.state.track, 3);
  const keyOf = (c) => C.captionKey(c, 'clean', STYLES.clean.defaults, 25, { ...s.look, width: 270, height: 480, duration: 60 });
  assert.equal(C.pendingChanges(s.state.caps, s.state.placedKeys, keyOf), 1);       // the button offers that edit next
  await until(async () => { const f = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); return text(f.caps[7]) === 'edited during send' && f.track === 3 && f.placedKeys.length === 12; });

  await req(`/session/${ID}/state`, 'PUT', state(edited));                          // a window's old copy of what is in Premiere
  assert.deepEqual((await req(`/session/${ID}`)).state.placedKeys, s.state.placedKeys);
  assert.equal((await send()).state, 'done');
  const syncs = events.filter((e) => e.cmd === 'sync').map((e) => e.args.spec);
  assert.deepEqual(syncs.map((x) => x.trackIndex), [-1, 3]);                        // the second send goes to the same track
  assert.equal(syncs[1].clips.filter((c) => !syncs[0].clips.some((b) => b.name === c.name)).length, 1);
  assert.deepEqual(syncs[1].was, syncs[0].clips.map((c) => /_([0-9a-f]{8})[.]/.exec(c.name)[1]));   // how Premiere's side finds the track
});

test('a second send waits for the first', async (t) => {
  const ID = 'send-test-0002', { req } = await startServer(t);
  await fakePanel(t, req, { sync: async () => ({ ok: true, trackIndex: 1, placed: 12, kept: 0, removed: 0 }) });
  await req('/session', 'POST', { ctx: { sequenceId: ID, sequence: 'test', width: 270, height: 480, fps: 25, duration: 60 }, dir: path.join(tmp, 'two') });
  await req(`/session/${ID}/state`, 'PUT', { from: 'studio', state: { caps: twelve(), styleId: 'clean', opts: {} } });
  const [a, b] = await Promise.all([req(`/session/${ID}/place`, 'POST', {}), req(`/session/${ID}/place`, 'POST', {})]);
  assert.deepEqual([a, b].map((r) => r.ok === false), [false, true]);
  assert.equal(b.error, 'Wait for the current job to finish.');
  assert.equal((await until(async () => { const j = await req(`/jobs/${a.id}`); return j.state !== 'running' && j; })).state, 'done');
  assert.notEqual((await req(`/session/${ID}/place`, 'POST', {})).ok, false);      // and then it may run
});

test('Send as SRT: the captions as they are, the selected ones, or with the Words / caption chosen; a new file each time', async (t) => {
  const ID = 'send-test-0003', dir = path.join(tmp, 'srt'), { req } = await startServer(t), got = [];
  let answer = { ok: true };
  await fakePanel(t, req, { srt: async (a) => { got.push({ ...a.spec, text: fs.readFileSync(a.spec.file, 'utf8') }); return answer; } });
  await req('/session', 'POST', { ctx: { sequenceId: ID, sequence: 'Reel: हिन्दी 1/2', width: 270, height: 480, fps: 25, duration: 60 }, dir });
  const put = (more) => req(`/session/${ID}/state`, 'PUT', { from: 'studio', state: { caps: twelve(), styleId: 'clean', opts: {}, maxWords: 4, grouped: 4, ...more } });
  const srt = async (only) => { const j = await req(`/session/${ID}/srt`, 'POST', { only }); return until(async () => { const k = await req(`/jobs/${j.id}`); return k.state !== 'running' && k; }); };
  const said = (x) => x.text.trim().split('\n\n').map((b) => b.split('\n')[2]);
  await put();
  const a = await srt(), b = await srt([1, 4]);
  assert.deepEqual([a.result.captions, a.result.again, b.result.captions, b.result.again], [12, false, 2, true]);
  assert.equal(got[0].text.split('\n').slice(0, 3).join('|'), '1|00:00:02,000 --> 00:00:02,400|word number 0');
  assert.deepEqual(said(got[0]), twelve().map((c) => c.words.map((w) => w.text).join(' ')));
  assert.deepEqual(said(got[1]), ['word number 1', 'word number 4']);
  assert.deepEqual(got.map((x) => path.basename(x.file)), ['Reel_ हिन्दी 1_2 captions 1.srt', 'Reel_ हिन्दी 1_2 captions 2.srt']);
  assert.equal(got[0].bin, 'Caption Fx/Reel: हिन्दी 1-2');                            // the bin its clips go to

  await put({ maxWords: 1 });                                                       // chosen, but not rearranged
  assert.equal((await srt()).result.captions, 36);
  assert.deepEqual(said(got[2]).slice(0, 4), ['word', 'number', '0', 'word']);
  assert.equal((await req(`/session/${ID}`)).state.caps.length, 12);               // the styled captions stay as they are

  const files = () => fs.readdirSync(path.join(dir, 'srt')).length;
  answer = { ok: false, error: 'Unknown command srt' };                             // a panel that was open before this version
  assert.match((await srt()).error, /open it again/);
  assert.equal(files(), 3);
  answer = { ok: false, keep: true, error: 'Drag it yourself.' };
  assert.equal((await srt()).error, 'Drag it yourself.');
  assert.equal(files(), 4);
  await put({ caps: [] });
  assert.equal((await srt()).error, 'No captions to send.');
});
