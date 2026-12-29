// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47027] A total built from the lines already read, where adding them up
 * answers what reading the table again would.
 *
 * `DatasetExecutor` runs a selection for its lines and once more for each
 * entry of `totals.groupings`. For a sum and a count that second read adds up
 * the same records under the same conditions, and every one of them is in one
 * of the lines.
 *
 * ## When
 *
 * Judged query by query, on the queries themselves ({@link KeptLines.total}):
 *
 * - the query of the total differs from a query of the lines only in what it
 *   groups by and in measures it leaves out;
 * - that read was vouched for ({@link LinesRequest}) by the strategy that
 *   served it, and as many rows arrived as it answered: no `limit` in the
 *   statement, no cap. Lines the executor cuts itself were all read;
 * - each of its measures is a sum or a count. An average, a distinct count, a
 *   least and a greatest value keep their read, and so does a sum that shares
 *   a query with one of them;
 * - every value is a number, and no whole number is past 2^53;
 * - a subtotal's keys are text, `true` / `false` or empty. Two different
 *   numbers or instants of the database may read as one value here.
 *
 * Otherwise the total is read as before.
 *
 * ## Only PostgreSQL, and the last digits of fractions
 *
 * A count, and a sum of whole numbers, come out as the statement answers them.
 * A sum over fractions is added in double (#20387), and PostgreSQL reading in
 * parallel adds doubles in no fixed order: the same statement over the same
 * records ends in other last digits from one run to the next. A total added up
 * from the lines differs from it as two of its own runs differ. MySQL and
 * SQLite add in one order and answer one number each time, so there the total
 * keeps its read. So does every answer of the ObjectQL strategy, which vouches
 * for nothing here: a selection that groups by a day, month or other bucket of
 * a date is one.
 */

import type { AnalyticsQuery, AnalyticsResult } from '@objectstack/spec/contracts';
import { measureFilterKey } from './measure-filter-in-where.js';
import { projectedDimensions } from './order-key-door.js';
import type { AnalyticsSqlDialect } from './text-match-sql.js';

/** What a strategy vouches for: how many rows it answered, and the measures that add up over them. */
export interface LinesRequest {
  outcome?: { readonly rows: number; readonly measures: ReadonlySet<string> };
}

/**
 * The `AnalyticsQuery` key a {@link LinesRequest} rides to the strategy on: a
 * symbol, as `ANALYTICS_GROUP_COUNT` is and for the same reasons.
 */
const ANALYTICS_LINES_REQUEST: unique symbol = Symbol.for('objectstack.analytics.linesRequest');

/** The aggregates whose value over some groups is the sum of its values over each. */
const ADDS_UP: ReadonlySet<string> = new Set(['sum', 'count']);

/**
 * Answer the request `query` carries, for `rows` read by a statement that cut
 * none of its groups. `aggregateOf` names a measure's aggregate, or `undefined`
 * for one this strategy does not vouch for.
 */
export function answerLinesRequest(
  query: AnalyticsQuery,
  rows: unknown,
  dialect: AnalyticsSqlDialect,
  aggregateOf: (measure: string) => string | undefined,
): void {
  const request = (query as unknown as Record<symbol, LinesRequest | undefined>)[ANALYTICS_LINES_REQUEST];
  if (!request || dialect !== 'postgres' || !Array.isArray(rows)) return;
  const measures = (query.measures ?? []).filter((measure) => ADDS_UP.has(aggregateOf(measure) ?? ''));
  request.outcome = { rows: rows.length, measures: new Set(measures) };
}

type Row = Record<string, unknown>;

/** The granularity `query` states for `dimension`. */
const granularityIn = (query: AnalyticsQuery, dimension: string) =>
  query.timeDimensions?.find((t) => t.dimension === dimension)?.granularity;

/** Everything of `query` that decides which records it reads, and nothing of how it groups or orders them. */
function recordsKeyOf(query: AnalyticsQuery): string {
  const { measures: _measures, dimensions: _dimensions, order: _order, timeDimensions, ...rest } = query;
  const windows = (timeDimensions ?? [])
    .filter((t) => t.dateRange != null)
    .map(({ granularity: _granularity, ...window }) => window);
  return measureFilterKey({ ...rest, windows });
}

/** `value` when it can be added up without losing a digit of its own. */
const addable = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));

