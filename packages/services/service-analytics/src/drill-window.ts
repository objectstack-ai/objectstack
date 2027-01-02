// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27074] The drill bounds of a `timeDimensions[].dateRange` window: the
 * half-open `[gte, lt)` the dataset answer reports in `drillRanges`, so a drill
 * list filters by exactly the window the query filtered by.
 *
 * ## Why the answer reports it
 *
 * A report run inside a picked period (`selection.timeDimensions: [{ dimension,
 * dateRange }]`) counts only that period's records, but `drillRanges` used to
 * cover only the date dimensions the answer GROUPS by. A windowed dimension
 * that is not grouped got no entry, so the drill list behind a stage bar
 * listed every period's records; and an edge bucket wider than the window
 * (a month cut by `last_30_days`) drilled the whole month. Re-deriving the
 * window in the browser would be a second date resolver: the server resolves a
 * preset at the request time zone's midnight, while a browser macro yields a
 * bare day of the browser's own zone.
 *
 * ## ⛔ No second lowering
 *
 * Every step is the one the query itself takes:
 *
 * 1. {@link lowerDatasetCompareDateRange}, this package's registered face in
 *    the shared `dateRange` conformance kit: a preset through
 *    `resolveAnalyticsDateRangeString` at the reference time zone, an explicit
 *    `[a, b]` through `explicitDateRangeWindow`, untouched.
 * 2. The pair both strategies build from that window,
 *    {@link dateRangeWindowBounds}: a resolved preset's instants, or on a
 *    `date` column the calendar days it covers in the reference zone (#27172);
 *    an explicit window's own bounds. Then {@link normalizeDateRangeWindow},
 *    the shared lowering. Its whole-day rule turns a bare-day `$lte` into
 *    `$lt` the next day. It is applied as for a `datetime` column on every column, which
 *    `calendar-day.ts` records is order-equivalent to `<= day` on a `date`
 *    column, so one `[gte, lt)` shape serves both. On a `datetime` column a
 *    bare day starts at that day in the query's zone (ADR-0053 D-D1 items
 *    11-14), as the query reads it.
 * 3. `temporalStorageForm`, the rule the engine reads every temporal
 *    comparand through: a canonical UTC instant for `datetime`, the leading
 *    `YYYY-MM-DD` for `date`.
 *
 * A window that cannot be stated as `[gte, lt)` gets no bounds, and the drill
 * stays the superset it was: an explicit end that is an instant (the query
 * compares `<=` it, which no exclusive bound restates exactly), and an end on
 * the last supported day, where the query compiles no upper bound.
 */

import { bucketKeyToCalendarRange, temporalStorageForm } from '@objectstack/core';
import { dateRangeWindowBounds, lowerDatasetCompareDateRange } from './dataset-executor.js';
import type { BalanceRead } from './balance-measure.js';
import { normalizeDateRangeWindow, type NormalizedFilterNode } from './strategies/filter-normalizer.js';

/** How a drill bound is spelled: the storage form of the window's column. */
export type DrillBoundForm = 'datetime' | 'date';

/** A half-open drill bound pair, both ends in one {@link DrillBoundForm}. */
export interface DrillWindowBounds {
  gte: string;
  lt: string;
}

/** The member name the window is lowered under; the bounds do not depend on it. */
const MEMBER = 'window';

/** The whole-day rule on every column — see step 2 of the module note. */
const WHOLE_DAY = { isDatetimeColumn: () => true };

/** …and, for a `datetime` column, each day starting where it starts in the query's zone. */
const wholeDayIn = (timezone: string) => ({ ...WHOLE_DAY, dayZone: { timezone, isDeclaredDatetimeColumn: () => true } });

/**
 * The `[gte, lt)` a `dateRange` window filtered by, spelled in `form`, or
 * `undefined` when the window has no exact half-open spelling.
 *
 * @param dateRange - The entry's `dateRange`, `{token}` placeholders already
 *   resolved the way the executor resolves them.
 * @param timezone - The reference time zone the query resolved a preset in and
 *   reads a bare day in.
 */
