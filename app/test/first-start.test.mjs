// The first start: the real panel in an installed copy looks which speech models are missing, gets them, and goes Home
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { keyed, until } from './lib.mjs';
import { data, tmp, freePort, build, openPanel, close, health, live } from './panel.mjs';
import { world, cutFx, englishFiles, PACKAGES, MODEL } from './world.mjs';

test('the first start: a page for the models, in the background, paused, gone on with, and Home when all are there', { timeout: 120000 }, async (t) => {
  const w = await world(t, { packages: PACKAGES }), v = build('1.0.0'), home = path.join(tmp, 'Caption Fx'), app = path.join(home, 'versions', '1.0.0'), link = path.join(app, 'panel'), port = await freePort();
  cutFx(w, englishFiles('cache/cut-fx'));
  fs.mkdirSync(app, { recursive: true }); assert.equal(spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', path.join(v.dir, v.latest.file), '-C', app]).status, 0);
  fs.writeFileSync(path.join(home, 'install.json'), JSON.stringify({ version: '1.0.0', panel: link, updates: `http://127.0.0.1:${port}/none` }));
  Object.assign(process.env, w.env, { CFX_PORT: String(port), CFX_DATA: path.join(home, 'data') });
  t.after(async () => { close(); await fetch(keyed(port, '/shutdown', data), { method: 'POST' }).catch(() => {}); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); });
  const store = new Map(), open = () => openPanel(t, link, port, store, null, live), page = (p) => until(async () => p.els.boot?.hidden && p.els.models && !p.els.models.hidden && /Downloading/.test(p.els.mdTitle.textContent));
  const models = () => fetch(keyed(port, '/models', data)).then((r) => r.json());

  // the circle, and then the page with the download going: Home is not seen before
  w.net.mode = 'slow'; let p = open(), e = p.els;
  await until(async () => e.bootText?.textContent === 'Starting Caption Fx'); assert.ok(!e.boot.hidden);
  await page(p); assert.ok(e.main.hidden && e.mdBar.hidden);
  assert.match(e.mdRows.textContent, /Whisper large-v3.*IndicConformer \+ IndicWav2Vec.*wav2vec2 English.*on this PC already/); assert.match(e.mdNote.textContent, /on this PC already are used.*once Whisper is here/);
  assert.ok(!e.mdFile.hidden); assert.equal(e.mdNo.textContent, 'Pause');

  // in the background: Home with a bar, which goes back to the page
  e.mdYes.onclick(); assert.ok(e.models.hidden && !e.main.hidden && !e.mdBar.hidden); assert.match(e.mdBarText.textContent, /^Speech models · \d+%$/); assert.ok(e.genBtn.disabled);
  e.mdBar.onclick(); assert.ok(!e.models.hidden && e.mdBar.hidden);

  // paused: it stays so in this panel, and goes on by itself in the next one
  await until(async () => (await models()).whisper.got > 0);      // paused before anything came in, there is nothing to go on with
  e.mdNo.onclick(); await until(async () => /^Paused/.test(e.mdNote.textContent)); assert.deepEqual([e.mdNo.textContent, e.mdYes.textContent, e.mdUnit.textContent], ['Home', 'Go on', ' GB left']);
  await new Promise((r) => setTimeout(r, 400)); assert.equal((await models()).whisper.state, 'paused');
  p = open(); e = p.els; await page(p);

  // a problem is said, and Try again gets over it; the rest comes in, the server starts afresh, and it is Home
  w.net.mode = 'gone'; await until(async () => e.mdYes.textContent === 'Try again'); assert.match(e.mdNote.textContent, /^Whisper large-v3: The file is not there/); assert.equal(e.mdNote.className, 'mdNote bad');
  const before = (await health(port)).pid; w.net.mode = ''; e.mdYes.onclick();
  await until(async () => e.bootText.textContent === 'Restarting Caption Fx');
  await until(async () => e.boot.hidden && /Speech models ready/.test(e.toast?.textContent));
  assert.ok(!e.main.hidden && e.models.hidden && e.mdBar.hidden); assert.notEqual((await health(port)).pid, before); assert.ok(!e.main.inert);
  await until(async () => !e.genBtn.disabled); assert.ok(fs.readFileSync(w.model).equals(MODEL)); assert.ok(!w.net.asked.some((a) => a.includes('wav2vec2-large')), "Cut-Fx's own was used");

  // the next start: straight Home. When one is gone it comes back in the background, as Generate works without it
  p = open(); e = p.els; await until(async () => e.boot?.hidden && e.dot.className === 'dot on' && !e.genBtn.disabled); assert.ok(e.models.hidden && e.mdBar.hidden && !e.main.hidden);
  await fetch(keyed(port, '/shutdown', data), { method: 'POST' }); await until(async () => !(await health(port)));
  fs.rmSync(w.at('models', 'indic-conformer-600m-multilingual'), { recursive: true }); w.net.mode = 'slow';
  p = open(); e = p.els; await until(async () => e.mdBar && !e.mdBar.hidden && /%/.test(e.mdBarText.textContent)); assert.ok(e.models.hidden && !e.main.hidden);
  w.net.mode = ''; await until(async () => /Speech models ready/.test(e.toast?.textContent)); assert.ok(e.mdBar.hidden);
});
