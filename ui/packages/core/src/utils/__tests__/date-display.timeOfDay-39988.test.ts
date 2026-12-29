/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39988 — one date face and one clock rule across the date family.
 *
 * - `formatDateTimeCompactParts`' date half is `formatDate`'s default face with
 *   the year always written, so a `date` and a `datetime` write one day one way;
 * - `formatTimeOfDay` draws a `time` field's stored clock with the compact
 *   face's time-half rule, seconds only when the value has some.
 *
 * The suite runs in UTC (`vitest.config.mts`), so an instant's clock is its
 * UTC clock unless a display zone is declared.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatDateTimeCompactParts,
  formatTimeOfDay,
  setDisplayTimeZone,
} from '../date-display';

afterEach(() => setDisplayTimeZone(undefined));

const INSTANT = '2024-06-17T22:30:00.000Z';

describe('the compact date half is formatDate\'s face, with the year (objectstack#39988)', () => {
  it.each(['en-US', 'zh-CN', 'de-DE', 'ja-JP'])('%s', (locale) => {
    const day = formatDate('2024-06-17', undefined, { locale, alwaysShowYear: true });
    expect(formatDateTimeCompactParts(INSTANT, { locale })?.date).toBe(day);
    expect(formatDateTime(INSTANT, { style: 'compact', locale }).startsWith(`${day} `)).toBe(true);
  });

  it('zh-CN and en literals', () => {
    expect(formatDateTime(INSTANT, { style: 'compact', locale: 'zh-CN' })).toBe('2024年6月17日 下午10:30');
    expect(formatDateTime(INSTANT, { style: 'compact', locale: 'en-US' })).toBe('Jun 17, 2024 10:30 pm');
  });

  it('keeps the year in the current year (objectui#8209 declines the date-only drop)', () => {
    const year = new Date().getFullYear();
    const instant = new Date(Date.UTC(year, 5, 17, 12)).toISOString();
    expect(formatDateTimeCompactParts(instant, { locale: 'en-US' })?.date).toBe(`Jun 17, ${year}`);
  });
});

describe('formatTimeOfDay — a time field\'s clock, by the compact time-half rule (objectstack#39988)', () => {
  it('reads the stored clock as the compact face reads an instant\'s', () => {
    for (const locale of ['en-US', 'zh-CN', 'de-DE']) {
      expect(formatTimeOfDay('22:30:00', { locale })).toBe(formatDateTimeCompactParts(INSTANT, { locale })?.time);
    }
    expect(formatTimeOfDay('14:30:00', { locale: 'zh-CN' })).toBe('下午2:30');
    expect(formatTimeOfDay('14:30:00', { locale: 'en-US' })).toBe('2:30 pm');
    expect(formatTimeOfDay('00:00', { locale: 'en-US' })).toBe('12:00 am');
  });

  it('writes seconds only when the value has some, and a non-zero fraction after them', () => {
    expect(formatTimeOfDay('14:30:15', { locale: 'en-US' })).toBe('2:30:15 pm');
    expect(formatTimeOfDay('14:30:00.000', { locale: 'en-US' })).toBe('2:30 pm');
    expect(formatTimeOfDay('14:30:15.250', { locale: 'en-US' })).toBe('2:30:15.25 pm');
    expect(formatTimeOfDay('14:30:00.5', { locale: 'en-US' })).toBe('2:30:00.5 pm');
  });

  it('a time of day takes no display zone', () => {
    setDisplayTimeZone('Asia/Shanghai');
    expect(formatTimeOfDay('14:30:00', { locale: 'en-US' })).toBe('2:30 pm');
  });

  it('null for anything that is not a stored time of day', () => {
    for (const value of ['', 'soon', '24:00:00', '12:60', '9:30', '14:30Z', '2026-06-17T14:30:00Z']) {
      expect(formatTimeOfDay(value, { locale: 'en-US' }), value).toBeNull();
    }
  });
});
