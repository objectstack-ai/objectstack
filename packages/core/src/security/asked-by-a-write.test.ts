// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { askedByAWrite, isAskedByAWrite } from './asked-by-a-write.js';

describe('a question asked on a write\'s behalf', () => {
  it('is known to the async work that answers it, and to nothing outside it', async () => {
    const elsewhere = new Promise<boolean>((resolve) => setTimeout(() => resolve(isAskedByAWrite()), 5));
    const inside = await askedByAWrite(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return isAskedByAWrite();
    });
    expect([inside, await elsewhere, isAskedByAWrite()]).toEqual([true, false, false]);
  });

  it('ends with the question, answered or refused', async () => {
    await expect(askedByAWrite(async () => { throw new Error('refused'); })).rejects.toThrow('refused');
    expect(isAskedByAWrite()).toBe(false);
  });

  it('is one scope for every copy of this package in the process', async () => {
    vi.resetModules();
    const copy = await import('./asked-by-a-write.js');
    expect(copy.isAskedByAWrite).not.toBe(isAskedByAWrite);
    expect(await askedByAWrite(async () => copy.isAskedByAWrite())).toBe(true);
  });
});
