/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record list behind a dataset-bound KPI tile (ADR-0021 D2).
 *
 * A tile's number is the dataset's own scope AND the measure's own filter AND
 * the widget's filter (the dashboard's filters are already merged into it).
 * The first two live in the dataset definition, which this package never
 * reads: the server hands them over per measure as the answer's `drillScopes`
 * entry, already lowered to a list filter on the answer's `object`. A measure
 * with no entry (a derived measure, or a scope naming a relationship path) has
 * no list that selects its records.
 *
 * Invariant: a tile offers a click only when its list provably matches its
 * number. Every "cannot tell" answer below is `null`, never a looser filter.
 */

import {
  balanceDrillPeriod,
  buildDatasetDrillFilter,
  composeDrillFilter,
  FilterOperatorError,
  fromDisplayWallClock,
  getDisplayTimeZone,
} from '@object-ui/core';
import type { DatasetBalanceRange, DatasetBalanceRanges, DatasetDrillRange } from '@object-ui/core';

export interface MetricDrillInput {
  /** The dataset's base object, from the answer (`object`). */
  object: string | undefined;
  /**
   * The tile measure's `drillScopes` entry: `undefined` when the answer has
   * none (no click), else the list filter its records need (`{}` = none).
   */
  measureScope: Record<string, unknown> | undefined;
  /** The widget's resolved filter (placeholders already resolved). */
  runtimeFilter: unknown;
  /** The answer's date windows for the tile's single row (`drillRanges[0]`). */
  ranges?: Record<string, DatasetDrillRange>;
  /** The tile measure's own ranges when it is a balance (`sharedBalanceRanges`). */
  balance?: DatasetBalanceRanges | null;
}

/** A calendar day with no time part, the bound a dashboard date range writes. */
const BARE_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A drill range's bound: a calendar day, or the UTC instant of a date-time column. */
const RANGE_BOUND_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/;
const DAY_MS = 86_400_000;

/**
 * Does `bound` name the start of the day `wallClock` reads midnight of? A
 * calendar day is compared as that day. An instant bounds a date-time column,
 * where the query reads a bare day in the organization's time zone (ADR-0053
 * D-D1 items 11-14). This page displays in that zone, or in UTC with none,
 * unless the host shows each viewer their own; there the two may not match,
 * and the range is then listed twice over the same records.
 */
function startsDay(bound: string, wallClock: number): boolean {
  if (BARE_DAY_RE.test(bound)) return Date.parse(bound) === wallClock;
  return Date.parse(bound) === fromDisplayWallClock(wallClock, getDisplayTimeZone() ?? 'UTC').getTime();
}

/**
 * Is `condition` the closed day window `{ $gte: day, $lte: day }` that `range`
 * states as `[gte, lt)`? Each bound is read as the data query reads it
 * ({@link startsDay}), and a bare-day `$lte` is the whole day, `$lt` the next
 * one. Anything else is not provably the same window and answers `false`.
 */
function isRangeWindow(condition: unknown, range: DatasetDrillRange | DatasetBalanceRange): boolean {
  if (!('gte' in range)) return false;
  if (!condition || typeof condition !== 'object' || Array.isArray(condition)) return false;
  const { $gte: from, $lte: to } = condition as { $gte?: unknown; $lte?: unknown };
  const { gte, lt } = range;
  if (Object.keys(condition).length !== 2 || typeof from !== 'string' || typeof to !== 'string') return false;
  if (typeof gte !== 'string' || typeof lt !== 'string') return false;
  if (!BARE_DAY_RE.test(from) || !BARE_DAY_RE.test(to)) return false;
  if (!RANGE_BOUND_RE.test(gte) || !RANGE_BOUND_RE.test(lt)) return false;
  return startsDay(gte, Date.parse(from)) && startsDay(lt, Date.parse(to) + DAY_MS);
}

/**
 * The widget filter without the date windows the answer's `ranges` already
 * state, so a drill filters by one window once.
 *
 * A widget with a comparison sends its date window as `timeDimensions`, and
 * the answer reports the window its number was counted in (`drillRanges`); a
 * bucket can also be exactly the dashboard's range. Composing both listed one
 * window twice in the drill's filter bar: `<= 2026-12-31` beside `before
 * 2027-01-01`, and on a date-time column a day beside the instant the query
 * cut at. The answer's range stays, because it is the one the number used and
 * its instants show in the display zone.
 *
 * Only a condition that selects exactly the range's records goes. A window on
 * another field, a different window on the same one, and a window under `$or`
 * or `$not` all stay. A filter that restates nothing comes back as it was.
 */
export function withoutRangeWindows(filter: unknown, ranges: Record<string, DatasetDrillRange | DatasetBalanceRange> | undefined): unknown {
  const stated = Object.values(ranges ?? {}).filter((range) => range?.field);
  if (stated.length === 0) return filter;
  const strip = (node: unknown): unknown => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' && Array.isArray(value)) {
        const members = value.map(strip);
        const kept = members.filter((member, i) => member === value[i] || Object.keys(member as object).length > 0);
        if (members.some((member, i) => member !== value[i])) changed = true;
        if (kept.length > 0) out[key] = kept;
      } else if (stated.some((range) => range.field === key && isRangeWindow(value, range))) {
        changed = true;
      } else {
        out[key] = value;
      }
    }
    return changed ? out : node;
  };
  const rest = strip(filter);
  return rest !== filter && Object.keys(rest as object).length === 0 ? undefined : rest;
}

/**
 * The list filter a tile's click opens, or `null` when the tile must offer no
 * click. Computed before rendering, so a refused filter shows no affordance
 * instead of a click that does nothing.
 */
export function metricDrillFilter(input: MetricDrillInput): Record<string, unknown> | null {
  const { object, measureScope, balance } = input;
  if (!object || measureScope === undefined) return null;
  const { ranges, runtimeFilter: periodFilter } = balanceDrillPeriod(balance ?? null, input.ranges, input.runtimeFilter);
  const runtimeFilter = withoutRangeWindows(periodFilter, ranges);
  try {
    const hasScope = Object.keys(measureScope).length > 0;
    const scoped = hasScope ? composeDrillFilter(runtimeFilter, measureScope) : runtimeFilter;
    return buildDatasetDrillFilter(undefined, [], {}, scoped, ranges);
  } catch (error) {
    if (error instanceof FilterOperatorError) return null;
    throw error;
  }
}

/** Read one measure's `drillScopes` entry off a dataset answer. */
export function readMeasureDrillScope(
  answer: { drillScopes?: unknown } | null | undefined,
  measure: string | undefined,
): Record<string, unknown> | undefined {
  const scopes = answer?.drillScopes;
  if (!measure || !scopes || typeof scopes !== 'object' || Array.isArray(scopes)) return undefined;
  const entry = (scopes as Record<string, unknown>)[measure];
  return entry && typeof entry === 'object' && !Array.isArray(entry)
    ? (entry as Record<string, unknown>)
    : undefined;
}
