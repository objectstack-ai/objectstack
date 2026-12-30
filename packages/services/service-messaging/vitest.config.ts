import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

/**
 * [#9371] `plugin-shutdown-stops-dispatchers.test.ts` asserts a property of the
 * KERNEL's teardown contract — that `ObjectKernel.performShutdown()` reaches
 * this plugin's `destroy()` — so the `@objectstack/core` it runs against has to
 * be the source in this checkout. Unaliased, the workspace link resolves it to
 * `dist/`, and the verdict becomes a function of build state: a `dist` merely
 * BEHIND would run that test GREEN against a `performShutdown` that no longer
 * matches the one shipping, which is precisely the reading it exists to pin.
 * `pnpm check:test-source-alias` is the gate.
 *
 * ANCHORED regex, array form, deliberately: a bare string `find` matches by
 * PREFIX, so with a FILE replacement it would also swallow any subpath and
 * resolve it to `…/core/src/index.ts/<sub>` — `ENOTDIR` at run time, from a
 * config that reads as correct. Mirrors the identical rule in
 * `examples/app-showcase/vitest.config.ts`.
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
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Enforced by scripts/check-registry-log-declared.mjs.
    env: { OS_REGISTRY_LOG: 'warn' },
  },
  resolve: {
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      // The outbound-request guard the HTTP dispatcher sends through, read from
      // source for the same reason: its pins judge this checkout's guard.
      { find: /^@objectstack\/core\/egress$/, replacement: path.resolve(__dirname, '../../core/src/egress.ts') },
      // [#24983] The template channel refusal pins drive the real data
      // protocol (create / update / bulk update / the import runner's writes),
      // so it is read from source for the same reason as core above.
      { find: /^@objectstack\/metadata-protocol$/, replacement: path.resolve(__dirname, '../../metadata-protocol/src/index.ts') },
    ],
  },
}));
