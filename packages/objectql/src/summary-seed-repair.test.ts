// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { summaryHolds } from './summary-seed-repair.js';

describe('[#44314] summaryHolds: is the stored total what its column makes of the right one', () => {
  it.each([
    ['the same number', 12.5, 12.5],
    ['a numeric string', '12.500', 12.5],
    ['no value on either side', null, undefined],
    ['the last digit of a double: 0.1 + 0.2 + 0.3 in another order', 0.6, 0.1 + 0.2 + 0.3],
    ['a PostgreSQL `real`', 1234567.9, 1234567.89],
    ['a PostgreSQL `real` average', 10.333333, 31 / 3],
    ['a `real` handed over as its double', Math.fround(0.1), 0.1],
    ['a `real` as a string', '1234567.9', 1234567.89],
    ['an average in a column of two decimals', 10.33, 31 / 3],
  ])('yes: %s', (_n, stored, computed) => {
    expect(summaryHolds(stored, computed)).toBe(true);
  });

  it.each([
    ['one cent less', 1234567.88, 1234567.89],
    ['one cent more on a large total', 987654321.12, 987654321.11],
    ['a missing line', 20, 30],
    ['never computed', null, 30],
    ['never computed, and the right total is nought', null, 0],
    ['nothing left to total', 30, null],
    ['an average that is another one', 10.34, 31 / 3],
    ['no number', 'abc', 30],
  ])('no: %s', (_n, stored, computed) => {
    expect(summaryHolds(stored, computed)).toBe(false);
  });
});
