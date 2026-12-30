// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'path';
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
    environment: 'node',
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Enforced by scripts/check-registry-log-declared.mjs.
    env: { OS_REGISTRY_LOG: 'warn' },
  },
  resolve: {
    // Commit 8c65046e4 pinned this package's three engine doubles to the producer-side
    // dispatch predicates, which meant taking `@objectstack/metadata-core` as a
    // devDependency — this package previously depended on neither home of the
    // predicate. That import is a VALUE import, and `@objectstack/metadata-core`
    // resolves through its `exports` to `dist/`, so without this alias the pins
    // would be judging metadata-core's BUILD ARTIFACT rather than the source in
    // the checkout.
    //
    // The dangerous half is not a loud error. `assertEngineDeleteDispatch` /
    // `assertEngineUpdateDispatch` ARE the contract these doubles are pinned to;
    // a dist merely BEHIND rather than missing them lets every pin here run
    // GREEN against the predicate's old behaviour, with nothing in the output
    // saying so — a gate reporting on the wrong tree, which is the exact shape
    // check-engine-double-contract exists to prevent one layer down.
    //
    // Turbo already orders `test` after `^build`, so `turbo run test` was never
    // the exposed path. The exposed ones are `pnpm test` inside this package,
    // `vitest run <file>`, an editor runner, or an agent in a tree built at an
    // older commit.
    //
    // Array form with an anchored pattern, deliberately: the OBJECT form matches
    // by prefix, so a bare `@objectstack/metadata-core` key would also swallow
    // any subpath and resolve it to `…/src/index.ts/<subpath>` (ENOTDIR) — a
    // config that looks right and fails at run time. Same shape as
    // `plugin-sharing`'s.
    //
    // The second entry is for `canonical-expression-envelopes.test.ts` (#12269)
    // — the only suite here that imports `@objectstack/lint` as a VALUE. It
    // runs the shared canonical-envelope detector
    // (`auditPageExpressionEnvelopes`) over this package's own `Page` export.
    // Unaliased, that specifier resolves through `exports` to `lint/dist`, and
    // the failure mode is the same silent one the note above describes: a dist
    // merely BEHIND lets this gate run GREEN against the detector's old
    // behaviour, while the gate's whole purpose is to run the CURRENT detector
    // over the CURRENT page. Anchored for a second reason here — `@objectstack/lint`
    // exports a `./runtime` subpath, and the object form would swallow it and
    // resolve it to `…/lint/src/index.ts/runtime` (ENOTDIR) at run time.
    //
    // The `/testing` entry is for `stdio-data-bridge.object-schema-mask.test.ts`,
    // which drives the stdio exit through the shared ADR-0106 case table: the
    // table is a VALUE import too, and judging this transport against a stale
    // build of it would be the same silent wrong-tree verdict.
    //
    // The `@objectstack/objectql` entry is for `connect-agent-account-nav.test.ts`
    // (#39058), which folds the Setup half of the bundle through the real
    // `SchemaRegistry` to pin the entry's own permission gate on the wire:
    // judged against the fold in the checkout, not a build of it.
    //
    // The `@objectstack/objectql/core` entry (the lean engine entry, ADR-0076)
    // is for `mcp-validate-expression.test.ts`, which provisions the search
    // companion with the engine's own `provisionSearchCompanion` and reads its
    // name from `SEARCH_COMPANION_FIELD`: VALUE imports, judged against the
    // source in the checkout, not a build of it. Only the test loads the
    // engine; the tool reads the name from `@objectstack/spec/data`.
    //
    // The `@objectstack/rest` entry is for the stdio bridge's dataset loader
    // (ADR-0149 D2), which localizes the saved datasets with the REST
    // package's `translateMetaList`: a VALUE import every stdio-bridge suite
    // reaches, judged against the translator in the checkout, not a build of it.
    // The `@objectstack/service-analytics` entry is for that loader's suite,
    // whose stand-in executor matches terms with the platform's own
    // `matchDatasetTerms`, judged against the matcher in the checkout.
    alias: [
      { find: /^@objectstack\/metadata-core$/, replacement: path.resolve(__dirname, '../metadata-core/src/index.ts') },
      { find: /^@objectstack\/metadata-core\/testing$/, replacement: path.resolve(__dirname, '../metadata-core/src/testing.ts') },
      { find: /^@objectstack\/lint$/, replacement: path.resolve(__dirname, '../lint/src/index.ts') },
      { find: /^@objectstack\/objectql$/, replacement: path.resolve(__dirname, '../objectql/src/index.ts') },
      { find: /^@objectstack\/objectql\/core$/, replacement: path.resolve(__dirname, '../objectql/src/core.ts') },
      { find: /^@objectstack\/rest$/, replacement: path.resolve(__dirname, '../rest/src/index.ts') },
      { find: /^@objectstack\/service-analytics$/, replacement: path.resolve(__dirname, '../services/service-analytics/src/index.ts') },
      // The shared document extractor `read_file` reads through: its pins here
      // (the caps, the budget, the cap on reads in flight) judge the extractor
      // in the checkout, never a build of it. Under the source the pool finds
      // no built worker beside it, so every read here runs in-process; the
      // worker pins live beside the pool in `packages/core`.
      { find: /^@objectstack\/core\/document-text$/, replacement: path.resolve(__dirname, '../core/src/document-text.ts') },
      // [ADR-0160 D4] The protocol, so `get_record_context`'s pack
      // listing is read off the real `ObjectStackProtocolImplementation` in the
      // checkout, decorations included, never a build of it.
      { find: /^@objectstack\/metadata-protocol$/, replacement: path.resolve(__dirname, '../metadata-protocol/src/index.ts') },
      // …over a real store: an in-memory SQLite `SqlDriver` backs the `sys_metadata` read the protocol's listing makes.
      { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(__dirname, '../drivers/driver-sql/src/index.ts') },
      // [ADR-0160] The record-context executor, so `get_record_context`'s transport parity runs the real one.
      { find: /^@objectstack\/service-record-context$/, replacement: path.resolve(__dirname, '../services/service-record-context/src/index.ts') },
      // [ADR-0161 K9] The knowledge tool's one definition and executor, so `search_knowledge`'s transport parity runs the real ones.
      { find: /^@objectstack\/service-knowledge$/, replacement: path.resolve(__dirname, '../services/service-knowledge/src/index.ts') },
    ],
  },
}));
