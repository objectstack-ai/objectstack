// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The window a `compareTo: { kind: 'previousPeriod' }` compares with: the ONE
 * statement of the rule. The dataset executor reads it, and the Console's object
 * path is to read it too, so two charts over the same records cannot compare with
 * different days.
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
 * Pure calendar-day arithmetic: no clock and no time zone. A caller that holds an
 * instant names the day it falls on first, in its own zone. Links no zod.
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
