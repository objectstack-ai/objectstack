import { defineConfig, configDefaults } from 'vitest/config';
import { readdirSync } from 'node:fs';
import path from 'node:path';

import { isNightlyTierFile, readTierMode } from '../../scripts/nightly-tiers.mjs';
import { workspaceDistWithoutSourceMaps } from '../../scripts/vitest-workspace-dist-maps.mjs';

/**
 * The Playwright browser smoke under `e2e/` also uses `*.spec.ts`, so exclude
 * it here — otherwise vitest tries to run it and chokes on the
 * `@playwright/test` import. Run the smoke by hand with `pnpm test:smoke`.
 *
 * ## The nightly `live` tier — `OS_TEST_TIERS`, read through `scripts/nightly-tiers.mjs`
 *
 * `test/showcase-smoke.live.test.ts` runs that Playwright suite against the
 * real stack, and its `*.live.test.*` name puts it in the nightly `live` tier:
 *
 *   OS_TEST_TIERS unset / queue   every test file EXCEPT the tier files (pull request, merge queue, local)
 *   OS_TEST_TIERS=nightly         EXACTLY the tier files (test-nightly-tiers.yml)
 *
 * The predicate is imported, never re-spelled as a glob here: the tier files
 * are this package's test files that `isNightlyTierFile` names, found by the
 * walk below, and the switch is `readTierMode`'s (which refuses a misspelt
 * value rather than falling back to `queue`). Under `queue` they are excluded
 * by exact path and vitest's default `include` is left as it was;
 * under `nightly` they ARE the `include`. `node scripts/nightly-tiers.mjs
 * --check` judges this by what vitest collects under each setting, and the
 * nightly refuses to run past a package that fails it.
 */
const TIER_WALK_SKIP = new Set(['node_modules', 'dist', '.git', '.turbo', 'coverage', 'e2e', 'fixtures']);
function tierFilesOnDisk(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (TIER_WALK_SKIP.has(entry.name)) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...tierFilesOnDisk(path.join(dir, entry.name), childRel));
    else if (isNightlyTierFile(entry.name)) out.push(childRel);
  }
  return out.sort();
}
const TIER_FILES = tierFilesOnDisk(__dirname);
const TIER_MODE = readTierMode();

