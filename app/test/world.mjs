// A PC for the tests of the speech models: a runtime folder of its own, and a made-up download server with small made-up models
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { startServer } from './lib.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const SYS = process.env.SystemRoot || 'C:\\Windows';
export const MODEL = randomBytes(12e6);

// Programs for these tests, made with the compiler that comes with Windows, and zips of them
export function made(t, code, zip, pack, copyTo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-made-')), put = (f, b) => { fs.mkdirSync(path.dirname(path.join(d, 'z', f)), { recursive: true }); fs.writeFileSync(path.join(d, 'z', f), b); };
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); fs.mkdirSync(path.join(d, 'z')); pack(put);
  if (code) {
    fs.writeFileSync(d + '/a.cs', code); const exe = path.join(d, 'z', zip); fs.mkdirSync(path.dirname(exe), { recursive: true });
    const r = spawnSync(path.join(SYS, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/out:' + exe, d + '\\a.cs'], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stdout); if (copyTo) fs.copyFileSync(exe, copyTo);
  }
  assert.equal(spawnSync(path.join(SYS, 'System32', 'tar.exe'), ['-a', '-cf', d + '\\z.zip', '-C', d + '\\z', ...fs.readdirSync(d + '/z')]).status, 0);
  return fs.readFileSync(d + '/z.zip');
}
// A made-up Python: what it does on the "card" depends on the packages it was given
const PYTHON = `using System; using System.IO; class A { static int Main(string[] a) {
  var here = AppDomain.CurrentDomain.BaseDirectory; var site = Path.Combine(here, "Lib", "site-packages"); var cpu = Environment.GetEnvironmentVariable("CFX_DEVICE") == "cpu";
  File.AppendAllText(Path.Combine(here, "ran.txt"), (cpu ? "cpu " : "- ") + string.Join(" ", a) + "\\n");
  if (!File.Exists(Path.Combine(site, "both.txt")) || !File.Exists(Path.Combine(here, "msvcp140_1.dll")) || File.Exists(Path.Combine(site, "nowhere.txt")) || (!cpu && File.Exists(Path.Combine(site, "badcard.txt")))) { Console.Error.WriteLine("it fails"); return 3; }
  Console.WriteLine("device = " + (!cpu && File.Exists(Path.Combine(site, "card.txt")) ? "cuda" : "cpu"));
  if (Array.Exists(a, x => x.EndsWith("hear.py"))) { Console.WriteLine("progress = 0.5"); File.WriteAllText(Path.Combine(a[a.Length - 2], "words.json"), "[{\\"text\\":\\"\\u0BB5\\u0BA3\\u0B95\\u0BCD\\u0B95\\u0BAE\\u0BCD\\",\\"start\\":0.2,\\"end\\":0.8,\\"p\\":0.9}]"); }
  if (Array.Exists(a, x => x.EndsWith("time_english.py"))) File.WriteAllText(a[Array.FindIndex(a, x => x.EndsWith("time_english.py")) + 4], "{\\"aligned\\":true,\\"moved\\":0.5,\\"kept\\":0,\\"times\\":[[0.1,0.4],[1.2,1.6]]}");
  return 0; } }`;
// A made-up whisper.cpp: two words in English that touch each other
export const WHISPER = `using System; using System.IO; class A { static int Main(string[] a) {
  File.WriteAllText(a[Array.IndexOf(a, "--output-file") + 1] + ".json", "{\\"result\\":{\\"language\\":\\"en\\"},\\"transcription\\":[{\\"text\\":\\" Hello\\",\\"offsets\\":{\\"from\\":0,\\"to\\":1000},\\"tokens\\":[]},{\\"text\\":\\" there\\",\\"offsets\\":{\\"from\\":1000,\\"to\\":1900},\\"tokens\\":[]}]}"); return 0; } }`;
export const LETTERS = randomBytes(2e6), ENCODER = randomBytes(3e6), SMALL = Buffer.from('{"ta":["a"]}');

export const ENGLISH = 'wav2vec2-large-960h-lv60-self';
export async function world(t, { nvidia, gpu = '', packages = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfx-models-')), rt = path.join(dir, 'runtime'), at = (...p) => path.join(rt, ...p);
  fs.mkdirSync(at('tools', 'whisper-cpp'), { recursive: true }); fs.writeFileSync(at('tools', 'whisper-cpp', 'whisper-cli.exe'), 'x'); for (const f of ['vcomp140.dll', 'msvcp140_1.dll']) fs.writeFileSync(at('tools', 'whisper-cpp', f), 'microsoft');
  const net = { mode: '', asked: [], files: { '/m.bin': MODEL, ...(nvidia ? { '/n.zip': nvidia } : {}) } };
  const site = http.createServer(async (req, res) => {
    const range = req.headers.range || ''; net.asked.push(req.url + ' ' + range);
    if (net.mode === 'gone') { res.writeHead(404); return res.end(); }
    if (net.mode === 'busy') { res.writeHead(503); return res.end(); }
    let b = net.files[req.url], [, from, to] = (/bytes=(\d+)-(\d+)/.exec(range) || [0, 0, b.length - 1]).map(Number), part = !!range && net.mode !== 'norange';
    if (!part) { from = 0; to = b.length - 1; }
    if (net.mode === 'rubbish' || net.rubbish === req.url) b = randomBytes(b.length);
    res.writeHead(part ? 206 : 200, { 'content-length': to + 1 - from, ...(part ? { 'content-range': `bytes ${from}-${to}/${b.length}` } : {}) });
    for (let i = from; i <= to && !res.destroyed; i += 100000) {
      if (net.cut && i - from >= 5e5) { net.cut--; return res.destroy(); }
      res.write(b.subarray(i, Math.min(i + 100000, to + 1))); await new Promise((r) => setTimeout(r, net.mode === 'slow' ? 120 : 1));
    }
    res.end();
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); t.after(() => { site.closeAllConnections(); site.close(); });
  const url = `http://127.0.0.1:${site.address().port}`, list = path.join(dir, 'models.json');
  fs.writeFileSync(list, JSON.stringify({ whisper: { url: url + '/m.bin', size: MODEL.length, sha256: sha(MODEL), block: 1e6, to: 'models/ggml-large-v3.bin' },
    nvidia: { url: url + '/n.zip', size: nvidia ? nvidia.length : 1, sha256: nvidia ? sha(nvidia) : '0', to: 'tools/whisper-nvidia', unzip: { folder: 'Release', size: 1e6, files: ['whisper-cli.exe', 'ggml-cpu-*.dll'] } } }));
  const row = (u, b, name = url + u) => { net.files[u] = b; return [name, b.length, sha(b)]; }, whl = (n, files) => row(`/${n}.whl`, made(t, '', '', (put) => files.forEach((f) => put(f, 'x'))));
  fs.writeFileSync(path.join(dir, 'models-indic.json'), JSON.stringify({ to: 'python', block: 1e6, unpacked: { nvidia: 1e6, cpu: 1e6 }, base: url + '/hf/',
    python: packages.common ? row('/python.zip', made(t, PYTHON, 'python.exe', (put) => put('python312._pth', 'python312.zip\r\n.\r\n'))) : [url + '/python.zip', 1, '0'],
    packages: packages.common ? [whl('both', packages.common)] : [], nvidia: packages.nvidia ? [whl('torch-2+cu126', packages.nvidia)] : [], cpu: packages.cpu ? [whl('torch-2', packages.cpu)] : [],
    models: [row('/hf/indic-conformer-600m-multilingual/assets/encoder.onnx', ENCODER, 'indic-conformer-600m-multilingual/assets/encoder.onnx'),
      ...Array.from({ length: 30 }, (_, i) => row(`/hf/indic-conformer-600m-multilingual/assets/w${i}`, SMALL, `indic-conformer-600m-multilingual/assets/w${i}`)),       // files with the same content, as the real one has
      row('/hf/indicwav2vec-hindi/vocab.json', SMALL, 'indicwav2vec-hindi/vocab.json')] }));
  fs.writeFileSync(path.join(dir, 'models-english.json'), JSON.stringify({ base: url + '/hf/', models: [row(`/hf/${ENGLISH}/pytorch_model.bin`, LETTERS, ENGLISH + '/pytorch_model.bin'), row(`/hf/${ENGLISH}/vocab.json`, SMALL, ENGLISH + '/vocab.json')] }));
  const env = { CAPTION_FX_RUNTIME: rt, CFX_MODELS_LIST: list, CFX_WHISPER_MODEL: at('models', 'ggml-large-v3.bin'), CFX_GPU: gpu, CFX_DATA: path.join(dir, 'data'), CFX_CACHE: path.join(dir, 'cache'), CUTFX_DIR: path.join(dir, 'Cut-Fx') };      // not this PC's own Cut-Fx
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return { dir, at, net, env, part: at('downloads', 'whisper.part'), model: at('models', 'ggml-large-v3.bin'), server: () => startServer(t, env) };
}

export const PACKAGES = { common: ['both.txt'], nvidia: ['card.txt'], cpu: ['small.txt'] }, IC = 'indic-conformer-600m-multilingual';
// what Cut-Fx has: { 'cache/cut-fx/…': bytes }
export const cutFx = (w, files) => { for (const [f, b] of Object.entries(files)) { const at = path.join(w.dir, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, b); } };
export const indicFiles = (dir) => ({ [`${dir}/${IC}/assets/encoder.onnx`]: ENCODER, ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${dir}/${IC}/assets/w${i}`, SMALL])), [`${dir}/indicwav2vec-hindi/vocab.json`]: SMALL });
export const englishFiles = (dir) => ({ [`${dir}/${ENGLISH}/pytorch_model.bin`]: LETTERS, [`${dir}/${ENGLISH}/vocab.json`]: SMALL });
