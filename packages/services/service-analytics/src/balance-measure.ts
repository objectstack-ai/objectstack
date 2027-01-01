// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46444] A dataset's BALANCE measures: everything up to one end of the
 * period the reader chose, instead of what falls within it
 * (`DatasetMeasureBalanceSchema`, `@objectstack/spec/ui`).
 *
 * ## One rule, by construction
 *
 * The period is a set of conditions on one date: lower bounds L and upper
 * bounds U, wherever they arrive. The three numbers are three queries over the
 * same rows, and only these conditions differ:
 *
 * - the period's own number: U and L;
 * - `at: 'end'`: U alone;
 * - `at: 'start'`: U, and not L.
 *
 * So start + period = end for every period, including one stated twice (the
 * narrower one wins, as the period's own query reads it) and an empty one (two
 * windows that do not meet: the period is 0 and both ends are equal). A record
 * with no date meets no bound. With L alone, `end` therefore asks for a date,
 * or it would hold records the other two do not. With no bound at all the
 * period is every record: `end` is all of them and `start` reads none.
 *
 * ## Where the period arrives
 *
 * - `timeDimensions[].dateRange` on the balance's date: a report's period, and
 *   the window a `compareTo` shifts. It is restated as the `$gte` / `$lte` pair
 *   the strategies compile a window to; a preset as the calendar days it covers
 *   in the query's zone, the projection `compareTo` shifts by.
 * - `runtimeFilter`, in its plain conjunction: a dashboard's date range and a
 *   widget's own filter. The dataset's own `filter` and the measure's are the
 *   author's scope and never the reader's period; they hold as written.
 *
 * ## Refused, `DATASET_INVALID` / 400
 *
 * - The balance's date among the grid's columns with no bucket size, or twice
 *   (a month beside a year). In one column of buckets it is answered for each of
 *   them: `balance-buckets.ts`.
 * - A condition on that date which is not a bound of a period (`$or`, `$not`,
 *   `$ne`, a single value), or a bound by another field of the record
 *   (`{ $field }`): no one start and end can be read from it.
 *
 * [#47078] One condition whose own two bounds are the wrong way round is refused
 * as such a `dateRange` is ({@link assertBalancePeriodInOrder}).
 *
 * ## The cube door
 *
 * `POST /analytics/query` and `/analytics/sql` address the registered cube and
 * never pass here, so they would answer the sum WITHIN the window under the
 * balance's name. The executor notes on each query that the bounds are applied
 * ({@link withBalanceApplied}), and the service refuses a balance measure in a
 * query without the note. A symbol key, as `measure-filter-in-where.ts` uses:
 * no request body can carry one.
 */

import type { BucketGranularity } from '@objectstack/core';
import type { AnalyticsQuery, DatasetSelection } from '@objectstack/spec/contracts';
import type { Cube, FilterCondition } from '@objectstack/spec/data';
import { judgeBalanceSplit, type Dataset } from '@objectstack/spec/ui';
import { datasetInvalidError, invalidMemberError } from './dataset-refusal.js';
import type { BalanceAxis } from './balance-buckets.js';
import { assertWindowInOrder } from './date-range-order.js';
import { cubeMemberColumn } from './filter-axis-bounds.js';
import { scopedMeasureKey } from './scoped-measure-key.js';
import { lowerAnalyticsWhere } from './strategies/filter-normalizer.js';

/** A balance measure as compiled: its date dimension resolved. */
export interface BalanceMeasureSpec {
  at: 'start' | 'end';
  dimension: string;
}

/** One bound of the period, as an operator on the balance's date. */
export type BalanceBound = { op: '$gte' | '$gt' | '$lte' | '$lt'; value: unknown };

/** The bounds one balance number was read under, for its drill (`drill-window.ts`). */
export interface BalanceRead extends BalanceMeasureSpec {
  lower: BalanceBound[];
  upper: BalanceBound[];
}

/** What one balance column read, with the bucket of each line when it is a balance per bucket. */
export interface BalanceColumnRead extends BalanceRead {
  buckets?: {
    granularity: BucketGranularity;
    /** The key of the bucket this line's balance was taken in; `undefined` when it was taken in none. */
    keyOf: (row: Record<string, unknown>) => unknown;
  };
}

/** Filled by the executor: each balance column of the answer to what it read. */
export interface BalanceReadRequest {
  reads?: Record<string, BalanceColumnRead>;
  /** The same for each requested totals grouping, in their order. */
  totals?: BalanceReadRequest[];
}

/**
 * The balance of one measure with its date resolved: the dimension it names,
 * else the dataset's one date dimension. `DatasetSchema` refuses a dataset
 * where neither answers; this is the same refusal for a caller past the parse.
 */
export function compileBalance(
  dataset: Pick<Dataset, 'name' | 'dimensions'>,
  measure: string,
  balance: { at: 'start' | 'end'; dimension?: string },
): BalanceMeasureSpec {
  const dates = dataset.dimensions.filter((d) => d.type === 'date').map((d) => d.name);
  const dimension = balance.dimension ?? (dates.length === 1 ? dates[0] : undefined);
  if (dimension === undefined || !dates.includes(dimension)) {
    throw datasetInvalidError(
      `[dataset-compiler] dataset "${dataset.name}": balance measure "${measure}" needs one date dimension `
      + `(\`type: 'date'\`) for its period; ${balance.dimension === undefined ? 'it names none' : `it names "${balance.dimension}"`} and the `
      + `dataset declares: ${dates.join(', ') || 'none'}.`,
    );
  }
  return { at: balance.at, dimension };
}

const BOUND_SIDE = { $gte: 'lower', $gt: 'lower', $lte: 'upper', $lt: 'upper' } as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

/** Does `node` compare `column` anywhere, by a key, a dotted path or a nested relation condition? */
function comparesColumn(cube: Cube, node: unknown, column: string, prefix = ''): boolean {
  if (Array.isArray(node)) return node.some((child) => comparesColumn(cube, child, column, prefix));
  if (!isPlainObject(node)) return false;
  return Object.entries(node).some(([key, value]) => {
    if (key.startsWith('$')) return comparesColumn(cube, value, column, prefix);
    const path = prefix ? `${prefix}.${key}` : cubeMemberColumn(cube, key);
    return path === column || comparesColumn(cube, value, column, path);
  });
}

/** `Balance measures "a", "b" of dataset "x"`: the subject of a refusal. */
const balancesNamed = (cube: Cube, measures: readonly string[]) =>
  `Balance measure${measures.length > 1 ? 's' : ''} ${measures.map((m) => `"${m}"`).join(', ')} of dataset "${cube.name}"`;

/**
 * [#46472] The grid column that holds the buckets of each balance's date, for
 * the balances whose date is one of the grid's columns. Refused are the splits
 * {@link judgeBalanceSplit} (`@objectstack/spec/ui`) refuses; the authoring rule
 * `balance-measure-split-refused` asks the same function when a report or a
 * widget is saved ([#46940]), so what it warns about is what is refused here.
 *
 * @param measures - The measures of the pass; those without a balance are not judged.
 * @param columns - Every column the grid is grouped by.
 */
export function balanceAxesOf(
  cube: Cube,
  balances: Readonly<Record<string, BalanceMeasureSpec>> | undefined,
  measures: readonly string[],
  columns: readonly string[],
  granularityOf: (dimension: string) => BucketGranularity | undefined,
): Map<string, BalanceAxis> {
  const verdict = judgeBalanceSplit<BucketGranularity>({
    balances: measures.flatMap((measure) => {
      const balance = balances?.[measure];
      return balance ? [{ measure, dimension: balance.dimension }] : [];
    }),
    columns,
    columnOf: (dimension) => cubeMemberColumn(cube, dimension),
    granularityOf,
  });
  if (verdict.ok) return verdict.axes;
  if (verdict.reason === 'date-twice') {
    throw datasetInvalidError(
      `[dataset-executor] ${balancesNamed(cube, [verdict.measure])} cannot be split by ${verdict.columns.map((d) => `"${d}"`).join(' and ')} at once: they `
      + 'are one date, the one the balance is taken on. Keep one of them.',
    );
  }
  if (verdict.reason === 'no-bucket-size') {
    throw datasetInvalidError(
      `[dataset-executor] ${balancesNamed(cube, [verdict.measure])} cannot be split by "${verdict.column}" with no bucket size: that is the date the `
      + 'balance is taken on. Set `dateGranularity` (day, week, month, quarter or year) for a balance in each bucket, or take '
      + 'that date out of the dimensions for one balance.',
    );
  }
  const { measures: [one, other], columns: [first, second] } = verdict;
  throw datasetInvalidError(
    `[dataset-executor] Balance measures "${one}" and "${other}" of dataset "${cube.name}" are taken on two dates, `
    + `"${first}" and "${second}", and the selection is split by both. Split by one of them.`,
  );
}

/**
 * The query one balance is read by: `selection` without the window on its date,
 * the `where` that replaces it, and the bounds it was built from.
 *
 * @param datasetFilter - The dataset's own `filter`, tokens resolved.
 * @param dayWindow - A `dateRange` as its two inclusive bounds, resolved as
 *   `compareTo` resolves the window it shifts.
 *
 * The date itself is not among the columns of this query: {@link balanceAxesOf}
 * says when it is one of the grid's, and the caller has taken it out.
 */
export function balanceQueryOf(
  cube: Cube,
  selection: DatasetSelection,
  balance: BalanceMeasureSpec,
  measures: readonly string[],
  datasetFilter: FilterCondition | undefined,
  dayWindow: (dateRange: string | readonly unknown[]) => readonly [string, string],
): { selection: DatasetSelection; where: FilterCondition | undefined; read: BalanceRead } {
  const { at, dimension } = balance;
  const column = cubeMemberColumn(cube, dimension);
  const named = balancesNamed(cube, measures);
  const entries = selection.timeDimensions ?? [];

  const read: BalanceRead = { at, dimension, lower: [], upper: [] };

  const notAPeriod = (what: string) => datasetInvalidError(
    `[dataset-executor] ${named} cannot read a period from ${what} on "${dimension}" in the filter. A balance is taken at `
    + 'the start or the end of one period: filter that date by bounds alone ($gte, $gt, $lte, $lt or $between), not '
    + 'inside $or or $not.',
  );
  const bound = (op: BalanceBound['op'], value: unknown) => {
    // A record without a value in the named field is in no such period and not
    // before it either, so start + period would not be the end.
    if (isPlainObject(value)) throw notAPeriod(`a bound by another field (${op})`);
    read[BOUND_SIDE[op]].push({ op, value });
  };

  const otherEntries = entries.filter((t) => cubeMemberColumn(cube, t.dimension) !== column);
  for (const entry of entries) {
    if (otherEntries.includes(entry) || entry.dateRange == null) continue;
    const [first, last] = dayWindow(entry.dateRange as string | readonly unknown[]);
    bound('$gte', first);
    bound('$lte', last);
  }

  /** `node` without the bounds of the period, which {@link bound} collects. */
  const withoutPeriod = (node: Record<string, unknown>): Record<string, unknown> => {
    const rest: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' && Array.isArray(value)) {
        const members = value.map((v) => (isPlainObject(v) ? withoutPeriod(v) : v)).filter((v) => !isPlainObject(v) || Object.keys(v).length > 0);
        if (members.length > 0) rest.$and = members;
      } else if (key.startsWith('$') || cubeMemberColumn(cube, key) !== column) {
        if (comparesColumn(cube, { [key]: value }, column)) throw notAPeriod(key.startsWith('$') ? `a condition under ${key}` : 'a related-record condition');
        rest[key] = value;
      } else if (!isPlainObject(value)) {
        throw notAPeriod('a single value');
      } else {
        const kept: Record<string, unknown> = {};
        for (const [op, operand] of Object.entries(value)) {
          if (op in BOUND_SIDE) bound(op as BalanceBound['op'], operand);
          else if (op === '$between' && Array.isArray(operand) && operand.length === 2) {
            bound('$gte', operand[0]);
            bound('$lte', operand[1]);
          } else if ((op === '$null' && operand === false) || (op === '$exists' && operand === true)) kept[op] = operand;
          else throw notAPeriod(op);
        }
        if (Object.keys(kept).length > 0) rest[key] = kept;
      }
    }
    return rest;
  };
  const lowered = lowerAnalyticsWhere({ where: selection.runtimeFilter });
  const rest = lowered ? withoutPeriod(lowered) : {};

  const parts: Record<string, unknown>[] = read.upper.map(({ op, value }) => ({ [dimension]: { [op]: value } }));
  if (at === 'end') {
    if (read.upper.length === 0 && read.lower.length > 0) parts.push({ [dimension]: { $null: false } });
  } else if (read.lower.length === 0) {
    // Nothing lies before a period with no start. The query still runs, so a
    // caller who may not read the measure is refused as for any other period.
    parts.push({ [dimension]: { $in: [] } });
  } else {
    // Not every lower bound met. `$gt` is negated as a whole: on a datetime
    // column `$lte` a bare day is not its opposite, it takes in that whole day.
    const before = read.lower.map(({ op, value }) => (
      op === '$gte' ? { [dimension]: { $lt: value } } : { $not: { [dimension]: { [op]: value } } }
    ));
    parts.push({ [dimension]: { $null: false } }, before.length === 1 ? before[0] : { $or: before });
  }

  const where = [datasetFilter, Object.keys(rest).length > 0 ? rest : undefined, ...parts].filter((part) => part !== undefined);
  return {
    selection: { ...selection, runtimeFilter: undefined, timeDimensions: otherEntries.length > 0 ? otherEntries : undefined },
    where: (where.length > 1 ? { $and: where } : where[0]) as FilterCondition | undefined,
    read,
  };
}

