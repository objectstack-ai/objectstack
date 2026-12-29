/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { isIntegerAggregate } from '@object-ui/core';
import { normalizeChartSchema, type NormalizedSeries } from './normalizeChartSchema';

/**
 * The series an object-bound aggregate chart plots, each one that plots the
 * aggregate's own value column tagged with the aggregate it plots — so a
 * value axis over a `count` reads 0, 1, 2, 3 instead of 0, 0.75, 1.5.
 *
 * ## Why ObjectChart tags them
 *
 * The renderer draws whole-number ticks only when every series on the axis
 * carries an integer aggregate (`plotsWholeNumbers`, reading
 * `NormalizedSeries.aggregate`). That carrier is renderer-internal and the
 * authoring face refuses it by name, so an author cannot write it: it must
 * come from the producer that knows what the rows are. The dataset path
 * learns it from the dataset answer (`buildChartSeries`); an object-bound
 * chart's rows come from its own `aggregate` query, so ObjectChart — which
 * composed that query — is the producer that knows, and this is where it
 * says so.
 *
 * ## What it answers
 *
 * `undefined` — leave the chart's series exactly as authored — unless the
 * aggregate is an integer one (`count` / `count_distinct`) AND at least one
 * series plots one of `valueKeys` (the aggregate's value column, and its
 * comparison overlay's). Otherwise the series the renderer would draw, read
 * through `normalizeChartSchema` — the one translation of `series`,
 * `categories` and a `yAxis`-derived series — with every series plotting one
 * of `valueKeys` tagged. A series plotting any other column keeps no tag, so
 * `plotsWholeNumbers` stays all-or-nothing over the axis.
 */
export function tagObjectAggregateSeries(
  schema: unknown,
  language: string | null | undefined,
  aggregateFunction: string | undefined,
  valueKeys: ReadonlyArray<string | undefined>,
): NormalizedSeries[] | undefined {
  if (!isIntegerAggregate(aggregateFunction)) return undefined;
  const keys = new Set(valueKeys.filter((k): k is string => !!k));
  const series = normalizeChartSchema(schema, language).series;
  if (!series?.some((s) => keys.has(s.dataKey))) return undefined;
  return series.map((s) => (keys.has(s.dataKey) ? { ...s, aggregate: aggregateFunction } : s));
}
