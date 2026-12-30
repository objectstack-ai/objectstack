// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

export default withSharedTestLimits(defineConfig({
  resolve: {
    // [#8570] `record-lock-batch-row-status.integration.test.ts` drives the
    // REAL lock hook through the REAL bulk-write loops, so it imports
    // `@objectstack/metadata-protocol` as a value. That specifier resolves
    // through `exports` to `dist/` — a build artifact — which would make the
    // pin a verdict about build state rather than about the source in the
    // checkout (`pnpm check:test-source-alias`, #7668/#7778). Aliased to
    // source, which is that gate's prescribed fix; registering the package as
    // an unaliased importer is explicitly NOT (the registry is shrink-only).
    //
    // ANCHORED regex, array form: a bare string `find` matches by PREFIX, so
    // with a FILE replacement it would also swallow any subpath and resolve it
    // to `…/metadata-protocol/src/index.ts/<subpath>` — `ENOTDIR`, at run
    // time, from a config that reads as correct.
    alias: [
      // [#10101] The shared platform-row resolver's home — aliased to source
      // for the same #7668/#7778 reason as the metadata-protocol entry below
      // (`pnpm check:test-source-alias` is the gate).
      {
        find: /^@objectstack\/metadata-core$/,
        replacement: path.resolve(__dirname, '../../metadata-core/src/index.ts'),
      },
      {
        find: /^@objectstack\/metadata-protocol$/,
        replacement: path.resolve(__dirname, '../../metadata-protocol/src/index.ts'),
      },
      // [#22387] `sys-approval-request-attached-on-read.test.ts` runs this
      // package's shipped action predicates through the shared validator
      // (`validateStackExpressions`, `runAuthoringRules('build')`, the object
      // save door), so the verdict must be the CURRENT rule's, not a `lint/dist`
      // build's — same #7668/#7778 reason as the two entries above. Anchored:
      // `@objectstack/lint` also exports `./runtime` and `./rule-explanations`,
      // which a prefix match would resolve through this FILE (`ENOTDIR`).
      {
        find: /^@objectstack\/lint$/,
        replacement: path.resolve(__dirname, '../../lint/src/index.ts'),
      },
      // [#24978] `approval-notification-keyed-text.integration.test.ts` hands
      // the REAL approval notifications to the REAL messaging service, which
      // renders them per recipient at delivery — so the verdict must be the
      // current renderer's, not a `service-messaging/dist` build's. Same
      // #7668/#7778 reason as the entries above; anchored, as they are.
      {
        find: /^@objectstack\/service-messaging$/,
        replacement: path.resolve(__dirname, '../../services/service-messaging/src/index.ts'),
      },
      // [#34730] `approval-requested-slack-dm.integration.test.ts` sends the
      // DM through connector-slack's REAL client, stubbed at the HTTP
      // boundary — the current client's verdict, not a `dist` build's.
      {
        find: /^@objectstack\/connector-slack$/,
        replacement: path.resolve(__dirname, '../../connectors/connector-slack/src/index.ts'),
      },
    ],
  },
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
    env: { OS_REGISTRY_LOG: 'warn' },
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Enforced by scripts/check-registry-log-declared.mjs, which
    // reads this suite as engine-booting since
    // `stored-process-package-backfill.test.ts` resolves flow names through a
    // real `SchemaRegistry` (ADR-0150 D3, #31684).
    env: { OS_REGISTRY_LOG: 'warn' },
  },
}));
