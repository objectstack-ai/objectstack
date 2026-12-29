// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46776 — a displayed number is written by a kept formatter. It
 * answers what a new `Intl.NumberFormat` answers, builds one for a column of
 * numbers, and keeps none for a locale or a currency `Intl` refuses.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMeasure } from '../dataset-format';
import { formatDisplayNumber } from '../number-display';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every formatter asked for from here on, each still the runtime's own. */
function recordFormatters() {
  const Runtime = Intl.NumberFormat;
  return vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return new Runtime(locales as string, options);
  } as never);
}

describe('a kept number formatter', () => {
  it.each(['en-US', 'zh-CN', 'de-DE', 'es-ES', undefined])('answers what the runtime answers, in %s', (locale) => {
    // Twice over, so that the second round is written by the kept ones.
    for (const value of [1234.5, -0.004, 1234.5, -0.004]) {
      expect(formatDisplayNumber(value, { locale, maximumFractionDigits: 2 })).toBe(
        new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value),
      );
      expect(formatDisplayNumber(value, { locale, minimumFractionDigits: 3 })).toBe(
        new Intl.NumberFormat(locale, { minimumFractionDigits: 3 }).format(value),
      );
      expect(formatDisplayNumber(value, { locale, currency: 'EUR' })).toBe(
        new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(value),
      );
      expect(formatDisplayNumber(value, { locale, useGrouping: false })).toBe(
        new Intl.NumberFormat(locale, { useGrouping: false }).format(value),
      );
    }
  });

  it('is built once for the many numbers of a column', () => {
    const built = recordFormatters();
    for (let i = 0; i < 1000; i++) formatMeasure(i + 0.5, '0,0.00', undefined, undefined, 'fr');
    expect(built).toHaveBeenCalledTimes(1);
  });

  it('is not kept for what `Intl` refuses', () => {
    for (let i = 0; i < 2; i++) {
      expect(formatDisplayNumber(1234.5, { locale: 'not_a_locale', minimumFractionDigits: 2 })).toBe(
        new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 }).format(1234.5),
      );
      expect(() => formatDisplayNumber(1, { locale: 'en-US', currency: 'NOPE!' })).toThrow(RangeError);
    }
  });
});
