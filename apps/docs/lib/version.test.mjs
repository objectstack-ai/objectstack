// Run by this app's `test` script: `node --test lib/version.test.mjs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { docsVersionInputs, latestReleaseIn } from '../docs-version-inputs.mjs';

// `lib/version.ts` judges its inputs when it is loaded, so give it real ones.
Object.assign(process.env, docsVersionInputs({ OS_DOCS_CHANNEL: 'next' }));
const { DOCS_VERSION, docsVersionSentence, parseDocsVersion } = await import('./version.ts');

test('a build that names no channel is refused, and told what to set', () => {
  for (const channel of [undefined, '', 'latest', 'Released']) {
    assert.throws(() => parseDocsVersion(channel, '19.0.0'), /OS_DOCS_CHANNEL=next .*OS_DOCS_CHANNEL=released/);
  }
});

test('a build without a plain release number is refused', () => {
  for (const release of [undefined, '', '20.0.0-next.1', 'v19.0.0']) {
    assert.throws(() => parseDocsVersion('next', release), /packages\/spec\/CHANGELOG\.md/);
  }
});

test('only the released channel calls the text the latest release', () => {
  const next = docsVersionSentence(parseDocsVersion('next', '19.0.0'));
  const released = docsVersionSentence(parseDocsVersion('released', '19.0.0'));
  assert.match(next, /development version.*19\.0\.0/);
  assert.doesNotMatch(released, /development/);
  assert.match(released, /version 19\.0\.0/);
});

test('the latest release skips prerelease headings and takes the newest stable one', () => {
  const changelog = '# @objectstack/spec\n\n## 20.0.0-next.1\n\n### Minor\n\n## 19.0.1\n\n## 19.0.0\n';
  assert.equal(latestReleaseIn(changelog), '19.0.1');
  assert.equal(latestReleaseIn('# @objectstack/spec\n\n## 20.0.0-next.0\n'), undefined);
});

test('the channel is never filled in, and the release comes from this tree', () => {
  assert.deepEqual(Object.keys(docsVersionInputs({})), ['OS_DOCS_RELEASE']);
  assert.match(DOCS_VERSION.release, /^\d+\.\d+\.\d+$/);
  assert.equal(DOCS_VERSION.channel, 'next');
});
