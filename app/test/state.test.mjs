// The saved captions (state.json): a damaged file never costs more than the last edit, and no edit is lost when the server stops.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/captions.js';
import { startServer, fakePanel, until } from './lib.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-state-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const ID = 'abcd1234-state-test';
const state = (text) => ({ caps: [C.setCaptionText({ id: 1, start: 1, end: 2, words: [{ text: 'x', start: 1, end: 2 }] }, text)], styleId: 'clean', opts: {} });
const text = (s) => s.caps.map((c) => c.words.map((w) => w.text).join(' ')).join(' / ');
const open = (req, dir, sequence = 'Reel') => req('/session', 'POST', { ctx: { sequenceId: ID, sequence, width: 270, height: 480, fps: 25, duration: 60 }, dir });
const put = (req, t) => req(`/session/${ID}/state`, 'PUT', { from: 'studio', state: state(t) });
const saved = (dir, name = 'state.json') => text(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
const folder = (name) => path.join(tmp, name, 'Reel_abcd1234');
async function session(t, dir, ...edits) { const s = await startServer(t); await open(s.req, dir); for (const e of edits) await put(s.req, e); return s; }

test('edits just before the server stops are saved, with the one before as the backup', async (t) => {
  const dir = folder('stop'), s = await session(t, dir, 'one', 'two', 'three', 'four');
  await s.stop();
  assert.equal(saved(dir), 'four');
  assert.ok(['one', 'two', 'three'].includes(saved(dir, 'state.backup.json')));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['state.backup.json', 'state.json']);
});
test('a single edit is on disk as soon as the server answers', async (t) => {
  const dir = folder('now'); await session(t, dir, 'one');
  assert.equal(saved(dir), 'one');
});
test('a damaged file: the backup opens, with a warning, and the damaged file is kept', async (t) => {
  const dir = folder('damaged'); await (await session(t, dir, 'one', 'two')).stop();
  const half = fs.readFileSync(path.join(dir, 'state.json'), 'utf8').slice(0, 80); fs.writeFileSync(path.join(dir, 'state.json'), half);
  const s = await startServer(t), r = await open(s.req, dir);
  assert.equal(text(r.state), 'one');
  assert.match(r.warning, /could not be read.*damaged file is kept/);
  assert.match((await s.req(`/session/${ID}`)).warning, /could not be read/);       // the Studio gets it too
  await put(s.req, 'three'); await s.stop();
  assert.equal(saved(dir), 'three');
  const kept = fs.readdirSync(dir).filter((n) => /^state[.]damaged-\d+[.]json$/.test(n));
  assert.deepEqual(kept.map((n) => fs.readFileSync(path.join(dir, n), 'utf8')), [half]);
});
test('a damaged file without a backup opens empty, says so, and is not overwritten', async (t) => {
  const dir = folder('alone'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'state.json'), '');
  const s = await startServer(t), r = await open(s.req, dir);
  assert.deepEqual([r.state.caps, /no backup/.test(r.warning)], [[], true]);
  assert.equal(fs.readdirSync(dir).filter((n) => n.includes('damaged')).length, 1);
});
test('a new sequence has no warning', async (t) => {
  const s = await startServer(t), r = await open(s.req, folder('new'));
  assert.deepEqual([r.state.caps, r.warning], [[], undefined]);
});
test('a renamed sequence keeps its captions, renamed while the server runs or while it is off', async (t) => {
  const up = path.join(tmp, 'rename'), [a, b, c] = ['Reel', 'Final', 'Final 2'].map((n) => path.join(up, n + '_abcd1234'));
  const s = await session(t, a, 'one');
  await open(s.req, b, 'Final'); await s.stop();
  assert.equal(saved(b), 'one');
  const s2 = await startServer(t), r = await open(s2.req, c, 'Final 2');
  assert.deepEqual([text(r.state), r.warning], ['one', undefined]);
});
test('a sequence renamed back opens the captions saved last, not those of the first time it had that name', async (t) => {
  const up = path.join(tmp, 'back'), [a, b] = ['Reel', 'Final'].map((n) => path.join(up, n + '_abcd1234'));
  const s = await session(t, a, 'one');
  await open(s.req, b, 'Final'); await put(s.req, 'two'); await s.stop();
  const s2 = await startServer(t);
  assert.equal(text((await open(s2.req, a)).state), 'two');
  await put(s2.req, 'three'); await s2.stop();
  const s3 = await startServer(t);
  assert.equal(text((await open(s3.req, b, 'Final')).state), 'three');
});
const openIn = (req, project, id = ID, sequence = 'Reel') => req('/session', 'POST', { dir: path.join(tmp, project, 'Caption Styler', sequence + '_' + id.slice(0, 8)),
  ctx: { sequenceId: id, sequence, width: 270, height: 480, fps: 25, duration: 60, projectPath: path.join(tmp, project, project + '.prproj') } });
