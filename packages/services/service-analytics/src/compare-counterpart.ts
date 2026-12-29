// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45989] The buckets of a compared time axis that have nothing to be compared
 * with, and the empty comparison cell they answer.
 *
 * The two windows of a `compareTo` can hold a different number of buckets. March
 * by day is compared with February, which has no 29th, 30th or 31st; March 2026
 * by week has a sixth week and February has five; 29 February has no day a year
 * before it. No record was counted for such a bucket because there was nothing
 * to count, so its `<measure>__compare` is `null`, whatever the measure's
 * aggregate. The empty-group fill (`fillEmptyGroups`) had written `0` there for a
 * count or a sum, a figure for a day that does not exist, and a chart drew it as
 * a fall to zero.
 *
 * Decided from the two windows and their buckets, ⛔ never from "no comparison
 * row came back": a bucket that has a counterpart with no records in it was
 * counted and found empty, and keeps the `0` of the fill.
 *
 * This is the reading of `alignedCompareBucketKey` from the other end. That
 * function places a bucket of the compared window on the current axis; this one
 * asks whether any was placed on a bucket of the current axis.
 */

import { bucketKeyToCalendarRange } from '@objectstack/core';
import type { CompareTo, DateGranularityValue } from './dataset-executor.js';

/** The time axis a comparison is lined up on, and the two windows it lines up. */
export interface ComparedAxis {
  /** The grid dimension `compareTo` shifted; its bucket keys are the current window's. */
  dimension: string;
  granularity: DateGranularityValue;
  kind: CompareTo['kind'];
  /** The selection's own window, both ends inclusive. */
  current: [string, string];
  /** The window it is compared with, both ends inclusive. */
  compared: [string, string];
  /** The day each of the two is counted from (`ComparedWindow.origin`). */
  origin: [string, string];
  /** `bucketOrdinalOfDay`: the calendar position of the bucket a day falls in. */
  ordinalOfDay: (day: string, granularity: DateGranularityValue) => number;
}

/** How many buckets back the same bucket of the year before is. A day has no fixed count. */
const BUCKETS_PER_YEAR = { week: 52, month: 12, quarter: 4, year: 1 } as const;

/** The ordinal of the bucket the current bucket starting on `start` is compared with, if there is one. */
function counterpartOrdinal(start: string, axis: ComparedAxis): number | undefined {
  const { granularity, kind, origin, ordinalOfDay } = axis;
  if (kind === 'previousYear') {
    if (granularity !== 'day') return ordinalOfDay(start, granularity) - BUCKETS_PER_YEAR[granularity];
    const monthDay = start.slice(4);
    // The year before a leap year never has a 29 February.
    if (monthDay === '-02-29') return undefined;
    return ordinalOfDay(`${String(Number(start.slice(0, 4)) - 1).padStart(4, '0')}${monthDay}`, granularity);
  }
  // `previousPeriod` pairs the n-th bucket with the n-th, counted from each window's own start.
  const back = ordinalOfDay(origin[0], granularity) - ordinalOfDay(origin[1], granularity);
  return ordinalOfDay(start, granularity) - back;
}

/**
 * Whether the compared window holds the bucket that `key`, a bucket of the
 * current axis, is compared with. A bucket outside the current window is compared
 * with none. A key that is no calendar bucket (the empty bucket, whose twin in
 * the compared window merges with it) is left alone: `true`.
 */
export function hasCompareCounterpart(key: unknown, axis: ComparedAxis): boolean {
  const span = typeof key === 'string' ? bucketKeyToCalendarRange(key, axis.granularity) : null;
  if (!span) return true;
  const within = (ordinal: number, [first, last]: [string, string]) =>
    ordinal >= axis.ordinalOfDay(first, axis.granularity) && ordinal <= axis.ordinalOfDay(last, axis.granularity);
  const counterpart = counterpartOrdinal(span.start, axis);
  return counterpart !== undefined
    && within(counterpart, axis.compared)
    && within(axis.ordinalOfDay(span.start, axis.granularity), axis.current);
}

/**
 * Set the comparison cells of every row whose bucket has no counterpart to
 * `null`. Runs after the empty-group fill, which cannot tell the two apart.
 * Mutates `rows` in place, as the fill does.
 */
export function blankUncomparedBuckets(
  rows: Record<string, unknown>[],
  measures: Iterable<string>,
  axis: ComparedAxis,
): void {
  const columns = [...measures].map((m) => `${m}__compare`);
  for (const row of rows) {
    if (hasCompareCounterpart(row[axis.dimension], axis)) continue;
    for (const column of columns) row[column] = null;
  }
}
