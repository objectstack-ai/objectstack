// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { GetLooseItemCountsResponseSchema } from './loose-item-counts.zod';

describe('GetLooseItemCountsResponseSchema (#42690)', () => {
  it('takes counts, a zero included, beside the types not counted', () => {
    const answer = { counts: [{ type: 'flow', count: 2 }, { type: 'view', count: 0 }], uncounted: ['datasource'] };
    expect(GetLooseItemCountsResponseSchema.parse(answer)).toEqual(answer);
  });

  it('requires `uncounted`, so an answer cannot leave out that a type was not counted', () => {
    expect(GetLooseItemCountsResponseSchema.safeParse({ counts: [] }).success).toBe(false);
  });

  it.each([
    ['a negative count', { counts: [{ type: 'flow', count: -1 }], uncounted: [] }],
    ['a fractional count', { counts: [{ type: 'flow', count: 1.5 }], uncounted: [] }],
    ['a member of a row it does not declare', { counts: [{ type: 'flow', count: 1, names: ['f1'] }], uncounted: [] }],
    ['a member it does not declare', { counts: [], uncounted: [], total: 0 }],
  ])('refuses %s', (_label, answer) => {
    expect(GetLooseItemCountsResponseSchema.safeParse(answer).success).toBe(false);
  });
});
