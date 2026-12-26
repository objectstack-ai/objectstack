import assert from 'node:assert/strict';
import { test } from 'vitest';
import { REPO_BLOB_BASE, REPO_TREE_BASE } from './reference-redirects.mjs';
import { onSourceRef, sourceRef } from './source-ref.mjs';

test('the released docs link to the reference pages of their release, a build of main to those of main', () => {
  const page = `[a](${REPO_BLOB_BASE}/api/batch.md#b) and [c](${REPO_TREE_BASE}/system)`;
  const released = onSourceRef(page, sourceRef('released', '19.0.1'));
  assert.equal(released.split('/@objectstack/spec@19.0.1/packages/spec/docs/references').length, 3);
  assert.doesNotMatch(released, /\/main\//);
  assert.equal(onSourceRef(page, sourceRef('next', '19.0.1')), page);
});

const TAG = sourceRef('released', '19.0.1');

test('links to the schemas and the ledgers of packages/spec follow, any other link to the repository stays', () => {
  const root = 'https://github.com/objectstack-ai/objectstack';
  for (const path of ['packages/spec/src/shared/protection.zod.ts', 'packages/spec/liveness/action.json', 'packages/spec/src']) {
    assert.equal(onSourceRef(`${root}/blob/main/${path}`, TAG), `${root}/blob/${TAG}/${path}`);
  }
  for (const path of ['docs/adr/0087-x.md', 'packages/spec', 'packages/spec/src-x/a.ts', 'packages/core/src/index.ts']) {
    assert.equal(onSourceRef(`${root}/blob/main/${path}`, TAG), `${root}/blob/main/${path}`);
  }
});
