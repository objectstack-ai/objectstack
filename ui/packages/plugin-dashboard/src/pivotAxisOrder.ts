/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { pivotBucketId, pivotDimensionValue } from '@object-ui/core';

/** Where a value sits on its dimension's axis; `null` for a dimension that declares no order. */
export type AxisPosition = ((value: unknown) => number) | null;

/**
 * The order to lay out one axis of a dataset pivot in, as indices into
 * `headers` (objectstack#42846).
 *
 * The dataset answers its groups in the stored values' alphabetical order, so a
 * status axis read Active, Completed, On Hold, Planned. A select field's
 * declared option order is the domain order, and the charts and the report
 * matrix already follow it.
 *
 * An axis may stack several dimensions, so it is laid out one level at a time,
 * outermost first: equal values stay together, a level with a position sorts
 * its groups by it, and a level without keeps the order the groups arrived in.
 * The sort is stable, so values the options do not declare keep that order too.
 *
 * `buckets` are the values to tell groups apart by, aligned to `headers`: the
 * stored ones, so two records of one name keep their own groups. The position
 * is read off `headers`.
 */
export function pivotAxisOrder(
  headers: ReadonlyArray<readonly unknown[]>,
  positions: readonly AxisPosition[],
  buckets: ReadonlyArray<readonly unknown[]> = headers,
): number[] {
  const arrange = (indices: number[], level: number): number[] => {
    if (level >= positions.length || indices.length < 2) return indices;
    const groups = new Map<string, number[]>();
    for (const i of indices) {
      const id = pivotBucketId([pivotDimensionValue(buckets[i][level])]);
      const group = groups.get(id);
      if (group) group.push(i);
      else groups.set(id, [i]);
    }
    const ordered = [...groups.values()];
    const position = positions[level];
    if (position) ordered.sort((a, b) => position(headers[a[0]][level]) - position(headers[b[0]][level]));
    return ordered.flatMap((group) => arrange(group, level + 1));
  };
  const arrival = headers.map((_, i) => i);
  return positions.some(Boolean) ? arrange(arrival, 0) : arrival;
}
