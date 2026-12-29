// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46472] A balance for each bucket of its own date: the stock at the end of
 * each month, a bank balance by week.
 *
 * ## Two grouped reads and a running total
 *
 * - The movement in each bucket is what the same measure without `balance`
 *   reads, so it comes with the query that measure would be in.
 * - The opening, everything before the period, is one more read: per date and
 *   measure filter, whatever the number of buckets or balances.
 *
 * Then, per group: opening + the movements so far. The database does every
 * aggregate; what is added up here is one number per group and bucket, which is
 * the size of the answer. Measured faster than a window over the grouped sums on
 * PostgreSQL and SQLite: the window sorts the whole grouped set, and the empty
 * buckets still have to be made.
 *
 * ## The lines
 *
 * Every group that has a record through the end of the period has a line in
 * every bucket of it: a balance does not go away in a month without movement,
 * nor for an item that never moves in the period. The buckets are those of the
 * period. A side it leaves open ends at the first or the last bucket any query
 * of the grid has a record in, so all columns of a line are about one bucket.
 *
 * ⛔ Not the zero-bucket fill (`fillEmptyTimeBuckets`): that one declines a large
 * grid and a page, and its new cells read 0. A balance line left out is a wrong
 * answer, so a grid that is too large is refused instead.
 *
 * ## The arithmetic
 *
 * The addends are doubles, because every `sum` of the platform is one, over a
 * `decimal` column too (`AGGREGATE_ACCUMULATION`, `@objectstack/core`). The
 * addition is compensated. PostgreSQL and MySQL add their own doubles without
 * that, so over decimals a balance and the total that leaves the date out can
 * differ in the last places: 0.3 beside 0.30000000000000004. `hideZeroRowsBy`
 * reads such a remainder as zero.
 *
 * A record with no date is in no bucket and before none: on the line of undated
 * records a balance is `null`.
 */

import { bucketKeyToCalendarRange, type BucketGranularity } from '@objectstack/core';
import type { Cube } from '@objectstack/spec/data';
import type { BalanceRead } from './balance-measure.js';
import { datasetInvalidError } from './dataset-refusal.js';
import { axisBoundsStatedByFilter, type AxisBounds } from './filter-axis-bounds.js';

/**
 * The most lines a grid with a balance per bucket may have. Known from the
 * groups and the buckets before the first line is made.
 */
export const MAX_BALANCE_GRID_ROWS = 250_000;

/** The grid column that holds the buckets, and their size. */
export interface BalanceAxis {
  dimension: string;
  granularity: BucketGranularity;
}

/** One balance column of the grid; until {@link fillBalances} its cells hold the movement. */
export interface BalanceColumn {
  name: string;
  at: 'start' | 'end';
  /** The measure's column in `openings`. */
  measure: string;
  /** One row per group: what lies before the period. Empty for a period with no start. */
  openings: readonly Record<string, unknown>[];
}

/** What a measure pass hands on for {@link fillBalances}. */
export interface BalanceBuckets {
  axis: BalanceAxis;
  /** The days the period names; a side it leaves open is absent. */
  period: AxisBounds;
  columns: BalanceColumn[];
}

/** The executor's bucket calendar and row key; handed in, as `compare-counterpart.ts` takes its own. */
export interface BucketCalendar {
  ordinalOfDay: (day: string, granularity: BucketGranularity) => number;
  keyAtOrdinal: (ordinal: number, granularity: BucketGranularity) => string;
  rowKeyOf: (row: Record<string, unknown>, dimensions: string[]) => string;
}

/** The first and last day the bounds of a balance name, read as the zero-bucket fill reads a filter's. */
export function balancePeriodDays(read: BalanceRead, timezone: string): AxisBounds {
  const bounds = [...read.lower, ...read.upper];
  if (bounds.length === 0) return {};
  // The bounds are all on the balance's own date, so a name of its own will do.
  const cube = { name: 'period', measures: {}, dimensions: { day: { name: 'day', label: 'day', type: 'time', sql: 'day' } } } as unknown as Cube;
  return axisBoundsStatedByFilter({ $and: bounds.map(({ op, value }) => ({ day: { [op]: value } })) }, cube, 'day', timezone) ?? {};
}

