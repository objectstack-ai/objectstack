// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncResource } from 'node:async_hooks';
import { describe, expect, it } from 'vitest';
import { forkTurn, keepTurn, runInTurns, waitOutside, withTimeLimit, type TurnRun } from './run-turns.js';

const pause = (ms = 1) => new Promise<void>((done) => setTimeout(done, ms));

/** Runs that note when they work, and fail the test when two work at once. */
function stage() {
  const log: string[] = [];
  let working = 0;
  let begun = 0;
  let mostBegun = 0;
  const work = async (what: string) => {
    working++;
    expect(working, `${what} works beside another run`).toBe(1);
    await pause();
    log.push(what);
    working--;
  };
  const run = (name: string, body: () => Promise<void>, lane: unknown = name, group: string | undefined = 'g'): TurnRun => ({
    group,
    lane,
    run: (inTurn) => inTurn(async () => {
      mostBegun = Math.max(mostBegun, ++begun);
      try { await body(); } finally { begun--; }
    }),
  });
  return { log, work, run, mostBegun: () => mostBegun };
}
const names = (count: number) => Array.from({ length: count }, (_, i) => `r${i}`);

describe('runInTurns', () => {
  it('runs that wait for nothing outside run one after another, in order', async () => {
    const { log, work, run } = stage();
    await runInTurns(names(12).map((n) => run(n, async () => { await work(`${n}a`); await work(`${n}b`); })), 3);
    expect(log).toEqual(names(12).flatMap((n) => [`${n}a`, `${n}b`]));
  });

  it('the next run goes on while one waits outside, never two at work, never more begun than the limit', async () => {
    const { log, work, run, mostBegun } = stage();
    let outside = 0;
    let mostOutside = 0;
    await runInTurns(names(9).map((n) => run(n, async () => {
      await work(`${n} before`);
      await waitOutside(async () => { mostOutside = Math.max(mostOutside, ++outside); await pause(30); outside--; });
      await work(`${n} after`);
    })), 4);
    expect(log).toHaveLength(18);
    expect(log.slice(0, 4)).toEqual(['r0 before', 'r1 before', 'r2 before', 'r3 before']);
    expect([mostOutside, mostBegun()]).toEqual([4, 4]);
  });

  it('runs of one lane never overlap and keep their order', async () => {
    const { log, work, run } = stage();
    const step = (n: string) => async () => { await work(`${n}+`); await waitOutside(() => pause(10)); await work(`${n}-`); };
    await runInTurns([run('a1', step('a1'), 'a'), run('a2', step('a2'), 'a'), run('b1', step('b1'), 'b')], 10);
    expect(log.filter((l) => l.startsWith('a'))).toEqual(['a1+', 'a1-', 'a2+', 'a2-']);
    expect(log.indexOf('b1+')).toBeLessThan(log.indexOf('a1-'));
  });

  it('runs of another group, and runs without one, wait for the ones before them', async () => {
    const { log, work, run } = stage();
    const step = (n: string) => async () => { await waitOutside(() => pause(10)); await work(n); };
    const lone: TurnRun = { run: () => step('lone')() };
    await runInTurns([run('g1', step('g1')), run('g2', step('g2')), lone, run('h1', step('h1'), 1, 'h'), run('h2', step('h2'), 2, 'h')], 10);
    expect(log).toEqual(['g1', 'g2', 'lone', 'h1', 'h2']);
  });

  it('a run that throws costs the others nothing', async () => {
    const { log, work, run } = stage();
    await runInTurns(names(4).map((n) => run(n, async () => {
      await waitOutside(async () => { await pause(); if (n === 'r1') throw new Error('down'); });
      await work(n);
    })), 2);
    expect(log.sort()).toEqual(['r0', 'r2', 'r3']);
  });

  it('a body bound to the context of its dispatch still counts as its run', async () => {
    const { log, work } = stage();
    const run = (n: string): TurnRun => {
      const bound = AsyncResource.bind((inTurn: <T>(body: () => T) => T) => inTurn(async () => {
        await work(`${n}+`); await waitOutside(() => pause(10)); await work(`${n}-`);
      }));
      return { group: 'g', lane: n, run: (inTurn) => bound(inTurn) };
    };
    await runInTurns([run('a'), run('b')], 10);
    expect(log).toEqual(['a+', 'b+', 'a-', 'b-']);
  });

  it('one run alone inside a run gives up the turn of the run around it', async () => {
    const { log, work, run } = stage();
    await runInTurns(names(2).map((n) => run(n, async () => {
      await work(`${n}+`);
      await runInTurns([{ group: 'inner', lane: 1, run: (inTurn) => inTurn(() => waitOutside(() => pause(10))) }], 10);
      await work(`${n}-`);
    })), 10);
    expect(log).toEqual(['r0+', 'r1+', 'r0-', 'r1-']);
  });

  it('several runs inside a run keep the turn of the run around them', async () => {
    const { log, work, run } = stage();
    await runInTurns(names(2).map((n) => run(n, () => runInTurns(['x', 'y'].map((m): TurnRun => ({
      group: 'inner', lane: m, run: (inTurn) => inTurn(async () => { await waitOutside(() => pause(5)); await work(`${n}${m}`); }),
    })), 10))), 10);
    expect(log).toEqual(['r0x', 'r0y', 'r1x', 'r1y']);
  });
});

