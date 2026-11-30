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

export default defineConfig({
  test: {
    // The shared preset's setting (`vitest.preset.mts`): a late console.* must
    // not redden a green suite. Enforced by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
  },
  resolve: {
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(import.meta.dirname, '../../core/src/index.ts') },
      { find: /^@objectstack\/spec\/api$/, replacement: path.resolve(import.meta.dirname, '../../spec/src/api/index.ts') },
      { find: /^@objectstack\/spec\/contracts$/, replacement: path.resolve(import.meta.dirname, '../../spec/src/contracts/index.ts') },
    ],
  },
});
