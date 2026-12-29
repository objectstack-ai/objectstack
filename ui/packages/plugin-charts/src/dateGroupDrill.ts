/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */


/**
 * The records behind one bar of a chart over an object that is grouped by day,
 * week, month, quarter or year.
 *
 * The bar's value is its bucket's key (`2026-11`), which equals no stored date:
 * its records are those from the bucket's first day up to, and not including,
 * the day after its last. `bucketKeyToCalendarRange` reads the key back, the
 * function the server writes a dataset chart's `drillRanges` with, so both
 * kinds of chart list one bucket's records by one rule.
 */
import { bucketKeyToCalendarRange, type BucketGranularity } from '@objectstack/spec/browser-safe';
import { isStructuredGroupBy } from '@object-ui/core';

/** How a chart over an object groups its records: the stored field, and the date bucket when there is one. */
export interface ObjectChartGroup {
  /** The FIELD, not the alias its result column may carry: a list filter compares fields. */
  field: string;
  granularity?: string;
}

/** Read off `aggregate.groupBy`, a field name or a `{ field, dateGranularity, alias }` node. */
export function objectChartGroup(groupBy: unknown): ObjectChartGroup | undefined {
  if (isStructuredGroupBy(groupBy)) return { field: groupBy.field, granularity: groupBy.dateGranularity };
  return typeof groupBy === 'string' && groupBy !== '' ? { field: groupBy } : undefined;
}

/**
 * The list condition a clicked bucket key stands for, or `undefined` when the
 * value is no key of that granularity (the group without a date, or a stored
 * value a client-side grouping left as it was).
 *
 * The bounds are calendar days, for a date and for a date-time field: the server
 * groups by the organization's days, and reads a bare day in a list filter in
 * the same zone.
 */
export function dateGroupCondition(key: unknown, group: ObjectChartGroup): Record<string, unknown> | undefined {
  if (!group.granularity || typeof key !== 'string') return undefined;
  const span = bucketKeyToCalendarRange(key, group.granularity as BucketGranularity);
  return span ? { $gte: span.start, $lt: span.end } : undefined;
}
