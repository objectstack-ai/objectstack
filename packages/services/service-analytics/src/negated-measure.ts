// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46445] A dataset's NEGATED measures: a `sum` answered with the opposite
 * sign (`negate: true`, `@objectstack/spec/ui`), for records that hold what
 * goes out below zero and a report that shows it above zero.
 *
 * The sign is turned once, on the rows each query of the dataset executor
 * answers, before anything else reads them. So a merge, an empty group's 0, a
 * `compareTo` column, a total, a derived measure, `hideZeroRowsBy` and the
 * order all see the number the reader sees. The records behind it are those of
 * the sum, and its drill scope is the sum's (`drill-scope.ts` reads the
 * compiled measure, which stays a plain sum).
 *
 * An order pushed down into the query sorts the stored sum, so it is pushed
 * down in the opposite direction ({@link storedOrder}). An empty value stays
 * last in both directions, in SQL as in memory.
 *
 * ## The cube door
 *
 * `POST /analytics/query` and `/analytics/sql` address the registered cube and
 * never pass the executor, so they would answer the stored sum under the
 * measure's name. The service refuses that, by the same kind of note as a
 * balance (`balance-measure.ts`).
 */

import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import { invalidMemberError } from './dataset-refusal.js';
import { scopedMeasureKey } from './scoped-measure-key.js';

/** The negated measures of a compiled dataset, keyed by measure name. */
export type NegatedMeasures = Readonly<Record<string, true>>;

/** One stored sum with its sign turned. A driver may answer a sum as a decimal string, whose digits are kept. */
function negated(value: unknown): unknown {
  if (typeof value === 'number') return 0 - value;
  if (typeof value === 'bigint') return -value;
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(Number(value))) return value;
  const text = value.trim();
  if (Number(text) === 0) return text.replace(/^[+-]/, '');
  return text.startsWith('-') ? text.slice(1) : `-${text.replace(/^\+/, '')}`;
}

/** Turn the sign of every negated measure among `measures` on `rows`, in place. */
export function negateRows(
  rows: Record<string, unknown>[],
  measures: readonly string[],
  negates: NegatedMeasures | undefined,
): void {
  const columns = measures.filter((m) => negates?.[m]);
  for (const column of columns) for (const row of rows) if (column in row) row[column] = negated(row[column]);
}

/** The order of the stored sums that lists the shown numbers in `order`. */
export function storedOrder<T extends Record<string, 'asc' | 'desc'> | undefined>(order: T, negates: NegatedMeasures | undefined): T {
  if (!order || !negates || !Object.keys(order).some((key) => negates[key])) return order;
  return Object.fromEntries(
    Object.entries(order).map(([key, dir]) => [key, negates[key] ? (dir === 'desc' ? 'asc' : 'desc') : dir]),
  ) as T;
}

/** The `AnalyticsQuery` key that says the caller turns the sign of its negated measures. */
const ANALYTICS_NEGATE_APPLIED: unique symbol = Symbol.for('objectstack.analytics.negateApplied');

/** `query`, noting that the sign of its negated measures is turned on its answer. */
export function withNegateApplied(query: AnalyticsQuery): AnalyticsQuery {
  return { ...query, [ANALYTICS_NEGATE_APPLIED]: true } as AnalyticsQuery;
}

/** Refuse a negated measure of a query that did not come through the dataset executor; see the module note. */
export function assertNegateApplied(query: AnalyticsQuery, negates: NegatedMeasures | undefined): void {
  if (!negates || (query as unknown as Record<symbol, unknown>)[ANALYTICS_NEGATE_APPLIED] === true) return;
  const measure = (query.measures ?? []).find((m) => scopedMeasureKey(negates, m, query.cube) !== undefined);
  if (measure === undefined) return;
  throw invalidMemberError(
    `Measure "${measure}" of dataset "${query.cube}" is a sum shown with the opposite sign (\`negate\`), and only a dataset `
    + 'query turns it. This is a query of the cube, which would answer the stored sum under the same name, so it was '
    + 'NOT run. Ask the dataset instead (POST /analytics/dataset/query).',
    { member: measure, param: 'measures', cube: query.cube! },
  );
}
