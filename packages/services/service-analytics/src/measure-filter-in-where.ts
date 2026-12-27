// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33878] The dataset door telling a strategy that a measure's own `filter` is
 * already in the query's `where`.
 *
 * `DatasetExecutor.runMeasurePass` runs one query per filtered measure, with
 * that measure's filter combined into the query's `where`. A strategy also
 * reads the same filter from the dataset scope (`DatasetScope.measureFilters`),
 * because `/analytics/query` addresses the registered cube directly and carries
 * no such `where`. On the dataset door that made two copies of one predicate:
 * the `where`, and the aggregation's own `filter`. They select the same rows,
 * so the second changes no number, but the two positions do not accept the same
 * conditions: a related field in `where` is served as the engine's semi-join,
 * while an aggregation's `filter` may not carry one (ADR-0139 D1). The
 * redundant copy was what refused the query.
 *
 * ## Told, never guessed
 *
 * The number of measures says nothing: `/analytics/query` with one filtered
 * measure has the same shape and no copy in its `where`, and leaving its filter
 * out would answer a wider number under the measure's name. So only the caller
 * that put the filter in `where` says so, and it names the measure.
 *
 * The note rides on a symbol key, as the group-count request does
 * (`dataset-group-count.ts`): no wire request or JSON body can carry a symbol,
 * so the public query vocabulary is unchanged, and object spreads keep it
 * through the service's copy-on-write passes. A host-injected strategy that
 * does not know it compiles the filter twice, as before.
 *
 * ## Who reads it
 *
 * `ObjectQLStrategy`, at each of its three reads of a measure's filter, through
 * {@link measureFilterToCompile}. `NativeSQLStrategy` does not: its statement
 * joins the related object, so its conditional aggregate serves the filter in
 * either position, and its answers were never affected. The service's
 * field-level gates keep judging the declared filter in every case.
 */

import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import type { FilterCondition } from '@objectstack/spec/data';
import { scopedMeasureFilter } from './scoped-measure-key.js';
import type { DatasetScope } from './strategies/types.js';

/** The `AnalyticsQuery` key the note rides on: the measure whose filter is in `where`. */
export const ANALYTICS_MEASURE_FILTER_IN_WHERE: unique symbol = Symbol.for('objectstack.analytics.measureFilterInWhere');

/**
 * `query`, noting that its `where` already holds the own `filter` of `measure`:
 * a copy, the input untouched. Only for the caller that put it there.
 */
export function withMeasureFilterInWhere(query: AnalyticsQuery, measure: string): AnalyticsQuery {
  return { ...query, [ANALYTICS_MEASURE_FILTER_IN_WHERE]: measure } as AnalyticsQuery;
}

/**
 * The own `filter` of `measure` that the strategy still has to compile onto its
 * aggregation: {@link scopedMeasureFilter}, or `undefined` when the query says
 * its `where` holds it.
 */
export function measureFilterToCompile(
  query: AnalyticsQuery,
  scope: Pick<DatasetScope, 'measureFilters'> | undefined,
  measure: string,
  cubeName: string,
): FilterCondition | undefined {
  if ((query as unknown as Record<symbol, unknown>)[ANALYTICS_MEASURE_FILTER_IN_WHERE] === measure) return undefined;
  return scopedMeasureFilter(scope, measure, cubeName);
}