/**
 * [#47078] Refuse a filter whose period for one of these balances is the wrong
 * way round, as `assertDateRangesInOrder` refuses such a `dateRange`. Without a
 * balance the filter matches nothing and its answer says so; a balance answers
 * a believable number at each end.
 *
 * Judged are the two bounds of ONE condition (`{ $gte, $lte }`, `$between`),
 * which somebody wrote together. Two conditions that do not meet are two
 * periods, a widget's and its dashboard's, and are answered.
 *
 * ⛔ Ask it of the filter as it arrived, its date macros still written: once they
 * are read, a period that is only empty today looks like two days typed wrong.
 */
export function assertBalancePeriodInOrder(cube: Cube, balances: readonly BalanceMeasureSpec[], runtimeFilter: unknown): void {
  const columns = new Set(balances.map((balance) => cubeMemberColumn(cube, balance.dimension)));
  const judged = new Set<string>();
  const walk = (node: Record<string, unknown>): void => {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' && Array.isArray(value)) {
        for (const member of value) if (isPlainObject(member)) walk(member);
      } else if (!key.startsWith('$') && isPlainObject(value) && columns.has(cubeMemberColumn(cube, key))) {
        const bounds: Record<'lower' | 'upper', unknown[]> = { lower: [], upper: [] };
        for (const [op, operand] of Object.entries(value)) {
          if (op in BOUND_SIDE) bounds[BOUND_SIDE[op as BalanceBound['op']]].push(operand);
          else if (op === '$between' && Array.isArray(operand) && operand.length === 2) {
            bounds.lower.push(operand[0]);
            bounds.upper.push(operand[1]);
          }
        }
        for (const lower of bounds.lower) for (const upper of bounds.upper) assertWindowInOrder(asWritten(lower), asWritten(upper), judged);
      }
    }
  };
  const lowered = lowerAnalyticsWhere({ where: runtimeFilter });
  if (lowered) walk(lowered);
}

