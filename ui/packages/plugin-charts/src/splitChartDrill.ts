/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The records behind one segment of a dataset chart split by a second
 * dimension, for the drawer `ObjectChart` opens itself.
 *
 * The clicked segment is found the way the dashboard finds it
 * (`findChartSeriesRow` over the rows the chart was built with), and its filter
 * is written the way the dashboard writes it (`resolveDatasetDrillFilter`), so
 * one segment opens the same bucket on a page and on a dashboard.
 */
import {
  findChartSeriesRow,
  resolveDatasetDrillFilter,
  type ChartSegmentClickEvent,
  type DatasetDrillRange,
  type DrillEvent,
} from '@object-ui/core';

type Row = Record<string, unknown>;

/** What the dataset answer states for a drill, beside its stored values. */
export interface DatasetDrillAnswer {
  dimensionFields?: Record<string, string>;
  drillRanges?: Array<Record<string, DatasetDrillRange>>;
}

/** The rows a split chart was built from, and what it was built with. */
export interface SplitChart {
  rows: Row[];
  /** The same rows, in the same order, by stored value (`datasetBucketRows`). */
  bucketRows: Row[];
  dimensions: string[];
  values: string[];
  /** The label the chart was built with for a group that has no value. */
  nullCategoryLabel: string;
  answer?: DatasetDrillAnswer;
}

export interface SplitDrillTarget {
  objectName?: string;
  /** The author's `drillDown.filter`, when there is one: the event is then all the drill needs. */
  authoredFilter: unknown;
  dataSource: unknown;
}

/**
 * A stored value as an authored filter compares it. A group without a value is
 * spelled "has no value": a bare `null` condition is dropped on the way to the
 * query, and the list would then show every record of the category.
 */
const comparand = (stored: unknown): unknown =>
  stored === null || stored === undefined || stored === '' ? { $null: true } : stored;

/** Whether an authored filter compares anything with the clicked series, by its value or its label. */
const readsSeries = (filter: unknown): boolean => /\$\{event\.series(Label)?\}/.test(JSON.stringify(filter) ?? '');

/**
 * The drill event of a clicked segment, and the filter for its records unless
 * the author wrote one.
 *
 * The event states the stored `category` and `series`, which an authored filter
 * reads, beside the `categoryLabel` and `seriesLabel` a title shows. A click
 * beside the marks, or on a funnel stage, names no series and stands for the
 * whole category. An authored filter that reads the series has nothing to
 * compare then: the condition would be dropped, and every record listed.
 *
 * Answers nothing when the segment cannot be listed: a wider list would read as
 * the segment's own records.
 */
export async function drillSplitSegment(
  ev: ChartSegmentClickEvent,
  chart: SplitChart,
  target: SplitDrillTarget,
): Promise<{ event: DrillEvent; filter?: Record<string, unknown> } | undefined> {
  if (ev.series == null && readsSeries(target.authoredFilter)) {
    console.warn('[ObjectChart] drill-down refused — `drillDown.filter` reads the clicked series, and this click names none.');
    return undefined;
  }
  const dimensions = chart.dimensions.filter(Boolean).slice(0, ev.series == null ? 1 : 2);
  const index = findChartSeriesRow(chart.rows, dimensions, chart.values, ev.category, ev.series, {
    nullCategoryLabel: chart.nullCategoryLabel,
    bucketRows: chart.bucketRows,
    bucketId: ev.categoryId,
  });
  if (index < 0) return undefined;

  const stored = chart.bucketRows[index];
  const [categoryDim, seriesDim] = dimensions;
  const event: DrillEvent = {
    ...ev,
    category: comparand(stored[categoryDim]) as string,
    categoryLabel: ev.category,
    ...(seriesDim ? { series: comparand(stored[seriesDim]) as string, seriesLabel: ev.seriesLabel ?? ev.series } : {}),
    scope: 'cell',
  };
  if (target.authoredFilter) return { event };

  const ranges = Object.fromEntries(
    Object.entries(chart.answer?.drillRanges?.[index] ?? {}).filter(([dim]) => dimensions.includes(dim)),
  );
  const drillDims = dimensions.filter((dim) => !(dim in ranges));
  try {
    const resolution = await resolveDatasetDrillFilter({
      object: target.objectName ?? '',
      rawRow: stored,
      drillDims,
      // A dimension the answer names no field for is filtered under its own
      // name, never left out.
      dimensionFields: Object.fromEntries(drillDims.map((dim) => [dim, chart.answer?.dimensionFields?.[dim] ?? dim])),
      rawRanges: ranges,
      dataSource: target.dataSource,
    });
    if (resolution.status === 'resolved') return { event, filter: resolution.filter };
    console.warn(`[ObjectChart] drill-down refused — the clicked segment cannot be listed: ${JSON.stringify(resolution)}`);
  } catch (error) {
    console.warn('[ObjectChart] drill-down could not resolve the clicked segment:', error);
  }
  return undefined;
}
