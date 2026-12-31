// Only the panel and the Studio use the local server: every request needs the panel's key (server/http-util.js). A web page
// open in the browser, another program and another Windows user can reach 127.0.0.1 too, but are turned away.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, startServer, until } from './lib.mjs';
import { close, freePort, openPanel } from './panel.mjs';

const get = (port, p, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
    let body = ''; const done = () => resolve({ status: res.statusCode, headers: res.headers, body });
    if (res.headers['content-type'] === 'text/event-stream') { done(); return r.destroy(); }
    res.on('data', (d) => { body += d; }); res.on('end', done);
  });
  r.on('error', reject); r.end(method === 'POST' ? '{}' : undefined);
});
const ask = async (...a) => (await get(...a)).status;
const own = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-guard-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); return dir; };
const EVERY = [['/fonts'], ['/models'], ['/src/captions.js'], ['/studio/'], ['/events?client=panel'], ['/session/a-1'], ['/session/a-1/sources'], ['/media/a-1/preview.mp4'], ['/jobs/x/cancel'],
  ['/shutdown', 'POST'], ['/session', 'POST'], ['/load-srt', 'POST'], ['/models/all/start', 'POST'], ['/cmd/c1/result', 'POST'], ['/studio-reload', 'POST']];

test('nobody gets in without the key: no web page, no other program, whatever they ask for', async (t) => {
  const { req } = await startServer(t), port = req.port, key = fs.readFileSync(path.join(req.data, 'panel.key'), 'utf8').trim();
  assert.match(key, /^[0-9a-f]{32}$/);
  const own = `http://127.0.0.1:${port}`, who = { program: {}, 'a picture or a script on a web page': { 'Sec-Fetch-Site': 'cross-site' }, 'a web page': { Origin: 'https://example.com' }, 'another program\'s page': { Origin: 'http://127.0.0.1:1' },
    'a page that is a file': { Origin: 'null' }, 'one that says it is the Studio': { Origin: own }, 'a wrong cookie': { Origin: own, Cookie: `cfx_${port}=${'f'.repeat(32)}` } };
  for (const [name, headers] of Object.entries(who)) for (const [p, method] of EVERY) {
    assert.equal(await ask(port, p, headers, method), 403, `${name}: ${p}`);
    assert.equal(await ask(port, p + (p.includes('?') ? '&' : '?') + 'key=' + key.slice(0, 31), headers, method), 403, `${name}: ${p}, nearly the key`);
  }
  // the key does not help a page from elsewhere, or a name on the internet that leads here (DNS rebinding)
  for (const h of [{ Origin: 'https://example.com' }, { Origin: 'http://localhost:3000' }, { Host: 'example.com' }, { Host: `example.com:${port}` }]) assert.equal(await ask(port, '/fonts?key=' + key, h), 403, JSON.stringify(h));
  assert.ok((await req('/health')).ok, 'still running');
});

test('the panel is let in with the key, and only its page may read the answers', async (t) => {
  const { req } = await startServer(t), port = req.port, k = '?key=' + fs.readFileSync(path.join(req.data, 'panel.key'), 'utf8').trim();
  for (const from of ['null', 'file://']) {
    const r = await get(port, '/fonts' + k, { Origin: from }); assert.equal(r.status, 200); assert.equal(r.headers['access-control-allow-origin'], from);
    const o = await get(port, '/load-srt' + k, { Origin: from, 'Access-Control-Request-Method': 'POST' }, 'OPTIONS'); assert.equal(o.status, 204); assert.equal(o.headers['access-control-allow-headers'], 'Content-Type');
  }
  for (const r of [await get(port, '/fonts' + k), await get(port, '/fonts', { Origin: 'null' }), await get(port, '/health'), await get(port, '/events?client=studio&' + k.slice(1))]) assert.equal(r.headers['access-control-allow-origin'], undefined);
});

