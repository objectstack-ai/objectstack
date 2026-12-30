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
  },
  resolve: {
    // This package had no vitest config at all, so `@objectstack/core` resolved
    // through the workspace link to `packages/core/dist/index.js` — a BUILD
    // ARTIFACT. That made the verdict of every unit pin here a function of
    // build state rather than of source, and #7668 is what that costs: all 17
    // cases of `attachment-access-hooks.test.ts` — the only executable guard on
    // the #4757 predicate-less unscoped-multi-delete refusal, which cannot be
    // expressed over REST — errored with `TypeError:
    // withoutOperationPrivateKeys is not a function` against a prebuilt tree
    // whose core dist predated that export. The source was correct the whole
    // time (`packages/core/src/security/operation-private-keys.ts`).
    //
    // The dangerous half is not the loud error. A dist that is merely BEHIND
    // rather than missing the symbol lets a pin run GREEN against core's old
    // behaviour — a passing test that is not testing the code in the checkout,
    // and nothing in the output says so.
    //
    // Turbo already orders the build correctly (`test` dependsOn `^build`), so
    // `turbo run test` was never the failing path and needed no change. Every
    // OTHER way of running this suite was: `pnpm test` inside the package,
    // `vitest run <file>`, an editor runner, or a QA agent in a tree built at
    // an older commit. Those are exactly the paths a pin gets re-run on while
    // someone is changing core — i.e. when it most needs to be telling the
    // truth. Ordering cannot fix that; removing the artifact from the path can.
    //
    // Aliasing is graph-wide, so the packages still loaded from dist (spec,
    // observability, platform-objects, objectql) resolve to this same single
    // core instance rather than a second copy — the shared tsup config
    // externalizes workspace deps, so none of them inline one.
    //
    // Array form with an anchored pattern, deliberately: the object form
    // matches by PREFIX, so a bare `@objectstack/core` entry would also swallow
    // `@objectstack/core/logger` and resolve it to `core/src/index.ts/logger`
    // (ENOTDIR). Same reasoning, and same shape, as `service-knowledge`'s
    // config.
    // `@objectstack/driver-sql` joins it for the same reason (#11427): the
    // hydration/download agreement pin drives a REAL engine over a real driver
    // — sqlite `:memory:`, the project's ruled test backend (#5499 froze
    // investment in the in-memory driver, #5704 migrated the test backends) —
    // and a driver read from `dist/` would make that pin a verdict about build
    // state rather than about the source beside it.
    //
    // `@objectstack/objectql` is deliberately NOT aliased here — it is a
    // registered entry in `KNOWN_UNALIASED_TEST_IMPORTS`
    // (`scripts/check-test-source-alias.mjs`), so this package's tests resolve
    // the engine through its `exports` to `dist/`. That is load-bearing rather
    // than incidental: it is what lets an ablation of engine source, rebuilt,
    // actually change what these tests observe.
    //
    // Anchored patterns in array form, per the note above: a bare key whose
    // replacement is a FILE swallows the package's subpaths.
    //
    // `@objectstack/plugin-audit` joins them for the same reason (#23306): the
    // attach verb's pins run its REAL `enable.files` gate on the
    // `sys_attachment` insert, and a gate read from `dist/` would make those
    // pins a verdict about build state.
    //
    // `@objectstack/service-cluster` joins them for the same reason
    // (cloud#3814): the plugin asks its `declaresMultiReplicaOnRedis` whether
    // a local root is refused under declared replicas, and that predicate read
    // from `dist/` would make those pins a verdict about build state.
    //
    // `@objectstack/service-settings` joins them for the same reason: the
    // built-in upload bound is pinned equal to the storage manifest's declared
    // `max_upload_mb` default, and a manifest read from `dist/` would make that
    // drift pin a verdict about build state.
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(__dirname, '../../drivers/driver-sql/src/index.ts') },
      { find: /^@objectstack\/plugin-audit$/, replacement: path.resolve(__dirname, '../../plugins/plugin-audit/src/index.ts') },
      // [#36506] The never-listening route table `attachment-door-member.ts`
      // serves the attachment doors on for a kernel with no `http.server`: to
      // source, so the suite's verdict is about the checkout.
      { find: /^@objectstack\/plugin-hono-server$/, replacement: path.resolve(__dirname, '../../plugins/plugin-hono-server/src/index.ts') },
      { find: /^@objectstack\/service-cluster$/, replacement: path.resolve(__dirname, '../service-cluster/src/index.ts') },
      { find: /^@objectstack\/service-settings$/, replacement: path.resolve(__dirname, '../service-settings/src/index.ts') },
    ],
  },
}));
