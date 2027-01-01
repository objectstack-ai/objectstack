// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46940] Whether a grid may be split by its columns when it asks for these
 * balance measures (`DatasetMeasureBalanceSchema`, `./dataset.zod.ts`).
 *
 * One judgement, two readers, so the warning an author reads and the refusal a
 * reader meets cannot drift apart:
 *
 * - the dataset executor (`@objectstack/service-analytics`) refuses the query
 *   with `DATASET_INVALID` / 400;
 * - the authoring rule `balance-measure-split-refused` (`@objectstack/lint`)
 *   warns where the report, widget or chart is saved.
 *
 * ## The rule
 *
 * A balance is taken on one date. That date may be one column of the grid, in
 * buckets: then the balance is answered for each bucket (#46472). Refused are
 *
 * - `date-twice`: two columns over that date, a month beside a year;
 * - `no-bucket-size`: the bare date, one line per day that has a record, which
 *   says nothing of the days between;
 * - `two-dates`: two balances on two dates, with both dates among the columns.
 *   Each would owe the other's buckets a line for every one of its own.
 *
 * Two dimensions are one date when they read one column, whatever their names
 * and types. The caller says which column a dimension reads and which bucket
 * size it is grouped at: a compiled cube for the executor, the authored
 * dataset for the rule.
 */

/** One balance of the selection, a `derived` measure's operands included. */
export interface BalanceSplitMeasure {
  /** The measure's name. */
  measure: string;
  /** The date dimension the balance is taken on. */
  dimension: string;
}

/** What {@link judgeBalanceSplit} reads. */
export interface BalanceSplitQuestion<G extends string = string> {
  /** The balances the grid asks for, in the order they are judged. */
  balances: Iterable<BalanceSplitMeasure>;
  /** Every dimension the grid is grouped by. */
  columns: readonly string[];
  /** The column a dimension reads. */
  columnOf: (dimension: string) => string;
  /** The bucket size a dimension is grouped at, `undefined` for its bare value. */
  granularityOf: (dimension: string) => G | undefined;
}

/** The grid column that holds the buckets of a balance's date, and their size. */
export interface BalanceSplitAxis<G extends string = string> {
  dimension: string;
  granularity: G;
}

/** {@link judgeBalanceSplit}'s answer: the axis of each balance that has one, or the first fault. */
export type BalanceSplitVerdict<G extends string = string> =
  | { ok: true; axes: Map<string, BalanceSplitAxis<G>> }
  | { ok: false; reason: 'date-twice'; measure: string; columns: string[] }
  | { ok: false; reason: 'no-bucket-size'; measure: string; column: string }
  | { ok: false; reason: 'two-dates'; measures: [string, string]; columns: [string, string] };

/** Judge one grid; see the module note for the rule. */
export function judgeBalanceSplit<G extends string = string>(
  { balances, columns, columnOf, granularityOf }: BalanceSplitQuestion<G>,
): BalanceSplitVerdict<G> {
  const axes = new Map<string, BalanceSplitAxis<G>>();
  for (const { measure, dimension } of balances) {
    const date = columnOf(dimension);
    const own = columns.filter((column) => columnOf(column) === date);
    if (own.length === 0) continue;
    if (own.length > 1) return { ok: false, reason: 'date-twice', measure, columns: own };
    const granularity = granularityOf(own[0]);
    if (granularity === undefined) return { ok: false, reason: 'no-bucket-size', measure, column: own[0] };
    axes.set(measure, { dimension: own[0], granularity });
  }
  const [first, ...rest] = axes;
  const other = first && rest.find(([, axis]) => axis.dimension !== first[1].dimension);
  if (other) {
    return { ok: false, reason: 'two-dates', measures: [first[0], other[0]], columns: [first[1].dimension, other[1].dimension] };
  }
  return { ok: true, axes };
}