export function drillWindowBounds(
  dateRange: string | readonly unknown[],
  timezone: string,
  form: DrillBoundForm,
): DrillWindowBounds | undefined {
  const window = lowerDatasetCompareDateRange(dateRange, timezone);
  const bounds = dateRangeWindowBounds(window, timezone, form === 'date');
  const node = normalizeDateRangeWindow(MEMBER, bounds, form === 'datetime' ? wholeDayIn(timezone) : WHOLE_DAY);
  const leaves: NormalizedFilterNode[] = node?.kind === 'and' ? node.children : node ? [node] : [];
  let gte: unknown;
  let lt: unknown;
  for (const leaf of leaves) {
    if (leaf.kind !== 'leaf' || leaf.member !== MEMBER || leaf.values.length !== 1) return undefined;
    if (leaf.operator === 'gte' && gte === undefined) gte = leaf.values[0];
    else if (leaf.operator === 'lt' && lt === undefined) lt = leaf.values[0];
    else return undefined;
  }
  if (gte === undefined || lt === undefined) return undefined;
  const spell = (v: unknown): string | undefined => {
    const s = temporalStorageForm(v, form);
    return typeof s === 'string' ? s : undefined;
  };
  const gteSpelled = spell(gte);
  const ltSpelled = spell(lt);
  return gteSpelled !== undefined && ltSpelled !== undefined ? { gte: gteSpelled, lt: ltSpelled } : undefined;
}

/**
 * [#48593] The `[gte, lt)` that holds exactly one stored VALUE of a date a grid
 * groups by with no granularity: that day on a `date` column, that millisecond
 * (the precision the platform stores an instant at) on a `datetime` one.
 * `undefined` for an empty value, and for one that is no date in `form`.
 */
export function drillValueBounds(value: unknown, form: DrillBoundForm): DrillWindowBounds | undefined {
  if (value == null || value === '') return undefined;
  const gte = temporalStorageForm(value, form);
  if (typeof gte !== 'string') return undefined;
  if (form === 'date') {
    const day = bucketKeyToCalendarRange(gte, 'day');
    return day ? { gte: day.start, lt: day.end } : undefined;
  }
  const at = Date.parse(gte);
  return Number.isNaN(at) ? undefined : { gte, lt: new Date(at + 1).toISOString() };
}

/** Bare days that hold the other end while one bound alone is spelled. */
const FAR_PAST = '1900-01-01';
const FAR_FUTURE = '2999-12-31';

/**
 * [#46444] The records a balance number read, as a range on its date for the
 * answer's `balanceDrillRanges`: `{}` when no period was chosen, `{ dated: true }`
 * for every record with a date, `lt` for those before a bound. `undefined` when
 * no such range states them, and the number then offers no drill: nothing lies
 * before a period with no start, or a bound has no exact half-open spelling.
 *
 * The bounds are spelled by {@link drillWindowBounds}, one at a time, so a
 * balance drills to the edge its period drills to.
 *
 * @param form - The date's storage form; `undefined` when it cannot be told
 *   (a related record's date), which only a balance over no period needs no answer to.
 * @param bucket - [#46472] The days of the bucket the balance was taken in, `end`
 *   exclusive. The part of the period in it is then the period.
 */
export function balanceDrillBounds(
  whole: BalanceRead,
  timezone: string,
  form: DrillBoundForm | undefined,
  bucket?: { start: string; end: string },
): { dated?: true; lt?: string } | undefined {
  const read: BalanceRead = bucket
    ? { ...whole, lower: [...whole.lower, { op: '$gte', value: bucket.start }], upper: [...whole.upper, { op: '$lt', value: bucket.end }] }
    : whole;
  if (read.at === 'start' && read.lower.length === 0) return undefined;
  if (read.lower.length === 0 && read.upper.length === 0) return {};
  if (form === undefined) return undefined;
  const text = (value: unknown): string | undefined => (value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : undefined);
  /** The first moment of `value`: what `$gte` starts at and `$lt` stops before. */
  const from = (value: unknown) => { const v = text(value); return v === undefined ? undefined : drillWindowBounds([v, FAR_FUTURE], timezone, form)?.gte; };
  /** The first moment after `value`, for a `$lte`. */
  const after = (value: unknown) => { const v = text(value); return v === undefined ? undefined : drillWindowBounds([FAR_PAST, v], timezone, form)?.lt; };

  let lt: string | undefined;
  for (const { op, value } of read.upper) {
    const end = op === '$lt' ? from(value) : after(value);
    if (end === undefined) return undefined;
    if (lt === undefined || end < lt) lt = end;
  }
  if (read.at === 'start') {
    // Before the latest of the lower bounds: a record short of any one of them
    // is not in the period.
    let start: string | undefined;
    for (const { op, value } of read.lower) {
      const first = op === '$gte' ? from(value) : undefined;
      if (first === undefined) return undefined;
      if (start === undefined || first > start) start = first;
    }
    if (lt === undefined || start! < lt) lt = start;
  }
  return lt === undefined ? { dated: true } : { lt };
}
