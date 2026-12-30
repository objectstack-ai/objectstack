// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The shared preset's one setting, plus source aliases for the workspace
// packages these tests import: unaliased, the workspace links resolve to
// `dist/`, and a verdict about the segmenter (the sliding windows it is
// compared with, the contract it implements) would follow build state, not the
// checkout. `pnpm check:test-source-alias` is the gate. ANCHORED regexes in the
// array form: a bare string `find` matches by prefix, so `@objectstack/spec`
// would swallow `/contracts` into `…/src/index.ts/contracts`.
import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

export default withSharedTestLimits(defineConfig({
  test: {
    // The shared preset's setting (`vitest.preset.mts`): a late console.* must
    // not redden a green suite. Enforced by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
  },
  resolve: {
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(import.meta.dirname, '../../core/src/index.ts') },
      // The search-term object's real-stack suite boots the engine, the SQL
      // driver and the security layer over the object this package registers;
      // their source, like every sibling here.
      { find: /^@objectstack\/objectql$/, replacement: path.resolve(import.meta.dirname, '../../objectql/src/index.ts') },
      { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(import.meta.dirname, '../../drivers/driver-sql/src/index.ts') },
      { find: /^@objectstack\/plugin-security$/, replacement: path.resolve(import.meta.dirname, '../../plugins/plugin-security/src/index.ts') },
      // The HTTP status a refusal maps to at the boundary (`resolveThrownHttpError`).
      { find: /^@objectstack\/types$/, replacement: path.resolve(import.meta.dirname, '../../types/src/index.ts') },
      {
        find: /^@objectstack\/platform-objects\/system$/,
        replacement: path.resolve(import.meta.dirname, '../../platform-objects/src/system/index.ts'),
      },
      { find: /^@objectstack\/spec\/([a-z-]+)$/, replacement: `${path.resolve(import.meta.dirname, '../../spec/src')}/$1/index.ts` },
      { find: /^@objectstack\/spec$/, replacement: path.resolve(import.meta.dirname, '../../spec/src/index.ts') },
    ],
  },
}));
