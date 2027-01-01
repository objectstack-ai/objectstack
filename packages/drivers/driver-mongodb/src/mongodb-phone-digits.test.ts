// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** Server-free, over the document `translateFilter` emits, as `mongodb-icontains.test.ts` is. */

import { describe, expect, it } from 'vitest';
import { PhoneDigits } from '@objectstack/spec/data';
import { translateFilter } from './mongodb-filter.js';

const patternFor = (digits: string): RegExp => {
  const out = translateFilter({ phone: { $icontains: PhoneDigits.of(digits) } }) as { phone: { $regex: string } };
  expect(Object.keys(out.phone)).toEqual(['$regex']);
  return new RegExp(out.phone.$regex);
};

describe('PhoneDigits on driver-mongodb', () => {
  it.each([
    ['2025550133', '+12025550133', true],
    ['12025550133', '+12025550133', true],
    ['2025550112', '+1 202-555-0112', true],
    ['12025550112', '+1 202-555-0112', true],
    ['2025550133', '(202) 555.0133', true],
    ['2025550133', '202x555-0133', false],
    ['2025550133', '+1 202-555-0112', false],
  ])('%s on %s: %s', (digits, stored, found) => {
    expect(patternFor(digits).test(stored)).toBe(found);
  });

  it('a copy without the brand is refused, as any object is', () => {
    expect(() => translateFilter({ phone: { $icontains: { digits: '202' } } }))
      .toThrow(expect.objectContaining({ code: 'INVALID_FILTER', status: 400 }));
  });
});
