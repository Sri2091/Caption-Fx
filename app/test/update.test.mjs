// Updates: the real panel page (panel/client/main.js) is opened as Premiere would open it, in an installed copy made from
// the app zips build.mjs makes, while a made-up release server says what is newest. Premiere itself is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { keyed, until } from './lib.mjs';
import { data, tmp, freePort, build, openPanel, health } from './panel.mjs';
import { newer, address, checkLatest, kindOf } from '../server/update.js';

test('versions, addresses and latest.json', () => {
  assert.ok(newer('1.0.1', '1.0.0') && newer('1.10.0', '1.9.9') && newer('2.0.0', '1.99.99'));
  assert.ok(!newer('1.0.0', '1.0.0') && !newer('1.0.0', '1.0.1') && !newer('0.9.0', '1.0.0'));
  assert.equal(kindOf('1.0.1', '1.0.0'), 'fix'); assert.equal(kindOf('1.1.0', '1.0.9'), 'release'); assert.equal(kindOf('2.0.1', '1.0.0'), 'release');
  assert.equal(address('caption-fx-app-1.0.1.zip', 'https://github.com/o/r/releases/latest/download/latest.json'), 'https://github.com/o/r/releases/latest/download/caption-fx-app-1.0.1.zip');
  assert.equal(address('http://127.0.0.1:9/latest.json'), 'http://127.0.0.1:9/latest.json');
  for (const bad of ['http://github.com/latest.json', 'http://localhost.evil.com/x', 'file:///C:/x.zip', 'ftp://x/y']) assert.throws(() => address(bad), /https/, bad);
  const ok = { version: '1.0.1', runtime: 1, file: 'a.zip', size: 10, sha256: 'a'.repeat(64) };
  assert.equal(checkLatest(ok), ok);
  for (const bad of [{ ...ok, version: '1.0' }, { ...ok, sha256: 'x' }, { ...ok, size: 0 }, { ...ok, runtime: '1' }, null]) assert.throws(() => checkLatest(bad));
});

