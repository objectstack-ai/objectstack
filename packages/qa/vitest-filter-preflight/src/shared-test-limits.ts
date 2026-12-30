// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The one place of the time limits the package suites run under, and of the
// report-only `[slow-wait]` line that goes with them (#47099). A package-root
// vitest config takes both by wrapping itself in `withSharedTestLimits`, or by
// re-exporting `vitest.preset.mts`, whose default export is wrapped in it.
// `scripts/check-console-intercept-disarm.mjs` holds every package-root config
// under `packages/` to one of the two, or to both limits of its own.
//
// ⛔ Imported by RELATIVE PATH, like the preflights beside it: `index.ts`'s header
// carries the measurement. It lives here, and not in the root preset, because a
// module the vitest config of a live-database test loads has to be on that job's
// path list in `ci.yml` (`scripts/check-temporal-live-filter.mjs`), and this
// directory is. Types only from vitest, so loading it costs a config nothing.

// `vitest/config` declares `configureVitest` on Vite's `Plugin`.
import type {} from 'vitest/config';
import type { Reporter, TestModule, TestSuite, Vite, Vitest } from 'vitest/node';

/**
 * The time limits of a test and of a hook in a package that sets none (#47099).
 *
 * vitest's own 5 s / 10 s stopped tests that were only slow on a busy runner: 18
 * red jobs in one week, most of them between 5.0 and 6.4 s, no assertion failing.
 * 60 s is the limit `packages/qa/dogfood` runs under (#43497) and the one most
 * packages that had already raised theirs chose. It is ten times under the ten
 * minutes of silence after which `scripts/run-with-stall-guard.mjs` ends a CI
 * test step, so vitest still names a test that never ends before the guard does.
 *
 * A limit that a package, a project, a suite, a case or a hook sets for itself
 * wins, also a lower one.
 */
export const SHARED_TEST_LIMITS = { testTimeout: 60_000, hookTimeout: 60_000 };

/** What vitest allows by itself: a step past these prints a `[slow-wait]` line. */
const OLD_TEST_LIMIT_MS = 5_000;
const OLD_HOOK_LIMIT_MS = 10_000;

const SLOW_WAIT = Symbol.for('objectstack.slow-wait-reporter');

// Report-only, so that the higher limit does not hide "it got slower". The prefix
// is the one `ui/vitest.setup.slow-wait-report.ts` prints.
//
// Both numbers are durations the WORKER measured. A case's includes its own
// `beforeEach` / `afterEach`. A suite's or file's hooks are what its duration has
// beyond its children: `beforeAll` and `afterAll` together, one line per suite or
// file. So a line can name two steps that each stayed under the old limit; none
// that passed it goes missing while cases run one at a time. In a suite that runs
// its cases concurrently the children add up to more than the suite took, so slow
// hooks there print no line; its slow cases still do. ⛔ Not the reporter's
// `onHookStart` / `onHookEnd`: vitest batches those events, and a 3 s `beforeEach`
// was measured as 0 ms between them.
const slowWaitReporter = (vitest: Vitest): Reporter => {
  const durationOf = ({ id }: { id: string }) => vitest.state.idMap.get(id)?.result?.duration ?? 0;
  const line = (kind: string, ms: number, oldMs: number, where: string) => {
    if (ms > oldMs) vitest.logger.log(`[slow-wait] ${kind} ${Math.round(ms)}ms (old limit ${oldMs}ms): ${where}`);
  };
  const hooksMs = (suite: TestSuite | TestModule) => {
    let ms = durationOf(suite);
    for (const child of suite.children) ms -= durationOf(child);
    return ms;
  };
  const reporter: Reporter = {
    onTestCaseResult: (testCase) =>
      line('vitest-test', durationOf(testCase), OLD_TEST_LIMIT_MS, `${testCase.module.relativeModuleId} > ${testCase.fullName}`),
    onTestSuiteResult: (suite) =>
      line('vitest-hooks', hooksMs(suite), OLD_HOOK_LIMIT_MS, `${suite.module.relativeModuleId} > ${suite.fullName}`),
    onTestModuleEnd: (module) =>
      line('vitest-hooks', hooksMs(module), OLD_HOOK_LIMIT_MS, `${module.relativeModuleId} > (file-level hooks)`),
  };
  return Object.assign(reporter, { [SLOW_WAIT]: true });
};

// The reporter is ADDED to the resolved list from a plugin, ⛔ not named in
// `test.reporters`: naming that option replaces vitest's own reporter defaulting
// instead of extending it, which changes a healthy run's output and drops the
// `github-actions` reporter in CI. `configureVitest` runs once per project that
// carries the plugin, before vitest creates the reporters from that list; the
// first call adds it. The mark is on the reporter and not in a module variable,
// because a project with `extends: true` loads its config file, and so this
// module, a second time.
const SLOW_WAIT_REPORT: Vite.Plugin = {
  name: 'objectstack-slow-wait-report',
  configureVitest({ vitest }) {
    const { reporters } = vitest.config;
    if (reporters.some((r) => typeof r === 'object' && r !== null && SLOW_WAIT in r)) return;
    reporters.push(slowWaitReporter(vitest));
  },
};

interface ConfigBlock {
  test?: object;
  plugins?: unknown[];
}

const withLimits = (block: ConfigBlock): ConfigBlock => ({
  ...block,
  plugins: [...(block.plugins ?? []), SLOW_WAIT_REPORT],
  test: { ...SHARED_TEST_LIMITS, ...block.test },
});

/**
 * The given vitest config with {@link SHARED_TEST_LIMITS} under whatever it sets
 * itself, and the `[slow-wait]` report. A config that sets one of the two limits
 * keeps it and takes the other from here.
 *
 * Inline `projects` inherit nothing from the root block, so each gets both too,
 * except one with `extends: true`: that one does inherit the (wrapped) root, and a
 * limit written into it here would beat a limit the root block chose. Any other
 * kind of entry (a path, a function, `extends: './file'`) takes its settings from
 * a place this function cannot see, so it is refused instead of silently left on
 * vitest's defaults.
 */
export function withSharedTestLimits<T extends object>(config: T): T {
  const wrapped = withLimits(config);
  const { projects } = wrapped.test as { projects?: unknown[] };
  if (projects) {
    wrapped.test = {
      ...wrapped.test,
      projects: projects.map((entry) => {
        const project = entry as (ConfigBlock & { extends?: unknown }) | string | null;
        if (typeof project !== 'object' || project === null || project instanceof Promise || typeof project.extends === 'string') {
          throw new Error(
            'withSharedTestLimits: every entry of `test.projects` must be an inline object, with `extends: true` or ' +
              'without `extends`. Teach withSharedTestLimits the new shape before you use it.',
          );
        }
        return project.extends === true ? project : withLimits(project);
      }),
    };
  }
  return wrapped as T;
}
