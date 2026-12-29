/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11475 — `percentDisplayValue` scales at the storage the caller
 * STATES, and never at a storage guessed from the value.
 *
 * Its body used to be `value > -1 && value < 1 ? value * 100 : value`. That
 * read neither the field nor its `max`, so it could not tell a fraction-stored
 * `1` (100%) from one percentage point, and it multiplied a whole-stored `0.5`
 * by 100. The storage is now a required argument, the spec's `PercentScale`,
 * and a value outside that union throws.
 *
 * `formatMeasure` keeps the server's `percentScale` annotation. A column the
 * server does not annotate is "not a percentage" in the contract's words, so
 * its `%` pattern states the storage the way numeral reads it: a fraction.
 */

import { describe, it, expect } from 'vitest';
import { percentDisplayValue, formatMeasure } from '../dataset-format';

describe('percentDisplayValue — the storage is stated (objectui#11475)', () => {
  it('a fraction is multiplied by 100 at every magnitude', () => {
    expect(percentDisplayValue(0.25, 'fraction')).toBe(25);
    expect(percentDisplayValue(1, 'fraction')).toBe(100);
    expect(percentDisplayValue(1.5, 'fraction')).toBe(150);
    expect(percentDisplayValue(-1, 'fraction')).toBe(-100);
  });

  it('whole percentage points pass through at every magnitude', () => {
    expect(percentDisplayValue(0.5, 'whole')).toBe(0.5);
    expect(percentDisplayValue(1, 'whole')).toBe(1);
    expect(percentDisplayValue(50, 'whole')).toBe(50);
  });

  it('a storage outside the spec union is refused, not resolved to a branch', () => {
    expect(() => percentDisplayValue(1, 'points' as never)).toThrow(TypeError);
    expect(() => percentDisplayValue(1, undefined as never)).toThrow(
      /percentScale must be 'fraction' or 'whole'/,
    );
  });
});

describe('formatMeasure — a `%` column the server does not annotate reads as a fraction (objectui#11475)', () => {
  it('an unannotated `%` pattern states a fraction, numeral\'s reading', () => {
    expect(formatMeasure(1, '0%')).toBe('100%');
    expect(formatMeasure(0.25, '0%')).toBe('25%');
    expect(formatMeasure(0.5, '0.0%')).toBe('50.0%');
  });

  it('the server annotation still wins, both ways', () => {
    expect(formatMeasure(1, '0.0%', undefined, 'fraction')).toBe('100.0%');
    expect(formatMeasure(1, '0.0%', undefined, 'whole')).toBe('1.0%');
    expect(formatMeasure(50, '0%', undefined, 'whole')).toBe('50%');
  });
});

/** Every share `a` of `b` whose percentage ends on a half at `decimals` places, with the text it rounds up to. */
function sharesEndingOnAHalf(decimals: number): Array<{ a: number; b: number; text: string }> {
  const unit = 100 * 10 ** decimals;
  const shares: Array<{ a: number; b: number; text: string }> = [];
  for (let b = 1; b <= 4000; b++) {
    for (let a = 1; a < b; a++) {
      const halves = (2 * a * unit) / b;
      if (!Number.isInteger(halves) || halves % 2 === 0) continue;
      const steps = String((halves + 1) / 2).padStart(decimals + 1, '0');
      const whole = steps.slice(0, steps.length - decimals);
      shares.push({ a, b, text: decimals ? `${whole}.${steps.slice(-decimals)}%` : `${whole}%` });
    }
  }
  return shares;
}

describe('a percentage that ends on a half rounds up, as every other number does (objectstack#45678)', () => {
  it.each([
    { pattern: '0%', decimals: 0, count: 5200 },
    { pattern: '0.0%', decimals: 1, count: 6800 },
    { pattern: '0.00%', decimals: 2, count: 6800 },
  ])('every share of two whole numbers up to 4,000, at `$pattern`', ({ pattern, decimals, count }) => {
    const shares = sharesEndingOnAHalf(decimals);
    expect(shares).toHaveLength(count);
    const wrong = shares
      .map(({ a, b, text }) => ({ a, b, text, shown: formatMeasure(a / b, pattern) }))
      .filter(({ text, shown }) => shown !== text);
    expect(wrong).toEqual([]);
  });

  it('23 of 80 reads 28.8 %, on either side of zero', () => {
    expect(formatMeasure(23 / 80, '0.0%', undefined, 'fraction')).toBe('28.8%');
    expect(formatMeasure(-23 / 80, '0.0%', undefined, 'fraction')).toBe('-28.8%');
  });

  it('a value below the half still rounds down', () => {
    expect(formatMeasure(0.287499, '0.0%')).toBe('28.7%');
    expect(formatMeasure(0.28749999999, '0.0%')).toBe('28.7%');
  });

  it('the scaling keeps the digits the fraction is written with', () => {
    expect(percentDisplayValue(0.07, 'fraction')).toBe(7);
    expect(percentDisplayValue(0.29, 'fraction')).toBe(29);
    expect(percentDisplayValue(1.5e-7, 'fraction')).toBe(1.5e-5);
    expect(percentDisplayValue(1.5e21, 'fraction')).toBe(1.5e23);
    expect(percentDisplayValue(Infinity, 'fraction')).toBe(Infinity);
    expect(percentDisplayValue(NaN, 'fraction')).toBeNaN();
  });
});
