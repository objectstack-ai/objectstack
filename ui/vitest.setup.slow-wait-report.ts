/**
 * One report-only line for every wait that outlives the limit it had before the
 * shared defaults went up (objectstack#43497). The higher default stops a false
 * red; this line is what keeps "it got slower" visible after that. It judges
 * nothing and never fails a test.
 *
 *   [slow-wait] testing-library 1840ms (old limit 1000ms): packages/x/y.test.tsx > suite > case
 *   [slow-wait] playwright-expect 7120ms (old limit 5000ms): e2e/live/x.spec.ts > title > Expect "toBeVisible"
 *
 * Two readers share it: `vitest.setup.dom-light.tsx` / `vitest.setup.dom.tsx`
 * call `installSlowWaitReport`, and `playwright.live.config.ts` names this file
 * as a reporter, which loads the default export. ⛔ So it imports nothing: a
 * `vitest` or Testing Library import would run inside the Playwright process.
 * `packages/qa/dogfood/vitest.config.ts` prints the same `[slow-wait]` prefix
 * from its own config, for `testTimeout` / `hookTimeout`.
 */

/** Testing Library's own `asyncUtilTimeout`, in force before the shared default. */
const OLD_ASYNC_UTIL_LIMIT_MS = 1000;
/** Playwright's own `expect.timeout`, in force before the shared default. */
const OLD_EXPECT_LIMIT_MS = 5000;

// Two statements: Vite rewrites `new URL('.', import.meta.url)` as an asset URL in
// the DOM projects, and the root then reads `/`.
const SELF = import.meta.url;
const ROOT = decodeURIComponent(new URL('.', SELF).pathname);
const fromRoot = (file: string) => (file.startsWith(ROOT) ? file.slice(ROOT.length) : file);

type Print = (line: string) => void;

/**
 * stderr, not `console`: a suite that spies on `console.warn` would swallow the
 * line, or fail on a call it did not make. No `@types/node` in this program.
 */
const stderr = (globalThis as { process?: { stderr?: { write(text: string): unknown } } }).process?.stderr;
const printLine: Print = (line) => {
  stderr?.write(`${line}\n`);
};

function slowWaitLine(kind: string, ms: number, oldLimitMs: number, where: string[]): string {
  return `[slow-wait] ${kind} ${Math.round(ms)}ms (old limit ${oldLimitMs}ms): ${where.join(' > ')}`;
}

type AsyncWrapper = (cb: () => unknown) => Promise<unknown>;

interface TestingLibrary {
  getConfig(): { asyncWrapper: AsyncWrapper };
  configure(delta: { asyncWrapper: AsyncWrapper }): void;
}

interface CurrentCase {
  file?: string;
  /** Absent in a `beforeAll` / `afterAll`, which runs in no case. */
  name?: string;
}

const INSTALLED = Symbol.for('object-ui.slow-wait-report');

/**
 * Wrap Testing Library's `asyncWrapper`, which `waitFor`, every `findBy*` and
 * `waitForElementToBeRemoved` run through. Call it after `@testing-library/react`
 * is imported: that import installs the wrapper this one keeps underneath.
 *
 * `now` is bound at install, before any test runs, because `vi.useFakeTimers()`
 * replaces `performance.now`. The line is about real time on the machine, so a
 * test that jumps a fake clock forward is not a slow wait.
 */
export function installSlowWaitReport(
  library: TestingLibrary,
  currentCase: () => CurrentCase,
  now: () => number = performance.now.bind(performance),
  print: Print = printLine,
): void {
  const inner = library.getConfig().asyncWrapper as AsyncWrapper & { [INSTALLED]?: true };
  // Under `isolate: false` a setup file runs again over the same cached library.
  if (inner[INSTALLED]) return;

  const reported: AsyncWrapper & { [INSTALLED]?: true } = async (cb) => {
    // Read at the start: a wait nobody awaited can settle in the next case.
    const { file, name } = quietly(currentCase) ?? {};
    const caller = new Error();
    const start = now();
    try {
      return await inner(cb);
    } finally {
      const ms = now() - start;
      if (ms > OLD_ASYNC_UTIL_LIMIT_MS && !calledByUserEvent(caller)) {
        const where = [fromRoot(file ?? '(unknown file)'), name ?? '(outside a case)'];
        quietly(() => print(slowWaitLine('testing-library', ms, OLD_ASYNC_UTIL_LIMIT_MS, where)));
      }
    }
  };
  reported[INSTALLED] = true;
  library.configure({ asyncWrapper: reported });
}

/** A throw while reporting must not replace what the wait itself returned or threw: the line is lost instead. */
function quietly<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/**
 * `user-event` runs each of its calls through the same wrapper, and
 * `asyncUtilTimeout` never applied to them. Only the frame that called the
 * wrapper is asked (`Error`, the wrapper, the caller).
 */
function calledByUserEvent(caller: Error): boolean {
  return /[\\/]user-event[\\/]/.test(caller.stack?.split('\n')[2] ?? '');
}

interface Step {
  category: string;
  title: string;
  duration: number;
  parent?: Step;
}

/** The Playwright half: `expect.timeout` covers the steps of category `expect`. */
export default class SlowExpectReporter {
  constructor(options: { print?: Print } = {}) {
    this.print = options.print ?? printLine;
  }

  private readonly print: Print;

  /** `false`: the terminal report stays with the reporters beside this one. */
  printsToStdio(): boolean {
    return false;
  }

  onStepEnd(test: { location: { file: string }; titlePath(): string[] }, _result: unknown, step: Step): void {
    if (step.category !== 'expect' || step.duration <= OLD_EXPECT_LIMIT_MS) return;
    // An `expect` inside `toPass` is part of that wait: the outer step prints.
    for (let outer = step.parent; outer; outer = outer.parent) if (outer.category === 'expect') return;
    this.print(
      slowWaitLine('playwright-expect', step.duration, OLD_EXPECT_LIMIT_MS, [
        fromRoot(test.location.file),
        // titlePath() is ['', project, file, ...titles].
        ...test.titlePath().slice(3),
        step.title,
      ]),
    );
  }
}
