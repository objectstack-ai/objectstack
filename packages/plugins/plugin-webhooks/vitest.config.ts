// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * [#10772] This package had no vitest config until
 * `plugin-shutdown-stops-auto-enqueuer.test.ts` needed a REAL kernel to prove
 * that `await kernel.shutdown()` reaches `WebhookOutboxPlugin.destroy()`. That
 * is the package's first VALUE import of `@objectstack/core` — the plugin's own
 * `import type { Plugin, PluginContext }` is erased before resolution and so was
 * never a hazard — and an unaliased value import resolves through `exports` to
 * `core/dist`, which would make the verdict a function of build state rather
 * than of the source in the checkout.
 *
 * `pnpm check:test-source-alias` reds on exactly that and names this remedy:
 * alias it to source rather than widen `KNOWN_UNALIASED_TEST_IMPORTS`, which is
 * shrink-only.
 *
 * ANCHORED regex, array form, deliberately. A bare string `find` matches by
 * PREFIX, so with a FILE replacement it would also swallow the published
 * `@objectstack/core/logger` subpath and resolve it to
 * `…/core/src/index.ts/logger` — `ENOTDIR`, at run time, from a config that
 * reads as correct. Anchoring leaves that subpath to `exports`, where it
 * belongs.
 *
 * `test` is deliberately left unset: this package's `test` script is a bare
 * `vitest run` and was relying on the defaults, so declaring any of them here
 * would silently narrow what the suite collects.
 */
export default defineConfig({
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
    // reads this suite as engine-booting since `declared-webhooks.test.ts`
    // resolves declared webhook names through a real `SchemaRegistry`
    // (ADR-0150 D3).
    env: { OS_REGISTRY_LOG: 'warn' },
  },
    resolve: {
        alias: [
            { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
            // The outbound-request guard the boot census judges stored targets
            // with. Same reason and anchoring as the `core` entry above.
            { find: /^@objectstack\/core\/egress$/, replacement: path.resolve(__dirname, '../../core/src/egress.ts') },
            // [#12642] The i18n provenance seam. This package's translation
            // barrel passes its committed `<locale>.source-hashes.generated.ts`
            // companions through `withSourceFallback`, whose home is this
            // subpath — so without the alias the suite's verdict would be about
            // `platform-objects/dist` build state rather than the checkout.
            // Anchored on the SUBPATH for the same reason the `core` entry
            // above is anchored on the root.
            { find: /^@objectstack\/platform-objects\/apps$/, replacement: path.resolve(__dirname, '../../platform-objects/src/apps/index.ts') },
            // `webhook-delivery-real-sql-driver.test.ts` registers the shipped mail
            // log, so its verdict is about the declaration in the checkout. Same
            // reason and anchoring as the entry above.
            { find: /^@objectstack\/platform-objects\/audit$/, replacement: path.resolve(__dirname, '../../platform-objects/src/audit/index.ts') },
            // [#22258] `webhook-outbox-plugin.ts` takes a VALUE import on
            // `@objectstack/types` (`inProcessSessionReadInput`, the in-process
            // session-read rule). Same reason and the same anchoring as the
            // `core` entry above.
            { find: /^@objectstack\/types$/, replacement: path.resolve(__dirname, '../../types/src/index.ts') },
            // [#24835] `webhook-delivery-real-sql-driver.test.ts` takes a VALUE
            // import on `@objectstack/driver-sql` (a real `SqlDriver` under the
            // engine), so the delivery verdict is about the driver source in the
            // checkout, not `driver-sql/dist`. Same reason and anchoring as the
            // `core` entry above.
            { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(__dirname, '../../drivers/driver-sql/src/index.ts') },
            // [#31699] `auto-enqueuer.ts` takes a VALUE import on
            // `@objectstack/service-messaging` (the delivery table's declared
            // `dedup_key` bound), and the real-driver suite stores rows under
            // its `sys_http_delivery`, so both verdicts are about the source
            // in the checkout, not `service-messaging/dist`. Same reason and
            // anchoring as the `core` entry above.
            { find: /^@objectstack\/service-messaging$/, replacement: path.resolve(__dirname, '../../services/service-messaging/src/index.ts') },
        ],
    },
});
