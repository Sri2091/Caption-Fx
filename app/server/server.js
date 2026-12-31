// Caption Fx local server (127.0.0.1 only). The panel starts it.
// Every request needs the panel's key (access() in http-util.js).
//  - transcribes, loads caption files, renders alpha clips (as before)
//  - keeps each sequence's caption state (the panel and the Studio window both edit it; changes are pushed live)
//  - relays commands from the Studio window to the panel, the only part that can talk to Premiere
//  - makes and serves the timeline preview video + its waveform, serves the Studio page and src/ modules
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { lookNow } from '../src/look.js';
import { styleList } from '../src/styles/index.js';
import { VERSION, PORT, keepKey, SRC, STUDIO, IDLE_EXIT_MS, log, sleep } from './core.js';
import { jobs, startJob, view, clients, broadcast, panelClient, studioOpen, active, setActive, presence, pending, panelCmd } from './live.js';
import { openSession, takeOriginal, lookAtTimeline, setState, sessionView, need } from './sessions.js';
import { place, placeSrt } from './place.js';
import { makePreview, readSources, sourceWaveform } from './preview.js';
import { openStudio } from './studio-window.js';
import { generate, loadSrt } from './generate.js';
import { speechReady, NO_SPEECH } from '../src/runtime.js';
import { MIME, access, fromFile, letStudioIn, send, serveFile, readBody } from './http-util.js';
import { openRouterKey } from './speech/openrouter.js';
import { installedFonts, fontFileIndex } from './font-files.js';
import { modelsView, startModel, startAll, pauseAll, pauseModel, dropModel, goOn, downloading, gpuLooked, slowNote } from './models.js';