const numberOf = (value: unknown): number => {
  const n = value == null ? 0 : Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** A total that goes on: the step of `compensatedSum` (`@objectstack/core`), read after each addend. */
function runningSum(first: number): { value: () => number; add: (n: number) => void } {
  let s = first;
  let c = 0;
  return {
    value: () => (Number.isFinite(c) ? s + c : s),
    add: (n) => {
      const t = s + n;
      c += Math.abs(s) > Math.abs(n) ? (s - t) + n : (n - t) + s;
      s = t;
    },
  };
}

/**
 * Turn the movements in the balance columns of `rows` into balances, and add the
 * lines no query reported. Mutates `rows`, as the other passes over the grid do.
 *
 * @param dimensions - Every column that tells one line from another, the axis included.
 */
export function fillBalances(
  rows: Record<string, unknown>[],
  buckets: BalanceBuckets,
  dimensions: string[],
  calendar: BucketCalendar,
  dataset: string,
): void {
  const { axis: { dimension: axis, granularity }, period, columns } = buckets;
  const others = dimensions.filter((d) => d !== axis);

  const ordinals = new Map<unknown, number | undefined>();
  const ordinalOf = (key: unknown): number | undefined => {
    if (!ordinals.has(key)) {
      const span = typeof key === 'string' ? bucketKeyToCalendarRange(key, granularity) : null;
      ordinals.set(key, span ? calendar.ordinalOfDay(span.start, granularity) : undefined);
    }
    return ordinals.get(key);
  };

  interface Group { of: Record<string, unknown>; lines: Map<number, Record<string, unknown>> }
  const groups = new Map<string, Group>();
  const groupAt = (key: string, row: Record<string, unknown>): Group => {
    let group = groups.get(key);
    if (!group) groups.set(key, group = { of: Object.fromEntries(others.map((d) => [d, row[d]])), lines: new Map() });
    return group;
  };

  let first = period.first === undefined ? Infinity : calendar.ordinalOfDay(period.first, granularity);
  let last = period.last === undefined ? -Infinity : calendar.ordinalOfDay(period.last, granularity);
  if (first !== Infinity && last !== -Infinity && last < first) [first, last] = [Infinity, -Infinity];
  for (const row of rows) {
    const group = groupAt(calendar.rowKeyOf(row, others), row);
    const ordinal = ordinalOf(row[axis]);
    if (ordinal === undefined) continue;
    group.lines.set(ordinal, row);
    if (ordinal < first) first = ordinal;
    if (ordinal > last) last = ordinal;
  }
  // From March on, and nothing since: March is the one bucket to say it in.
  if (last === -Infinity && first !== Infinity) last = first;

  const openingsOf = new Map<BalanceColumn['openings'], Map<string, Record<string, unknown>>>();
  for (const { openings } of columns) {
    if (openingsOf.has(openings)) continue;
    const byGroup = new Map<string, Record<string, unknown>>();
    for (const row of openings) {
      const key = calendar.rowKeyOf(row, others);
      byGroup.set(key, row);
      groupAt(key, row);
    }
    openingsOf.set(openings, byGroup);
  }
  if (!(last >= first)) return;
  if (others.length === 0 && groups.size === 0) groupAt('', {});

  const count = last - first + 1;
  if (count * groups.size > MAX_BALANCE_GRID_ROWS) {
    throw datasetInvalidError(
      `[dataset-executor] A balance for each ${granularity} of "${axis}" in dataset "${dataset}" has a line for every group in `
      + `every ${granularity}: ${groups.size} groups in ${count} of them, more than the ${MAX_BALANCE_GRID_ROWS} lines one answer holds. `
      + 'Choose a larger bucket size (month instead of day) or a shorter period, or group by fewer dimensions or filter them.',
    );
  }

  const keys = Array.from({ length: count }, (_, i) => calendar.keyAtOrdinal(first + i, granularity));
  for (const [key, { of, lines }] of groups) {
    const totals = columns.map((c) => runningSum(numberOf(openingsOf.get(c.openings)!.get(key)?.[c.measure])));
    for (let i = 0; i < count; i++) {
      let line = lines.get(first + i);
      if (!line) {
        line = Object.fromEntries(dimensions.map((d) => [d, d === axis ? keys[i] : of[d]]));
        rows.push(line);
      }
      for (const [c, column] of columns.entries()) {
        const moved = numberOf(line[column.name]);
        if (column.at === 'start') line[column.name] = totals[c].value();
        totals[c].add(moved);
        if (column.at === 'end') line[column.name] = totals[c].value();
      }
    }
  }
  // A selection that names no order reads in the order of the buckets; an order it
  // does name is applied to the whole grid after this.
  const placeOf = (row: Record<string, unknown>) => ordinalOf(row[axis]) ?? Infinity;
  rows.sort((a, b) => (placeOf(a) === placeOf(b) ? 0 : placeOf(a) - placeOf(b)));
}

/** Empty the balances of the undated lines, after `fillEmptyGroups`, which reads an empty sum as 0. */
export function blankUndatedBalances(rows: Record<string, unknown>[], { axis, columns }: BalanceBuckets): void {
  for (const row of rows) {
    if (row[axis.dimension] == null) for (const { name } of columns) row[name] = null;
  }
}
