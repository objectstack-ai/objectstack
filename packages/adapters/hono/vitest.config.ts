// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

export default withSharedTestLimits(defineConfig({
  test: {
    // A late console.* must not redden a green suite (#10374): vitest's worker
    // forwards console output over RPC and discards the promise, and a write
    // landing after teardown's rpcDone() snapshot is rejected into an unhandled
    // error — a fully green run that exits 1. Disarming removes the mechanism.
    // Mechanism + measured costs: examples/app-showcase/vitest.config.ts.
    // Enforced repo-wide by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
    globals: true,
    environment: 'node',
  },
  resolve: {
    // ARRAY form, deliberately. The object form matches by PREFIX, so a bare
    // key whose replacement is a FILE also swallows that package's subpaths and
    // resolves them to `…/index.ts/<subpath>` — ENOTDIR at run time, in a
    // config that reads as correct. An anchored regex `find` cannot do that.
    // `scripts/check-test-source-alias.mjs` is the authority on the rule.
    alias: [
      // `src/index.ts` imports createOriginMatcher, hasWildcardPattern,
      // DEFAULT_CORS_ALLOW_HEADERS and DEFAULT_CORS_EXPOSE_HEADERS from
      // @objectstack/plugin-hono-server as VALUES, at module scope. Without
      // this entry the specifier resolves through that package's `exports` to
      // its `dist/`, and this suite's verdicts become a function of another
      // package's build state: measured on this branch, gutting
      // `createOriginMatcher` in plugin-hono-server's SOURCE with no rebuild
      // left all 74 cases green — including the five CORS wildcard cases whose
      // whole subject that function is.
      {
        find: /^@objectstack\/plugin-hono-server$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-hono-server/src/index.ts'),
      },
      // @objectstack/runtime's one published subpath, listed BEFORE the bare
      // entry below so that entry's prefix match cannot swallow it into
      // `src/__mocks__/runtime.ts/compiled-plugin-manifest-file` (ENOTDIR). It
      // is an import-free constant module, so it points at the real source,
      // not the mock (#28080).
      {
        find: /^@objectstack\/runtime\/compiled-plugin-manifest-file$/,
        replacement: path.resolve(__dirname, '../../runtime/src/compiled-plugin-manifest-file.ts'),
      },
      // Unchanged in reach from the object entry this array replaced: a bare
      // string `find` still matches by prefix, so the kernel mock keeps exactly
      // the surface it had for the root entry.
      {
        find: '@objectstack/runtime',
        replacement: path.resolve(__dirname, 'src/__mocks__/runtime.ts'),
      },
    ],
  },
}));
