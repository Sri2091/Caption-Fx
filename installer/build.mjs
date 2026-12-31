// Makes a release in dist/:
//   node installer/build.mjs [--ffmpeg <ffmpeg.exe>]
//     CaptionFx-Setup-<version>.exe       for a new PC: everything inside it. Goes in the main folder, or in <folder> with --out
//     caption-fx-app-<version>.zip        what installed copies download to update themselves
//     latest.json                         how they know there is one
// GitHub does this by itself for a commit whose title starts with a new version: see .github/workflows/release.yml.
// The version is the one in app/package.json; what is new comes from CHANGELOG.md.
//   --app-only --as <version> --out <folder>    just the zip and latest.json, under another version (the update test)
//   --fetch    just gets ffmpeg into installer/.cache/ffmpeg
// Needs Windows, Node 22 or later (that node.exe is the one that is packed) and app/node_modules (npm install in app/).
// ffmpeg (115 MB) and whisper.cpp (9 MB) are fetched from their own releases the first time, checked, and kept in installer/.cache.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.resolve(HERE, '..'), APP = path.join(REPO, 'app');
const { values: arg } = parseArgs({ options: { ffmpeg: { type: 'string' }, fetch: { type: 'boolean' }, 'app-only': { type: 'boolean' }, as: { type: 'string' }, out: { type: 'string' } } });
const OUT = path.resolve(arg.out || path.join(REPO, 'dist')), STAGE = path.join(OUT, '.stage');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const stop = (m) => { console.error('\n  ' + m); process.exit(1); };
function run(exe, args, opt = {}) {
  const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, ...opt });
  if (r.status !== 0) stop(`${path.basename(exe)} failed:\n${r.stdout || ''}${r.stderr || ''}${r.error || ''}`);
  return r.stdout;
}
const mb = (f) => (fs.statSync(f).size / 1e6).toFixed(0) + ' MB';
const zip = (file, dir) => run(TAR, ['-a', '-cf', file, '-C', dir, ...fs.readdirSync(dir)]);

const TAR = path.join(process.env.SystemRoot, 'System32', 'tar.exe'), CACHE = path.join(HERE, '.cache');
async function fetched(name, url, sha256) {                             // a file from someone else's release: exactly the one that was tried
  const f = path.join(CACHE, path.basename(url)), good = () => createHash('sha256').update(fs.readFileSync(f)).digest('hex') === sha256;
  if (fs.existsSync(f) && good()) return f;
  const r = await fetch(url); if (!r.ok) stop(`${name}: ${url} answered ${r.status}.`);
  fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  if (!good()) stop(`The ${name} download is not the file it should be.`);
  return f;
}
async function getFfmpeg() {
  const FFMPEG = { url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip', sha256: '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba' };
  const file = await fetched('ffmpeg', FFMPEG.url, FFMPEG.sha256), dir = path.join(CACHE, 'ffmpeg');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  run(TAR, ['-xf', file, '-C', dir, '--strip-components', '1']);
  return path.join(dir, 'bin', 'ffmpeg.exe');
}
if (arg.fetch) { console.log(await getFfmpeg()); process.exit(0); }

const pkg = readJson(path.join(APP, 'package.json')), version = arg.as || pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`"${version}" is not a version like 1.2.3.`);
if (readJson(path.join(APP, 'package-lock.json')).version !== pkg.version) stop('app/package-lock.json has another version than app/package.json: run npm install in app/.');
console.log('Caption Fx', version);
fs.rmSync(STAGE, { recursive: true, force: true });

