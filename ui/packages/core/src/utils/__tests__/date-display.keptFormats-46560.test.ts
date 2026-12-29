// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46560 — a date face keeps the formatter it was written with. It
 * answers what `toLocale…String` answers, builds one formatter for many dates,
 * and never keeps the viewer's zone.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDate, formatDateTime, formatDateTimeCompactParts, setDisplayTimeZone } from '../date-display';

afterEach(() => {
  setDisplayTimeZone(undefined);
  vi.restoreAllMocks();
});

const day = { year: 'numeric', month: 'short', day: 'numeric' } as const;
const instant = new Date('2024-07-04T23:30:15Z');

/** Every formatter asked for from here on, each still the runtime's own. */
function recordFormatters() {
  const Runtime = Intl.DateTimeFormat;
  return vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new Runtime(locales, options);
  } as never);
}

describe('a kept formatter', () => {
  it.each(['en-US', 'zh-CN', 'de', 'ar', undefined])('answers what the runtime answers, in %s', (locale) => {
    for (const zone of [undefined, 'Asia/Shanghai', 'America/New_York']) {
      setDisplayTimeZone(zone);
      expect(formatDate(instant, undefined, { locale })).toBe(instant.toLocaleDateString(locale, { ...day, timeZone: zone }));
      expect(formatDateTime(instant, { locale })).toBe(
        instant.toLocaleDateString(locale, { ...day, hour: '2-digit', minute: '2-digit', timeZone: zone }),
      );
      expect(formatDateTimeCompactParts(instant, { locale })?.time).toBe(
        instant.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone }).toLowerCase(),
      );
    }
  });

  it('is built once for the many dates of a column', () => {
    const built = recordFormatters();
    const own = vi.spyOn(Date.prototype, 'toLocaleDateString');
    for (let i = 1; i <= 28; i++) formatDate(`2023-02-${String(i).padStart(2, '0')}`, undefined, { locale: 'fr' });
    expect(built).toHaveBeenCalledTimes(1);
    expect(own).not.toHaveBeenCalled();
  });

  it("reads the viewer's clock off the date, and keeps no formatter that holds their zone", () => {
    const built = recordFormatters();
    // Half past seven the next morning, where the viewer is.
    const elsewhere = Object.assign(new Date(instant), { getDate: () => 5, getHours: () => 7 });
    expect(formatDate(elsewhere, undefined, { locale: 'en-GB' })).toBe('5 Jul 2024');
    expect(formatDateTimeCompactParts(elsewhere, { locale: 'en-GB' })?.time).toBe('7:30 am');
    expect(built.mock.calls.length).toBeGreaterThan(0);
    for (const [, options] of built.mock.calls) expect(options?.timeZone).toBe('UTC');
  });
});
