// A sequence and its duplicate: each keeps its own captions and settings, whatever is done to the other one, and the Studio
// edits the sequence it was opened for.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import * as C from '../src/captions.js';
import { ROOT, startServer, fakePanel, keyed, until } from './lib.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-copies-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const ONE = 'aaaa1111-one', COPY = 'bbbb2222-copy';
const caps = (...texts) => C.renumber(texts.map((text, i) => ({ id: 1, start: i, end: i + 0.6, words: [{ text, start: i, end: i + 0.5 }] })));
const text = (s) => s.caps.map((c) => c.words.map((w) => w.text).join(' ')).join(' ');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Premiere with "Timeline 1"; duplicate() gives "Timeline 1 Copy 01" the clips that are on it at that moment
async function premiere(t, name) {
  const { req } = await startServer(t, { CFX_DATA: tmp }), on = { [ONE]: [], [COPY]: [] }, dir = path.join(tmp, name, 'Caption Fx'), asked = [];
  const events = await fakePanel(t, req, {
    sync: ({ spec }) => { on[spec.sequenceId] = spec.clips.map((c) => /_([0-9a-f]{8})[.]/.exec(c.name)[1]); return { ok: true, trackIndex: 2, placed: spec.clips.length, kept: 0, removed: 0 }; },
    captionClips: async ({ sequenceId, sent }) => { await wait(150); return { ok: true, track: on[sequenceId].length ? 2 : -1, keys: on[sequenceId], sent: sent ? true : undefined }; },
    seek: (a) => { asked.push(a); return { ok: true }; },
  });
  const open = (id) => req('/session', 'POST', { ctx: { sequenceId: id, sequence: id === ONE ? 'Timeline 1' : 'Timeline 1 Copy 01', projectPath: 'D:\\Job\\Reel.prproj', width: 180, height: 320, fps: 25, duration: 60 },
    dir: path.join(dir, (id === ONE ? 'Timeline 1_' : 'Timeline 1 Copy 01_') + id.slice(0, 8)) });
  const now = async (id) => (await req('/session/' + id)).state;
  const edit = async (id, change) => req(`/session/${id}/state`, 'PUT', { from: 'studio', state: { ...(await now(id)), ...change } });
  const send = async (id) => { const j = await req(`/session/${id}/place`, 'POST', {}); const k = await until(async () => { const x = await req(`/jobs/${j.id}`); return x.state !== 'running' && x; }); assert.equal(k.state, 'done', k.error); };
  await open(ONE);
  await edit(ONE, { caps: caps('first', 'second', 'third'), styleId: 'clean', opts: { color: '#FF0000' } });
  return { req, events, asked, on, dir, open, now, edit, send, duplicate: () => { on[COPY] = [...on[ONE]]; } };
}
// a Studio window that does what the page does when it is told to go to another sequence
function studio(t, req, seq) {
  const w = { seq, events: [], g: null };
  const connect = () => new Promise((r) => {
    w.g = http.get(keyed(req.port, `/events?client=studio&seq=${w.seq}`, req.data), (res) => {
      res.on('error', () => {});
      res.on('data', (d) => { for (const p of String(d).split('\n\n')) if (p.startsWith('data: ')) { const ev = JSON.parse(p.slice(6)); w.events.push(ev); if (ev.type === 'switch') { w.g.destroy(); w.seq = ev.seq; connect(); } } });
      r(w);
    });
    w.g.on('error', () => {});
  });
  t.after(() => w.g.destroy());
  return connect();
}

