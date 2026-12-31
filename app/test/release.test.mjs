// Which pushes GitHub releases (installer/release.mjs, .github/workflows/release.yml)
import test from 'node:test';
import assert from 'node:assert/strict';
import { check, versionIn, newsOf } from '../../installer/release.mjs';

test('only a title that starts with a version is one', () => {
  for (const [title, v] of Object.entries({ '1.0.1 Fix caption timing': '1.0.1', 'v1.1.0: new templates': '1.1.0', '1.0.10': '1.0.10', 'Update README': '', 'Fix README for 1.0.1': '',
    'Revert "1.0.1 Fix caption timing"': '', '1.0 is out': '', '1.0.1.2 odd': '', '29 templates': '' })) assert.equal(versionIn(title), v, title);
  assert.equal(versionIn('Update README\n\n1.0.1 is out'), '');
});

test('the title, the app and the changelog have to agree, and the version has to be new', () => {
  const ok = { messages: ['1.0.1 Fix'], app: '1.0.1', lock: '1.0.1', changelog: '# What is new\n\n## 1.0.1\n- Fixed\n\n## 1.0.0\n- First\n', last: '1.0.0' };
  assert.equal(check(ok), '1.0.1');
  assert.equal(check({ ...ok, last: '' }), '1.0.1');                       // the first release
  assert.equal(check({ ...ok, messages: ['1.0.1 Fix', 'Update README'] }), '1.0.1');      // pushed together
  assert.equal(check({ ...ok, messages: ['Update README'] }), '');
  assert.throws(() => check({ ...ok, messages: ['1.0.2 Fix'] }), /says 1\.0\.2, but/);
  assert.throws(() => check({ ...ok, lock: '1.0.0' }), /package-lock/);
  assert.throws(() => check({ ...ok, changelog: '## 1.0.10\n- Other\n' }), /nothing about 1\.0\.1/);
  for (const last of ['1.0.1', '1.0.2', '1.1.0']) assert.throws(() => check({ ...ok, last }), /not newer/);
  assert.equal(newsOf(ok.changelog, '1.0.1'), '- Fixed');
});
