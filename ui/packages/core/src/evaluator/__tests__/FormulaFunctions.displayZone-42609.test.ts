/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42609 — `DATEFORMAT` prints an instant in the display zone, the
 * zone a `datetime` cell renders it in, so one moment on one page is written
 * by one clock. It used to read the browser's clock whatever the workspace's
 * zone was.
 *
 *  - display zone declared: that zone, in a browser of any zone;
 *  - none declared (nothing served yet, or a host that hands on no zone): the
 *    viewer's own zone, as the `datetime` cell;
 *  - a date-only value: itself, always.
 *
 * The browser-zone blocks run on the forks pool only, driven by
 * `scripts/__tests__/date-only-zone-pins-10183.test.ts`, which explains why a
 * `TZ` written in the normal run does not move the zone.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { formatDateTimeStamp, setDisplayTimeZone } from '../../utils/date-display';
import { FormulaFunctions } from '../FormulaFunctions';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

const WEST = 'America/Los_Angeles';
const EAST = 'Asia/Shanghai';

/** 13:04:05 on December 21st in the west, 05:04:05 on the 22nd in the east. */
const INSTANT = '2026-12-21T21:04:05.000Z';
const FULL = 'YYYY-MM-DD HH:mm:ss';

const DATEFORMAT = new FormulaFunctions().get('DATEFORMAT')!;

/** The `datetime` face's reading of `value`, respelled in {@link FULL}. */
function asTheCellReadsIt(value: string): string {
  const match = /^(\d+)\/(\d+)\/(\d+), (\d+):(\d+):(\d+)\s(AM|PM)$/.exec(formatDateTimeStamp(value, { locale: 'en-US' }))!;
  const [, month, day, year, hour, minute, second, half] = match;
  const pad = (n: string | number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)} ${pad((Number(hour) % 12) + (half === 'PM' ? 12 : 0))}:${minute}:${second}`;
}

/** The zone this worker came with, handed back: the next file may share it. */
const SUITE_TZ = process.env.TZ;

afterEach(() => {
  setDisplayTimeZone(undefined);
  if (DRIVEN) process.env.TZ = SUITE_TZ;
});

/** What must hold in a browser of any zone. `browser` is entered per case. */
function displayZoneCases(browser?: string): void {
  const at = (title: string, body: () => void) =>
    it(title, () => {
      if (browser) process.env.TZ = browser;
      body();
    });

  at('prints an instant in the declared zone, not the browser zone', () => {
    setDisplayTimeZone('UTC');
    expect(DATEFORMAT(INSTANT, FULL)).toBe('2026-12-21 21:04:05');
    setDisplayTimeZone(WEST);
    expect(DATEFORMAT(INSTANT, FULL)).toBe('2026-12-21 13:04:05');
    setDisplayTimeZone(EAST);
    expect(DATEFORMAT(INSTANT, FULL)).toBe('2026-12-22 05:04:05');
  });

  at('reads the moment as the datetime face does, zone declared or not', () => {
    for (const zone of ['UTC', WEST, EAST, 'Asia/Kolkata', undefined]) {
      setDisplayTimeZone(zone);
      for (const value of [INSTANT, '2026-03-08T10:30:00Z', '2026-11-01T09:30:00Z', '2026-12-31T23:59:59Z']) {
        expect(DATEFORMAT(value, FULL), `${value} in ${zone}`).toBe(asTheCellReadsIt(value));
      }
    }
  });

  at('takes the zone from a number and a `Date` too', () => {
    setDisplayTimeZone(EAST);
    expect(DATEFORMAT(Date.parse(INSTANT), 'DD HH')).toBe('22 05');
    expect(DATEFORMAT(new Date(INSTANT), 'DD HH')).toBe('22 05');
  });

  at('writes midnight as 00 of the day it opens', () => {
    setDisplayTimeZone(EAST);
    expect(DATEFORMAT('2026-12-21T16:00:00Z', FULL)).toBe('2026-12-22 00:00:00');
  });

  at('follows the declared zone across its DST change', () => {
    setDisplayTimeZone(WEST);
    expect(DATEFORMAT('2026-03-08T09:59:00Z', FULL)).toBe('2026-03-08 01:59:00');
    expect(DATEFORMAT('2026-03-08T10:00:00Z', FULL)).toBe('2026-03-08 03:00:00');
    // 01:30 happens twice on the day DST ends.
    expect(DATEFORMAT('2026-11-01T08:30:00Z', FULL)).toBe('2026-11-01 01:30:00');
    expect(DATEFORMAT('2026-11-01T09:30:00Z', FULL)).toBe('2026-11-01 01:30:00');
  });

  at('counts a year below 1000 and before year 1 as the engine does', () => {
    setDisplayTimeZone('UTC');
    expect(DATEFORMAT('0026-08-01T10:00:00Z', 'YYYY/MM/DD HH')).toBe('26/08/01 10');
    expect(DATEFORMAT('0000-08-01T10:00:00Z', 'YYYY/MM/DD HH')).toBe('0/08/01 10');
  });

  at('prints a date-only value as itself, zone declared or not', () => {
    for (const zone of [WEST, EAST, 'UTC', undefined]) {
      setDisplayTimeZone(zone);
      expect(DATEFORMAT('2026-09-01', FULL)).toBe('2026-09-01 00:00:00');
      expect(DATEFORMAT('2026-01-01', 'DD/MM/YY')).toBe('01/01/26');
    }
  });
}

describe('DATEFORMAT in the display zone (objectstack#42609)', () => {
  displayZoneCases();
});

describe.runIf(DRIVEN).each([
  { browser: WEST, hour: 13, printed: '2026-12-21 13:04:05' },
  { browser: EAST, hour: 5, printed: '2026-12-22 05:04:05' },
])('DATEFORMAT in the display zone, browser in $browser (objectstack#42609)', ({ browser, hour, printed }) => {
  it('rig: the zone really moved', () => {
    process.env.TZ = browser;
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser);
    expect(new Date(INSTANT).getHours()).toBe(hour);
  });

  displayZoneCases(browser);

  it('with no zone declared, prints the browser zone', () => {
    process.env.TZ = browser;
    expect(DATEFORMAT(INSTANT, FULL)).toBe(printed);
  });
});
