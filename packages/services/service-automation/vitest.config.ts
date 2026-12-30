import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { memoryBackedTmpEnv } from '../../../scripts/vitest-memory-tmp.mjs';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

/**
 * [#12157] `plugin.ts` registers the ADR-0126 §4 activation ledger's object,
 * `sys_metadata_activation`, which is DECLARED in `@objectstack/platform-objects`
 * (the ADR puts it there, beside its data-plane siblings, so it needs zero
 * `packages/spec` surface). The plugin tests therefore reach that package, and
 * unaliased the workspace link resolves it to `dist/` — which makes the verdict
 * a function of build state rather than of the source in this checkout. A
 * `dist` merely BEHIND would run the ledger tests green against an object
 * declaration that no longer matches the one shipping, which is exactly the
 * reading they exist to pin. `pnpm check:test-source-alias` is the gate.
 *
 * ANCHORED regex, array form, deliberately: a bare string `find` matches by
 * PREFIX, so with a FILE replacement it would also swallow any subpath and
 * resolve it to `…/platform-objects/src/index.ts/<sub>` — `ENOTDIR` at run
 * time, from a config that reads as correct. Mirrors the identical rule in
 * `packages/services/service-messaging/vitest.config.ts`.
 */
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
    // registries in `connector-reload-reingest.test.ts` and
    // `flow-name-shadowing.test.ts` and registers items into them per case.
    // ⚠️ `flow-name-shadowing.test.ts` asserts on shadowing warnings, which
    // ride a bare `console.warn` this level never gates — measured green with
    // the declaration in place. Enforced by
    // scripts/check-registry-log-declared.mjs.
    // TMPDIR on /dev/shm when it is writable (#27306;
    // scripts/vitest-memory-tmp.mjs): the three tests that persist runs to a
    // SQLite file do it in an `mkdtemp` under it. Measured beside four
    // `dd … conv=fsync` writers on the same disk: green in that run, but the
    // slowest case went from 0.31 s idle to 4.35 s, 87% of its 5 s budget, for
    // no change in the code; with TMPDIR there, under the same writers, 0.34 s.
    env: { OS_REGISTRY_LOG: 'warn', ...memoryBackedTmpEnv() },
  },
  resolve: {
    alias: [
      {
        // The outbound-request guard the `http` node sends through, read from
        // source so its pins judge this checkout's guard, not a stale `dist/`.
        find: /^@objectstack\/core\/egress$/,
        replacement: path.resolve(__dirname, '../../core/src/egress.ts'),
      },
      {
        find: /^@objectstack\/platform-objects$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/index.ts'),
      },
      {
        // The object translation bundle picks the current English source through
        // `withSourceFallback` (`src/translations/index.ts`), so the served-label
        // suite judges THIS checkout's rule. Same anchored-regex rule.
        find: /^@objectstack\/platform-objects\/apps$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/apps/index.ts'),
      },
      {
        // `src/translations/object-translations-served.test.ts` reads an object
        // through the metadata route this package mounts. Read from source for
        // the reason the entries above give. Same anchored-regex rule.
        find: /^@objectstack\/rest$/,
        replacement: path.resolve(__dirname, '../../rest/src/index.ts'),
      },
      {
        // [#17396] `engine.ts` reads the deployment's scheduled-work switch
        // through `@objectstack/types`, and `engine.test.ts` asserts on the
        // exact reason string that package exports. Unaliased, the workspace
        // link resolves to `dist/` and the verdict becomes a function of build
        // state: a `dist` merely BEHIND would pin the audit's reason against a
        // sentence no longer shipping — which is the one thing those
        // assertions exist to catch. Same anchored-regex rule as the entry
        // above; a bare string `find` matches by PREFIX and would resolve any
        // subpath to `…/types/src/index.ts/<sub>` (ENOTDIR at run time, from a
        // config that reads as correct).
        find: /^@objectstack\/types$/,
        replacement: path.resolve(__dirname, '../../types/src/index.ts'),
      },
      {
        // [#21519] `crud-nodes.ts` serves a `get_record` read of the
        // stored-metadata family through the data door's own functions, which
        // `@objectstack/metadata-protocol` exports, and
        // `get-record-stored-metadata-family.integration.test.ts` judges the
        // node against that package's data door. Unaliased, the workspace link
        // resolves to `dist/`, so the verdict on both the serve and its control
        // would depend on build state rather than on the source in this
        // checkout. Same anchored-regex rule as the entries above.
        find: /^@objectstack\/metadata-protocol$/,
        replacement: path.resolve(__dirname, '../../metadata-protocol/src/index.ts'),
      },
      {
        // [#25571] `notify-node.ts` counts the per-address email-field limit
        // with `@objectstack/plugin-auth`'s fixed-window counter, and
        // `notify-email-field-recipient.integration.test.ts` asserts the Nth
        // send is refused. Unaliased, the subpath resolves to `dist/`, so the
        // verdict would depend on build state rather than on the source in this
        // checkout. Same anchored-regex rule as the entries above.
        find: /^@objectstack\/plugin-auth\/rate-limit-storage$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-auth/src/rate-limit-storage.ts'),
      },
      {
        // The two integration suites that boot the real `SecurityPlugin` mount
        // plugin-auth's identity preset (`createIdentityObjectsPlugin()`):
        // `SecurityPlugin` refuses a kernel without the `sys_user` / `sys_member`
        // its authorization store reads. Read from source for the reason the
        // entries above give. Same anchored-regex rule.
        find: /^@objectstack\/plugin-auth$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-auth/src/index.ts'),
      },
      {
        // `resume-decider-identity.integration.test.ts` composes record sharing
        // (`SharingServicePlugin`): a `private` object's write verdict is the
        // sharing service's, which is what lets a manager's `modifyAllRecords`
        // reach a deal the rep owns. Read from source for the reason the entries
        // above give. Same anchored-regex rule.
        find: /^@objectstack\/plugin-sharing$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-sharing/src/index.ts'),
      },
      {
        // [#29041] `notify-push-delivery.integration.test.ts` delivers a
        // `notify` node through the real APNs and FCM transports of
        // `@objectstack/service-push` against local mock endpoints. Read from
        // source for the reason the entries above give. Same anchored-regex rule.
        find: /^@objectstack\/service-push$/,
        replacement: path.resolve(__dirname, '../service-push/src/index.ts'),
      },
      {
        // The same suite reads the `sys_audit_log` rows the post-decision writes
        // leave (`AuditPlugin`'s writers), so the attribution it pins is the
        // audit trail's own, not only the row's `updated_by`. Read from source
        // for the reason the entries above give. Same anchored-regex rule.
        find: /^@objectstack\/plugin-audit$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-audit/src/index.ts'),
      },
      // `notify-email-field.shared-redis.integration.test.ts` composes a
      // replica's cache: the cluster plugin with the REAL redis driver, then the
      // REAL `CacheServicePlugin`, whose adapter choice is the subject. Read from
      // source for the reason the entries above give. Same anchored-regex rule
      // (`service-cluster` publishes a `/testing` subpath the anchor must not
      // swallow). All three through source also keeps ONE instance of
      // `@objectstack/service-cluster` — the one the driver registers into and
      // `defineCluster()` reads.
      {
        find: /^@objectstack\/service-cache$/,
        replacement: path.resolve(__dirname, '../service-cache/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-cluster$/,
        replacement: path.resolve(__dirname, '../service-cluster/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-cluster-redis$/,
        replacement: path.resolve(__dirname, '../service-cluster-redis/src/index.ts'),
      },
    ],
  },
}));
