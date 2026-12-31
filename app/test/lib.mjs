// Shared by the tests: a server of their own on a free port, and a made-up panel in place of Premiere's.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-data-'));        // the test servers' own data folder, not this user's
process.on('exit', () => { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {} });
export async function until(f) {
  for (let i = 0; i < 300; i++) { const v = await f().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('timed out');
}

// an address on a test server, with its key as the panel sends it
export function keyed(port, p, dir) {
  let k = ''; try { k = fs.readFileSync(path.join(dir, 'panel.key'), 'utf8').trim(); } catch { /* not started yet */ }
  return `http://127.0.0.1:${port}${p}${p.includes('?') ? '&' : '?'}key=${k}`;
}
export async function startServer(t, env = {}) {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server/server.js')], { env: { ...process.env, CFX_PORT: String(port), CFX_DATA: DATA, ...env }, stdio: 'ignore' });
  t.after(() => srv.kill());
  const dir = env.CFX_DATA || DATA, req = (p, method = 'GET', body) => fetch(keyed(port, p, dir), { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
  req.port = port; req.data = dir;
  const stopped = new Promise((r) => srv.on('exit', r));
  await until(() => req('/health'));
  return { req, stop: () => req('/shutdown', 'POST', {}).then(() => stopped) };
}

// answers: { command: async (args) => result }. Returns the events the server sent, as they come in.
export async function fakePanel(t, req, answers) {
  const events = [];
  const stream = http.get(keyed(req.port, '/events?client=panel', req.data), (res) => {
    let buf = '';
    res.on('data', async (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const ev = JSON.parse(buf.slice(6, i)); buf = buf.slice(i + 2); events.push(ev);
        if (answers[ev.cmd]) await req(`/cmd/${ev.id}/result`, 'POST', await answers[ev.cmd](ev.args));
      }
    });
    res.on('error', () => {});
  });
  stream.on('error', () => {});
  t.after(() => stream.destroy());
  await until(async () => events.some((e) => e.type === 'hello'));
  return events;
}
