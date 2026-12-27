// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { settleTogether } from './settle-together.js';

const later = <T>(answer: () => T): Promise<T> => new Promise((resolve, reject) => {
  setTimeout(() => {
    try { resolve(answer()); } catch (e) { reject(e); }
  }, 20);
});

describe('[#46223] settleTogether', () => {
  it('answers every pass in the order given', async () => {
    expect(await settleTogether([later(() => 2), Promise.resolve('b')])).toEqual([2, 'b']);
  });

  it('throws the one failure only after the other pass has ended', async () => {
    let ended = false;
    const failure = new Error('grants');
    await expect(settleTogether([Promise.reject(failure), later(() => { ended = true; })])).rejects.toBe(failure);
    expect(ended).toBe(true);
  });

  it('reports every failure', async () => {
    const both = settleTogether([Promise.reject(new Error('grants')), later(() => { throw new Error('sessions'); })]);
    await expect(both).rejects.toMatchObject({ message: 'grants; sessions', errors: [{ message: 'grants' }, { message: 'sessions' }] });
  });
});
