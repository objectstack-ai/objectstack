// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a calendar day sits on the time line of a reference timezone: the day
 * an instant falls on there, and the instant a day starts at there.
 *
 * [ADR-0053 D-D1 item 17] These live here, below `@objectstack/core`, because
 * the shared filter lowering (`filter-lowering.ts`) anchors a bare day that
 * bounds a `datetime` with {@link zonedDateStartToUtcMs}, and a resolved
 * date-range preset takes its bounds from the same function. One answer to
 * "when does this day start" therefore serves both spellings of a period.
 * `@objectstack/core` re-exports everything here.
 *
 * Pure functions: the timezone is an argument, and the tz database is read
 * through `Intl`, never hand-computed.
 */

import { wallClockToUtcMs, zonedWallClockToUtcMs } from './wall-clock';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar-day parts in a reference timezone. `month` is 1-12. */
export interface CalendarParts {
  year: number;
  month: number;
  day: number;
}

/**
 * The year/month/day an instant falls on in `tz`. Throws if `tz` is not a
 * valid IANA zone (callers treat that as a fall-through to UTC).
 */
export function calendarPartsInTz(d: Date, tz: string): CalendarParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/**
 * The calendar-day parts of an instant, in `tz` when it's a real non-UTC zone,
 * otherwise in UTC. Never throws: an unset, `'UTC'`, or invalid zone falls back
 * to the UTC calendar day. This is the safe entry point for bucketing code that
 * must degrade to the historical UTC behavior rather than error.
 */
export function calendarPartsInTzOrUtc(d: Date, tz?: string): CalendarParts {
  if (tz && tz !== 'UTC') {
    try {
      return calendarPartsInTz(d, tz);
    } catch {
      // unknown zone → fall through to UTC
    }
  }
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

/**
 * The UTC instant (epoch ms) at which calendar day `ymd` (`YYYY-MM-DD`) *begins*
 * in reference timezone `tz` — local **midnight** of that day rendered as a UTC
 * instant or, where the zone's clock skips that midnight, the day's first
 * instant. The inverse direction of {@link calendarPartsInTz}.
 *
 * DST-safe: the zone arithmetic is {@link zonedWallClockToUtcMs}'s. That rule
 * resolves a SKIPPED reading to just before the gap, which for a midnight is
 * the day BEFORE (Africa/Cairo, Asia/Beirut, America/Santiago, America/Havana
 * and Atlantic/Azores spring forward over midnight), so a day whose midnight is
 * skipped starts at the transition instead. ⛔ Not a second daylight-saving
 * rule: a wall clock and the start of a day are different questions, and only
 * the second has one answer on that day.
 *
 * An unset, `'UTC'` or invalid zone returns plain UTC midnight; an unparseable
 * day is `NaN`.
 *
 * Used by date-bucket drill ranges (#1752): a `datetime` field buckets on the
 * reference-tz calendar, so its bucket boundary is the instant that tz's day begins.
 *
 * Date-only by contract: a `YYYY-MM-DD HH:mm:ss` argument is still `NaN` here.
 * Callers holding a wall clock with a time-of-day want
 * {@link zonedWallClockToUtcMs}.
 */
export function zonedDateStartToUtcMs(ymd: string, tz?: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return NaN;
  const day = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const midnight = zonedWallClockToUtcMs(day, tz);
  const target = wallClockToUtcMs(day);
  /** Has the zone's calendar reached the day at instant `t`? */
  const reached = (t: number): boolean => wallClockToUtcMs(calendarPartsInTzOrUtc(new Date(t), tz)) >= target;
  if (reached(midnight)) return midnight;
  // Skipped: `midnight` is before the transition, and a day later is past it.
  let before = midnight;
  let start = midnight + DAY_MS;
  while (start - before > 1) {
    const mid = Math.floor((before + start) / 2);
    if (reached(mid)) start = mid;
    else before = mid;
  }
  return start;
}