test('the panel offers an update when it opens and with the Studio, and installs it when asked', { timeout: 180000 }, async (t) => {
  // ---------- an installed 1.0.0, and a release server ----------
  const home = path.join(tmp, 'Caption Fx'), ext = path.join(tmp, 'extensions'), link = path.join(ext, 'com.captionfx');
  const v100 = build('1.0.0'), v101 = build('1.0.1'), v110 = build('1.1.0');
  fs.mkdirSync(path.join(home, 'versions', '1.0.0'), { recursive: true }); fs.mkdirSync(ext);
  assert.equal(spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', path.join(v100.dir, v100.latest.file), '-C', path.join(home, 'versions', '1.0.0')]).status, 0);
  fs.mkdirSync(path.join(home, 'runtime')); fs.writeFileSync(path.join(home, 'runtime', 'runtime.json'), JSON.stringify({ version: v100.latest.runtime }));
  fs.symlinkSync(path.join(home, 'versions', '1.0.0', 'panel'), link, 'junction');
  let release = null;                                             // { latest, dir }: what the server offers (null: no release yet)
  const site = http.createServer((req, res) => {
    const f = release && (req.url === '/latest.json' ? null : path.join(release.dir, path.basename(req.url)));
    if (!release || (f && !fs.existsSync(f))) { res.writeHead(404); return res.end(); }
    res.writeHead(200); res.end(f ? fs.readFileSync(f) : JSON.stringify(release.latest));
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const port = await freePort();
  process.env.CFX_PORT = String(port);                            // the updater and the server the panel starts listen there
  fs.writeFileSync(path.join(home, 'install.json'), JSON.stringify({ version: '1.0.0', panel: link, updates: `http://127.0.0.1:${site.address().port}/latest.json` }));
  // the speech models are not what this is about: they are nowhere to be found, and nothing real is downloaded
  const none = [`http://127.0.0.1:${site.address().port}/none`, 10, 'a'.repeat(64)], models = (n) => ({ base: none[0] + '/', models: [[n + '/x', 10, none[2]]] });
  for (const [f, x] of Object.entries({ 'models.json': { whisper: { url: none[0], size: 10, sha256: none[2], to: 'models/ggml-large-v3.bin' }, nvidia: { url: none[0], size: 10, sha256: none[2], to: 'tools/x' } },
    'models-english.json': models('wav2vec2-large-960h-lv60-self'), 'models-indic.json': { ...models('indicwav2vec-hindi'), to: 'python', unpacked: { nvidia: 1, cpu: 1 }, python: none, packages: [], nvidia: [], cpu: [] } })) fs.writeFileSync(path.join(tmp, f), JSON.stringify(x));
  Object.assign(process.env, { CFX_MODELS_LIST: path.join(tmp, 'models.json'), CFX_CACHE: path.join(tmp, 'cache'), CUTFX_DIR: path.join(tmp, 'Cut-Fx'), CFX_GPU: '' });
  const store = new Map([['cfxModels', '1']]);
  t.after(async () => { await fetch(keyed(port, '/shutdown', data), { method: 'POST' }).catch(() => {}); site.close(); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); });
  const opened = async (p) => { await until(async () => p.els.dot.className === 'dot on'); return p; };
  const boxed = async (p, title) => { await until(async () => !p.els.upVeil.hidden && p.els.upTitle.textContent === title); return p; };
  const linked = (v) => assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(home, 'versions', v, 'panel')));
  const again = 'AGAIN_MS = 5 * 60000';

  // no release yet: it opens as it is, and its server gets the panel's key
  let p = await opened(openPanel(t, link, port, store));
  assert.equal(p.els.version.textContent, 'v1.0.0');
  assert.equal((await health(port)).version, '1.0.0');
  assert.match(p.sources[0], /\/events\?client=panel&key=[0-9a-f]{32}$/);

  assert.ok(p.els.boot.hidden && p.els.upVeil.hidden && p.els.upBar.hidden);

  // a small fix: the panel opens, with a bar. Later leaves the bar
  release = v101;
  p = await opened(openPanel(t, link, port, store));
  assert.ok(!p.els.upBar.hidden && p.els.upVeil.hidden);
  assert.equal(p.els.upBarText.textContent, 'Caption Fx 1.0.1 is ready');
  p.els.upBar.onclick(); await boxed(p, 'Small fix');
  assert.equal(p.els.upNo.textContent, 'Later'); assert.ok(!p.els.upNo.hidden && p.els.main.inert);
  p.els.upNo.onclick();
  assert.ok(p.els.upVeil.hidden && !p.els.upBar.hidden && !p.els.main.inert);

  // the Studio is open: the bar only says so, and a release doesn't get in the way either
  release = v110;
  const studio = http.get(keyed(port, '/events?client=studio&seq=x', data));
  studio.on('error', () => {});
  await until(async () => (await health(port)).busy);
  p = await opened(openPanel(t, link, port, store));
  assert.ok(p.els.upVeil.hidden && !p.els.upBar.hidden);
  p.els.upBar.onclick();
  await until(async () => /Close the Studio/.test(p.els.toast.textContent));
  assert.ok(p.els.upVeil.hidden);
  studio.destroy();
  await until(async () => !(await health(port)).busy);

  // a release that needs programs this PC doesn't have: the new setup, and the old version still opens
  release = { ...v110, latest: { ...v110.latest, runtime: v110.latest.runtime + 1 } };
  p = await boxed(openPanel(t, link, port, store), 'New release');
  assert.equal(p.els.upYes.textContent, 'Get the setup'); assert.match(p.els.upText.textContent, /new setup/);
  assert.equal(p.els.upNo.textContent, 'Open 1.0.0'); p.els.upNo.onclick();
  await opened(p);

  // found when the Studio is opened, in a panel that has been open for a while: the Studio waits behind the box.
  // The download is damaged: nothing changes, and the old version goes on with its server linked again
  release = null;
  p = openPanel(t, link, port, store, again); await opened(p);
  await until(async () => !p.els.studioBtn.disabled);
  release = { dir: v110.dir, latest: { ...v110.latest, sha256: 'b'.repeat(64) } };
  p.els.studioBtn.onclick();
  assert.equal(p.els.studioLabel.textContent, 'Checking for updates');
  await boxed(p, 'New release');
  assert.ok(p.els.upNo.hidden, 'a release has no Later');
  assert.ok(!p.els.toast);
  const links = p.sources.length;
  p.els.upYes.onclick(); await boxed(p, 'Update did not finish');
  assert.match(p.els.upText.textContent, /damaged\. Nothing was changed on this PC\.$/);
  linked('1.0.0'); assert.deepEqual(fs.readdirSync(path.join(home, 'versions')), ['1.0.0']);
  p.els.upNo.onclick();
  await until(async () => p.sources.length > links && /Opening the Studio/.test(p.els.toast.textContent));
  assert.equal(p.els.studioLabel.textContent, 'Open Studio'); assert.ok(!p.els.upBar.hidden);
  for (let i = 0; i < 100 && (await health(port)).busy; i++) await new Promise((r) => setTimeout(r, 100));

  // and now it updates: the old server stops, the link moves, the page loads again from the new version
  release = v110;
  p = await boxed(openPanel(t, link, port, store), 'New release');
  assert.equal(p.els.upNum.textContent, '1.1.0'); assert.equal(p.els.upHave.textContent, 'You have 1.0.0'); assert.ok(p.els.upNo.hidden);
  p.els.upYes.onclick(); await until(async () => p.reloaded.done);
  linked('1.1.0');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'install.json'), 'utf8')).version, '1.1.0');
  assert.equal(await health(port), null);
  p = await opened(openPanel(t, link, port, store));               // the page, loaded again
  assert.ok(!p.reloaded.done);
  assert.equal(p.els.version.textContent, 'v1.1.0');
  assert.equal((await health(port)).version, '1.1.0');
  await until(async () => /Updated to 1\.1\.0/.test(p.els.toast.textContent));
  await until(async () => !fs.existsSync(path.join(home, 'versions', '1.0.0')));     // the version from before goes once it is not in use
  assert.deepEqual(fs.readdirSync(path.join(home, 'versions')), ['1.1.0']);
});
