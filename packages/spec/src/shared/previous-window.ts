// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The window a `compareTo: { kind: 'previousPeriod' }` compares with: the ONE
 * statement of the rule. The dataset executor and the Console's object path both
 * read it, so two charts over the same records cannot compare with different days.
 *
 *  - A window of **whole calendar months** (it starts on the first day of a month
 *    and ends on the last day of a month: a month, a quarter, a year, February to
 *    April) steps back by its number of months. March is compared with February.
 *  - **Any other window** (a week, the last 30 days, a hand-picked range) steps
 *    back by its number of days: the same number of days, just before it.
 *
 * Only the days are read, never how they were picked: "last 30 days" on a day its
 * window is exactly 1 to 31 March is a window of one whole month.
 *
 * {@link previousWindow} is pure calendar-day arithmetic: no clock and no time
 * zone. {@link windowDays} is the step before it, for a window that may be written
 * with instants: it names the days the window covers. Links no zod.
 */

import { bucketDateKey } from '../data/date-bucket';
import { zonedDateStartToUtcMs } from '../data/day-start';
import { wallClockToUtcMs } from '../data/wall-clock';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The window {@link previousWindow} answers, both ends inclusive `YYYY-MM-DD` days. */
export interface PreviousWindow {
  start: string;
  end: string;
  /**
   * How many calendar months the window stepped back by: 1 for a month, 3 for a
   * quarter, 12 for a year. Absent when it stepped back by its number of days.
   *
   * 3 and 12 name a quarter or a calendar year only together with the month of
   * `start`: 1 February to 30 April answers 3, and July to June answers 12.
   */
  months?: number;
}

/** The UTC-proxy midnight of a real `YYYY-MM-DD` day, or `undefined` (`2026-02-30` is no day). */
function dayMs(ymd: string): number | undefined {
  const ms = zonedDateStartToUtcMs(ymd);
  return !Number.isNaN(ms) && dayKey(ms) === ymd ? ms : undefined;
}

/** `YYYY-MM-DD` of a UTC-proxy midnight. Every caller holds a finite one. */
function dayKey(ms: number): string {
  return String(bucketDateKey(ms, 'day'));
}

/**
 * The window just before the inclusive `start` … `end` one.
 *
 * It always ends the day before `start`; the rule above decides where it starts.
 * `undefined` when either bound is not a `YYYY-MM-DD` calendar day.
 */
export function previousWindow(start: string, end: string): PreviousWindow | undefined {
  const startMs = dayMs(start);
  const endMs = dayMs(end);
  if (startMs === undefined || endMs === undefined) return undefined;

  const previousEnd = dayKey(startMs - DAY_MS);
  const first = new Date(startMs);
  const dayAfter = new Date(endMs + DAY_MS);
  if (first.getUTCDate() === 1 && dayAfter.getUTCDate() === 1) {
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth() + 1;
    const months = (dayAfter.getUTCFullYear() - year) * 12 + dayAfter.getUTCMonth() + 1 - month;
    if (months > 0) {
      return { start: dayKey(wallClockToUtcMs({ year, month: month - months, day: 1 })), end: previousEnd, months };
    }
  }
  return { start: dayKey(startMs - (endMs - startMs + DAY_MS)), end: previousEnd };
}

/** The days {@link windowDays} answers, both ends inclusive `YYYY-MM-DD` days. */
export interface WindowDays {
  start: string;
  end: string;
  /**
   * The days are those of the UTC calendar, not of the workspace's: the window was
   * written with instants that are whole days in UTC and not in the workspace's zone.
   * The window before it is then sent as instants, because a bare day is read in
   * the workspace's zone and would move the window by the zone's offset.
   */
  utc?: true;
}

const BARE_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const STARTS_WITH_DAY_RE = /^\d{4}-\d{2}-\d{2}/;
const NO_ZONE_RE = /^\d{4}-\d{2}-\d{2}[T ][\d:.]+$/;

/**
 * The first (`start`) or last (`end`) millisecond one inclusive bound of a window
 * names: a bare day is read whole in the workspace's zone, `timeZone`, and any
 * other bound is the instant it states. `NaN` when it is no date.
 */
export function windowBoundMs(bound: string, side: 'start' | 'end', timeZone?: string): number {
  if (BARE_DAY_RE.test(bound)) {
    const day = dayMs(bound);
    if (day === undefined) return NaN;
    return side === 'start' ? zonedDateStartToUtcMs(bound, timeZone) : zonedDateStartToUtcMs(dayKey(day + DAY_MS), timeZone) - 1;
  }
  // `Date.parse` also reads `03/01/2026`, on the clock of the host.
  if (!STARTS_WITH_DAY_RE.test(bound)) return NaN;
  // A date and time without a zone is UTC (ADR-0053), whatever clock the host runs on.
  return Date.parse(NO_ZONE_RE.test(bound) ? `${bound.replace(' ', 'T')}Z` : bound);
}

/** How far before the end of a day an instant still closes it: `23:59` and `23:59:59` do. */
const CLOSING_MS = 60 * 1000;

/**
 * The days a window covers, both bounds inclusive, for {@link previousWindow} to
 * step back from. The one statement of the rule, for the dataset executor and the
 * Console alike: a second reading of the same bounds names other days outside UTC.
 *
 * A bare `YYYY-MM-DD` bound names that day on either calendar. A bound written as
 * an instant opens or closes a day of the workspace's zone, `timeZone`, or of UTC,
 * and the window covers
 *
 *  - days of that zone, when both its ends are the ends of one;
 *  - otherwise UTC days, when both are ends of one there. March of UTC in London
 *    opens a day in both, and closes one in UTC only;
 *  - otherwise the days from the one its start opens, in that zone before UTC, to
 *    the one its end falls in: a month up to now;
 *  - no whole days, when it opens partway through a day: `undefined`. The two
 *    callers part here. The Console draws no comparison; the executor, which has
 *    to answer, compares with the same length of time just before the window.
 *
 * Days of UTC say so (`utc`), unless the start is a bare day, which the workspace's
 * zone reads. `undefined` also when a bound is no date.
 */
export function windowDays(start: string, end: string, timeZone?: string): WindowDays | undefined {
  const from = windowBoundMs(start, 'start', timeZone);
  const to = windowBoundMs(end, 'end', timeZone);
  if (Number.isNaN(from) || Number.isNaN(to)) return undefined;
  const bareStart = BARE_DAY_RE.test(start);
  const dayAt = (ms: number, zone?: string): string => String(bucketDateKey(ms, 'day', zone));
  const readings = [timeZone, undefined].flatMap((zone) => {
    const first = bareStart ? start : dayAt(from, zone);
    if (!bareStart && zonedDateStartToUtcMs(first, zone) !== from) return [];
    const last = BARE_DAY_RE.test(end) ? end : dayAt(to, zone);
    const closes = last === end || windowBoundMs(last, 'end', zone) - to < CLOSING_MS;
    const utc = zone !== timeZone && !bareStart;
    return [{ closes, days: { start: first, end: last, ...(utc ? { utc } : {}) } as WindowDays }];
  });
  return (readings.find(({ closes }) => closes) ?? readings[0])?.days;
}
