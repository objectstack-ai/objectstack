// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// No `projects`: a single project leaves no narrowing for a positional filter
// to fall outside of, so vitest's own `printNoTestFound()` covers it.
import path from 'path';
import { defineConfig } from 'vitest/config';
import { withSharedTestLimits } from '../vitest-filter-preflight/src/shared-test-limits.js';

const packages = path.resolve(__dirname, '../..');

export default withSharedTestLimits(defineConfig({
  test: {
    // A late console.* must not redden a green suite (#10374): vitest's worker
    // forwards console output over RPC and discards the promise, and a write
    // landing after teardown's rpcDone() snapshot is rejected into an unhandled
    // error — a fully green run that exits 1. Disarming removes the mechanism.
    // Mechanism + measured costs: examples/app-showcase/vitest.config.ts.
    // Enforced repo-wide by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
    environment: 'node',
  },
  resolve: {
    // The retrieval path the run drives is judged as the checkout states it,
    // never as the last build did (`pnpm check:test-source-alias`). Anchored
    // forms, subpaths before their bare package: a string `find` matches by
    // PREFIX and would swallow a subpath into `…/src/index.ts/<sub>`.
    alias: [
      { find: /^@objectstack\/core\/logger$/, replacement: path.join(packages, 'core/src/logger.ts') },
      { find: /^@objectstack\/core\/egress$/, replacement: path.join(packages, 'core/src/egress.ts') },
      { find: /^@objectstack\/core\/document-text$/, replacement: path.join(packages, 'core/src/document-text.ts') },
      { find: /^@objectstack\/core$/, replacement: path.join(packages, 'core/src/index.ts') },
      {
        find: /^@objectstack\/service-knowledge$/,
        replacement: path.join(packages, 'services/service-knowledge/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-segmenter$/,
        replacement: path.join(packages, 'services/service-segmenter/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-settings$/,
        replacement: path.join(packages, 'services/service-settings/src/index.ts'),
      },
      { find: /^@objectstack\/knowledge-turso$/, replacement: path.join(packages, 'plugins/knowledge-turso/src/index.ts') },
      { find: /^@objectstack\/embedder-openai$/, replacement: path.join(packages, 'plugins/embedder-openai/src/index.ts') },
      { find: /^@objectstack\/types$/, replacement: path.join(packages, 'types/src/index.ts') },
      {
        find: /^@objectstack\/platform-objects\/(audit|system|identity)$/,
        replacement: path.join(packages, 'platform-objects/src/$1/index.ts'),
      },
      { find: /^@objectstack\/platform-objects$/, replacement: path.join(packages, 'platform-objects/src/index.ts') },
      // One anchored rule for every `@objectstack/spec` namespace: spec's
      // export map is uniform (`src/<ns>/index.ts`).
      { find: /^@objectstack\/spec\/([a-z-]+)$/, replacement: path.join(packages, 'spec/src/$1/index.ts') },
      { find: /^@objectstack\/spec$/, replacement: path.join(packages, 'spec/src/index.ts') },
    ],
  },
}));
