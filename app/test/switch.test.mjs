// The server's switch in the panel: off is off until it is switched on, and Restart gives a fresh server that knows the sequence
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, keyed, until } from './lib.mjs';
import { data, tmp, freePort, build, openPanel, close, health, live } from './panel.mjs';
import { world, PACKAGES } from './world.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('the switch turns the server off for real, and on again; Restart gives a new one', { timeout: 120000 }, async (t) => {
  const w = await world(t, { packages: PACKAGES }), v = build('1.0.0'), home = path.join(tmp, 'Caption Fx'), app = path.join(home, 'versions', '1.0.0'), link = path.join(app, 'panel'), port = await freePort();
  fs.mkdirSync(app, { recursive: true }); assert.equal(spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', path.join(v.dir, v.latest.file), '-C', app]).status, 0);
  fs.writeFileSync(path.join(home, 'install.json'), JSON.stringify({ version: '1.0.0', panel: link, updates: `http://127.0.0.1:${port}/none` }));
  Object.assign(process.env, w.env, { CFX_PORT: String(port), CFX_DATA: data });
  t.after(async () => { close(); await fetch(keyed(port, '/shutdown', data), { method: 'POST' }).catch(() => {}); await sleep(500); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); });
  w.net.mode = 'slow';                                             // the speech models are still coming in, in the background
  const store = new Map(), open = () => openPanel(t, link, port, store, null, live), knows = () => fetch(keyed(port, '/session/demo-0001', data)).then((r) => r.ok), pid = async () => (await health(port))?.pid;
  let p = open(), e = p.els; await until(async () => e.boot?.hidden && e.models && !e.models.hidden && e.dot.className === 'dot on'); e.mdYes.onclick();
  await until(async () => !e.mdBar.hidden && !e.studioBtn.disabled && await knows()); assert.equal(e.srvText.textContent, 'Server on'); const first = await pid();

  // off: gone, and it stays so (the panel looks at Premiere every 2 seconds, and a lost link is made again after 2)
  e.server.onclick(); await until(async () => e.srvText.textContent === 'Server off'); assert.equal(await health(port), null);
  await sleep(5000); assert.equal(await health(port), null); assert.equal(e.dot.className, 'dot off');
  assert.ok(e.studioBtn.disabled && e.genBtn.disabled && e.srtBtn.disabled && e.restart.disabled && !e.server.disabled && e.mdBar.hidden && e.models.hidden && !e.main.hidden);

  // on: a new server, which knows the sequence and goes on with the models
  e.server.onclick(); await until(async () => e.srvText.textContent === 'Server on' && !e.studioBtn.disabled && await knows()); const second = await pid(); assert.notEqual(second, first);
  await until(async () => !e.mdBar.hidden && /%/.test(e.mdBarText.textContent));

  // Restart
  e.restart.onclick(); await until(async () => /was restarted/.test(e.toast.textContent) && !e.studioBtn.disabled && await knows()); const third = await pid(); assert.ok(third && third !== second); assert.equal(e.dot.className, 'dot on');
  await until(async () => !e.mdBar.hidden);

  // with the Studio open it asks first, and No changes nothing
  const studio = http.get(keyed(port, '/events?client=studio&seq=demo-0001', data), (r) => { r.on('error', () => {}); r.resume(); }); studio.on('error', () => {}); await until(async () => (await health(port)).busy);
  p.vm('var asked = []; confirm = function (x) { asked.push(x); return false; }'); e.server.onclick(); await until(async () => p.vm('asked.length') === 1); assert.match(p.vm('asked[0]'), /Turn the server off anyway/);
  await sleep(600); assert.equal(await pid(), third); assert.equal(e.dot.className, 'dot on');
  p.vm('confirm = function () { return true; }'); e.server.onclick(); await until(async () => e.srvText.textContent === 'Server off'); assert.equal(await health(port), null); studio.destroy();

  // the panel opened again starts it
  p = open(); e = p.els; await until(async () => e.boot?.hidden && e.dot.className === 'dot on' && !e.studioBtn.disabled); assert.ok(await pid());
});

test('the speech programs end with the server', async (t) => {
  const core = pathToFileURL(path.join(ROOT, 'server', 'core.js')).href, dir = fs.mkdtempSync(path.join(path.dirname(tmp), 'cfx-end-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const srv = spawn(process.execPath, ['--input-type=module', '-e', `import { withServer } from ${JSON.stringify(core)}; import { spawn } from 'node:child_process';
    const p = withServer(spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })); setTimeout(() => { console.log('pid ' + p.pid); process.exit(0); }, 500);`], { env: { ...process.env, CFX_DATA: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; srv.stdout.on('data', (d) => { out += d; }); await new Promise((r) => srv.on('close', r)); const pid = +/pid (\d+)/.exec(out)[1];
  await until(async () => { try { process.kill(pid, 0); return false; } catch { return true; } });
});
