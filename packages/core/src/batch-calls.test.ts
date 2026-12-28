// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { currentBatch, runAsOneBatch } from './batch-calls.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('the calls of one batch', () => {
  it('find one object, and another batch finds another', async () => {
    const calls = async () => {
      const first = currentBatch();
      await tick();
      return [first, currentBatch(), await runAsOneBatch(async () => currentBatch())];
    };
    const [one, other] = await Promise.all([runAsOneBatch(calls), runAsOneBatch(calls)]);
    expect(one[0]).toBeTypeOf('object');
    expect(new Set(one).size).toBe(1);
    expect(new Set(other).size).toBe(1);
    expect(one[0]).not.toBe(other[0]);
    expect(currentBatch()).toBeUndefined();
  });

  it.each(['answers', 'fails'])('is over once the batch %s, also for work that outlives it', async (end) => {
    let late!: Promise<unknown>;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const batch = runAsOneBatch(async () => {
      late = held.then(() => currentBatch());
      if (end === 'fails') throw new Error('refused');
    });
    await (end === 'fails' ? expect(batch).rejects.toThrow('refused') : batch);
    release();
    expect(await late).toBeUndefined();
  });
});