it('a run that holds a transaction keeps its turn while it waits', async () => {
  const { log, work, run } = stage();
  await runInTurns([
    run('a', async () => { await keepTurn(() => waitOutside(() => pause(10))); await work('a'); }),
    run('b', () => work('b')),
  ], 10);
  expect(log).toEqual(['a', 'b']);
});

describe('forkTurn', () => {
  it('a run gives up its turn only while every part of it waits outside', async () => {
    const { log, work, run } = stage();
    await runInTurns([
      run('a', async () => {
        await forkTurn([
          async () => { await waitOutside(() => pause(5)); },
          async () => { await work('a works'); await pause(30); await work('a works on'); await waitOutside(() => pause(20)); },
        ], (going) => Promise.all(going));
        await work('a joined');
      }),
      run('b', () => work('b')),
    ], 10);
    expect(log).toEqual(['a works', 'a works on', 'b', 'a joined']);
  });

  it('parts that wait for nothing outside let no other run in', async () => {
    const { log, work, run } = stage();
    await runInTurns([
      run('a', async () => {
        await forkTurn([() => pause(5), () => pause(1)], (going) => Promise.all(going));
        await work('a joined');
      }),
      run('b', () => work('b')),
    ], 10);
    expect(log).toEqual(['a joined', 'b']);
  });

  it.each([['waits outside', (ms: number) => waitOutside(() => pause(ms))], ['works', pause]] as const)(
    'a run that gives up on a part that %s has its turn again, and the part never disturbs it',
    async (_, going) => {
      const { log, work, run } = stage();
      await runInTurns([
        run('a', async () => {
          await forkTurn([() => going(25)], ([part]) => Promise.race([part, pause(5)]));
          await work('a+');
          await waitOutside(() => pause(40));
          await work('a-');
        }),
        run('b', async () => { await work('b+'); await waitOutside(() => pause(10)); await work('b-'); }),
        run('c', async () => { await waitOutside(() => pause(60)); await work('c'); }),
      ], 10);
      expect(log.slice().sort()).toEqual(['a+', 'a-', 'b+', 'b-', 'c']);
      expect(log.indexOf('b-')).toBeLessThan(log.indexOf('a-'));
    },
  );

  it.each([
    ['waits outside', () => waitOutside(() => pause(40))],
    ['works', () => pause(40)],
    ['stands in line', () => waitOutside(() => pause(5))],
  ] as const)('a run that gives up on a part whose own part %s gives up its turn at its next call', async (_, going) => {
    const { log, run } = stage();
    await runInTurns([
      run('a', async () => {
        const block = () => forkTurn([going], (all) => Promise.all(all));
        await forkTurn([block], ([part]) => Promise.race([part, pause(20)]));
        await waitOutside(() => pause(200));
        log.push('a');
      }),
      // At work when the part that comes back after 5 ms wants to go on, and still when `a` gives it up.
      run('b', async () => { await waitOutside(() => pause(1)); await pause(35); await waitOutside(() => pause(60)); log.push('b'); }),
    ], 10);
    expect(log).toEqual(['b', 'a']);
  });

  it('a part left behind when its run ends keeps the turn from nobody', async () => {
    const { log, work, run } = stage();
    await runInTurns([
      run('a', async () => { void waitOutside(() => pause(15)).catch(() => {}); }),
      run('b', async () => { await work('b'); await pause(30); await work('b on'); }),
      run('c', () => work('c')),
    ], 10);
    expect(log).toEqual(['b', 'b on', 'c']);
  });
});

