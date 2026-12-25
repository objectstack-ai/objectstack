import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { docsVersionInputs } from '../docs-version-inputs.mjs';

// `lib/version.ts` judges its inputs when it is loaded, so give it real ones.
Object.assign(process.env, docsVersionInputs({ OS_DOCS_CHANNEL: 'next' }));
const { nextOnlyTitle, otherChannelLink, parseOtherChannel } = await import('./other-channel.ts');

const next = { channel: 'next', origin: 'https://next.example', pages: { '/docs': 'Start', '/docs/new': 'New' } };
const released = { channel: 'released', origin: 'https://docs.example', release: '19.0.0', pages: { '/docs/a': 'A' } };

test('a page links to its counterpart, or to the start page when there is none', () => {
  const version = { channel: 'next', release: '19.0.0' };
  assert.deepEqual(otherChannelLink(released, version, '/docs/a'), {
    href: 'https://docs.example/docs/a',
    text: 'Read this page for 19.0.0',
  });
  assert.deepEqual(otherChannelLink(released, version, '/docs/new'), {
    href: 'https://docs.example/docs',
    text: 'Docs for 19.0.0',
  });
  assert.match(otherChannelLink(next, { channel: 'released', release: '19.0.0' }, '/docs/new').text, /next version/);
});

test('only the released site has pointer pages, and only for pages the next docs have', () => {
  assert.equal(nextOnlyTitle(next, '/docs/new'), 'New');
  assert.equal(nextOnlyTitle(next, '/docs/nowhere'), undefined);
  assert.equal(nextOnlyTitle(next, 'constructor'), undefined);
  assert.equal(nextOnlyTitle(released, '/docs/a'), undefined);
  assert.equal(nextOnlyTitle(undefined, '/docs/new'), undefined);
});

test('a description of the wrong channel is refused; none at all is not', () => {
  assert.throws(() => parseOtherChannel(JSON.stringify(next), 'next'), /does not describe the other channel/);
  assert.throws(() => parseOtherChannel('{}', 'next'), /does not describe the other channel/);
  assert.equal(parseOtherChannel(undefined, 'next'), undefined);
  assert.deepEqual(parseOtherChannel(JSON.stringify(next), 'released'), next);
});

test('the next docs name the release the released docs carry, not the one this tree is about to make', () => {
  const dir = mkdtempSync(join(tmpdir(), 'docs-other-'));
  try {
    const file = join(dir, 'other.json');
    writeFileSync(file, JSON.stringify({ ...released, release: '1.2.3' }));
    const inputs = docsVersionInputs({ OS_DOCS_CHANNEL: 'next', OS_DOCS_OTHER_CHANNEL_FILE: file });
    assert.equal(inputs.OS_DOCS_RELEASE, '1.2.3');
  } finally {
    rmSync(dir, { recursive: true });
  }
});
