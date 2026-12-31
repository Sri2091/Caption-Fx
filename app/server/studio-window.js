// The Studio window: Edge in app mode with its own profile, kept above Premiere.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA, KEY, PORT, ROOT, log } from './core.js';
import { broadcast, clients, studioOpen } from './live.js';

function edgePath() {
  for (const p of ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe']) if (fs.existsSync(p)) return p;
  return null;
}
const STUDIO_PROFILE = path.join(DATA, 'studio-profile');
// The Studio stays above every other window, also when Premiere comes to the front to encode the preview. A web page can't
// ask for that, so a short PowerShell script does it from outside, once the window is there (waits at most `seconds`).
// A Studio in another browser is left as it is.
function keepOnTop(seconds) {
  if (process.platform !== 'win32') return;
  const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'server', 'ontop.ps1'), '-ProfileDir', STUDIO_PROFILE, '-Seconds', String(seconds)],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('error', (e) => log('studio on top: PowerShell did not start:', e.message));
  p.on('close', () => log('studio on top:', out.trim().split(/\r?\n/)[0] || 'no answer'));
}
// A Studio window edits the sequence it was opened for. Opened from another one, the same window saves and goes over to that.
export function openStudio(seqId, tab = '') {
  const last = [...clients].filter((c) => c.kind === 'studio').sort((a, b) => b.at - a.at)[0];
  if (!last) return launch(seqId, tab);
  if (studioOpen(seqId)) broadcast({ type: 'focus', seq: seqId, tab }, (c) => c.kind === 'studio' && c.seq === seqId);
  else {
    broadcast({ type: 'switch', seq: seqId, tab }, (c) => c === last);
    setTimeout(() => { if (!studioOpen(seqId)) { log('the open Studio did not go over to', seqId, '· opening another window'); launch(seqId, tab); } }, 6000);   // it could not save, or is stuck
  }
  keepOnTop(3);
  return { ok: true, reused: true };
}
function launch(seqId, tab) {
  const url = `http://127.0.0.1:${PORT}/studio/?seq=${encodeURIComponent(seqId)}${tab ? '&tab=' + encodeURIComponent(tab) : ''}&key=${KEY}`;      // the server takes the key out again (letStudioIn)
  const edge = edgePath();
  if (edge) {
    spawn(edge, [`--app=${url}`, `--user-data-dir=${STUDIO_PROFILE}`, '--window-size=1500,960', '--no-first-run', '--no-default-browser-check'],
      { detached: true, stdio: 'ignore' }).unref();
    keepOnTop(30);
  } else {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  return { ok: true, reused: false, edge: !!edge };
}
