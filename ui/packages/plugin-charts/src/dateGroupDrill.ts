/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 * The answer a chart over an object draws is bucketed in UTC, whatever zone the
 * organization or the viewer is in, so the bounds of a date-time field are the
 * bucket's UTC instants. Bare days would be read in the organization's zone
 * there and select the records of a shifted range. A date field holds calendar
 * days and is compared with days: an instant would be moved to a day by a zone.
 */
export async function dateGroupCondition(
  key: unknown,
  group: ObjectChartGroup,
  objectName: string | undefined,
  dataSource: unknown,
): Promise<Record<string, unknown> | undefined> {
  if (!group.granularity || typeof key !== 'string') return undefined;
  const span = bucketKeyToCalendarRange(key, group.granularity as BucketGranularity);
  if (!span) return undefined;
  const bound = (await storesDays(group.field, objectName, dataSource))
    ? (day: string) => day
    : (day: string) => `${day}T00:00:00.000Z`;
  return { $gte: bound(span.start), $lt: bound(span.end) };
}

/** Whether the object declares the field a calendar day (`date`). */
async function storesDays(field: string, objectName: string | undefined, dataSource: unknown): Promise<boolean> {
  const source = dataSource as {
    getObjectSchema?: (name: string) => Promise<{ fields?: Record<string, { type?: string }> } | undefined>;
  } | undefined;
  if (!objectName || typeof source?.getObjectSchema !== 'function') return false;
  try {
    return (await source.getObjectSchema(objectName))?.fields?.[field]?.type === 'date';
  } catch {
    // The object could not be read: take the field for a date-time, the type
    // whose records the bare day bounds would get wrong.
    return false;
  }
}
