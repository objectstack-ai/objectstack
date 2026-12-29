/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42896 — a datetime is read into an editor, and written back from
 * one, on the display zone's clock: the one the detail page and the list cell
 * show. `toDateTimeInputValue` / `fromDateTimeInputValue` used to read the
 * browser's.
 *
 * The suite runs in UTC (the rig case holds that), so the viewer's zone here is
 * never one of the display zones below and a reader of the wrong clock is off
 * by whole hours.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { zonedWallClockToUtcMs } from '@objectstack/spec/browser-safe';
import {
  formatDateTime,
  fromDateTimeInputValue,
  fromDisplayWallClock,
  isCalendarDay,
  setDisplayTimeZone,
  toDateTimeInputValue,
  toDisplayDate,
  toDisplayDay,
  toDisplayWallClock,
} from '../../index';

const EAST = 'Asia/Shanghai';
/** Springs forward at 02:00 on 2026-03-08, falls back at 02:00 on 2026-11-01. */
const WEST = 'America/Los_Angeles';

afterEach(() => setDisplayTimeZone(undefined));

const reading = (iso: string, zone?: string) => new Date(toDisplayWallClock(new Date(iso), zone)).toISOString();

it('rig: the viewer zone is UTC, unlike every display zone used here', () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC');
});

describe('the native adapter pair reads the display zone (objectstack#42896)', () => {
  it.each([
    [EAST, '2026-12-05T16:30:00.000Z', '2026-12-06T00:30'],
    [WEST, '2026-12-05T04:30:00.000Z', '2026-12-04T20:30'],
  ])('%s: the editor shows the time the detail page shows, and writes the same instant back', (zone, instant, wall) => {
    setDisplayTimeZone(zone);
    expect(toDateTimeInputValue(instant)).toBe(wall);
    expect(toDateTimeInputValue(new Date(instant))).toBe(wall);
    expect(fromDateTimeInputValue(wall)).toBe(instant);
    // The face the detail page and the list draw names the same day and time.
    const face = formatDateTime(instant, { locale: 'en-US' });
    setDisplayTimeZone('UTC');
    expect(formatDateTime(`${wall}:00.000Z`, { locale: 'en-US' })).toBe(face);
  });

  it('with no declared zone it is the viewer clock, as before', () => {
    expect(toDateTimeInputValue('2026-12-05T16:30:00.000Z')).toBe('2026-12-05T16:30');
    expect(fromDateTimeInputValue('2026-12-05T16:30')).toBe('2026-12-05T16:30:00.000Z');
  });

  it('seconds and a fraction typed are kept', () => {
    setDisplayTimeZone(EAST);
    expect(fromDateTimeInputValue('2026-12-06T00:30:15')).toBe('2026-12-05T16:30:15.000Z');
    expect(fromDateTimeInputValue('2026-12-06T00:30:15.5')).toBe('2026-12-05T16:30:15.500Z');
  });

  it('what names no reading of the clock is untouched: another zone\'s spelling, free text, an impossible day', () => {
    setDisplayTimeZone(EAST);
    expect(fromDateTimeInputValue('2026-12-05T16:30:00Z')).toBe('2026-12-05T16:30:00.000Z');
    expect(fromDateTimeInputValue('soon')).toBe('soon');
    expect(fromDateTimeInputValue('2026-12-06T25:00')).toBe('2026-12-06T25:00');
    expect(fromDateTimeInputValue('2026-02-30T10:00')).toBe('2026-02-30T10:00');
    expect(fromDateTimeInputValue('')).toBe('');
    expect(toDateTimeInputValue('2026-12-06T00:30')).toBe('2026-12-06T00:30');
  });

  it('a year below 1000 is read as written', () => {
    setDisplayTimeZone(EAST);
    expect(new Date(fromDateTimeInputValue('0050-06-01T12:00')).getUTCFullYear()).toBe(50);
  });
});

