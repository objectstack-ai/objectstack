// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

const here = path.dirname(fileURLToPath(import.meta.url));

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
    testTimeout: 10_000,
    alias: [
      // The human-user predicate agreement pin drives plugin-security's
      // `bootstrapPlatformAdmin` to read its hand-spelled `isHumanUser`. A pin
      // is a verdict about the SOURCE in this checkout, so the specifier
      // resolves to `src/` rather than to a `dist/` that may predate the edit
      // under test. Anchored (`^…$`, array form) so the entry cannot swallow
      // subpath specifiers.
      {
        find: /^@objectstack\/plugin-security$/,
        replacement: path.resolve(here, '../plugin-security/src/index.ts'),
      },
      // A kernel that composes SecurityPlugin boots only with an enforcing
      // record-sharing service, so the suites that boot one mount the REAL
      // `SharingServicePlugin` beside it. Same reason and the same anchoring
      // as the entry above.
      {
        find: /^@objectstack\/plugin-sharing$/,
        replacement: path.resolve(here, '../plugin-sharing/src/index.ts'),
      },
      // [#14762] `auth-manager.ts` takes a VALUE import on
      // `@objectstack/service-messaging` (`normalizeRecipientLocale`). Same
      // reason as the entry above, and the same anchoring: a unit test is a
      // verdict about the SOURCE in this checkout, so the specifier must not
      // resolve to a `dist/` that may predate the edit under test.
      {
        find: /^@objectstack\/service-messaging$/,
        replacement: path.resolve(here, '../../services/service-messaging/src/index.ts'),
      },
      // [#15136] `session-positions-security-axis.test.ts` takes a VALUE
      // import on `@objectstack/formula` (`celEngine`) — the real CEL engine
      // the server evaluates formulas and RLS with. Same reason and the same
      // anchoring as the two entries above. `check:test-source-alias` reports
      // a new artifact import here as a finding and dictates this remedy: its
      // `KNOWN_UNALIASED_TEST_IMPORTS` registry is ⛔ SHRINK-ONLY, so aliasing
      // the specifier is the fix and a new registry row is not.
      {
        find: /^@objectstack\/formula$/,
        replacement: path.resolve(here, '../../formula/src/index.ts'),
      },
      // [#22257] `auth-settings-seeded-boot.pin.test.ts` boots the REAL
      // `SettingsServicePlugin` beside `AuthPlugin`: the pre-bind window it
      // pins is that plugin's bind hook and that service's reporter. Same
      // reason and the same anchoring as the entries above.
      {
        find: /^@objectstack\/service-settings$/,
        replacement: path.resolve(here, '../../services/service-settings/src/index.ts'),
      },
      // [#24061] `auth-prelude-query-count.pin.test.ts` counts the reads the
      // `/auth/me/*` faces' execution-context resolver issues — that resolver
      // (`makeExecutionContextResolver`) is the subject, so it is read from
      // SOURCE. Same reason and the same anchoring as the entries above.
      {
        find: /^@objectstack\/plugin-hono-server$/,
        replacement: path.resolve(here, '../plugin-hono-server/src/index.ts'),
      },
      // `rate-limit-storage.shared-redis.test.ts` composes a replica's cache:
      // the cluster plugin with the REAL redis driver, then the REAL
      // `CacheServicePlugin`, whose adapter choice is the subject. Same reason
      // and the same anchoring as the entries above (`service-cluster`
      // publishes a `/testing` subpath the anchor must not swallow). All three
      // through source also keeps ONE instance of `@objectstack/service-cluster`
      // — the one the driver registers into and `defineCluster()` reads.
      {
        find: /^@objectstack\/service-cache$/,
        replacement: path.resolve(here, '../../services/service-cache/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-cluster$/,
        replacement: path.resolve(here, '../../services/service-cluster/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-cluster-redis$/,
        replacement: path.resolve(here, '../../services/service-cluster-redis/src/index.ts'),
      },
    ],
  },
}));
