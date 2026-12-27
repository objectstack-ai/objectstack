// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  newUnitCommitQueue,
  runOutsideOpenUnitsOnCommit,
  settleUnitCommitQueue,
  UNIT_ROLLED_BACK,
} from './unit-detach.js';

/** A unit of work that is open for the calls `dispatch` makes. */
function openUnit() {
  const store = new AsyncLocalStorage<any>();
  const entry = { transaction: {}, commitQueue: newUnitCommitQueue() };
  return {
    dispatch: <T>(body: () => Promise<T>) =>
      store.run(entry, () => runOutsideOpenUnitsOnCommit(store, undefined, undefined, body)),
    settle: (committed: boolean) => settleUnitCommitQueue(entry.commitQueue, committed),
  };
}

const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });
/** Until every start that is in line has had its turn. */
const turns = async (n: number) => { for (let i = 0; i < n; i++) await turn(); };

describe('the runs a commit releases start one a turn of the event loop (#45923)', () => {
  // One line for the module: each test finds it empty.
  afterEach(() => turns(2));

  it('starts the first at the commit and leaves a turn between it and each later one', async () => {
    const unit = openUnit();
    const seen: string[] = [];
    const runs = ['a', 'b', 'c'].map((name) => unit.dispatch(async () => { seen.push(name); }));
    expect(seen).toEqual([]);

    unit.settle(true);
    // The save goes on here, with one run started and not three.
    expect(seen).toEqual(['a']);

    for (let i = 0; i < 4; i++) {
      await turn();
      seen.push('|');
    }
    // In each turn the line moves before this test writes its mark.
    expect(seen.join('')).toBe('ab|c|||');
    await Promise.all(runs);
  });

  it('keeps the order over two units that commit in one turn', async () => {
    const one = openUnit();
    const two = openUnit();
    const seen: string[] = [];
    const runs = [
      one.dispatch(async () => { seen.push('one 1'); }),
      one.dispatch(async () => { seen.push('one 2'); }),
      two.dispatch(async () => { seen.push('two 1'); }),
      two.dispatch(async () => { seen.push('two 2'); }),
    ];
    one.settle(true);
    two.settle(true);
    await Promise.all(runs);
    expect(seen).toEqual(['one 1', 'one 2', 'two 1', 'two 2']);
  });

  it('does not wait for a run that is still going before it starts the next', async () => {
    const unit = openUnit();
    let release!: () => void;
    const slow = unit.dispatch(() => new Promise<string>((resolve) => { release = () => resolve('slow'); }));
    const next = unit.dispatch(async () => 'next');
    unit.settle(true);
    expect(await next).toBe('next');
    release();
    expect(await slow).toBe('slow');
  });

  it('goes on after a run that throws at its start, and that run answers its own error', async () => {
    const unit = openUnit();
    const first = unit.dispatch(async () => 'first');
    const bad = unit.dispatch((() => { throw new Error('at its start'); }) as () => Promise<string>);
    const last = unit.dispatch(async () => 'last');
    const refused = expect(bad).rejects.toThrow('at its start');
    unit.settle(true);
    await refused;
    expect(await Promise.all([first, last])).toEqual(['first', 'last']);
  });

  it('keeps each run in the async context of its own dispatch', async () => {
    const who = new AsyncLocalStorage<string>();
    const unit = openUnit();
    const runs = ['ada', 'bob', 'cy'].map((name) => who.run(name, () => unit.dispatch(async () => who.getStore())));
    who.run('the committer', () => unit.settle(true));
    expect(await Promise.all(runs)).toEqual(['ada', 'bob', 'cy']);
  });

  it('starts at once again when the line is empty', async () => {
    const unit = openUnit();
    const run = unit.dispatch(async () => undefined);
    unit.settle(true);
    await run;
    await turns(2);

    const later = openUnit();
    let started = false;
    const again = later.dispatch(async () => { started = true; });
    later.settle(true);
    expect(started).toBe(true);
    await again;
  });

  it('moves on while a test fakes the timers', async () => {
    vi.useFakeTimers();
    try {
      const unit = openUnit();
      const runs = ['a', 'b', 'c'].map((name) => unit.dispatch(async () => name));
      unit.settle(true);
      expect(await Promise.all(runs)).toEqual(['a', 'b', 'c']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts none of them after a rollback', async () => {
    const unit = openUnit();
    let ran = 0;
    const runs = [1, 2, 3].map(() => unit.dispatch(async () => { ran += 1; }));
    unit.settle(false);
    expect(await Promise.all(runs)).toEqual([UNIT_ROLLED_BACK, UNIT_ROLLED_BACK, UNIT_ROLLED_BACK]);
    await turns(3);
    expect(ran).toBe(0);
  });
});
