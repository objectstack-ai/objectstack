// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'path';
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
    environment: 'node',
    // This package had no vitest config at all, so every case ran under
    // vitest's 5000ms default — the structural hole #4856 could not cover
    // (it set per-package timeouts in each package's own vitest.config.ts,
    // and this package had none). The cases that build a REAL driver pay a
    // one-time `@objectstack/driver-sql` (knex) import inside the first case
    // that reaches it: measured idle that case runs ~1.1s
    // (datasource-pool-support "sqlite WITHOUT a pool"), leaving ~4.6x
    // headroom that a loaded merge-queue runner eats — the #6044 signature
    // (green on every PR branch, intermittently red only in queue full
    // builds). 60s reuses #4856's value rather than inventing a new number,
    // set at the config layer so future cases are covered on arrival.
    testTimeout: 60_000,
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Enforced by scripts/check-registry-log-declared.mjs.
    env: { OS_REGISTRY_LOG: 'warn' },
  },
  resolve: {
    // `@objectstack/core` became a VALUE import of this package's source when
    // the datasource-admin routes took on the platform's authentication floor
    // (#9391): they read the shared anonymous-deny decision and the shared
    // identity resolution from it. Without this alias that import would follow
    // the workspace link to `packages/core/dist/index.js` — a build artifact —
    // and every case in this package touching the guard would be reporting on
    // build state rather than on the source next to it. A dist merely BEHIND
    // rather than missing the symbol is the dangerous direction: the pin runs
    // GREEN against core's old behaviour with nothing in the output saying so,
    // which on an authentication path means a green suite over an unguarded
    // seam. `check:test-source-alias` is the gate; this is its intended repair
    // (alias the import, never widen the baseline).
    //
    // Array form with an anchored pattern, deliberately: the object form
    // matches by PREFIX, so a bare `@objectstack/core` entry would also swallow
    // `@objectstack/core/logger` and resolve it to `core/src/index.ts/logger`
    // (ENOTDIR). Same shape as `service-storage` and `service-knowledge`.
    // `@objectstack/metadata-core` became a VALUE import of this package's TEST
    // layer when its engine double adopted `assertEngineFindOnePredicate`
    // (objectstack#12068). Same reasoning as the entry above, and the same
    // direction of danger: unaliased it would follow the workspace link to
    // `packages/metadata-core/dist/index.js`, so the double would be pinned to
    // whatever the last build of that predicate emitted rather than to the
    // predicate sitting next to it — a green pin over a stale contract, which is
    // the one failure a contract pin exists to make impossible.
    // `@objectstack/objectql` and `@objectstack/platform-objects/system` became
    // TEST-layer imports with the walled credential-bind pin
    // (`datasource-secret-binder.walled.test.ts`), which runs the binder over a
    // real engine and the real `sys_secret` object. Same reasoning again:
    // unaliased, that pin would judge the engine's last build rather than the
    // walled bridge sitting in its source. `platform-objects` gets the explicit
    // subpath entry its non-uniform export map needs (the shape
    // `service-settings` uses).
    // `@objectstack/driver-odata` is a TEST-layer import of the OData draft
    // pin (`external-object-draft-odata-metadata.test.ts`, objectstack#27745),
    // which drives the real driver's introspection; aliased so the draft is
    // judged against the introspection in the driver's source.
    // `@objectstack/platform-objects/apps` is a TEST-layer import of the
    // #39058 Setup-group pin (`setup-nav-groups-39058.test.ts`), which folds the
    // real `SETUP_APP` and `SETUP_NAV_CONTRIBUTIONS`: aliased so the placement is
    // judged against the Setup shell in the checkout, with the same explicit
    // subpath entry as `/system` above.
    // `@objectstack/types/slug-han` names the fields of a Chinese table: aliased
    // so the names are judged against the rule in the checkout.
    alias: [
      { find: /^@objectstack\/types\/slug-han$/, replacement: path.resolve(__dirname, '../../types/src/slug-han.ts') },
      // The memory driver the default driver factory loads lazily: from source,
      // so a test's verdict is about the checkout, and so a test that reaches
      // that lazy load needs no module binding of a frozen driver (#6664's
      // census) to satisfy `check:test-source-alias`'s source reach.
      { find: /^@objectstack\/driver-memory$/, replacement: path.resolve(__dirname, '../../drivers/driver-memory/src/index.ts') },
      { find: /^@objectstack\/driver-odata$/, replacement: path.resolve(__dirname, '../../drivers/driver-odata/src/index.ts') },
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      { find: /^@objectstack\/metadata-core$/, replacement: path.resolve(__dirname, '../../metadata-core/src/index.ts') },
      { find: /^@objectstack\/objectql$/, replacement: path.resolve(__dirname, '../../objectql/src/index.ts') },
      { find: /^@objectstack\/platform-objects\/system$/, replacement: path.resolve(__dirname, '../../platform-objects/src/system/index.ts') },
      { find: /^@objectstack\/platform-objects\/apps$/, replacement: path.resolve(__dirname, '../../platform-objects/src/apps/index.ts') },
    ],
  },
}));