test('without the key a program only learns that Caption Fx is there: the setup and updaters from before ask that', async (t) => {
  const { req } = await startServer(t), port = req.port, h = await get(port, '/health');
  assert.equal(h.status, 200); assert.deepEqual(Object.keys(JSON.parse(h.body)).sort(), ['app', 'busy', 'ok', 'styles', 'version']);
  assert.ok((await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json())).styles.length, 'as update.js asks');
  for (const x of [{ Origin: 'null' }, { Origin: 'https://example.com' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) assert.equal(await ask(port, '/health', x), 403);
  assert.equal(await ask(port, '/health', {}, 'POST'), 403);
  assert.ok((await req('/health')).pid, 'the panel gets all of it');
});

test('the Studio: the key goes out of its address and into a cookie that only its own page can use', async (t) => {
  const { req } = await startServer(t), port = req.port, key = fs.readFileSync(path.join(req.data, 'panel.key'), 'utf8').trim();
  const r = await get(port, `/studio/?seq=a-1&tab=check&key=${key}`);
  assert.equal(r.status, 302); assert.equal(r.headers.location, '/studio/?seq=a-1&tab=check');
  const set = r.headers['set-cookie'][0]; assert.match(set, /; HttpOnly/); assert.match(set, /; SameSite=Strict/);
  const Cookie = 'other=1; ' + set.split(';')[0], own = `http://127.0.0.1:${port}`;
  assert.match((await get(port, r.headers.location, { Cookie, 'Sec-Fetch-Site': 'none' })).body, /<html/i);
  for (const p of ['/studio/studio.js', '/src/captions.js', '/fonts', '/events?client=studio&seq=a-1']) assert.equal(await ask(port, p, { Cookie, 'Sec-Fetch-Site': 'same-origin' }), 200, p);
  assert.equal(await ask(port, '/studio-reload', { Cookie, Origin: own, 'Sec-Fetch-Site': 'same-origin' }, 'POST'), 200);
  for (const h of [{ 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'http://127.0.0.1:1' }, { Origin: 'null' }, { Host: 'example.com' }]) assert.equal(await ask(port, '/fonts', { Cookie, ...h }), 403, JSON.stringify(h));
  const no = await get(port, '/studio/?seq=a-1'); assert.equal(no.status, 403); assert.match(no.body, /from the Caption Fx panel/);
});

test('a request sets no folder to write to, no path and no program', async (t) => {
  const { req } = await startServer(t), port = req.port, k = '?key=' + fs.readFileSync(path.join(req.data, 'panel.key'), 'utf8').trim();
  for (const p of ['/render', '/transcribe']) assert.equal(await ask(port, p + k, {}, 'POST'), 404, p);
  for (const p of ['/src/..%2fpackage.json', '/src/..%2fsrc-x/a.js', '/studio/..%2f..%2fREADME.md', '/src/..%5cpackage.json']) assert.equal(await ask(port, p + k), 404, p);
  for (const id of ['..\\x', '../x', 'a/b', '', undefined]) assert.equal((await req('/session', 'POST', { ctx: { sequenceId: id }, dir: os.tmpdir() })).ok, false, String(id));
  assert.equal((await req('/session', 'POST', { ctx: { sequenceId: 'a-1' }, dir: 'somewhere' })).ok, false);
});

test('the key: the same after a restart, and put back when its file was deleted', async (t) => {
  const dir = own(t), file = path.join(dir, 'panel.key'), one = await startServer(t, { CFX_DATA: dir }), key = fs.readFileSync(file, 'utf8');
  await one.stop(); const { req } = await startServer(t, { CFX_DATA: dir });
  assert.equal(fs.readFileSync(file, 'utf8'), key);
  fs.rmSync(file); assert.equal(await ask(req.port, '/fonts'), 403);
  assert.equal(fs.readFileSync(file, 'utf8'), key); assert.ok(Array.isArray(await req('/fonts')));
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('panel.key')), ['panel.key']);
});

test('servers that start at the same moment in a new data folder have one key', async (t) => {
  const dir = own(t), core = pathToFileURL(path.join(ROOT, 'server', 'core.js')).href, go = Date.now() + 1500;
  const keys = await Promise.all(Array.from({ length: 6 }, () => new Promise((r) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', `while (Date.now() < ${go}); const { KEY } = await import(${JSON.stringify(core)}); console.log(KEY); process.exit(0);`], { env: { ...process.env, CFX_DATA: dir } });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => r(out.trim()));
  })));
  assert.deepEqual([...new Set(keys)], [fs.readFileSync(path.join(dir, 'panel.key'), 'utf8').trim()]); assert.match(keys[0], /^[0-9a-f]{32}$/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('panel.key')), ['panel.key']);
});

test('a badly pasted OpenRouter key is refused, and never shown', async (t) => {
  const was = process.env.OPENROUTER_API_KEY; t.after(() => { if (was === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = was; });
  const { chat } = await import('../server/speech/openrouter.js');
  for (const bad of ['sk-or-v1-se\ncret', 'sk-or-v1-se cret', 'sk-or-“secret”']) {
    process.env.OPENROUTER_API_KEY = bad;
    await assert.rejects(chat([], null, new AbortController().signal, 1), (e) => /special character/.test(e.message) && !/sk-or|cret/.test(e.message));
  }
});

test('the panel says so when its port belongs to another Windows user or program', { timeout: 60000 }, async (t) => {
  const dir = own(t), port = await freePort(), was = { ...process.env };
  const other = http.createServer((q, r) => { r.writeHead(403); r.end('Only the Caption Fx panel can use this server.'); }).listen(port, '127.0.0.1');
  Object.assign(process.env, { CFX_PORT: String(port), CFX_DATA: dir, LOCALAPPDATA: dir });
  t.after(() => { close(); other.close(); for (const k of ['CFX_PORT', 'CFX_DATA', 'LOCALAPPDATA']) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; });
  const p = openPanel(t, path.join(ROOT, 'panel'), port, new Map());
  await until(async () => new RegExp(`port ${port}: maybe Caption Fx under another Windows user`).test(p.els.toast?.textContent));
  assert.ok(p.els.genBtn.disabled && p.els.studioBtn.disabled);            // it goes on trying; nothing can be clicked meanwhile
});
