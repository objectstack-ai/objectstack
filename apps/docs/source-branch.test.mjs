import assert from 'node:assert/strict';
import { test } from 'vitest';
import { REPO_BLOB_BASE, REPO_TREE_BASE } from './reference-redirects.mjs';
import { onSourceBranch, sourceBranch } from './source-branch.mjs';

test('the released docs link to the reference pages of their release, the next docs to those of main', () => {
  const page = `[a](${REPO_BLOB_BASE}/api/batch.md#b) and [c](${REPO_TREE_BASE}/system)`;
  const released = onSourceBranch(page, sourceBranch('released', '19.0.1'));
  assert.equal(released.split('/docs-release/19/packages/spec/docs/references').length, 3);
  assert.doesNotMatch(released, /\/main\//);
  assert.equal(onSourceBranch(page, sourceBranch('next', '19.0.1')), page);
});

test('any other link to the repository stays as it is written', () => {
  const link = 'https://github.com/objectstack-ai/objectstack/blob/main/docs/adr/0087-x.md';
  assert.equal(onSourceBranch(link, 'docs-release/19'), link);
});
