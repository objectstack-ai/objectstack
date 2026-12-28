// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#42692 — `KeyedReads`: one read per object, kept through a refetch, forgotten on a clear. */

import { describe, expect, it, vi } from 'vitest';
import { KeyedReads } from '../keyedReads';

function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('KeyedReads', () => {
  it('asks once, and tells its readers when the answer lands', async () => {
    const landed = vi.fn();
    const reads = new KeyedReads<string>(landed);
    const ask = vi.fn(async () => 'a');
    expect(reads.read('k', ask)).toEqual({ state: 'pending' });
    expect(reads.read('k', ask)).toEqual({ state: 'pending' });
    await settle();
    expect(reads.read('k', ask)).toEqual({ state: 'ready', value: 'a' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it('keeps an answer while it is asked again, and when that fails', async () => {
    const reads = new KeyedReads<string>(() => {});
    const answers = [Promise.resolve('a'), Promise.reject(new Error('down')), Promise.resolve('b')];
    answers[1].catch(() => {});
    reads.read('k', () => answers.shift()!);
    await settle();
    await Promise.all(reads.refetch());
    expect(reads.peek('k')).toEqual({ state: 'ready', value: 'a' });
    await Promise.all(reads.refetch());
    expect(reads.peek('k')).toEqual({ state: 'ready', value: 'b' });
  });

  it('is at rest once the last ask has answered or failed, and at once when nothing is asked', async () => {
    const reads = new KeyedReads<string>(() => {});
    await reads.atRest('never asked');
    const asks = [held<string>(), held<string>()];
    let next = 0;
    reads.read('k', () => asks[next++]!.promise);
    const rested = vi.fn();
    void reads.atRest('k').then(rested);
    void reads.refetch();
    asks[0]!.resolve('overtaken');
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the overtaken answer ends no wait
    await settle();
    expect(rested).not.toHaveBeenCalled();
    asks[1]!.reject(new Error('down'));
    await vi.waitFor(() => expect(rested).toHaveBeenCalledTimes(1));
    expect(reads.peek('k')).toEqual({ state: 'failed' });
  });

  it('a read that never answered is failed, and not asked again until a refetch', async () => {
    const reads = new KeyedReads<string>(() => {});
    let up = false;
    const ask = vi.fn(async () => { if (!up) throw new Error('down'); return 'a'; });
    reads.read('k', ask);
    await settle();
    expect(reads.read('k', ask)).toEqual({ state: 'failed' });
    expect(ask).toHaveBeenCalledTimes(1);
    up = true;
    await Promise.all(reads.refetch());
    expect(reads.peek('k')).toEqual({ state: 'ready', value: 'a' });
  });

  it('an answer on the wire when the reads were cleared lands nowhere', async () => {
    const landed = vi.fn();
    const reads = new KeyedReads<string>(landed);
    const old = held<string>();
    reads.read('k', () => old.promise);
    reads.clear();
    const next = held<string>();
    reads.read('k', () => next.promise);
    old.resolve('old world');
    await settle();
    expect(reads.peek('k')).toEqual({ state: 'pending' });
    expect(landed).not.toHaveBeenCalled();
    next.resolve('new world');
    await settle();
    expect(reads.peek('k')).toEqual({ state: 'ready', value: 'new world' });
  });

  it('an answer that a later ask overtook is dropped', async () => {
    const reads = new KeyedReads<string>(() => {});
    const first = held<string>();
    const second = held<string>();
    const asks = [first, second];
    reads.read('k', () => asks.shift()!.promise);
    const again = reads.refetch();
    second.resolve('second');
    await Promise.all(again);
    first.resolve('first');
    await settle();
    expect(reads.peek('k')).toEqual({ state: 'ready', value: 'second' });
  });

  it('hands out one array of its answers until one changes, and keeps an equal answer', async () => {
    const reads = new KeyedReads<readonly string[]>(() => {}, (a, b) => a.join() === b.join());
    reads.read('k', async () => ['x']);
    await settle();
    const answers = reads.answers();
    expect(answers).toEqual([['x']]);
    await Promise.all(reads.refetch());
    expect(reads.answers()).toBe(answers);
    reads.read('l', async () => ['y']);
    await settle();
    expect(reads.answers()).toEqual([['x'], ['y']]);
  });
});