describe('withTimeLimit', () => {
  const late = () => new Error('late');
  /** Runs `body` as one run, beside one that works from 5 ms on, for 300 ms. */
  const besideAtWork = async (body: () => Promise<unknown>) => {
    const { log, run } = stage();
    let answer: unknown;
    await runInTurns([
      run('a', async () => { answer = await body().catch((err: Error) => err.message); log.push('a'); }),
      run('b', async () => { await waitOutside(() => pause(5)); await pause(300); log.push('b'); }),
    ], 10);
    return { answer, log };
  };

  it('does not count the time the part stands in line, and counts on when it works again', async () => {
    const quick = () => waitOutside(() => pause(20));
    expect(await besideAtWork(() => withTimeLimit(150, async () => { await quick(); return 'done'; }, late)))
      .toEqual({ answer: 'done', log: ['b', 'a'] });
    expect((await besideAtWork(() => withTimeLimit(150, async () => { await quick(); await pause(400); }, late))).answer).toBe('late');
  });

  it('nor when the wait is in a part of the part, with or without a limit of its own', async () => {
    const quick = () => waitOutside(() => pause(20));
    const both = (going: Array<Promise<unknown>>) => Promise.all(going);
    expect((await besideAtWork(() => withTimeLimit(150, () => forkTurn([quick, quick], both), late))).answer).toHaveLength(2);
    expect((await besideAtWork(() => withTimeLimit(150, () => withTimeLimit(140, quick, late), late))).answer).toBeUndefined();
    // The inner one is late: the run then stands in line with the failure, and the outer limit does not run out over it.
    expect((await besideAtWork(() => withTimeLimit(150, () => withTimeLimit(15, () => waitOutside(() => pause(600)), () => new Error('inner')), late))).answer).toBe('inner');
  });

  it('counts the time outside, also while another part stands in line', async () => {
    const slow = () => waitOutside(() => pause(400));
    expect((await besideAtWork(() => withTimeLimit(40, slow, late))).answer).toBe('late');
    expect((await besideAtWork(() => withTimeLimit(40, () => forkTurn([slow, () => waitOutside(() => pause(10))], (going) => Promise.all(going)), late))).answer).toBe('late');
  });

  it('is a plain time limit outside runInTurns', async () => {
    expect(await withTimeLimit(200, async () => 1, late)).toBe(1);
    await expect(withTimeLimit(5, () => pause(100), late)).rejects.toThrow('late');
  });
});

it('outside runInTurns the calls are only made', async () => {
  expect(await waitOutside(async () => 1)).toBe(1);
  expect(await forkTurn([async () => 1, async () => 2], (going) => Promise.all(going))).toEqual([1, 2]);
  await expect(waitOutside(() => { throw new Error('now'); })).rejects.toThrow('now');
});