describe('a sequence and its duplicate', { concurrency: 4 }, () => {                       // each with a server of its own

test('opening the Studio from the copy while it is open for the original: it goes over to the copy', async (t) => {
  const p = await premiere(t, 'window'); await p.send(ONE); p.duplicate();
  const w = await studio(t, p.req, ONE);
  assert.equal((await p.req(`/session/${ONE}/studio`, 'POST', { tab: '' })).reused, true);
  await wait(200);
  assert.deepEqual([w.seq, w.events.some((e) => e.type === 'focus')], [ONE, true]);        // its own sequence: only brought to the front
  await p.open(COPY);
  await p.req(`/session/${COPY}/studio`, 'POST', { tab: '' });
  await until(async () => w.seq === COPY);
  assert.equal(text(await p.now(COPY)), 'first second third');
});

test('the Studio is told which sequence is open in Premiere', async (t) => {
  const p = await premiere(t, 'active'), w = await studio(t, p.req, ONE);
  await until(async () => w.events.some((e) => e.type === 'hello'));
  assert.deepEqual(w.events.find((e) => e.type === 'hello').active, { seq: ONE, name: 'Timeline 1' });
  await p.open(COPY); await p.open(COPY);
  await until(async () => w.events.some((e) => e.type === 'active'));
  await wait(100);
  assert.deepEqual(w.events.filter((e) => e.type === 'active'), [{ type: 'active', active: { seq: COPY, name: 'Timeline 1 Copy 01' } }]);
  assert.equal(w.seq, ONE);                                                              // and stays where it was opened
  await p.now(COPY);                                                                     // Premiere has answered for it
});

test('edits after the copy exists stay on their own side', async (t) => {
  const p = await premiere(t, 'apart'); await p.send(ONE); p.duplicate(); await p.open(COPY);
  assert.deepEqual([text(await p.now(COPY)), (await p.now(COPY)).opts], ['first second third', { color: '#FF0000' }]);   // there at the first look
  await p.edit(COPY, { styleId: 'bubbles', opts: { box: '#00FF00' }, caps: caps('copy', 'only') });
  assert.deepEqual([text(await p.now(ONE)), (await p.now(ONE)).styleId, (await p.now(ONE)).opts], ['first second third', 'clean', { color: '#FF0000' }]);
  await p.edit(ONE, { opts: { color: '#0000FF' } });
  assert.deepEqual([text(await p.now(COPY)), (await p.now(COPY)).opts], ['copy only', { box: '#00FF00' }]);
  await p.send(COPY);
  assert.equal(p.on[ONE].length, 3);
});

test('the copy is opened only after the original was changed: it has what its clips were made from', async (t) => {
  const p = await premiere(t, 'later'); await p.send(ONE); p.duplicate();
  await p.edit(ONE, { opts: { color: '#0000FF' }, caps: caps('changed', 'second', 'third') });
  await p.open(COPY);
  assert.deepEqual([text(await p.now(COPY)), (await p.now(COPY)).opts, (await p.now(COPY)).placedKeys], ['first second third', { color: '#FF0000' }, p.on[COPY]]);
});

test('also when the original was sent again with another look', async (t) => {
  const p = await premiere(t, 'resent'); await p.send(ONE); p.duplicate();
  await p.edit(ONE, { styleId: 'bubbles', opts: {} }); await p.send(ONE);
  await p.open(COPY);
  assert.deepEqual([text(await p.now(COPY)), (await p.now(COPY)).styleId, (await p.now(COPY)).opts], ['first second third', 'clean', { color: '#FF0000' }]);
  assert.equal((await p.now(ONE)).styleId, 'bubbles');
});

test('a sequence sent before sends were kept: what it was sent with is kept when it is opened', async (t) => {
  const p = await premiere(t, 'older'); await p.send(ONE); p.duplicate();
  const own = path.join(p.dir, 'Timeline 1_aaaa1111'), before = { ...(await p.now(ONE)) };
  const s = await startServer(t, { CFX_DATA: tmp });                                                        // a server started later, on a folder without them
  fs.rmSync(path.join(own, 'sent.json'), { force: true });
  await s.req('/session', 'POST', { ctx: { sequenceId: ONE, sequence: 'Timeline 1', projectPath: 'D:\\Job\\Reel.prproj', width: 180, height: 320, fps: 25, duration: 60 }, dir: own });
  const kept = JSON.parse(fs.readFileSync(path.join(own, 'sent.json'), 'utf8'));
  assert.deepEqual(kept.map((x) => [x.placedKeys, x.opts]), [[before.placedKeys, before.opts]]);
});

test('clicking in the Studio moves the playhead of its own sequence only', async (t) => {
  const p = await premiere(t, 'seek');
  await p.req(`/session/${ONE}/seek`, 'POST', { t: 2 });
  assert.deepEqual(p.asked, [{ t: 2, sequenceId: ONE }]);
  const moved = [], seq = (id) => ({ sequenceID: id, timebase: '10160640000', setPlayerPosition: () => moved.push(id) }), copy = seq(COPY);
  const box = vm.createContext({ app: { project: { activeSequence: copy, sequences: Object.assign([seq(ONE), copy], { numSequences: 2 }) } } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'panel/host/index.jsx'), 'utf8'), box);
  box.cfx_setPlayhead(2, ONE); assert.deepEqual(moved, []);                              // another one is open in Premiere: left alone
  box.cfx_setPlayhead(2, COPY); box.cfx_setPlayhead(2); assert.deepEqual(moved, [COPY, COPY]);
});

test('the panel opens the Studio for the sequence that is open now, not the one from its last look', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'panel/client/main.js'), 'utf8').replace("await import(at('/src/captions.js'))", '{}');
  let active = ONE; const calls = [];
  const el = () => ({ setAttribute() {}, dataset: {}, style: {}, classList: { toggle() {}, add() {}, remove() {} } }), els = {};
  const win = { __adobe_cep__: { getSystemPath: () => 'file:///C:/none', evalScript: (s, cb) => setTimeout(() => cb(JSON.stringify(/^cfx_context/.test(s)
    ? { ok: true, sequenceId: active, sequence: active, projectPath: 'D:\\Job\\Reel.prproj', width: 1, height: 1, fps: 25, duration: 1 } : { ok: true })), 1) } };
  vm.runInContext(src, vm.createContext({ window: win, document: { getElementById: (i) => (els[i] = els[i] || el()) }, location: { pathname: '/C:/x/client/index.html' },
    require: (m) => (m === 'fs' ? { ...fs, realpathSync: (x) => x, existsSync: () => false, readFileSync: () => '{"version":"0.0.0"}' } : m === 'path' ? path : m === 'os' ? os : {}), console, AbortController, setTimeout, clearTimeout, setInterval: () => 0,
    EventSource: function () { this.close = () => {}; }, fetch: async (u, o) => { calls.push(u.replace(/^.*?8796/, '').replace(/[?&]key=.*$/, '')); return { ok: true, json: async () => ({ ok: true, app: 'caption-fx', version: '0.0.0', state: {} }) }; } }));
  await until(async () => win.CFX && win.CFX.S.ctx);
  active = COPY;                                                                         // the user opens the copy and clicks at once
  win.CFX.S.job = { msg: 'a job of the original' };
  await win.CFX.openStudio();
  assert.equal(calls.filter((c) => /[/]studio$/.test(c)).pop(), `/session/${COPY}/studio`);
  assert.equal(win.CFX.S.job, null);                                                     // else the panel would stop looking
});

});
