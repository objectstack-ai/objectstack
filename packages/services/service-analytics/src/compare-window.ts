// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46033] The window a `compareTo` runs in, for a `dateRange` that may be
 * written with instants, in the workspace's time zone.
 *
 * `shiftRange` moves calendar DAYS and answers bare days, which the query reads in
 * the workspace's zone. An instant read on the UTC calendar on its way there moved
 * the comparison by the zone's offset. Which days a window covers is `windowDays`
 * (`@objectstack/spec/shared`), the rule the Console reads too, so a widget on a
 * dataset and one on an object compare with the same days.
 */

import { bucketDateKey, temporalStorageForm, zonedDateStartToUtcMs } from '@objectstack/core';
import { windowBoundMs, windowDays } from '@objectstack/spec/shared';
import type { CompareTo } from './dataset-executor.js';

type Bounds = [string, string];

/** What a comparison runs over, and the days its buckets are lined up by. */
export interface ComparedWindow {
  /** The window of the comparison, as the query is given it. */
  dateRange: Bounds;
  /** The first and last day of the selection's own window, on the workspace's calendar. */
  current: Bounds;
  /** The first and last day of `dateRange`, on the workspace's calendar. */
  compared: Bounds;
  /**
   * The day each window starts on, the selection's first, on the calendar its days
   * were read on: how many buckets lie between the two is counted from here. On the
   * workspace's calendar a UTC month can open in the last hours of the month before.
   */
  origin: Bounds;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * @param range - the selection's own window, both bounds inclusive.
 * @param shift - `shiftRange` for this `kind`. It is always called with bounds, so
 *   it still judges the kind and a bound that is no date.
 * @param opts.dateColumn - whether the column stores days. An instant bounds it by
 *   the day the instant is written on, in any zone, so that is the day moved.
 * @param opts.wholeDays - whether the answer is cut into days, weeks or longer by
 *   this column. A window that opens partway through a day is then compared by its
 *   whole days: the same length of time cuts the earlier buckets at other hours, and
 *   they line up with none.
 */
export function comparedWindow(
  range: Bounds,
  kind: CompareTo['kind'],
  timezone: string,
  shift: (range: Bounds) => Bounds,
  opts: { dateColumn?: boolean; wholeDays?: boolean } = {},
): ComparedWindow {
  if (opts.dateColumn) {
    // A text that is no date stays as it is, for `shift` to refuse by name.
    const day = (bound: string) => (Number.isNaN(windowBoundMs(bound, 'start')) ? bound : String(temporalStorageForm(bound, 'date')));
    range = [day(range[0]), day(range[1])];
  }
  const days = windowDays(range[0], range[1], timezone);
  const byDays = (current: Bounds): ComparedWindow => {
    const compared = shift(current);
    return { dateRange: compared, current, compared, origin: [current[0], compared[0]] };
  };
  if (days && !days.utc) return byDays([days.start, days.end]);

  const dayAt = (ms: number): string => String(bucketDateKey(ms, 'day', timezone));
  const between = (from: number, to: number, [earlierFrom, earlierTo]: [number, number], origin?: Bounds): ComparedWindow => {
    const current: Bounds = [dayAt(from), dayAt(to)];
    const compared: Bounds = [dayAt(earlierFrom), dayAt(earlierTo)];
    return { dateRange: [iso(earlierFrom), iso(earlierTo)], current, compared, origin: origin ?? [current[0], compared[0]] };
  };
  const plain = shift(days ? [days.start, days.end] : range);
  const from = windowBoundMs(range[0], 'start', timezone);
  const to = windowBoundMs(range[1], 'end', timezone);
  if (days) {
    // Whole days in UTC only: sent as instants, which no zone moves.
    const moved = between(from, to, [Date.parse(plain[0]), Date.parse(`${plain[1]}T23:59:59.999Z`)], [days.start, plain[0]]);
    // The earlier ones can be days of the workspace too, as February is in London.
    const own = windowDays(moved.dateRange[0], moved.dateRange[1], timezone);
    return own && !own.utc ? { ...moved, dateRange: [own.start, own.end] } : moved;
  }
  // A bound that is no day at all, or an end before its start: no length to step back by.
  if (!(from <= to)) return { dateRange: plain, current: range, compared: plain, origin: [range[0], plain[0]] };
  // Partway through a day: the same length of time just before it, or as far into
  // the same dates one year earlier.
  if (kind === 'previousPeriod' && opts.wholeDays) return byDays([dayAt(from), dayAt(to)]);
  if (kind === 'previousPeriod') return between(from, to, [2 * from - to - 1, from - 1]);
  const yearBefore = (ms: number): number => {
    const day = dayAt(ms);
    return zonedDateStartToUtcMs(shift([day, day])[0], timezone) + ms - zonedDateStartToUtcMs(day, timezone);
  };
  return between(from, to, [yearBefore(from), yearBefore(to)]);
}