// ---------- the app ----------
const app = path.join(STAGE, 'payload', 'app');
for (const d of ['panel', 'server', 'src', 'studio', 'engine', 'fonts']) {
  fs.cpSync(path.join(APP, d), path.join(app, d), { recursive: true, filter: (f) => !/[\\/](__pycache__|licensed|\.debug)([\\/]|$)/.test(f) });
}
for (const [name, p] of Object.entries(readJson(path.join(APP, 'package-lock.json')).packages)) {       // the libraries, exactly as locked
  if (!name || p.dev || (p.optional && !/win32-x64/.test(name))) continue;
  const from = path.join(APP, name), have = fs.existsSync(from) && readJson(path.join(from, 'package.json')).version;
  if (have !== p.version) stop(`${name} ${p.version} is not in app/node_modules: run npm install in app/.`);
  fs.cpSync(from, path.join(app, name), { recursive: true });
}
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ ...pkg, version, scripts: undefined, directories: undefined }, null, 2));
const manifest = path.join(app, 'panel', 'CSXS', 'manifest.xml');
fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace(/(ExtensionBundleVersion=|<Extension Id="com\.captionfx\.panel" Version=)"[^"]*"/g, `$1"${version}"`));
fs.copyFileSync(path.join(REPO, 'THIRD-PARTY.md'), path.join(app, 'THIRD-PARTY.md'));
for (const f of ['models.json', 'models-english.json', 'models-indic.json']) fs.copyFileSync(path.join(APP, f), path.join(app, f));
const appZip = path.join(OUT, `caption-fx-app-${version}.zip`);
fs.rmSync(appZip, { force: true }); zip(appZip, app);

const news = fs.readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf8').split(/^## /m).find((s) => s.startsWith(version));
if (!news && !arg.as) stop(`CHANGELOG.md has nothing about ${version}.`);
const notes = news ? news.split('\n').slice(1).map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean).join('\n') : 'A try-out version.';
fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify({ version, runtime: pkg.runtime, file: path.basename(appZip), size: fs.statSync(appZip).size,
  sha256: createHash('sha256').update(fs.readFileSync(appZip)).digest('hex'), notes }, null, 2) + '\n');
console.log(' ', path.basename(appZip), mb(appZip));
if (arg['app-only']) { fs.rmSync(STAGE, { recursive: true, force: true }); console.log('  latest.json'); process.exit(0); }

