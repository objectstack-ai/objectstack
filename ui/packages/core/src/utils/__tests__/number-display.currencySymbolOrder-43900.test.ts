/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43900 — `US$` reads `US$` in an Arabic page, not `$US`.
 *
 * Arabic puts the symbol last. Its `$` has no direction of its own, so the
 * right-to-left paragraph drew it on the far side of `US`. The formatter adds a
 * left-to-right mark after the symbol, in right-to-left money text only.
 */

import { describe, expect, it } from 'vitest';
import { formatDisplayNumber, keepCurrencySymbolOrder } from '../number-display.js';
import { formatMeasure } from '../dataset-format.js';

const LRM = '\u200e';
const intl = (locale: string, currency: string, value: number) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);

describe('a Latin currency symbol in right-to-left money text (objectstack#43900)', () => {
  it.each(['ar', 'ar-SA', 'ar-EG'])('%s: US$ is followed by a left-to-right mark', (locale) => {
    for (const value of [600000, -1234.5]) {
      const text = formatDisplayNumber(value, { locale, currency: 'USD' });
      expect(text).toContain(`US$${LRM}`);
      // The mark is the only difference from what `Intl` wrote.
      expect(text.replace(`US$${LRM}`, 'US$')).toBe(intl(locale, 'USD', value));
    }
  });

  it('covers every symbol of that shape, and leaves one without letters alone', () => {
    expect(formatDisplayNumber(5, { locale: 'ar', currency: 'CAD' })).toContain(`CA$${LRM}`);
    expect(formatDisplayNumber(5, { locale: 'ar', currency: 'CNY' })).toContain(`CN¥${LRM}`);
    expect(formatDisplayNumber(5, { locale: 'ar', currency: 'EUR' })).toBe(intl('ar', 'EUR', 5));
    expect(formatDisplayNumber(5, { locale: 'ar', currency: 'SAR' })).toBe(intl('ar', 'SAR', 5));
  });

  it('is idempotent, and does not double the mark `Intl` writes itself in Hebrew', () => {
    const once = formatDisplayNumber(5, { locale: 'ar', currency: 'USD' });
    expect(keepCurrencySymbolOrder(once)).toBe(once);
    expect(formatDisplayNumber(5, { locale: 'he', currency: 'CNY' })).toBe(intl('he', 'CNY', 5));
  });

  it.each(['en-US', 'en-CA', 'zh-CN', 'ja-JP', 'de-DE', 'es-MX', 'fr-CA', 'pt-BR'])(
    '%s: byte for byte what Intl wrote',
    (locale) => {
      for (const currency of ['USD', 'CAD', 'CNY', 'EUR']) {
        expect(formatDisplayNumber(-1234.5, { locale, currency })).toBe(intl(locale, currency, -1234.5));
      }
    },
  );

  it('changes no Arabic number that is not money', () => {
    expect(formatDisplayNumber(1234.5, { locale: 'ar' })).toBe(new Intl.NumberFormat('ar').format(1234.5));
  });

  it('reaches a dashboard measure through the same formatter', () => {
    expect(formatMeasure(600000, undefined, 'USD', undefined, 'ar')).toContain(`US$${LRM}`);
  });
});
