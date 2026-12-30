// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { workspaceDistWithoutSourceMaps } from '../../../scripts/vitest-workspace-dist-maps.mjs';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export default withSharedTestLimits(defineConfig({
  // [#39940] Memory. Whole suite, `VITEST_MAX_WORKERS=3`, RSS summed over the
  // vitest process tree: 4.41 GB with the workspace `dist/` maps, 2.74 GB
  // without. The plugin's header says why.
  plugins: [workspaceDistWithoutSourceMaps()],
  test: {
    // A late console.* must not redden a green suite: the boot test starts a
    // whole kernel, whose logger can write after teardown. Mechanism and
    // measured costs: examples/app-showcase/vitest.config.ts; enforced
    // repo-wide by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
    // Quiet the registry's per-item registration chatter — the engine's own
    // `OS_REGISTRY_LOG` seam, not a change to its shipped default. Enforced by
    // scripts/check-registry-log-declared.mjs.
    env: { OS_REGISTRY_LOG: 'warn' },
  },
  resolve: {
    // Every workspace package these tests import resolves to its SOURCE, so a
    // verdict here is about the checkout, never about whatever `dist/` was last
    // built (`pnpm check:test-source-alias`). Anchored, array form: a bare
    // string key matches by prefix and would swallow the subpaths.
    alias: [
      { find: /^@objectstack\/connector-openapi$/, replacement: path.resolve(HERE, '../../connectors/connector-openapi/src/index.ts') },
      { find: /^@objectstack\/spec$/, replacement: path.resolve(HERE, '../../spec/src/index.ts') },
      { find: /^@objectstack\/spec\/data$/, replacement: path.resolve(HERE, '../../spec/src/data/index.ts') },
      { find: /^@objectstack\/spec\/integration$/, replacement: path.resolve(HERE, '../../spec/src/integration/index.ts') },
      { find: /^@objectstack\/spec\/kernel$/, replacement: path.resolve(HERE, '../../spec/src/kernel/index.ts') },
      { find: /^@objectstack\/spec\/marketplace$/, replacement: path.resolve(HERE, '../../spec/src/marketplace/index.ts') },
      { find: /^@objectstack\/verify$/, replacement: path.resolve(HERE, '../../verify/src/index.ts') },
    ],
  },
}));
