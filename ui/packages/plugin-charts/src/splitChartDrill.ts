/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The records behind one mark of a dataset chart, with one grouping or split by
 * a second one, for the drawer `ObjectChart` opens itself.
 *
 * The clicked mark is found the way the dashboard finds it (`findChartSeriesRow`
 * over the rows the chart was built with), and its filter is written the way the
 * dashboard writes it: the bucket (`resolveDatasetDrillFilter`) and the clicked
 * measure's own scope, the answer's `drillScopes`. The list then holds the
 * records the mark counts, on a page as on a dashboard.
 *
 * A mark whose records no list filter selects opens nothing. A wider list would
 * read as the mark's own records.
 */
import {
  findChartSeriesRow,
  resolveDatasetDrillFilter,
  sharedBalanceRanges,
  type ChartSegmentClickEvent,
  type DatasetBalanceRanges,
  type DatasetDrillRange,
  type DrillEvent,
} from '@object-ui/core';

type Row = Record<string, unknown>;

/** What the dataset answer states for a drill, beside its stored values. */
export interface DatasetDrillAnswer {
  dimensionFields?: Record<string, string>;
  drillRanges?: Array<Record<string, DatasetDrillRange>>;
  /** Each measure's own list filter. A measure left out has no record list. */
  drillScopes?: Record<string, Record<string, unknown>>;
  /** The ranges behind each balance measure's numbers (objectstack#46444). */
  balanceDrillRanges?: Array<Record<string, DatasetBalanceRanges>>;
}

/** The rows a dataset chart was built from, and what it was built with. */
export interface DatasetChart {
  rows: Row[];
  /** The same rows, in the same order, by stored value (`datasetBucketRows`). */
  bucketRows: Row[];
  dimensions: string[];
  values: string[];
  /** The label the chart was built with for a group that has no value. */
  nullCategoryLabel: string;
  answer?: DatasetDrillAnswer;
}

export interface DatasetDrillTarget {
  objectName?: string;
  /** The author's `drillDown.filter`, when there is one: the event is then all the drill needs. */
  authoredFilter: unknown;
  dataSource: unknown;
}

/** Whether a stored value is the empty group's: records with no value there. */
const isEmpty = (stored: unknown): boolean => stored === null || stored === undefined || stored === '';

/**
 * A stored value as the event states it. A group without a value is `null`
 * however the answer spells it, and `computeDrillFilter` says that as "has no
 * value" where a field is compared with it.
 */
const eventValue = (stored: unknown): unknown => (isEmpty(stored) ? null : stored);

/** Whether an authored filter compares anything with the clicked series, by its value or its label. */
const readsSeries = (filter: unknown): boolean => /\$\{event\.series(Label)?\}/.test(JSON.stringify(filter) ?? '');

function refuse(why: string): undefined {
  console.warn(`[ObjectChart] drill-down refused — ${why}`);
  return undefined;
}

/**
 * The field a dimension groups by, as the answer names it: in
 * `dimensionFields`, or for a date dimension in the ranges of its buckets. The
 * bucket without a date has no range of its own, so its field is read from
 * another bucket's.
 */
const fieldOf = (dim: string, answer: DatasetDrillAnswer | undefined): string | undefined =>
  answer?.dimensionFields?.[dim] ?? answer?.drillRanges?.find((ranges) => ranges?.[dim])?.[dim].field;

/**
 * The drill event of a clicked mark, and the filter for its records unless the
 * author wrote one.
 *
 * `balance` is the clicked balance measure's own range, for a filter that joins
 * the list later: its bounds on that date are the period, which the range replaces.
 *
 * The event states the stored `category`, and on a split chart the stored
 * `series`, which an authored filter reads, beside the `categoryLabel` and
 * `seriesLabel` a title shows. A date group's stored value is its bucket key
 * (`2026-11`), never a range. A click on a split chart beside the marks, or on
 * a funnel stage, names no series and stands for the whole category. An authored
 * filter that reads the series has nothing to compare then: the condition would
 * be dropped, and every record listed.
 */
