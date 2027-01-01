// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44736] The period a selection's `runtimeFilter` states on the grid's own
 * time axis: the calendar days its lower and upper bounds name.
 *
 * A dashboard widget that scopes itself writes its period in its `filter`
 * (HotCRM's "Revenue Trend" is `close_date: { $gte: '{12_months_ago}' }`), not
 * as the axis's `timeDimensions[].dateRange`. The zero-bucket fill
 * (`fillEmptyTimeBuckets`) read only the latter, so such a trend started at the
 * first month that held a row and hid the empty ones before it.
 *
 * ## What counts as stated
 *
 * - A `$gte` / `$gt` / `$lt` / `$lte` / `$between` on a filter key that reads
 *   the axis's own column, in the filter's plain conjunction: the top level and
 *   every `$and`. A bound under `$or` or `$not` does not hold for every row, so
 *   it states no edge.
 * - Each side by itself. A side nobody bounded stays `undefined` and is not
 *   filled: what "the last twelve months" ends at is the author's to write
 *   (`$lte: '{today}'`), never this module's to guess.
 * - Two bounds on one side: the narrower, as the conjunction reads them.
 * - An axis on a relationship path (`account.created_at`), and a key on any
 *   other column, state nothing.
 *
 * ## ⛔ No second reading of the filter
 *
 * The filter arrives with its placeholders resolved (`resolveSelectionTokens`)
 * and its keys bound to object fields (`bindDatasetFiltersToObjectFields`). It
 * is read through `normalizeAnalyticsFilterTree`, the tree both strategies
 * compile, so every spelling the query accepts (a filter array, `$between`,
 * nested `$and`) means here what it meant there; and a key's column through
 * {@link declaredCubeFilterMember}, the lookup both strategies resolve a filter
 * member with.
 *
 * ## The day a bound names
 *
 * A bare `YYYY-MM-DD` is that day on a `date` column and on a `datetime` one
 * (which reads it in the query's zone, ADR-0053 D-D1 items 11 to 14). An
 * instant depends on the column:
 *
 * - On a `date` column it is the day it is written on, in any zone, because that
 *   is the day the query compares with. Read in the query's zone instead, the end
 *   of April in UTC named 1 May in Shanghai and drew a month with nothing in it.
 * - On any other column it is the day it falls on in the query's zone, the zone
 *   its buckets are keyed in. A column whose type nobody can name reads so too.
 *
 * An exclusive bound stops short of itself: `$lt` a midnight names the day
 * before, and `$gt` a bare day the day after. On a `date` column that is a whole
 * day for an instant too. A `datetime` column also admits the rest of a bare day
 * under `$gt`; the narrower reading is kept there, which never draws a bucket the
 * period may not hold.
 */

import { bucketDateKey, temporalStorageForm, zonedDateStartToUtcMs } from '@objectstack/core';
import type { Cube } from '@objectstack/spec/data';
import { declaredCubeFilterMember } from './cube-member-key.js';
import { NO_DATETIME_COLUMNS, normalizeAnalyticsFilterTree, type NormalizedFilterNode } from './strategies/filter-normalizer.js';

/** The first and last calendar day a filter states; a side it does not bound is absent. */
export interface AxisBounds {
  first?: string;
  last?: string;
}

const DAY_MS = 86_400_000;

/** For each ordering operator: the side it bounds, and the step (+1 up, -1 down) an exclusive one takes. */
const BOUND_OPERATORS: Readonly<Record<string, { side: keyof AxisBounds; step: -1 | 0 | 1 }>> = {
  gte: { side: 'first', step: 0 },
  gt: { side: 'first', step: 1 },
  lte: { side: 'last', step: 0 },
  lt: { side: 'last', step: -1 },
};

/**
 * The calendar days `filter` bounds the axis dimension `axis` by, or
 * `undefined` when it bounds neither side.
 *
 * @param filter - The selection's `runtimeFilter`, placeholders resolved.
 * @param timezone - The zone the query's buckets are keyed in.
 * @param dateColumn - Whether the axis's column stores days (`date`).
 */
export function axisBoundsStatedByFilter(
  filter: unknown,
  cube: Cube,
  axis: string,
  timezone: string,
  dateColumn = false,
): AxisBounds | undefined {
  const column = cubeMemberColumn(cube, axis);
  if (filter == null || column.includes('.')) return undefined;
  const bounds: AxisBounds = {};
  for (const leaf of conjunctLeaves(normalizeAnalyticsFilterTree({ where: filter }, NO_DATETIME_COLUMNS))) {
    const bound = BOUND_OPERATORS[leaf.operator];
    if (!bound || cubeMemberColumn(cube, leaf.member) !== column) continue;
    const value = leaf.values[0];
    const day = dayOfBound(dateColumn ? temporalStorageForm(value, 'date') : value, bound.step, timezone);
    if (day === undefined) continue;
    const stated = bounds[bound.side];
    if (stated === undefined || (bound.side === 'first' ? day > stated : day < stated)) bounds[bound.side] = day;
  }
  return bounds.first === undefined && bounds.last === undefined ? undefined : bounds;
}

/** The part of the inclusive day window `window` that `bounds` admits too. */
export function narrowDayWindow(window: [string, string], bounds: AxisBounds | undefined): [string, string] {
  const [first, last] = window;
  return [
    bounds?.first !== undefined && bounds.first > first ? bounds.first : first,
    bounds?.last !== undefined && bounds.last < last ? bounds.last : last,
  ];
}

/** The column a member reads: a declared member's `sql`, else the key itself. */
export function cubeMemberColumn(cube: Cube, member: string): string {
  const declared = declaredCubeFilterMember(cube, member);
  if (!declared) return member;
  const sql = (declared.kind === 'dimension' ? cube.dimensions : cube.measures)[declared.key]?.sql;
  return typeof sql === 'string' ? sql.trim().replace(/^\$/, '') : member;
}

/** The leaves that hold for every row the filter admits: `$and` entered, `$or` / `$not` not. */
function conjunctLeaves(node: NormalizedFilterNode | null): Extract<NormalizedFilterNode, { kind: 'leaf' }>[] {
  if (node?.kind === 'leaf') return [node];
  return node?.kind === 'and' ? node.children.flatMap(conjunctLeaves) : [];
}

/** The calendar day `value` names, one step inside it when the bound is exclusive; see the module note. */
function dayOfBound(value: unknown, step: -1 | 0 | 1, timezone: string): string | undefined {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const ms = zonedDateStartToUtcMs(value);
    // A day no calendar has (`2026-02-30`) names none.
    if (Number.isNaN(ms) || bucketDateKey(ms, 'day') !== value) return undefined;
    return bucketDateKey(ms + step * DAY_MS, 'day') ?? undefined;
  }
  const instant = temporalStorageForm(value, 'datetime');
  const ms = typeof instant === 'string' ? Date.parse(instant) : NaN;
  return Number.isNaN(ms) ? undefined : bucketDateKey(ms + step, 'day', timezone) ?? undefined;
}
