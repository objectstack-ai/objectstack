// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A body is charged the processor time it used, not the time the machine gave to
 * other processes meanwhile (ADR-0102 D1).
 *
 * The busy machine is a clock that runs 50 times as fast as the thread computes,
 * so nothing here depends on how busy the machine of the test run is.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickJSScriptRunner } from './quickjs-runner.js';
import { SliceClock } from './slice-clock.js';

const realNow = Date.now.bind(Date);
function busyMachine(): void {
  const began = realNow();
  vi.spyOn(Date, 'now').mockImplementation(() => began + (realNow() - began) * 50);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const run = (runner: QuickJSScriptRunner, source: string, kind: 'hook' | 'action' = 'hook', timeoutMs?: number) =>
  runner.runScript({ language: 'js', source, capabilities: [], timeoutMs } as never, { input: {} } as never, { origin: { kind, name: 'follow' } });

/** About 15 ms of computing. */
const SHORT = 'let n = 0; for (let i = 0; i < 250000; i++) n += i; return n > 0;';

describe('a body on a machine that is busy with other processes', () => {
  it('goes on to its end at the stock budget, whatever the clock says', async () => {
    busyMachine();
    const began = Date.now();
    await expect(run(new QuickJSScriptRunner({ wallCeilingMs: 1_000_000 }), SHORT)).resolves.toMatchObject({ value: true });
    // The control: the clock alone would have stopped it.
    expect(Date.now() - began).toBeGreaterThan(250);
  });

  it('is still stopped once it used its budget', async () => {
    busyMachine();
    await expect(run(new QuickJSScriptRunner({ hookTimeoutMs: 50, wallCeilingMs: 1_000_000 }), 'for (;;) {}'))
      .rejects.toThrow("hook 'follow' exceeded CPU budget of 50ms (after 0 pump iterations)");
  });

  it.each(['hook', 'action'] as const)('ends at the wall ceiling, and a %s that computed is not said to have waited', async (kind) => {
    busyMachine();
    const error = await run(new QuickJSScriptRunner({ wallCeilingMs: 2_000 }), 'for (;;) {}', kind, 2_000).then(() => null, (e) => e);
    expect(error.message).toBe(`${kind} 'follow' exceeded wall-clock ceiling of 2000ms (after 0 pump iterations)`);
    if (kind === 'action') {
      expect(error.innerMessage).toBe("Action 'follow' timed out: it exceeded its 2000 ms time limit and was stopped. Nothing it wrote was saved.");
    }
  });
});

describe('SliceClock', () => {
  const clocks = (spent: { clock: number; cpuMs: number }) => {
    vi.spyOn(Date, 'now').mockImplementation(() => spent.clock);
    const usage = (since?: NodeJS.CpuUsage) => ({ user: spent.cpuMs * 1000 - (since?.user ?? 0), system: 0 });
    return usage;
  };

  it.each([
    ['the processor time', { clock: 900, cpuMs: 40 }, 40],
    ['never more than the clock, which other threads can outrun', { clock: 40, cpuMs: 90 }, 40],
  ])('charges %s', async (_, at, charged) => {
    const spent = { clock: 0, cpuMs: 0 };
    const usage = clocks(spent);
    const perThread = vi.spyOn(process, 'threadCpuUsage').mockImplementation(usage);
    const slice = new SliceClock();
    Object.assign(spent, at);
    expect(slice.charge()).toBe(charged);

    // Inside what is left to spend, the processor time is not read.
    perThread.mockClear();
    expect(slice.charge(1000)).toBe(at.clock);
    expect(perThread).not.toHaveBeenCalled();

    slice.begin();
    expect(slice.charge()).toBe(0);
  });

  it('measures the process where Node cannot measure the thread', async () => {
    const spent = { clock: 0, cpuMs: 0 };
    const usage = clocks(spent);
    vi.stubGlobal('process', Object.assign(Object.create(process), { threadCpuUsage: undefined, cpuUsage: usage }));
    vi.resetModules();
    const slice = new (await import('./slice-clock.js')).SliceClock();
    Object.assign(spent, { clock: 900, cpuMs: 40 });
    expect(slice.charge()).toBe(40);
  });
});