const inFile = (project) => saved(path.join(tmp, project, 'Caption Styler', 'Reel_abcd1234'));
test('a copy of a project has its own captions, also when both are opened one after the other', async (t) => {
  const b = await startServer(t); await openIn(b.req, 'copy B'); await put(b.req, 'of B'); await b.stop();
  const { req } = await startServer(t), events = await fakePanel(t, req, {}), save = (project, words) => req(`/session/${ID}/state`, 'PUT', { from: 'studio', state: state(words), project: path.join(tmp, project, project + '.prproj') });
  await openIn(req, 'copy A'); await save('copy A', 'of A'); await save('copy A', 'of A, newer');
  assert.equal(text((await openIn(req, 'copy B')).state), 'of B');
  assert.equal(inFile('copy A'), 'of A, newer');
  await until(async () => events.some((e) => e.type === 'reopen' && e.seq === ID));   // the Studio still shows A
  const late = await save('copy A', 'of A, from the window still open');
  assert.deepEqual([late.ok, late.reopen], [false, true]);
  await save('copy B', 'of B, newer');
  assert.equal(text((await openIn(req, 'copy A')).state), 'of A, newer');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual([inFile('copy A'), inFile('copy B')], ['of A, newer', 'of B, newer']);
});
test('a project saved elsewhere takes its captions along', async (t) => {
  const { req } = await startServer(t); await openIn(req, 'before'); await put(req, 'one');
  assert.equal(text((await openIn(req, 'after')).state), 'one');
  await until(async () => inFile('after') === 'one');
});
test('a duplicated sequence starts with the captions its clips were made from', async (t) => {
  const { req } = await startServer(t), [first, dup, other] = ['aaaa0001-x', 'aaaa0002-x', 'aaaa0003-x'], dir = (n) => path.join(tmp, 'dup', 'Caption Styler', n);
  const write = (name, words, placedKeys) => { fs.mkdirSync(dir(name), { recursive: true }); fs.writeFileSync(path.join(dir(name), 'state.json'), JSON.stringify({ ...state(words), sequenceId: name, sequence: name, track: 3, placedKeys })); };
  write('Reel_aaaa0001', 'the original', ['k1', 'k2', 'k3']); write('Promo_bbbb0001', 'something else', ['k3', 'k9']);
  let asked = 0;
  const now = async (id) => (await req('/session/' + id)).state;
  await openIn(req, 'dup', dup, 'Reel Copy');                                       // Premiere's panel is not connected yet
  await fakePanel(t, req, { captionClips: ({ sequenceId }) => { asked++; return { ok: true, track: sequenceId === dup ? 1 : -1, keys: sequenceId === dup ? ['k1', 'k3'] : [] }; } });
  await openIn(req, 'dup', dup, 'Reel Copy');                                       // its next report
  await until(async () => (await now(dup)).caps.length);
  const s = await now(dup);
  assert.deepEqual([text(s), s.styleId, s.track, s.placedKeys, s.sequence], ['the original', 'clean', 1, ['k1', 'k3'], 'Reel Copy']);
  assert.equal(saved(dir('Reel_aaaa0001')), 'the original');
  await openIn(req, 'dup', other, 'New'); await until(async () => asked === 2);      // a new sequence, without captions on its timeline
  await openIn(req, 'dup', other, 'New'); await openIn(req, 'dup', dup, 'Reel Copy');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([(await now(other)).caps, asked], [[], 2]);                      // asked once each
});
test('a file another program holds is saved as soon as it is free', async (t) => {
  const dir = folder('held'), s = await session(t, dir, 'one'), block = path.join(dir, 'state.json.tmp');
  fs.mkdirSync(block);                                                              // stands in for a file that can't be written
  assert.equal((await put(s.req, 'two')).ok, true);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(saved(dir), 'one');
  fs.rmdirSync(block);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(saved(dir), 'two');
});
