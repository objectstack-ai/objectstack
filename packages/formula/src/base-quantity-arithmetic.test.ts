// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0158 U7 R2] The base-quantity conversion arithmetic on the standard
// units' own ratios: one rounding, half away from zero, to the base field's
// decimals. What a write projects or refuses with it is pinned in objectql's
// `base-quantity-projection.test.ts`.

import { describe, it, expect } from 'vitest';
import { STANDARD_UNITS } from '@objectstack/spec/data';
import { baseQuantityByFactor, baseQuantityByRatio, unitRatioFactor, UNIT_FACTOR_PLACES } from './base-quantity-arithmetic';
import { formatScaledDecimal, toScaledDecimal, type ScaledDecimal } from './home-amount-arithmetic';

const dec = (value: number | string): ScaledDecimal => toScaledDecimal(value)!;
const ratioOf = (code: string): ScaledDecimal => {
  const unit = STANDARD_UNITS[code]!;
  if (!('ratio' in unit)) throw new Error(`${code} has no ratio`);
  return dec(unit.ratio);
};

const byFactor = (quantity: number | string, factor: number | string, places: number): string =>
  formatScaledDecimal(baseQuantityByFactor(dec(quantity), dec(factor), places));
const byRatio = (quantity: number | string, unit: string, base: string, places: number): string =>
  formatScaledDecimal(baseQuantityByRatio(dec(quantity), ratioOf(unit), ratioOf(base), places));

describe('by a factor the app supplies', () => {
  it('multiplies exactly and rounds to the base field\'s decimals', () => {
    expect(byFactor(1.5, 200, 3)).toBe('300.000');
    expect(byFactor(3, 3.78541, 3)).toBe('11.356'); // 11.35623
    expect(byFactor(0.333, 200, 3)).toBe('66.600');
    expect(byFactor(0.333, 200, 0)).toBe('67');
    expect(byFactor(1, '1.0005', 3)).toBe('1.001');
  });

  it('rounds a tie away from zero on both signs, with no float in the way', () => {
    expect(byFactor(1.005, 1, 2)).toBe('1.01'); // the double is 1.00499999…
    expect(byFactor(-1.005, 1, 2)).toBe('-1.01');
    expect(byFactor('0.1', '0.2', 2)).toBe('0.02');
    expect(byFactor(0, 200, 3)).toBe('0.000');
  });

  it('keeps digits a double would lose', () => {
    expect(byFactor('12345678901234.567', '1000', 0)).toBe('12345678901234567');
  });
});

describe('by the ratios of the two units', () => {
  it('converts into the base unit named, not into the dimension\'s own base', () => {
    expect(byRatio(1, 'GLL', 'LTR', 3)).toBe('3.785');
    expect(byRatio(3, 'GLL', 'LTR', 3)).toBe('11.356');
    expect(byRatio(1, 'GLL', 'LTR', 5)).toBe('3.78541');
    expect(byRatio(1, 'GLL', 'MTQ', 3)).toBe('0.004');
    expect(byRatio(2, 'KGM', 'GRM', 0)).toBe('2000');
  });

  it('rounds once: a tie the stored factor would round down is kept', () => {
    // 3 pieces are exactly 0.25 dozen, and 6 are exactly 0.5.
    expect(byRatio(3, 'H87', 'DZN', 1)).toBe('0.3');
    expect(byRatio(-3, 'H87', 'DZN', 1)).toBe('-0.3');
    expect(byRatio(6, 'H87', 'DZN', 0)).toBe('1');
    const stored = formatScaledDecimal(unitRatioFactor(ratioOf('H87'), ratioOf('DZN'))!);
    expect(stored).toBe('0.083333333333');
    expect(byFactor(3, stored, 1)).toBe('0.2');
  });
});

describe('the factor two ratios give', () => {
  it('is the quotient at twelve decimals', () => {
    expect(UNIT_FACTOR_PLACES).toBe(12);
    expect(formatScaledDecimal(unitRatioFactor(ratioOf('GLL'), ratioOf('LTR'))!)).toBe('3.785411784000');
    expect(formatScaledDecimal(unitRatioFactor(ratioOf('KGM'), ratioOf('KGM'))!)).toBe('1.000000000000');
  });

  it('is undefined when it rounds to zero, never a factor of 0', () => {
    expect(unitRatioFactor(dec('0.000000000001'), dec('1000'))).toBeUndefined();
    expect(unitRatioFactor(dec('0.0000000005'), dec('1000'))).toEqual({ digits: 1n, scale: 12 }); // a half, rounded up
  });

  it('exists for every pair of standard units in one dimension', () => {
    const rated = Object.entries(STANDARD_UNITS).filter(([, unit]) => 'ratio' in unit);
    expect(rated.length).toBeGreaterThan(20);
    for (const [from, a] of rated) {
      for (const [to, b] of rated) {
        if (a.dimension !== b.dimension) continue;
        expect(unitRatioFactor(ratioOf(from), ratioOf(to)), `${from} to ${to}`).toBeDefined();
      }
    }
  });
});