// ---------- the programs it runs on ----------
if (process.platform !== 'win32' || process.arch !== 'x64' || +process.versions.node.split('.')[0] < 22) stop('Build with Node 22 or later for 64-bit Windows: that node.exe goes into the installer.');
const runtime = path.join(STAGE, 'payload', 'runtime');
const ffmpeg = arg.ffmpeg || await getFfmpeg();
if (!fs.existsSync(ffmpeg)) stop(`No ffmpeg at ${ffmpeg}. Give one with --ffmpeg <ffmpeg.exe> (a static Windows build, https://www.gyan.dev/ffmpeg/builds/).`);
const put = (from, ...to) => { const f = path.join(runtime, ...to); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); };
put(process.execPath, 'node', 'node.exe');
put(ffmpeg, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe');
const ffDir = path.resolve(path.dirname(ffmpeg), '..');                // ffmpeg's licence (GPL) has to travel with it
for (const f of ['LICENSE', 'README.txt']) { if (!fs.existsSync(path.join(ffDir, f))) stop(`${f} of the ffmpeg build is missing beside its bin folder (${ffDir}).`); put(path.join(ffDir, f), 'tools', 'ffmpeg', f); }
// whisper.cpp for any PC: the files whisper-cli.exe needs, and Microsoft's C++ runtime beside it, which a new PC may not have
const WHISPER = { version: '1.9.6', url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip', sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
  files: ['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu-*.dll'] };
const wzip = await fetched('whisper.cpp', WHISPER.url, WHISPER.sha256);
const wdir = path.join(runtime, 'tools', 'whisper-cpp'); fs.mkdirSync(wdir, { recursive: true });
run(TAR, ['-xf', wzip, '-C', wdir, '--strip-components', '1', ...WHISPER.files.map((f) => 'Release/' + f)]);
// Microsoft's own files: not every PC has them. The first four are for whisper.cpp, the others for the Python packages of the speech engine (server/models.js copies them there)
for (const f of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcomp140.dll', 'msvcp140_1.dll', 'msvcp140_atomic_wait.dll', 'vcruntime140_threads.dll']) put(path.join(process.env.SystemRoot, 'System32', f), 'tools', 'whisper-cpp', f);
fs.copyFileSync(path.join(HERE, 'speech-models', 'LICENSES', 'whisper-large-v3-MIT.txt'), path.join(wdir, 'LICENSE.txt'));
fs.writeFileSync(path.join(runtime, 'runtime.json'), JSON.stringify({ version: pkg.runtime, node: process.versions.node, ffmpeg: run(ffmpeg, ['-version']).split(' ')[2], whisper: WHISPER.version }, null, 2));

// ---------- the installer ----------
const { createCanvas, loadImage } = createRequire(path.join(APP, 'package.json'))('@napi-rs/canvas');
const svg = fs.readFileSync(path.join(APP, 'panel', 'client', 'logo.svg'), 'utf8');
const wide = createCanvas(720, 60); wide.getContext('2d').drawImage(await loadImage(Buffer.from(svg.replace('<svg ', '<svg width="720" height="60" '))), 0, 0, 720, 60);
fs.writeFileSync(path.join(STAGE, 'logo.png'), wide.toBuffer('image/png'));
function icon(n) {                                                      // a caption card with one word marked, like the app's captions
  const c = createCanvas(n, n), g = c.getContext('2d'), u = n / 32, box = (x, y, w, h, r, col) => { g.fillStyle = col; g.beginPath(); g.roundRect(x * u, y * u, w * u, h * u, r * u); g.fill(); };
  box(0, 0, 32, 32, 6, '#0f0f10'); box(4, 10, 8, 4.5, 1.5, '#f2f2f3'); box(14, 8.5, 14, 7.5, 2, '#7a8ba7'); box(4, 19, 15, 4.5, 1.5, '#f2f2f3'); box(21, 19, 7, 4.5, 1.5, '#f2f2f3');
  return c.toBuffer('image/png');
}
const pics = [16, 24, 32, 48, 256].map((n) => [n, icon(n)]), head = Buffer.alloc(6 + 16 * pics.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(pics.length, 4);
let at = head.length;
pics.forEach(([n, b], i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = n % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(at, o + 12); at += b.length; });
fs.writeFileSync(path.join(STAGE, 'icon.ico'), Buffer.concat([head, ...pics.map((p) => p[1])]));
fs.writeFileSync(path.join(STAGE, 'Build.cs'), `[assembly: System.Reflection.AssemblyVersion("${version}.0")]\n[assembly: System.Reflection.AssemblyFileVersion("${version}.0")]\nstatic class Build { public const string Version = "${version}"; }\n`);
const csc = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');      // comes with Windows
const compile = (out, resources) => run(csc, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + out, '/win32icon:' + path.join(STAGE, 'icon.ico'), '/win32manifest:' + path.join(HERE, 'app.manifest'),
  ...['System.IO.Compression', 'System.IO.Compression.FileSystem', 'System.Windows.Forms', 'System.Drawing', 'System.Web.Extensions'].map((r) => `/r:${r}.dll`),
  ...resources.map((f) => `/resource:${f},${path.basename(f)}`), path.join(HERE, 'Setup.cs'), path.join(STAGE, 'Build.cs')]);
compile(path.join(STAGE, 'payload', 'Uninstall.exe'), [path.join(STAGE, 'logo.png')]);
const payload = path.join(STAGE, 'payload.zip'); zip(payload, path.join(STAGE, 'payload'));
const setup = path.join(arg.out ? OUT : REPO, `CaptionFx-Setup-${version}.exe`);                // beside the README, easy to find; the Action asks for it in dist
fs.rmSync(setup, { force: true }); compile(setup, [path.join(STAGE, 'logo.png'), payload]);
fs.rmSync(STAGE, { recursive: true, force: true });
console.log(' ', path.basename(setup), mb(setup)); console.log('  latest.json\nDone:', OUT);
