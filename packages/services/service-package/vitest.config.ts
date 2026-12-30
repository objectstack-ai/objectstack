// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// This config exists for four settings; everything else stays on vitest's
// defaults, deliberately — a key added here re-specifies behaviour for every
// test file in the package (packages/cli/vitest.config.ts's header records the
// incident that taught that).
import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { memoryBackedTmpEnv } from '../../../scripts/vitest-memory-tmp.mjs';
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
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Enforced by scripts/check-registry-log-declared.mjs.
    // TMPDIR on /dev/shm when it is writable (#27306;
    // scripts/vitest-memory-tmp.mjs): the two tests that open a SQLite file do
    // it in an `mkdtemp` under it. Measured beside four `dd … conv=fsync`
    // writers on the same disk: green in that run, but the slowest case went
    // from 0.17 s idle to 3.04 s, 61% of its 5 s budget, for no change in the
    // code; with TMPDIR there, under the same writers, 0.15 s.
    env: { OS_REGISTRY_LOG: 'warn', ...memoryBackedTmpEnv() },
  },
  resolve: {
    // `hydration-convert-forward.test.ts` boots the REAL engine, protocol and
    // driver, so its verdict must be about the source in this checkout, never
    // a sibling's `dist/` (`pnpm check:test-source-alias`). ANCHORED regex,
    // array form: a bare string `find` matches by PREFIX and would swallow a
    // subpath into `…/src/index.ts/<sub>`.
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      { find: /^@objectstack\/objectql$/, replacement: path.resolve(__dirname, '../../objectql/src/index.ts') },
      { find: /^@objectstack\/metadata-protocol$/, replacement: path.resolve(__dirname, '../../metadata-protocol/src/index.ts') },
      { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(__dirname, '../../drivers/driver-sql/src/index.ts') },
      // The install-refusal pins read the boundary's status-to-code mapping
      // (`standardErrorCodeForHttpStatus`) from the source, like the rest.
      { find: /^@objectstack\/spec\/api$/, replacement: path.resolve(__dirname, '../../spec/src/api/index.ts') },
      // The boot's platform-created-pair line reads the pairing rules
      // (`customizationBasePackageId`, `customizationNamespace`) from the source.
      { find: /^@objectstack\/spec\/kernel$/, replacement: path.resolve(__dirname, '../../spec/src/kernel/index.ts') },
    ],
  },
}));
