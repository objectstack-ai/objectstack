import { afterEach, describe, expect, it, vi } from 'vitest';
import SlowExpectReporter, { installSlowWaitReport } from '../../vitest.setup.slow-wait-report';

/**
 * The report line of objectstack#43497: one for a wait that outlives the limit it
 * had before the shared defaults went up, none for a fast one, and the wait's own
 * outcome untouched. Durations come from an injected clock, so nothing here waits.
 */
function install(elapsed: number) {
  const lines: string[] = [];
  let config = { asyncWrapper: async (cb: () => unknown) => cb() };
  const library = {
    getConfig: () => config,
    configure: (delta: Partial<typeof config>) => {
      config = { ...config, ...delta };
    },
  };
  let time = 0;
  const now = () => (time += elapsed);
  const current = () => ({ file: '/somewhere/x.test.tsx', name: 'suite > case' });
  const again = () => installSlowWaitReport(library, current, now, (line) => lines.push(line));
  again();
  return { lines, again, run: (cb: () => unknown) => config.asyncWrapper(cb) };
}

describe('installSlowWaitReport', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('prints one line, with file and case, past the old limit, and none at it', async () => {
    const slow = install(1001);
    expect(await slow.run(() => 'value')).toBe('value');
    expect(slow.lines).toHaveLength(1);
    expect(slow.lines[0]).toContain('/somewhere/x.test.tsx > suite > case');

    const fast = install(1000);
    await fast.run(() => 'value');
    expect(fast.lines).toEqual([]);
  });

  it('a wait that fails still fails, and is reported', async () => {
    const slow = install(5000);
    const failure = new Error('not found');
    await expect(slow.run(() => Promise.reject(failure))).rejects.toBe(failure);
    expect(slow.lines).toHaveLength(1);
  });

  it('a report that throws does not replace the outcome of the wait', async () => {
    const fail = () => {
      throw new Error('the report broke');
    };
    let printed = 0;
    let config = { asyncWrapper: async (cb: () => unknown) => cb() };
    let time = 0;
    installSlowWaitReport(
      { getConfig: () => config, configure: (delta) => void (config = delta) },
      fail,
      () => (time += 1001),
      () => {
        printed += 1;
        fail();
      },
    );
    expect(await config.asyncWrapper(() => 'value')).toBe('value');
    const failure = new Error('not found');
    await expect(config.asyncWrapper(() => Promise.reject(failure))).rejects.toBe(failure);
    // CONTROL: both waits did reach the throwing printer.
    expect(printed).toBe(2);
  });

  it('a second install over the same library does not print twice', async () => {
    const slow = install(1001);
    slow.again();
    await slow.run(() => undefined);
    expect(slow.lines).toHaveLength(1);
  });

  it('by default reads the real clock, so a fake one that jumps is not a slow wait', async () => {
    const lines: string[] = [];
    let config = { asyncWrapper: async (cb: () => unknown) => cb() };
    installSlowWaitReport(
      { getConfig: () => config, configure: (delta) => void (config = delta) },
      () => ({}),
      undefined,
      (line) => lines.push(line),
    );
    vi.useFakeTimers();
    const before = performance.now();
    await config.asyncWrapper(() => vi.advanceTimersByTime(60_000));
    // CONTROL: the clock the test sees did jump.
    expect(performance.now() - before).toBeGreaterThanOrEqual(60_000);
    expect(lines).toEqual([]);
  });
});

describe('the Playwright reporter', () => {
  const testCase = {
    location: { file: '/somewhere/e2e/live/x.spec.ts' },
    titlePath: () => ['', 'chromium', 'x.spec.ts', 'the case'],
  };
  const read = (step: Parameters<SlowExpectReporter['onStepEnd']>[2]) => {
    const lines: string[] = [];
    new SlowExpectReporter({ print: (line) => lines.push(line) }).onStepEnd(testCase, undefined, step);
    return lines;
  };
  const step = { category: 'expect', title: 'Expect "toBeVisible"', duration: 5001 };

  it('prints one line, with file and case, for an `expect` past the old limit', () => {
    const lines = read(step);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('/somewhere/e2e/live/x.spec.ts > the case > Expect "toBeVisible"');
  });

  it('prints nothing for a fast `expect`, another kind of step, or an `expect` inside one', () => {
    expect(read({ ...step, duration: 5000 })).toEqual([]);
    expect(read({ ...step, category: 'pw:api' })).toEqual([]);
    expect(read({ ...step, parent: { category: 'test.step', title: '', duration: 0, parent: step } })).toEqual([]);
  });
});