export async function drillDatasetMark(
  ev: ChartSegmentClickEvent,
  chart: DatasetChart,
  target: DatasetDrillTarget,
): Promise<{ event: DrillEvent; filter?: Record<string, unknown>; balance?: DatasetBalanceRanges } | undefined> {
  const { rows, bucketRows, answer } = chart;
  const values = chart.values.filter(Boolean);
  const allDimensions = chart.dimensions.filter(Boolean);
  // `buildChartSeries`' own test: a second dimension's values are the series.
  const split = allDimensions.length >= 2 && values.length === 1;
  if (split && ev.series == null && readsSeries(target.authoredFilter)) {
    return refuse('`drillDown.filter` reads the clicked series, and this click names none.');
  }
  const dimensions = allDimensions.slice(0, split && ev.series != null ? 2 : 1);
  const index = findChartSeriesRow(rows, dimensions, values, ev.category, ev.series, {
    nullCategoryLabel: chart.nullCategoryLabel,
    bucketRows,
    bucketId: ev.categoryId,
  });
  if (index < 0) return undefined;

  const stored = bucketRows[index];
  const [categoryDim, seriesDim] = dimensions;
  const event: DrillEvent = {
    ...ev,
    category: eventValue(stored[categoryDim]) as string,
    categoryLabel: ev.category,
    ...(seriesDim ? { series: eventValue(stored[seriesDim]) as string, seriesLabel: ev.seriesLabel ?? ev.series } : {}),
    scope: 'cell',
  };
  if (target.authoredFilter) return { event };

  // Several measures over several dimensions draw one mark per row under one
  // category text, and the click does not say which row.
  if (!split && allDimensions.length > 1) return refuse('the chart draws several groups under one category.');

  // Without a split the series is the measure. A click that names none of
  // several measures stands for no one number.
  const measure = split || (ev.series == null && values.length === 1) ? values[0] : ev.series;
  const scope = measure === undefined ? undefined : answer?.drillScopes?.[measure];
  if (!scope) return refuse(`no record list matches the clicked measure${measure ? ` "${measure}"` : ''}.`);

  // A balance reads past the start of the chart's period: its own range takes
  // the period's place here, and `ObjectChart` takes the period out of the
  // chart's filter, which joins this list after this. A balance this row states
  // no range for has no list.
  const shared = sharedBalanceRanges(answer?.balanceDrillRanges, index, [measure!]);
  if (shared === undefined) return refuse(`no record list matches the clicked number of "${measure}".`);
  const balance = shared ?? undefined;

  const ranges = Object.fromEntries(
    Object.entries(answer?.drillRanges?.[index] ?? {}).filter(([dim]) => dimensions.includes(dim)),
  );
  const drillDims = dimensions.filter((dim) => !(dim in ranges));
  const dimensionFields: Record<string, string> = {};
  for (const dim of drillDims) {
    const field = fieldOf(dim, answer);
    // A date dimension is matched by its range, so without one only its empty
    // group can be listed: the records with no date.
    if (!field || (!(dim in (answer?.dimensionFields ?? {})) && !isEmpty(stored[dim]))) {
      return refuse(`the answer names no field to match "${dim}" by.`);
    }
    dimensionFields[dim] = field;
  }
  try {
    const resolution = await resolveDatasetDrillFilter({
      object: target.objectName ?? '',
      rawRow: stored,
      drillDims,
      dimensionFields,
      runtimeFilter: scope,
      rawRanges: { ...ranges, ...balance },
      dataSource: target.dataSource,
    });
    if (resolution.status === 'resolved') return { event, filter: resolution.filter, ...(balance ? { balance } : {}) };
    return refuse(`the clicked mark cannot be listed: ${JSON.stringify(resolution)}`);
  } catch (error) {
    console.warn('[ObjectChart] drill-down could not resolve the clicked mark:', error);
    return undefined;
  }
}
