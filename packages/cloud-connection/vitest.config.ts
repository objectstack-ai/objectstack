// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../qa/vitest-filter-preflight/src/shared-test-limits.js';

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
    // default. Enforced by scripts/check-registry-log-declared.mjs, which
    // selects this suite since the install-local uninstall suite constructs a
    // real `SchemaRegistry` (#28511).
    env: { OS_REGISTRY_LOG: 'warn' },
  },
  resolve: {
    // Two entries. The first is for `canonical-expression-envelopes.test.ts`
    // (#11480) — the only suite here that imports `@objectstack/lint` as a
    // VALUE; the second is explained beside it below. The first runs the
    // shared canonical-envelope detector (`auditPageExpressionEnvelopes`) over
    // this package's own `Page` exports.
    //
    // Unaliased, that specifier resolves through `exports` to `lint/dist` — a
    // BUILD ARTIFACT — which would make the gate a verdict about build state
    // rather than about the source next to it (`pnpm check:test-source-alias`,
    // #7668/#7778). The loud failure (missing export) is the mild half; a dist
    // merely BEHIND lets the gate run GREEN against the detector's old
    // behaviour with nothing in the output saying so — and this suite's whole
    // purpose is to run the CURRENT detector over the CURRENT pages.
    //
    // Array form with an anchored pattern, deliberately, and here that is
    // load-bearing rather than stylistic: `@objectstack/lint` exports a second
    // subpath (`./runtime`), and the object form matches by PREFIX, so a bare
    // `@objectstack/lint` key with a FILE replacement would also swallow
    // `@objectstack/lint/runtime` and resolve it to `…/lint/src/index.ts/runtime`
    // — `ENOTDIR`, at run time, in a config that reads as correct. Same shape
    // as `packages/platform-objects`'s config (the reference consumer of this
    // detector), `packages/rest`'s (#7955) and `service-storage`'s (#7778).
    alias: [
      {
        find: /^@objectstack\/lint$/,
        replacement: path.resolve(__dirname, '../lint/src/index.ts'),
      },
      // [ADR-0164 D1, point 1] The install door asks the customer-agent bounds
      // through `@objectstack/lint/runtime` (step 1c-agent-bounds), so the
      // install-local suites judge THIS checkout's bounds, not a `lint/dist`
      // that may be behind it. Anchored, same reason as the entry above.
      {
        find: /^@objectstack\/lint\/runtime$/,
        replacement: path.resolve(__dirname, '../lint/src/runtime.ts'),
      },
      // [ADR-0164 D1, point 1] Step 1c-agent-bounds reads a multi-package
      // artifact's residual through `unclaimedTopLevel`, so the install-local
      // suites judge THIS checkout's residual rule, not a `metadata/dist` that
      // may be behind it. Anchored, same reason as the entries above
      // (`@objectstack/metadata` exports `./node` and other subpaths).
      {
        find: /^@objectstack\/metadata$/,
        replacement: path.resolve(__dirname, '../metadata/src/index.ts'),
      },
      // The fake engine in `marketplace-install-local-purge.test.ts` opens its
      // `delete` with `assertEngineDeleteDispatch` (`check:engine-double-contract`):
      // the double must be held to the dispatch contract in THIS checkout, not
      // to a `metadata-core/dist` that may be behind it. Anchored, same reason
      // as the entry above (`@objectstack/metadata-core` exports `./testing`).
      {
        find: /^@objectstack\/metadata-core$/,
        replacement: path.resolve(__dirname, '../metadata-core/src/index.ts'),
      },
      // [ADR-0131 D6] The install door now imports VALUES from the protocol —
      // the `unmanaged` mode's walled-posture refusal, the read-only-package
      // predicate and the client-facing sentence rule — so the install-local
      // suites judge the door against the protocol in THIS checkout, not a
      // `metadata-protocol/dist` that may be behind it. Anchored, same reason
      // as the entries above.
      {
        find: /^@objectstack\/metadata-protocol$/,
        replacement: path.resolve(__dirname, '../metadata-protocol/src/index.ts'),
      },
      // [#15204 W2] The install-local door reads a manifest's catalog
      // declarations through `declaredSecurityCatalogNames`, so every suite
      // that imports the plugin judges THIS checkout's engine reading, not an
      // `objectql/dist` that may be behind it. Anchored: `@objectstack/objectql`
      // exports a `./core` subpath.
      {
        find: /^@objectstack\/objectql$/,
        replacement: path.resolve(__dirname, '../objectql/src/index.ts'),
      },
      // [#15204 6b-2, ADR-0090 D5] The install-local uninstall captures the
      // package's permission-set names through `captureUninstallDeclared`, so
      // every suite that imports the plugin judges THIS checkout's capture, not
      // a `metadata-protocol/dist` that may be behind it. Anchored like the
      // entries above, though the package exports only `.` today.
      {
        find: /^@objectstack\/metadata-protocol$/,
        replacement: path.resolve(__dirname, '../metadata-protocol/src/index.ts'),
      },
      // [ADR-0126 §6 wall 3] The access upgrade suite runs the door against
      // the security plugin's REAL check (`createAccessUpgradeCheck`), so it
      // judges THIS checkout's comparison, not a `plugin-security/dist` that
      // may be behind it. Anchored like the entries above.
      {
        find: /^@objectstack\/plugin-security$/,
        replacement: path.resolve(__dirname, '../plugins/plugin-security/src/index.ts'),
      },
      // A kernel that composes SecurityPlugin boots only with an enforcing
      // record-sharing service, so the hot-resync suite mounts the REAL
      // `SharingServicePlugin` beside it. Anchored like the entries above.
      {
        find: /^@objectstack\/plugin-sharing$/,
        replacement: path.resolve(__dirname, '../plugins/plugin-sharing/src/index.ts'),
      },
      // [#27627] `runtime-config-etag.test.ts` drives the per-request
      // Server-Timing gate the route opens for an admin (`allowPerfDisclosure`),
      // so it judges THIS checkout's gate, not an `observability/dist` that may
      // be behind it. Anchored like the entries above.
      {
        find: /^@objectstack\/observability$/,
        replacement: path.resolve(__dirname, '../observability/src/index.ts'),
      },
      // [#30323] The sample-data count door refuses an unknown query parameter
      // with REST's shared sentence (`unknownQueryParamRefusalMessage`), so the
      // suites that drive it judge THIS checkout's sentence, not a
      // `rest/dist` that may be behind it. Anchored like the entries above.
      {
        find: /^@objectstack\/rest$/,
        replacement: path.resolve(__dirname, '../rest/src/index.ts'),
      },
      // [#31554] The shared binding credential suites run the ledger over a
      // real engine: a SQL driver, the `sys_secret` object the engine seals
      // into, and the local crypto provider. Each judges THIS checkout's
      // driver, object and cipher, not a `dist` that may be behind them.
      // Anchored like the entries above (`@objectstack/platform-objects`
      // exports subpaths).
      {
        find: /^@objectstack\/driver-sql$/,
        replacement: path.resolve(__dirname, '../drivers/driver-sql/src/index.ts'),
      },
      {
        find: /^@objectstack\/platform-objects$/,
        replacement: path.resolve(__dirname, '../platform-objects/src/index.ts'),
      },
      // The object translation bundle picks the current English source through
      // `withSourceFallback` (`src/translations/index.ts`), so the served-label
      // suite judges THIS checkout's rule. Anchored like the entries above.
      {
        find: /^@objectstack\/platform-objects\/apps$/,
        replacement: path.resolve(__dirname, '../platform-objects/src/apps/index.ts'),
      },
      {
        find: /^@objectstack\/service-settings$/,
        replacement: path.resolve(__dirname, '../services/service-settings/src/index.ts'),
      },
      // [#31554] The plugin picks its credential store with the cluster
      // service's own multi-replica predicate (`declaresMultiNode`,
      // `isInProcessClusterDriver`), so the suites judge THIS checkout's
      // predicate, not a `service-cluster/dist` that may be behind it.
      // Anchored: `@objectstack/service-cluster` exports `./testing`.
      {
        find: /^@objectstack\/service-cluster$/,
        replacement: path.resolve(__dirname, '../services/service-cluster/src/index.ts'),
      },
    ],
  },
  // Discovery is untouched — but this file is NOT "the alias and nothing else".
  // The `test` block above carries two keys, a run-exit fix
  // (`disableConsoleIntercept`, #10374) and the registry log level (`env`,
  // #13517), and neither is a discovery key: no `include`,
  // `exclude` or `dir` is set anywhere here, so this package's suite is still
  // discovered on vitest's defaults, as it was before this file existed.
  //
  // Narrowing `include` here would silently drop cases while the gate this file
  // answers stayed green: `canonical-expression-envelopes.test.ts` (#11480) —
  // the one suite the alias exists for — reads its population from disk, by
  // scanning `src/` for `export const X: Page =` and flooring the count, so it
  // would keep auditing this package's pages and reporting green while
  // every other suite here, discovered by vitest, simply stopped running.
  //
  // The two claims this paragraph replaces — that this file carried no `test`
  // block, and that the alias was its sole effect — were true when it was
  // authored (#11480), and were falsified in place when the disarm landed ABOVE
  // them and left them standing (#10374/#13522). Deleting or rewriting this
  // config now costs the disarm as well as the alias. Paraphrased rather than
  // quoted, so a census grep for the retired wording does not land back on this
  // file (commit 7ce3154e6).
}));
