// Small HTTP helpers: JSON answers, files with byte ranges (video), request bodies.
import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { KEY, PORT } from './core.js';

// Who may use the server: the panel and the Studio, nobody else. It only listens on 127.0.0.1, but any web page open in a
// browser on this PC can send requests there too, and so can other programs and other Windows users. So every request has
// to carry the key in <data>/panel.key: the panel reads that file; a web page and another user can't.
//   panel    the key is in the address
//   studio   opened by the server with the key; it gets a cookie for it, which only the Studio's own page may use
//   hello    no key: a program (never a web page) that asks whether Caption Fx is there. The setup and the updater do, also
//            those of versions from before the key was needed. It learns the version, and can do nothing.
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`], COOKIE = `cfx_${PORT}`;
const isKey = (k) => { const a = Buffer.from(String(k || '')), b = Buffer.from(KEY); return a.length === b.length && timingSafeEqual(a, b); };
export function access(req, url) {
  const { host, origin, cookie } = req.headers, site = req.headers['sec-fetch-site'];
  if (!HOSTS.includes(host)) return '';                                 // a name on the internet that leads here
  const ours = !origin || HOSTS.some((h) => origin === 'http://' + h);
  if (isKey(url.searchParams.get('key'))) return ours || fromFile(origin) ? 'panel' : '';
  // cookies don't know about ports: a page of another program on 127.0.0.1 would send it along
  if (ours && (!site || site === 'same-origin' || site === 'none') && (cookie || '').split(/; */).some((c) => c.startsWith(COOKIE + '=') && isKey(c.slice(COOKIE.length + 1)))) return 'studio';
  return url.pathname === '/health' && req.method === 'GET' && !origin && !site ? 'hello' : '';
}
// Premiere's panel is a local file: that is what the browser engine calls its page
export const fromFile = (origin) => origin === 'null' || origin === 'file://';
// The Studio's address with the key in it: to the same one without, and a cookie instead
export function letStudioIn(res, url) {
  url.searchParams.delete('key');
  res.writeHead(302, { Location: url.pathname + url.search, 'Set-Cookie': `${COOKIE}=${KEY}; Path=/; HttpOnly; SameSite=Strict`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

export const MIME = { '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
export function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
export function serveFile(req, res, f, forceType) {
  const size = fs.statSync(f).size, type = forceType || MIME[path.extname(f)] || 'application/octet-stream';
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (range) {
    const a = range[1] ? +range[1] : size - +range[2], b = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1 });
    fs.createReadStream(f, { start: a, end: b }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  }
}
export const readBody = (req) => new Promise((resolve, reject) => {
  let s = ''; req.on('data', (d) => { s += d; if (s.length > 50e6) req.destroy(); });
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(new Error('Bad JSON')); } });
});