export default defineConfig({
  // [#39940] Memory. Whole suite, `VITEST_MAX_WORKERS=3`, RSS summed over the
  // vitest process tree: 5.82 GB with the workspace `dist/` maps, 3.22 GB
  // without. The plugin's header says why.
  plugins: [workspaceDistWithoutSourceMaps()],
  resolve: {
    // `test/action-predicate-sparse-face.test.ts` (#8990) drives this app's
    // authored predicates through the CEL engine itself, because the whole
    // point of that pin is what the ENGINE answers on a sparse list row — a
    // fault versus a considered `false`, which are the same pixel to the user.
    // Unaliased, `@objectstack/formula` resolves through the workspace link to
    // `dist/` — a build artifact — so the verdict would be a function of build
    // state rather than of the source in this checkout. The loud half (a
    // missing export) is the mild one; a dist merely BEHIND runs the suite
    // GREEN against the engine's OLD null/absence semantics, which is exactly
    // the behaviour these assertions exist to pin. `pnpm check:test-source-alias`
    // is the gate. Mirrors examples/app-crm's identical rule.
    //
    // ANCHORED regex, array form, deliberately: a bare string `find` matches by
    // PREFIX, so with a FILE replacement it would also swallow any subpath and
    // resolve it to `…/formula/src/index.ts/<sub>` — `ENOTDIR` at run time,
    // from a config that reads as correct.
    //
    // `test/email-template-locale.test.ts` resolves this app's declared email
    // templates through plugin-email's real `sys_email_template` loader and its
    // real column mapping. Through the workspace link that package resolves to
    // `dist/` — a build artifact — so a stale dist would grade the declarations
    // against an OLD locale ladder, which is the one thing those assertions
    // exist to measure. `pnpm check:test-source-alias` is the gate, and its
    // registry is shrink-only: the alias is the sanctioned remedy, never a new
    // registry entry.
    //
    // `test/nav-and-detail-grants.test.ts` (#14453) runs the SHIPPED
    // `validateNavAccess` / `validateSecurityPosture` rules against this app's
    // own stack, so the same reasoning applies with the sign that matters most
    // here: both rules are ADVISORY, so a `dist` merely BEHIND this checkout
    // raises nothing — it answers with the OLD rule and the pin passes. Aliased
    // to `src/`, that pin is a verdict about the rule in this tree.
    //
    // [ADR-0160] The stack tests load `objectstack.config.ts`, whose plugins
    // include `RecordContextServicePlugin`: aliased so they boot the executor
    // in this checkout, not a build of it.
    //
    // [ADR-0161 K4] The same for `KnowledgeServicePlugin` and the in-memory
    // store the showcase's knowledge source names.
    alias: [
      { find: /^@objectstack\/formula$/, replacement: path.resolve(__dirname, '../../packages/formula/src/index.ts') },
      // [#40029 batch 11] `inferFormulaReturn` is served by its own entry (`./formula-return`).
      { find: /^@objectstack\/formula\/formula-return$/, replacement: path.resolve(__dirname, '../../packages/formula/src/formula-return.ts') },
      { find: /^@objectstack\/plugin-email$/, replacement: path.resolve(__dirname, '../../packages/plugins/plugin-email/src/index.ts') },
      { find: /^@objectstack\/lint$/, replacement: path.resolve(__dirname, '../../packages/lint/src/index.ts') },
      { find: /^@objectstack\/service-print$/, replacement: path.resolve(__dirname, '../../packages/services/service-print/src/index.ts') },
      { find: /^@objectstack\/service-record-context$/, replacement: path.resolve(__dirname, '../../packages/services/service-record-context/src/index.ts') },
      { find: /^@objectstack\/knowledge-memory$/, replacement: path.resolve(__dirname, '../../packages/plugins/knowledge-memory/src/index.ts') },
      { find: /^@objectstack\/service-knowledge$/, replacement: path.resolve(__dirname, '../../packages/services/service-knowledge/src/index.ts') },
    ],
  },
  test: {
    // `test/fixtures/**` holds the deliberately-broken inputs that
    // `test/vitest-console-teardown-race.test.ts` spawns vitest against. They
    // are `*.test.ts` on purpose — that pin runs them with vitest's DEFAULT
    // include and this very config, only with the fixture directory as `root`,
    // at which point this exclude no longer matches them (it is evaluated
    // against the path relative to the root in use). Collecting them here
    // instead would import a leaked-console-log fixture into the app's own
    // suite, i.e. arm the exact flake the pin exists to keep disarmed.
    ...(TIER_MODE === 'nightly' ? { include: TIER_FILES } : {}),
    exclude: [...configDefaults.exclude, '**/e2e/**', 'test/fixtures/**', ...(TIER_MODE === 'queue' ? TIER_FILES : [])],

    // ⛔ Do not remove without reading `test/vitest-console-teardown-race.test.ts`
    // — that pin fails when this is off, and its ablation leg is what proves it.
    //
    // THE DEFECT (#10293, mechanism in #10374). vitest 4's worker replaces
    // `console` with one that ships every write to the main thread over RPC.
    // In `packages/vitest/dist/chunks/console.*.js`:
    //
    //     state().rpc.onUserConsoleLog({ type, content, taskId, ... });
    //
    // — the returned promise is DISCARDED. Teardown, in
    // `packages/vitest/dist/chunks/init.*.js`, then does
    // `await rpcDone()` followed by `$rejectPendingCalls(...)`, and `rpcDone()`
    // awaits a SNAPSHOT (`Array.from(promises)`) taken when it is called. A
    // console RPC created after that snapshot is still pending when
    // `$rejectPendingCalls` runs, is rejected with `EnvironmentTeardownError`,
    // and — because nobody kept the promise — surfaces as an UNHANDLED
    // rejection. vitest fails a run on an unhandled error even when every
    // assertion passed, so the observed signature is a green suite that exits
    // 1: `Test Files 21 passed (21) / Tests 342 passed (342) / Errors 1 error`.
    // Measured cost when it lands in the merge queue: the PR is dequeued and
    // every speculative build behind it rebuilds.
    //
    // WHY THE WINDOW IS LOAD-DEPENDENT, which is why it reads as a flake: the
    // window is the duration of `rpcDone()`, i.e. the time to complete the RPC
    // round-trips already in flight. Idle that is ~1ms; on a saturated runner
    // it is long enough for a leaked timer or poll to log inside it. Nothing
    // about the code under test changes.
    //
    // WHY THIS SETTING AND NOT A QUIETER SUITE. Turning the interception off is
    // vitest's own supported option, and it removes the MECHANISM rather than
    // narrowing the trigger: with no RPC there is no pending call to reject, so
    // no leak in any future test can redden a green run this way. It is also
    // not a silencing: vitest's non-TTY default reporter sets
    // `silent: 'passed-only'`, so today this app's console output from passing
    // tests is discarded AFTER paying the round-trip. Written straight to the
    // worker's stdout it is visible for the first time. Measured on this suite:
    // 72 `onUserConsoleLog` calls per run — each carrying a batched buffer, so
    // 285 lines — every one of them discarded before this change. That is the
    // honest cost too: this app's share of a Test Core log grows by those 285
    // lines (~0.9% of a 31,839-line shard log), most of it `[Registry]`
    // registration chatter. Quieting THAT is a separate question about
    // `@objectstack/objectql`'s own default log level, not about this setting.
    //
    // WHAT IT COSTS. Console output loses vitest's `stdout | file > test`
    // attribution header and its per-task buffering, so it interleaves in
    // arrival order across forks — which is already how the bulk of this app's
    // test output behaves, because ObjectQL's logger writes to `process.stdout`
    // directly and never went through this path at all.
    disableConsoleIntercept: true,
    // #13517 / #15425: quiet the SchemaRegistry's per-item registration
    // chatter — the engine's OWN `OS_REGISTRY_LOG` seam
    // (`SchemaRegistryOptions.logLevel` / `REGISTRY_LOG_LEVELS`, objectql's
    // registry.ts), not a change to its shipped 'info' default and not a
    // library that sniffs `process.env.VITEST`. ⭐ This answers the question
    // the docblock above deferred in as many words — "most of it
    // `[Registry]` registration chatter. Quieting THAT is a separate question
    // about `@objectstack/objectql`'s own default log level, not about this
    // setting." It is: the level is declared HERE, in the harness, and the
    // shipped default is untouched. `gap-fill.test.ts` constructs the
    // registry this reaches. Enforced by
    // scripts/check-registry-log-declared.mjs.
    env: { OS_REGISTRY_LOG: 'warn' },
  },
});
