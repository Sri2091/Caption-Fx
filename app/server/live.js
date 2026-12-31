// Jobs, the live event stream to the panel and Studio windows, and commands relayed to the panel (it runs them in Premiere).
import { log } from './core.js';

// ---------- jobs ----------
export const jobs = new Map();
let seq = 0;
export function startJob(kind, run, meta = {}) {
  const job = { id: `${kind}-${++seq}-${Date.now().toString(36)}`, kind, state: 'running', pct: 0, msg: 'Starting', cancel: false, ...meta };
  jobs.set(job.id, job);
  log(job.id, 'started', meta.seq || '');
  // job.stop(err) ends the job at once (Cancel, or the panel went away); late results of run() are then ignored
  const stopped = new Promise((_, rej) => { job.stop = (e) => { if (job.state === 'running') rej(e); }; });
  Promise.race([run(job), stopped]).then((result) => { job.state = 'done'; job.pct = 100; job.result = result; log(job.id, 'done'); })
    .catch((e) => { job.state = 'failed'; job.error = e.message; log(job.id, 'failed:', e.message); })
    .finally(() => broadcast({ type: 'job', job: view(job) }));
  for (const [id, j] of jobs) if (j.state !== 'running' && jobs.size > 60) jobs.delete(id);
  return job;
}
export const view = (j) => ({ id: j.id, kind: j.kind, seq: j.seq, auto: j.auto, state: j.state, pct: Math.round(j.pct), msg: j.msg, steps: j.steps, error: j.error, result: j.state === 'done' ? j.result : undefined });

// ---------- live events (SSE) ----------
export const clients = new Set();               // { res, kind: 'panel'|'studio', seq, at }
export function broadcast(ev, filter = () => true) {
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) if (filter(c)) c.res.write(data);
}
export const panelClient = () => [...clients].filter((c) => c.kind === 'panel').sort((a, b) => b.at - a.at)[0];
export const studioOpen = (s) => [...clients].some((c) => c.kind === 'studio' && (!s || c.seq === s));
// The sequence that is open in Premiere. The Studio stays with the one it was opened for, and says so when this is another.
export let active = null;                        // { seq, name }
export function setActive(seq, name) {
  if (active && active.seq === seq && active.name === name) return;
  active = { seq, name };
  broadcast({ type: 'active', active }, (c) => c.kind === 'studio');
}
setInterval(() => broadcast({ type: 'ping' }), 15000);
export function presence() { broadcast({ type: 'presence', panel: !!panelClient(), studio: studioOpen() }); }

// ---------- commands relayed to the panel (it runs them in Premiere) ----------
export const pending = new Map();                // id → { resolve, reject, client, cmd }
let cmdSeq = 0;
export function panelCmd(cmd, args = {}, timeoutMs = 60000) {
  const p = panelClient();
  if (!p) return Promise.reject(new Error('Premiere is not connected. Open the Caption Fx panel in Premiere.'));
  const id = `c${++cmdSeq}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); log('cmd', id, cmd, 'timed out'); reject(new Error(`Premiere did not answer (${cmd}).`)); }, timeoutMs);
    pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); }, client: p, cmd });
    p.res.write(`data: ${JSON.stringify({ type: 'cmd', id, cmd, args })}\n\n`);
  });
}