/**
 * The sum of `values`, keeping what each addition rounds away (Neumaier), so it
 * adds no error of its own to the lines'. Added from the least to the greatest:
 * the answer does not depend on the order the lines came in.
 */
function sumOf(values: number[]): number {
  let sum = 0;
  let lost = 0;
  for (const value of values.sort((a, b) => a - b)) {
    const next = sum + value;
    lost += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
    sum = next;
  }
  return sum + lost;
}

/** The reads of one call's lines, kept to build its totals from. */
export class KeptLines {
  private readonly reads: Array<{ query: AnalyticsQuery; key: string; measures: ReadonlySet<string>; rows: Row[]; fields: AnalyticsResult['fields'] }> = [];

  /** Run one read of the lines through `read`, and keep its rows where they are vouched for. */
  async keep(query: AnalyticsQuery, read: (query: AnalyticsQuery) => Promise<AnalyticsResult>): Promise<AnalyticsResult> {
    const request: LinesRequest = {};
    const answer = await read({ ...query, [ANALYTICS_LINES_REQUEST]: request } as AnalyticsQuery);
    const vouched = request.outcome;
    if (vouched && vouched.measures.size > 0 && vouched.rows === answer.rows.length) {
      // Copies: the executor writes the other reads' measures into these rows.
      const rows = answer.rows.map((row) => ({ ...row }));
      this.reads.push({ query, key: recordsKeyOf(query), measures: vouched.measures, rows, fields: answer.fields });
    }
    return answer;
  }

  /** The answer of `query`, a query of a total, added up from the lines; `undefined` where it has to be read. */
  total(query: AnalyticsQuery): AnalyticsResult | undefined {
    const key = recordsKeyOf(query);
    const keys = projectedDimensions(query);
    const lines = this.reads.find((read) => {
      const grouped = projectedDimensions(read.query);
      return read.key === key
        && query.measures.every((m) => read.measures.has(m))
        && keys.every((d) => grouped.includes(d) && granularityIn(read.query, d) === granularityIn(query, d));
    });
    if (!lines) return undefined;

    const groups = new Map<string, { row: Row; values: number[][] }>();
    const groupOf = (row: Row) => {
      const key = JSON.stringify(keys.map((d) => row[d] ?? null));
      let group = groups.get(key);
      if (!group) {
        group = { row: Object.fromEntries(keys.map((d) => [d, row[d]])), values: query.measures.map(() => []) };
        groups.set(key, group);
      }
      return group;
    };
    // Grouped by nothing, a statement answers one row even over no record.
    if (keys.length === 0) groupOf({});
    for (const row of lines.rows) {
      if (!keys.every((d) => row[d] == null || typeof row[d] === 'string' || typeof row[d] === 'boolean')) return undefined;
      const { values } = groupOf(row);
      for (const [i, measure] of query.measures.entries()) {
        const value = row[measure];
        if (!addable(value)) return undefined;
        values[i].push(value);
      }
    }

    const rows: Row[] = [];
    // By their keys, so that a total does not follow the order the lines came in.
    const inOrder = [...groups].sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [, { row, values }] of inOrder) {
      for (const [i, measure] of query.measures.entries()) {
        const value = sumOf(values[i]);
        if (!addable(value)) return undefined;
        row[measure] = value;
      }
      rows.push(row);
    }
    const shown = new Set([...keys, ...query.measures]);
    return { rows, fields: lines.fields.filter((field) => shown.has(field.name)) };
  }
}
