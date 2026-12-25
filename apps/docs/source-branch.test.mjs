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

test('links to the schemas and the ledgers of packages/spec follow, any other link to the repository stays', () => {
  const root = 'https://github.com/objectstack-ai/objectstack';
  for (const path of ['packages/spec/src/shared/protection.zod.ts', 'packages/spec/liveness/action.json', 'packages/spec/src']) {
    assert.equal(onSourceBranch(`${root}/blob/main/${path}`, 'docs-release/19'), `${root}/blob/docs-release/19/${path}`);
  }
  for (const path of ['docs/adr/0087-x.md', 'packages/spec', 'packages/spec/src-x/a.ts', 'packages/core/src/index.ts']) {
    assert.equal(onSourceBranch(`${root}/blob/main/${path}`, 'docs-release/19'), `${root}/blob/main/${path}`);
  }
});