/** A bound given in-process as a `Date`, as the text a request spells it in. */
const asWritten = (bound: unknown) => (bound instanceof Date && !Number.isNaN(bound.getTime()) ? bound.toISOString() : bound);

/** The `AnalyticsQuery` key that says the bounds of its balance measures are in its `where`. */
const ANALYTICS_BALANCE_APPLIED: unique symbol = Symbol.for('objectstack.analytics.balanceApplied');

/** `query`, noting that its `where` holds the bounds its balance measures are read under. */
export function withBalanceApplied(query: AnalyticsQuery): AnalyticsQuery {
  return { ...query, [ANALYTICS_BALANCE_APPLIED]: true } as AnalyticsQuery;
}

/** Refuse a balance measure of a query that did not come through the dataset executor; see the module note. */
export function assertBalanceApplied(
  query: AnalyticsQuery,
  balances: Readonly<Record<string, BalanceMeasureSpec>> | undefined,
): void {
  if (!balances || (query as unknown as Record<symbol, unknown>)[ANALYTICS_BALANCE_APPLIED] === true) return;
  const measure = (query.measures ?? []).find((m) => scopedMeasureKey(balances, m, query.cube) !== undefined);
  if (measure === undefined) return;
  throw invalidMemberError(
    `Measure "${measure}" of dataset "${query.cube}" is a balance: it reads everything up to one end of the period, not `
    + 'what falls within it, and only a dataset query computes it. This is a query of the cube, which would answer the '
    + 'number within the period under the same name, so it was NOT run. Ask the dataset instead '
    + '(POST /analytics/dataset/query).',
    { member: measure, param: 'measures', cube: query.cube! },
  );
}
