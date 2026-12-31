// Is this push a new version? Run by .github/workflows/release.yml.
//   node installer/release.mjs check    a commit whose title starts with a version ("1.0.1 Fix caption timing") is one: says
//                                       version=1.0.1. Any other push says version= and nothing is released.
//   node installer/release.mjs notes    the text of the release page
// check stops with an error when the title and the app don't have the same version, when CHANGELOG.md has nothing about it, or
// when it is not newer than the last release: users never get the wrong one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(REPO, f), 'utf8'));
export const versionIn = (message) => (/^v?(\d+\.\d+\.\d+)(?![\d.]*\d)/.exec(message.split('\n')[0].trim()) || [])[1] || '';
export function newer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
export const newsOf = (changelog, version) => (changelog.split(/^## /m).find((s) => s.split('\n')[0].trim() === version) || '').split('\n').slice(1).join('\n').trim();
// messages: of the commits in the push, the oldest first. last: the version of the last release ('' = none yet)
export function check({ messages, app, lock, changelog, last }) {
  const found = messages.map(versionIn).filter(Boolean), version = found.at(-1) || '';
  if (!version) return '';
  if (app !== version || lock !== version) throw new Error(`The commit says ${version}, but app/package.json says ${app} and app/package-lock.json ${lock}.`);
  if (!newsOf(changelog, version)) throw new Error(`CHANGELOG.md has nothing about ${version}.`);
  if (last && !newer(version, last)) throw new Error(`${version} is not newer than the last release, ${last}.`);
  return version;
}

async function lastRelease() {
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/releases/latest`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'User-Agent': 'caption-fx' } });
  if (r.status === 404) return '';
  if (!r.ok) throw new Error(`GitHub answered ${r.status} when asked for the last release.`);
  return (await r.json()).tag_name.replace(/^v/, '');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = readJson('app/package.json').version, changelog = fs.readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf8');
  if (process.argv[2] === 'notes') {
    console.log(`${newsOf(changelog, app)}\n\n**Download:** \`CaptionFx-Setup-${app}.exe\`. The other two files are for copies that update themselves.\n\n` +
      '**Before you install:** the panel downloads up to 11.9 GB of speech models the first time. Windows only.');
  } else {
    try {
      const { commits, head_commit: head } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
      const pushed = commits?.length ? commits : head ? [head] : [];       // the first push of a repository can come without its list
      const version = check({ messages: pushed.map((c) => c.message), app, lock: readJson('app/package-lock.json').version, changelog, last: await lastRelease() });
      console.log(version ? `Releasing ${version}` : 'No commit title starts with a version: nothing to release.');
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
    } catch (e) { console.log(`::error::${e.message}`); process.exit(1); }
  }
}
