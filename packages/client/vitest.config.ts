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
    // #13517 / #15425: quiet the SchemaRegistry's per-item registration
    // chatter — the engine's OWN `OS_REGISTRY_LOG` seam
    // (`SchemaRegistryOptions.logLevel` / `REGISTRY_LOG_LEVELS`, objectql's
    // registry.ts), not a change to its shipped 'info' default and not a
    // library that sniffs `process.env.VITEST`. This suite constructs bare
    // registries in `packages-write-envelope.test.ts`, so every case pays a
    // `[Registry] Registered …` line per registered item. The ADR-0005
    // `[Registry] Collision` diagnostics go through a bare `console.warn` the
    // level never gates, so a real shadowing still speaks here.
    // Enforced by scripts/check-registry-log-declared.mjs.
    env: { OS_REGISTRY_LOG: 'warn' },
    // Exclude integration tests that require a running server
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'tests/integration/**',
    ],
    environment: 'node',
  },
  resolve: {
    // [commit cf71d73f8] Both entries exist for `meta-delete-item-carriers.test.ts`, the
    // suite here that drives the REAL reset door: it boots
    // `ObjectStackProtocolImplementation` and registers the real
    // `sys_metadata*` object definitions, so it imports two sibling packages as
    // VALUES.
    //
    // Unaliased, those specifiers resolve through the workspace link to
    // `dist/` — a BUILD ARTIFACT — which would make this suite's verdict a
    // function of build state rather than of the source in the checkout. The
    // loud failure (a missing export) is the mild half; a dist merely BEHIND
    // lets the suite run GREEN against the producer's old behaviour with
    // nothing in the output saying so, and this suite's whole job is to assert
    // what the door and the protocol do with a carrier the client now sends.
    // `pnpm check:test-source-alias` refuses exactly that.
    //
    // Array form with anchored patterns, deliberately: the object form matches
    // by PREFIX, so a bare key with a FILE replacement would also swallow any
    // subpath and resolve it to `…/src/index.ts/<subpath>` (ENOTDIR) at run
    // time, in a config that looks right.
    alias: [
      {
        find: /^@objectstack\/metadata-core$/,
        replacement: path.resolve(__dirname, '../metadata-core/src/index.ts'),
      },
      {
        find: /^@objectstack\/metadata-protocol$/,
        replacement: path.resolve(__dirname, '../metadata-protocol/src/index.ts'),
      },
      // [#12104] The three producers `analytics-automation-json-erasure.test.ts`
      // DRIVES to measure what the five `return res.json()` methods really
      // resolve to. Same reason as the pair above, plus one specific to that
      // suite: its whole claim is "the annotation matches what the producer
      // sends", so it must read the producer IN THIS CHECKOUT. Against `dist/`
      // a producer whose envelope had already changed in source would keep the
      // suite green on the old shape — certifying a declaration that is by then
      // false, which is precisely the failure the annotations exist to prevent.
      {
        find: /^@objectstack\/rest$/,
        replacement: path.resolve(__dirname, '../rest/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-analytics$/,
        replacement: path.resolve(__dirname, '../services/service-analytics/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-automation$/,
        replacement: path.resolve(__dirname, '../services/service-automation/src/index.ts'),
      },
      // [#16534] `auth-rotated-session-token.test.ts` drives the SDK's
      // credential bookkeeping against the REAL better-auth pipeline, so it
      // takes VALUE imports on the server that rotates the session
      // (`AuthManager`) and on the identity object definitions that pipeline
      // stores its rows in. Same reason as every entry above — a unit pin is a
      // verdict about the SOURCE in this checkout, and `check:test-source-alias`
      // dictates exactly this remedy because its `KNOWN_UNALIASED_TEST_IMPORTS`
      // registry is ⛔ SHRINK-ONLY. Anchored (`^…$`, array form) so neither
      // entry can swallow a subpath specifier and resolve it THROUGH a file.
      {
        find: /^@objectstack\/plugin-auth$/,
        replacement: path.resolve(__dirname, '../plugins/plugin-auth/src/index.ts'),
      },
      {
        find: /^@objectstack\/platform-objects\/identity$/,
        replacement: path.resolve(__dirname, '../platform-objects/src/identity/index.ts'),
      },
    ],
  },
}));
