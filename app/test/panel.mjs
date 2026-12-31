// The panel for the tests: the real page script (panel/client/main.js) as an installed copy has it, opened as Premiere would
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ROOT, keyed } from './lib.mjs';

export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-panel-'));
export const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
export function build(version) {                                         // the app zip and latest.json of a version, as a release has them
  const out = path.join(tmp, 'release-' + version);
  const r = spawnSync(process.execPath, [path.join(ROOT, '..', 'installer', 'build.mjs'), '--app-only', '--as', version, '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { dir: out, latest: JSON.parse(fs.readFileSync(path.join(out, 'latest.json'), 'utf8')) };
}

// the browser's link to the server, as far as the panel uses it
export const live = (sources, links) => class {
  constructor(u) {
    sources.push(u); links.push(this); let buf = '';
    this.g = http.get(u, (res) => { this.onopen?.(); res.on('error', () => {}); res.on('close', () => this.lost()); res.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const m = buf.slice(6, i); buf = buf.slice(i + 2); if (!this.shut) this.onmessage?.({ data: m }); } }); });
    this.g.on('error', () => this.lost());
  }
  lost() { if (!this.shut) { this.shut = true; this.onerror?.(); } }
  close() { this.shut = true; this.g.destroy(); }
};

// live(sources): a real link to the server instead of one that stays silent.
// The panel page in a made-up Premiere: its Node side is real (it starts the updater and the server), its page is stubs.
export let close = () => {};                                             // the panel that is open: one at a time
export function openPanel(t, link, port, store, again, live) {
  close();
  const els = {}, make = (id) => ({ id, hidden: false, disabled: false, kids: [], appendChild(k) { this.kids.push(k); }, title: '', className: '', style: {}, words: '',
    get textContent() { return this.words + this.kids.map((k) => k.textContent).join(' '); }, set textContent(x) { this.words = String(x); this.kids = []; }, setAttribute() {} });
  const el = (id) => els[id] || (els[id] = make(id));
  const links = []; let shut = false;
  const timers = [], reloaded = { done: false }, sources = [];
  let src = fs.readFileSync(path.join(link, 'client', 'main.js'), 'utf8').replace("'http://127.0.0.1:8796'", `'http://127.0.0.1:${port}'`);
  src = src.replace('LOOK_MS = 3000', 'LOOK_MS = 20000');          // a PC busy with tests starts Node slowly
  if (again) src = src.replace(again, 'AGAIN_MS = 0');
  const window = "await api('/session/' + S.ctx.sequenceId + '/studio', { tab: typeof tab === 'string' ? tab : '' })";
  assert.ok(src.includes(window)); src = src.replace(window, '{ ok: true }');       // no real Studio window on this screen
  // a page's import() can't be run here: the module is fetched the way the panel's page asks for it (a local file: Origin null)
  src = src.replace("await import(at('/src/captions.js'))", "await __import(at('/src/captions.js'))");
  const box = {
    require: createRequire(path.join(link, 'client', 'main.js')), console, JSON, Promise, Object, Array, String, Number, Math, Date, Error, encodeURIComponent, decodeURI,
    document: { getElementById: el, createElement: () => make('') }, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: { pathname: '/' + path.join(link, 'client', 'index.html').split(path.sep).join('/'), reload: () => { reloaded.done = true; } },
    fetch, AbortController, confirm: () => true,
    setTimeout: (f, ms) => { if (shut) return 0; const h = setTimeout(f, ms); timers.push(h); return h; }, clearTimeout, clearInterval, setInterval: (f, ms) => { const h = setInterval(f, ms); timers.push(h); return h; },
    EventSource: live ? live(sources, links) : class { constructor(u) { sources.push(u); } close() {} },
    __import: async (u) => { const r = await fetch(u, { headers: { Origin: 'null' } }); assert.equal(r.status, 200); return {}; },
    __adobe_cep__: { getSystemPath: () => pathToFileURL(link).href, evalScript: (s, cb) => cb(/cfx_context/.test(s) ? JSON.stringify({ ok: true, sequence: 'Reel', sequenceId: 'demo-0001', projectPath: path.join(tmp, 'reel.prproj'), width: 1080, height: 1920, fps: 25, duration: 10 }) : '"ok"') },
    cep: { util: { openURLInDefaultBrowser() {} }, fs: {} },
  };
  box.window = box;
  close = () => { shut = true; for (const l of links.splice(0)) l.close(); timers.splice(0).forEach(clearTimeout); }; t.after(() => close());
  const ctx = vm.createContext(box);
  vm.runInContext(src, ctx, { filename: 'main.js' });
  return { els, reloaded, sources, vm: (code) => vm.runInContext(code, ctx) };
}
export const data = path.join(tmp, 'Caption Fx', 'data');                // of the installed copy the panel tests make
export const health = (port) => fetch(keyed(port, '/health', data)).then((r) => r.json()).catch(() => null);