let lastHit = Date.now();
const server = http.createServer(async (req, res) => {
  lastHit = Date.now();
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    const who = access(req, url), from = req.headers.origin;
    if (!who) {
      keepKey();
      return send(res, 403, p.startsWith('/studio') ? 'Open the Studio from the Caption Fx panel in Premiere.' : 'Only the Caption Fx panel can use this server.', 'text/plain; charset=utf-8');
    }
    if (who === 'panel' && fromFile(from)) {                          // only the panel's page may read the answers from somewhere else
      res.setHeader('Access-Control-Allow-Origin', from); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT');
    }
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain');
    if (who === 'panel' && req.method === 'GET' && /^\/studio\/?$/.test(p)) return letStudioIn(res, url);
    if (p === '/fonts') return send(res, 200, installedFonts());
    if (p === '/fontfaces') {                                         // ?family= → [{ url, weight, italic }]
      const fam = (url.searchParams.get('family') || '').trim().toLowerCase(), faces = fontFileIndex().get(fam) || [];
      return send(res, 200, faces.map((f, i) => ({ url: `/fontfile?family=${encodeURIComponent(fam)}&i=${i}`, weight: f.weight, italic: f.italic })));
    }
    if (p === '/fontfile') {
      const f = (fontFileIndex().get((url.searchParams.get('family') || '').trim().toLowerCase()) || [])[+url.searchParams.get('i')];
      if (!f) return send(res, 404, { ok: false, error: 'No such font' });
      return serveFile(req, res, f.file, /\.otf$/i.test(f.file) ? 'font/otf' : 'font/ttf');
    }
    if (p === '/health') return send(res, 200, { ok: true, app: 'caption-fx', version: VERSION, styles: styleList(),
      busy: studioOpen() || [...jobs.values()].some((j) => j.state === 'running'),         // busy: not a moment to update
      ...(who === 'hello' ? {} : { speech: speechReady(), pid: process.pid, panel: !!panelClient() }) });

    if (p.startsWith('/src/') || p.startsWith('/studio/') || p === '/studio') {        // static: shared modules + Studio page
      const base = p.startsWith('/src/') ? SRC : STUDIO;
      let rel = decodeURIComponent(p.replace(/^\/(src|studio)\/?/, ''));
      if (!rel) rel = 'index.html';
      const f = path.resolve(base, rel);
      if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, { error: 'not found' });
      return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'text/plain');
    }

    if (p === '/events') {                                                           // SSE
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      const c = { res, kind: url.searchParams.get('client') || 'studio', seq: url.searchParams.get('seq') || '', at: Date.now() };
      clients.add(c);
      // hello carries the jobs still running, so a window that reconnects (or missed the end of a job) shows the truth
      const running = [...jobs.values()].filter((j) => j.state === 'running' && (!c.seq || j.seq === c.seq)).map(view);
      res.write(`data: ${JSON.stringify({ type: 'hello', panel: !!panelClient(), studio: studioOpen(), jobs: running, active, models: modelsView(), look: c.kind === 'studio' ? lookNow() : undefined })}\n\n`);
      presence();
      if (c.kind === 'panel') goOn();                                                // a download that was cut off
      log('client in:', c.kind, c.seq);
      req.on('close', () => {
        clients.delete(c); presence(); log('client out:', c.kind, c.seq);
        if (c.kind !== 'panel') return;
        // the panel that was running these commands is gone (Premiere closed or froze, panel reloaded). Give it a
        // short grace period to come back and post its result; after that, fail them instead of waiting up to 30 min.
        for (const [id, w] of pending) if (w.client === c) setTimeout(() => {
          if (!pending.has(id)) return;
          pending.delete(id); log('cmd', id, w.cmd, 'dropped: panel disconnected');
          w.reject(new Error(`Premiere's Caption Fx panel disconnected during "${w.cmd}". If Premiere froze or restarted, try again once it is back.`));
        }, 45000);
      });
      return;
    }
    if (p === '/models' && req.method === 'GET') { await gpuLooked; return send(res, 200, modelsView()); }
    if (p === '/models/all/start' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, await startAll(typeof b.path === 'string' ? b.path : '')); }
    if (p === '/models/all/pause' && req.method === 'POST') return send(res, 200, await pauseAll());
    let m = p.match(/^\/models\/(whisper|nvidia|english|indic)\/(start|pause|drop)$/);             // start with { path }: from a file on this PC
    if (m && req.method === 'POST') { const b = await readBody(req); return send(res, 200, m[2] === 'pause' ? await pauseModel(m[1]) : m[2] === 'drop' ? await dropModel(m[1]) : startModel(m[1], typeof b.path === 'string' ? b.path : '')); }
    if (p === '/studio-reload' && req.method === 'POST') { broadcast({ type: 'reload' }, (c) => c.kind === 'studio'); return send(res, 200, { ok: true }); }   // push code changes into open Studios
    m = p.match(/^\/cmd\/(c\d+)\/result$/);
    if (m && req.method === 'POST') {
      const body = await readBody(req), w = pending.get(m[1]);
      if (w) { pending.delete(m[1]); w.resolve(body); }
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/session') {
      const body = await readBody(req);
      if (!body.ctx || !/^[\w-]+$/.test(body.ctx.sequenceId) || !path.isAbsolute(String(body.dir))) return send(res, 400, { ok: false, error: 'Not a sequence of Premiere.' });
      const s = openSession(body.ctx, body.dir);
      setActive(s.id, s.ctx.sequence);
      takeOriginal(s);
      if (studioOpen(s.id)) lookAtTimeline(s);
      return send(res, 200, sessionView(s));
    }
    m = p.match(/^\/session\/([\w-]+)(\/[\w-]+)?$/);
    if (m) {
      const s = need(m[1]), sub = m[2] || '';
      const busy = () => [...jobs.values()].some((j) => j.seq === s.id && j.state === 'running') && { ok: false, error: 'Wait for the current job to finish.' };
      if (!sub && s.asking) await Promise.race([s.asking, sleep(4000)]);           // a duplicate: with its original's captions from the first look
      if (!sub && req.method === 'GET') return send(res, 200, { ...sessionView(s), look: lookNow(), speech: speechReady() ? '' : NO_SPEECH, ai: !!openRouterKey() });
      if (sub === '/state' && req.method === 'PUT') {
        const b = await readBody(req);
        if (b.project !== undefined && b.project !== s.ctx.projectPath) return send(res, 200, { ok: false, reopen: true, error: 'Another project is open in Premiere now.' });   // a copy with the same sequence ids
        setState(s, { ...b.state, track: s.state.track, placedKeys: s.state.placedKeys }, b.from || 'unknown');
        return send(res, 200, { ok: true, rev: s.rev });
      }
      if (sub === '/place' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, busy() || view(startJob('place', (j) => place(j, s, b.forceAll), { seq: s.id }))); }
      if (sub === '/srt' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, busy() || view(startJob('srt', (j) => placeSrt(j, s, b.only), { seq: s.id }))); }
      if (sub === '/preview' && req.method === 'POST') {
        const b = await readBody(req);
        const running = [...jobs.values()].find((j) => j.kind === 'preview' && j.seq === s.id && j.state === 'running');
        return send(res, 200, view(running || startJob('preview', (j) => makePreview(j, s, b.force), { seq: s.id, auto: !!b.auto })));
      }
      if (sub === '/seek' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, await panelCmd('seek', { t: b.t, sequenceId: s.id }, 5000).catch((e) => ({ ok: false, error: e.message }))); }
      if (sub === '/sources') return send(res, 200, await readSources(s).catch((e) => ({ ok: false, error: e.message })));
      if (sub === '/waveform' && url.searchParams.get('src')) {
        if (!s.sources) return send(res, 404, { error: 'no sources read yet' });
        return send(res, 200, await sourceWaveform(s));
      }
      if (sub === '/waveform') { const f = path.join(s.pdir, 'waveform.json'); return fs.existsSync(f) ? serveFile(req, res, f) : send(res, 404, { error: 'no waveform' }); }
      if (sub === '/studio' && req.method === 'POST') { const b = await readBody(req); lookAtTimeline(s); return send(res, 200, openStudio(s.id, /^(generate|check|captions)$/.test(b.tab) ? b.tab : '')); }
      if (sub === '/generate' && req.method === 'POST') {
        const b = await readBody(req);
        if (b.language != null && !/^[a-z]{0,4}$/.test(b.language)) return send(res, 200, { ok: false, error: 'Unknown language.' });      // it goes to a program
        if (!speechReady()) return send(res, 200, { ok: false, error: NO_SPEECH });
        if (!panelClient()) return send(res, 200, { ok: false, error: 'Open the Caption Fx panel in Premiere first.' });
        return send(res, 200, busy() || view(startJob('generate', async (j) => { const r = await generate(j, s, b); return { ...r, slow: slowNote(r.on) }; }, { seq: s.id })));
      }
    }
    m = p.match(/^\/media\/([\w-]+)\/src\/(\d+)$/);                 // only files Premiere listed for this timeline
    if (m) {
      const s = need(m[1]), f = s.sources && s.sources.files[+m[2]];
      if (!f || !fs.existsSync(f)) return send(res, 404, { error: 'not found' });
      return serveFile(req, res, f, 'video/mp4');
    }
    m = p.match(/^\/media\/([\w-]+)\/preview\.mp4$/);
    if (m) { const s = need(m[1]), f = path.join(s.pdir, 'preview.mp4'); return fs.existsSync(f) ? serveFile(req, res, f) : send(res, 404, { error: 'no preview yet' }); }

    if (req.method === 'POST' && p === '/load-srt') { const body = await readBody(req); return send(res, 200, { ok: true, ...loadSrt(body.path, body.maxWords) }); }
    m = p.match(/^\/jobs\/([\w-]+)(\/cancel)?$/);
    if (m) {
      const j = jobs.get(m[1]);
      if (!j) return send(res, 404, { error: 'Job not found (the server may have restarted).' });
      if (m[2] && j.state === 'running') {
        j.cancel = true;                                      // renders stop at the next caption
        // a preview export runs inside Premiere and cannot be stopped from here: release the Studio now;
        // if Premiere still finishes, makePreview keeps the file and the Studio gets it as a 'preview' event
        if (j.kind === 'preview') j.stop(new Error('Cancelled. Premiere may still finish this export in the background.'));
        log(j.id, 'cancel requested');
        await sleep(20);                                      // let the stop settle so the answer shows the new state
      }
      return send(res, 200, view(j));
    }
    if (req.method === 'POST' && p === '/shutdown') { send(res, 200, { ok: true }); setTimeout(() => process.exit(0), 50); return; }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, e.code === 404 ? 404 : 500, { ok: false, error: e.message });
  }
});

server.on('error', (e) => { log('server error:', e.message); process.exit(e.code === 'EADDRINUSE' ? 0 : 1); });
server.listen(PORT, '127.0.0.1', () => log(`Caption Fx server ${VERSION} on http://127.0.0.1:${PORT}`));
setInterval(() => { if (Date.now() - lastHit > IDLE_EXIT_MS && !clients.size && !downloading() && ![...jobs.values()].some((j) => j.state === 'running')) process.exit(0); }, 60000);