describe('a clock reading a daylight-saving change skips or repeats (objectstack#42896)', () => {
  it.each([
    [WEST, '2026-03-08T02:30', { year: 2026, month: 3, day: 8, hour: 2, minute: 30 }],
    [WEST, '2026-11-01T01:30', { year: 2026, month: 11, day: 1, hour: 1, minute: 30 }],
    ['Europe/Berlin', '2026-03-29T02:30', { year: 2026, month: 3, day: 29, hour: 2, minute: 30 }],
    ['Europe/Berlin', '2026-10-25T02:30', { year: 2026, month: 10, day: 25, hour: 2, minute: 30 }],
  ])('%s %s is the instant the platform\'s one rule gives it (ADR-0157 D11)', (zone, wall, parts) => {
    setDisplayTimeZone(zone);
    expect(fromDateTimeInputValue(wall)).toBe(new Date(zonedWallClockToUtcMs(parts, zone)).toISOString());
  });

  it('skipped: the stored time is a real one within the gap, and reads back as what it became', () => {
    setDisplayTimeZone(WEST);
    const stored = fromDateTimeInputValue('2026-03-08T02:30');
    expect(stored).toBe('2026-03-08T09:30:00.000Z');
    expect(toDateTimeInputValue(stored)).toBe('2026-03-08T01:30');
  });

  it('repeated: reads back as typed', () => {
    setDisplayTimeZone(WEST);
    expect(fromDateTimeInputValue('2026-11-01T01:30')).toBe('2026-11-01T08:30:00.000Z');
    // Both occurrences read the same on the clock.
    expect(toDateTimeInputValue('2026-11-01T08:30:00.000Z')).toBe('2026-11-01T01:30');
    expect(toDateTimeInputValue('2026-11-01T09:30:00.000Z')).toBe('2026-11-01T01:30');
  });

  it('either side of a transition round-trips', () => {
    setDisplayTimeZone(WEST);
    for (const wall of ['2026-03-08T01:59', '2026-03-08T03:00', '2026-11-01T00:59', '2026-11-01T02:00']) {
      expect(toDateTimeInputValue(fromDateTimeInputValue(wall))).toBe(wall);
    }
  });
});

describe('toDisplayWallClock / fromDisplayWallClock / toDisplayDay', () => {
  it('reads an instant on the named zone, the declared one when none is named', () => {
    expect(reading('2026-12-05T16:30:15.250Z', EAST)).toBe('2026-12-06T00:30:15.250Z');
    expect(reading('2026-12-05T16:30:15.250Z')).toBe('2026-12-05T16:30:15.250Z');
    setDisplayTimeZone(EAST);
    expect(reading('2026-12-05T16:30:15.250Z')).toBe('2026-12-06T00:30:15.250Z');
  });

  it('an instant before 1970 keeps its milliseconds', () => {
    const at = new Date('1969-12-31T23:59:59.250Z');
    expect(fromDisplayWallClock(toDisplayWallClock(at, EAST), EAST).toISOString()).toBe(at.toISOString());
  });

  it('a calendar day never takes the zone, and is told from an instant at the same moment', () => {
    const day = toDisplayDate('2026-12-06');
    expect(isCalendarDay(day)).toBe(true);
    expect(isCalendarDay(new Date(day))).toBe(false);
    expect(new Date(toDisplayWallClock(day, WEST)).toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(new Date(toDisplayWallClock(new Date(day), WEST)).toISOString()).toBe('2026-12-05T16:00:00.000Z');
  });

  it('an invalid date reads NaN', () => {
    expect(toDisplayWallClock(new Date(NaN), EAST)).toBeNaN();
    expect(toDisplayWallClock(new Date(NaN))).toBeNaN();
  });

  it('toDisplayDay names the day the zone is on, at local midnight', () => {
    const at = new Date('2026-12-05T16:30:00.000Z');
    const parts = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
    expect(parts(toDisplayDay(at, EAST))).toEqual([2026, 12, 6, 0, 0]);
    expect(parts(toDisplayDay(at, WEST))).toEqual([2026, 12, 5, 0, 0]);
  });
});
