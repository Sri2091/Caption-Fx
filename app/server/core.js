// What every part of the server shares: where things are, the version, the port, the log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { APP, DATA } from '../src/runtime.js';

export const ROOT = APP;
export { DATA };                                         // this user's own files, kept when Caption Fx is updated
export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
export const PORT = +(process.env.CFX_PORT || 8796);
export const SRC = path.join(ROOT, 'src');
export const STUDIO = path.join(ROOT, 'studio');
export const PRESETS = path.join(ROOT, 'panel', 'presets');
export const TEMP = path.join(os.tmpdir(), 'CaptionFxApp');
// Every request needs this key. The panel reads it from the file; a web page can't. See access() in http-util.js.
const KEY_FILE = path.join(DATA, 'panel.key');
const savedKey = () => { try { const k = fs.readFileSync(KEY_FILE, 'utf8').trim(); return /^[0-9a-f]{32}$/.test(k) ? k : ''; } catch { return ''; } };
// In one go: the panel never reads half a key. first: servers that start at the same moment all take the key of the one that
// was first (a link is only made where no file is yet)
function saveKey(k, first) {
  const part = `${KEY_FILE}.${process.pid}`;
  try {
    fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(part, k);
    if (first) try { fs.linkSync(part, KEY_FILE); fs.rmSync(part); return k; } catch { const theirs = savedKey(); if (theirs) { fs.rmSync(part, { force: true }); return theirs; } }
    fs.renameSync(part, KEY_FILE);
  } catch (e) { console.error('panel.key not saved:', e.message); }
  return k;
}
export const KEY = savedKey() || saveKey(randomBytes(16).toString('hex'), true);
// Someone was refused: if the file was deleted or changed meanwhile, the panel can't know the key. Put it back
export function keepKey() { let k = ''; try { k = fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch {} if (k !== KEY) saveKey(KEY); }
export const PREVIEW_ROOT = path.join(TEMP, 'preview');   // timeline previews: throwaway, so in temp
export const IDLE_EXIT_MS = 3 * 3600 * 1000;
// the panel starts this server with no console, so everything also goes to %TEMP%\CaptionFxApp\server.log
const LOG_FILE = path.join(TEMP, 'server.log');
try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 2e6) fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch {}
export const log = (...a) => {
  const line = [new Date().toISOString().replace('T', ' ').slice(0, 19), ...a].join(' ');
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch {}
};
process.on('uncaughtException', (e) => log('uncaught:', e && e.stack || e));
process.on('unhandledRejection', (e) => log('unhandled rejection:', e && e.stack || e));
// the speech programs that run for this server end with it: "Server off" in the panel means off
const programs = new Set();
export const withServer = (p) => { programs.add(p); p.on('close', () => programs.delete(p)); return p; };
process.on('exit', () => { for (const p of programs) p.kill(); });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
