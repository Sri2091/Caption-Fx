// Caption clips deleted in Premiere: while the Studio is open it finds out, and Send offers them again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/captions.js';
import { startServer, fakePanel, keyed, until } from './lib.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-timeline-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const caps = () => C.renumber(['One', 'Two', 'Three', 'Four'].map((text, i) => ({ id: 1, start: i, end: i + 0.6, words: [{ text, start: i, end: i + 0.5 }] })));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// a sequence with four captions sent to V3, a panel that reports like the real one, and a Studio window
async function sent(t, id, { old } = {}) {
  const { req } = await startServer(t), tl = { track: 2, keys: [], asked: [], hold: null };
  const events = await fakePanel(t, req, {
    sync: ({ spec }) => { tl.keys = spec.clips.map((c) => /_([0-9a-f]{8})[.]/.exec(c.name)[1]); tl.track = 2; return { ok: true, trackIndex: 2, placed: 4, kept: 0, removed: 0 }; },
    captionClips: async (a) => { tl.asked.push(a); const r = { ok: true, track: tl.track, keys: [...tl.keys], sent: old ? undefined : true }; if (tl.hold) await tl.hold; return r; },
  });
  const report = () => req('/session', 'POST', { ctx: { sequenceId: id, sequence: 'Reel', projectPath: 'D:\\Job\\Reel.prproj', width: 180, height: 320, fps: 25, duration: 60 }, dir: path.join(tmp, id) });
  await report();
  await req(`/session/${id}/state`, 'PUT', { from: 'studio', state: { caps: caps(), styleId: 'clean', opts: {} } });
  const send = async () => { const j = await req(`/session/${id}/place`, 'POST', {}); return until(async () => { const k = await req(`/jobs/${j.id}`); return k.state !== 'running' && k; }); };
  assert.equal((await send()).state, 'done');
  let close;
  const studio = () => new Promise((r) => { const g = http.get(keyed(req.port, `/events?client=studio&seq=${id}`, req.data), (res) => { res.on('data', () => {}); res.on('error', () => {}); r(); }); g.on('error', () => {}); close = () => g.destroy(); t.after(close); });
  await studio();
  tl.asked.length = 0;                                                              // a new sequence is asked about once, for its original's captions
  const now = async () => (await req(`/session/${id}`)).state;
  const seen = async (n) => { await until(async () => { await report(); return (await now()).placedKeys.length === n; }); };
  return { req, tl, events, report, send, now, seen, closeStudio: async () => { close(); await wait(200); }, notices: () => events.filter((e) => e.type === 'notice').map((e) => e.text) };
}

test('deleted clips are offered again, also all of them, and Undo in Premiere takes that back', async (t) => {
  const s = await sent(t, 'time0001-x'), all = [...s.tl.keys];
  await s.report(); await wait(200);
  assert.deepEqual([(await s.now()).placedKeys, s.notices()], [all, []]);           // nothing deleted: nothing changes
  assert.deepEqual(s.tl.asked[0], { sequenceId: 'time0001-x', sent: { project: 'D:\\Job\\Reel.prproj', trackIndex: 2, was: all } });

  s.tl.keys = all.slice(0, 3);
  await s.seen(3);
  assert.deepEqual(s.notices(), ['1 caption clip is no longer on the timeline. Send to Premiere puts it back.']);
  s.tl.keys = []; s.tl.track = -1;                                                  // the whole track
  await s.seen(0);
  assert.equal((await s.now()).track, 2);                                           // Send uses the same place again
  assert.match(s.notices()[1], /^3 caption clips are no longer/);
  s.tl.keys = [...all]; s.tl.track = 2;
  await s.seen(4);
  assert.deepEqual(s.tl.asked.at(-1).sent.was, all);                                // found by the clips of the last send
  assert.equal(s.notices().length, 2);
  assert.equal((await s.now()).caps.length, 4);                                     // the captions themselves are never touched

  s.tl.keys = [];
  await s.seen(0);
  assert.equal((await s.send()).state, 'done');
  assert.deepEqual((await s.now()).placedKeys, all);
});

test('only asked while the Studio is open and nothing is running, and an answer from before a send is not used', async (t) => {
  const s = await sent(t, 'time0002-x'), all = [...s.tl.keys];
  let go;
  s.tl.hold = new Promise((r) => { go = r; });
  s.tl.keys = [];
  await s.report(); await until(async () => s.tl.asked.length === 1);               // asked; the answer (nothing there) is held back
  const sending = s.send();
  await until(async () => s.events.some((e) => e.type === 'job' && e.job.state === 'done' && s.events.filter((x) => x.cmd === 'sync').length === 2));
  go(); s.tl.hold = null;
  await sending; await wait(200);
  assert.deepEqual([(await s.now()).placedKeys, s.notices()], [all, []]);

  await s.closeStudio();
  const asked = s.tl.asked.length;
  await s.report(); await wait(200); await s.report(); await wait(200);
  assert.equal(s.tl.asked.length, asked);
});

test('a panel opened before this was added: its answer is not used', async (t) => {
  const s = await sent(t, 'time0003-x', { old: true }), all = [...s.tl.keys];
  s.tl.track = 4; s.tl.keys = ['0ld00001'];
  await s.report(); await until(async () => s.tl.asked.length); await wait(200);
  assert.deepEqual([(await s.now()).placedKeys, (await s.now()).track], [all, 2]);
});
