// Where this copy of Caption Fx is, and where its own programs and models are.
// Installed, <home> is the folder the installer made (%LOCALAPPDATA%\Programs\Caption Fx unless another was picked):
//   versions/<version>/   this app: an update adds a new one beside it, and never changes the files in use
//   runtime/              programs and models, shared by the versions
//   data/                 this user's own files: settings, the OpenRouter key, fonts/
//   install.json          what is installed; its being there is what makes a folder an installed copy
// Run from the source code, the runtime folder is <app>/runtime and the data folder %LOCALAPPDATA%\CaptionFxDev.
// The runtime folder (CAPTION_FX_RUNTIME to move it):
//   runtime/node/node.exe                       the Node the panel starts the server with
//   runtime/python/                             Python for the speech engine (engine/), fetched with its models when the user wants India's languages; python.exe or a venv's Scripts\python.exe
//   runtime/tools/ffmpeg/bin/ffmpeg.exe         renders the clips, reads the audio
//   runtime/tools/whisper-cpp/whisper-cli.exe   hears English, Hindi and most languages, on any PC
//   runtime/tools/whisper-nvidia/               the same for NVIDIA graphics cards: fetched when the user wants it (server/models.js)
//   runtime/models/                             ggml-large-v3.bin (Whisper; server/models.js fetches it), indic-conformer-600m-multilingual, indicwav2vec-hindi
// Run from the source code without a runtime folder, ffmpeg and whisper.cpp are this PC's own: ffmpeg on PATH, whisper.cpp
// in its usual folder or on PATH, the Whisper model in ~/.cache/whisper-cpp. An installed copy only uses its own.
// Everything is looked up at each use, so files that arrive while the server runs are found.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const up = path.resolve(APP, '..', '..');
export const HOME = fs.existsSync(path.join(up, 'install.json')) ? up : '';              // '' = run from the source code
export const RUNTIME = process.env.CAPTION_FX_RUNTIME || path.join(HOME || APP, 'runtime');
export const DATA = process.env.CFX_DATA || (HOME ? path.join(HOME, 'data') : path.join(process.env.LOCALAPPDATA || os.homedir(), 'CaptionFxDev'));
const inRuntime = (...p) => { const f = path.join(RUNTIME, ...p); return fs.existsSync(f) ? f : ''; };

export const ffmpegBin = () => inRuntime('tools', 'ffmpeg', 'bin', 'ffmpeg.exe') || 'ffmpeg';

// The one for NVIDIA cards is only there once it has worked on this PC. slow: the one that works everywhere.
export function whisperBin(slow = false) {
  const own = (!slow && inRuntime('tools', 'whisper-nvidia', 'whisper-cli.exe')) || inRuntime('tools', 'whisper-cpp', 'whisper-cli.exe');
  if (own || HOME) return own || null;
  const usual = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'whisper-cpp', 'whisper-cli.exe');
  if (fs.existsSync(usual)) return usual;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['whisper-cli'], { encoding: 'utf8', windowsHide: true });
  return w.status === 0 ? w.stdout.split(/\r?\n/)[0].trim() : null;
}

export const whisperModel = () => process.env.CFX_WHISPER_MODEL || inRuntime('models', 'ggml-large-v3.bin')
  || (HOME ? path.join(RUNTIME, 'models', 'ggml-large-v3.bin') : path.join(os.homedir(), '.cache', 'whisper-cpp', 'ggml-large-v3.bin'));

export const modelsDir = () => process.env.CFX_MODELS || path.join(RUNTIME, 'models');

// '' when the runtime has no Python
export const pythonBin = () => inRuntime('python', 'python.exe') || inRuntime('python', 'Scripts', 'python.exe');

// Can this PC write captions from speech? Not until its speech model is there: the panel offers to download it.
let speech = { at: 0, ok: false };
export function speechReady() {
  if (Date.now() - speech.at > 10000) speech = { at: Date.now(),
    ok: !!(whisperBin() && fs.existsSync(whisperModel())) };
  return speech.ok;
}
export const speechChanged = () => { speech.at = 0; };         // a model has just arrived
export const NO_SPEECH = 'Caption Fx needs its speech model to write captions from the audio. Download it once, in the panel or on the Studio\'s Generate tab.';
