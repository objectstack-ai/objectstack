// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { runAsOneBatch } from '../batch-calls.js';
import { askingOwnersOnce, ownerReadScope } from './owner-read-answers.js';

describe('[#48372] the scope in which a new owner is asked about once', () => {
  it('is one key for all the writes of a door, a nested door included, and another for the next door', async () => {
    const seen: Array<object | undefined> = [];
    await askingOwnersOnce(async () => {
      seen.push(ownerReadScope());
      await askingOwnersOnce(async () => { seen.push(ownerReadScope()); });
    });
    await askingOwnersOnce(async () => { seen.push(ownerReadScope()); });
    expect(seen[0]).toBeDefined();
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).not.toBe(seen[0]);
    expect(ownerReadScope()).toBeUndefined();
  });

  it('a data batch is such a scope already, and a door inside one opens no second', async () => {
    await runAsOneBatch(async () => {
      const batch = ownerReadScope();
      expect(batch).toBeDefined();
      await askingOwnersOnce(async () => { expect(ownerReadScope()).toBe(batch); });
    });
  });

  it('is over with the door\'s call, a failed one included: work that outlives it finds none', async () => {
    let late: Promise<object | undefined> | undefined;
    await expect(askingOwnersOnce(async () => {
      late = new Promise((resolve) => setTimeout(() => resolve(ownerReadScope()), 5));
      throw new Error('the door failed');
    })).rejects.toThrow('the door failed');
    expect(await late).toBeUndefined();
  });
});
