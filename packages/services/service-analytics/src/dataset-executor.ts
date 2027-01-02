// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  IAnalyticsService,
  AnalyticsQuery,
  AnalyticsResult,
  DatasetSelection,
  DatasetCompareTo,
} from '@objectstack/spec/contracts';
import { decimalTotal } from '@objectstack/core';
import { datasetCompareKindRefusalMessage } from '@objectstack/spec/api';
import { emptyGroupValueFor, type FilterCondition } from '@objectstack/spec/data';
import { previousWindow } from '@objectstack/spec/shared';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  bucketDateKey,
  bucketKeyToCalendarRange,
  dateRangeWindowBounds,
  filterTokenContextFrom,
  inclusiveCalendarDayWindow,
  resolveAnalyticsDateRangeString,
  resolveFilterTokens,
  temporalStorageForm,
  wallClockToUtcMs,
  zonedDateStartToUtcMs,
  type BucketGranularity,
  type LoweredDateRangeWindow,
} from '@objectstack/core';
import type { CompiledDataset, DerivedMeasureSpec } from './dataset-compiler.js';
import { explicitDateRangeWindow } from './date-range-array-arm.js';
import { comparedWindow } from './compare-window.js';
import { datasetInvalidError } from './dataset-refusal.js';
import { durationMeasureIn } from './duration-measure-sql.js';
import type { OrderLabelResolver } from './dimension-labels.js';
import { assertHideZeroRowsBySelected, withoutZeroRows, type ZeroDecimals } from './zero-rows.js';
import { axisBoundsStatedByFilter, cubeMemberColumn, narrowDayWindow, type AxisBounds } from './filter-axis-bounds.js';
import { emptyNotAdded, notAddedMeasures, type NotAddedReason, type NotAddedReasonOf } from './totals-not-added.js';
import { blankUncomparedBuckets, type ComparedAxis } from './compare-counterpart.js';
import { measureFilterKey, withMeasureFilterInWhere } from './measure-filter-in-where.js';
import { balanceAxesOf, balanceQueryOf, withBalanceApplied, type BalanceRead, type BalanceReadRequest } from './balance-measure.js';
import {
  balancePeriodDays, blankUndatedBalances, fillBalances, type BalanceAxis, type BalanceBuckets, type BucketCalendar,
} from './balance-buckets.js';
import { storedOrder, withReverseSignApplied, withSignsReversed } from './reverse-sign-measure.js';
import { projectedDimensions } from './order-key-door.js';
import { KeptLines } from './total-from-lines.js';
import { noteWholeRead, withGroupCountRequest, type GroupCountRequest, type WholeGridProof } from './dataset-group-count.js';

// Re-export the shared protocol shapes so existing importers keep working.
export type { DatasetSelection } from '@objectstack/spec/contracts';
/** @deprecated use DatasetCompareTo from @objectstack/spec/contracts */
export type CompareTo = DatasetCompareTo;

/**
 * Dataset executor (ADR-0021 WS2).
 *
 * Turns a compiled dataset + a presentation's selection (dimensions, measures,
 * runtime filter, compareTo) into one or more `AnalyticsQuery`s against the Cube
 * runtime, then post-processes the results:
 *   - resolves the base measures a selection needs (including derived deps),
 *   - applies measure-scoped filters via supplementary grouped queries — in
 *     EVERY window it runs, the `compareTo` one included (#4820) — and keeps the
 *     assembled grid's `fields` describing its DIMENSION columns even when there
 *     was no primary query to carry them (#5537),
 *   - invents the time buckets a grouped query emitted no row for, inside the
 *     selection's window (#26893), so a trend keeps its empty months,
 *   - turns the movements of a balance grouped by its own date into a balance per
 *     bucket (#46472, `balance-buckets.ts`), before the grid is ordered or cut,
 *   - fills the empty-group value into columns no query reported, by aggregate
 *     kind (#4708) — a count/sum over an excluded group is 0, avg/min/max null,
 *   - evaluates derived measures (ratio/sum/difference/product) row-by-row (Q1),
 *   - shifts the queries for `compareTo` (previousPeriod / previousYear) and
 *     attaches `<measure>__compare` columns, re-running the same measure pass
 *     so a filtered measure means the same thing in both columns, and — when
 *     the shifted dimension is the grid's own time axis — restating the
 *     comparison rows' bucket keys in CURRENT-period terms so the two grids
 *     merge into one row per bucket instead of stacking two windows on one
 *     axis (#6007), and answering a bucket the other window has none of with a
 *     null comparison (#45989),
 *   - computes server-side totals (`selection.totals.groupings`, #1753) by
 *     re-running the selection per dimension subset, so matrix subtotals and
 *     the grand total use each measure's true aggregate,
 *   - orders and windows the final grid (`order` / `limit` / `offset`, #3588).
 *
 * **Where ordering happens, and why here.** `order`/`limit`/`offset` are applied
 * to the ASSEMBLED grid — after measure-scoped sub-queries are merged in, after
 * `compareTo` columns are attached, and after derived measures are computed —
 * never by forwarding them blindly to every sub-query. Two reasons:
 *
 *  1. **Correctness.** A supplementary measure-scoped query selects only the
 *     measures with its filter; forwarding `ORDER BY <other_measure>` to it
 *     emits SQL referencing a column that query never selects, and forwarding
 *     `LIMIT` truncates it before the merge, so rows silently vanish from the
 *     grid. A derived measure has no SQL column at all, yet is a perfectly
 *     reasonable sort key.
 *  2. **One comparator.** Sorting the assembled grid here orders it the same way
 *     whichever strategy served each sub-query. (Each strategy also honours a
 *     query's own `order`/`limit`/`offset` — `NativeSQLStrategy` in SQL, the
 *     ObjectQL face over the aggregated rows with this module's
 *     {@link applyOrdering} and {@link applyWindow}, #21316.)
 *
 * The single-query case still pushes `order`/`limit`/`offset` DOWN into the
 * query (see `canPushDownWindow`) so the strategy does the work and the echoed
 * `sql` shows it; the post-pass then re-sorts already-sorted rows and does NOT
 * window them again — the strategy already did, and re-slicing a page applies
 * its `offset` a second time.
 *
 * **What the sort key IS for a label-bearing dimension (#3680).** An order key
 * naming a `select` or `lookup`/`master_detail` dimension sorts by the DISPLAY
 * label the response will carry (option label / related record name), not the
 * stored value — a "sort by Account" ordered by opaque FK ids presents as
 * arbitrary once the labels render. The mapping comes through an injected
 * {@link OrderLabelResolver} (built by `queryDataset` over the same
 * label-resolution capabilities the display pass uses); rows keep their raw
 * values — only the COMPARISON substitutes the label — so drill metadata still
 * snapshots stored values downstream. Such keys are never pushed into SQL (the
 * label is not a column there), and the label fetch happens BEFORE `applyWindow`
 * so a "top 10 by account name" truncates the right ten.
 *
 * RLS/tenant scoping is NOT handled here — it is enforced inside the strategy
 * via the StrategyContext read-scope hook (D-C). This layer is pure query
 * shaping + arithmetic; the order-label hook is an injected interface, not an
 * engine dependency.
 */

/**
 * Expand `{filter-placeholder}` values across everything a dataset query
 * compares on (framework#3582): the dataset's intrinsic `filter`, the
 * presentation's `runtimeFilter` (a dashboard widget's own scope), every
 * measure-scoped filter, and the `dateRange` bounds of the selection's time
 * dimensions.
 *
 * The dashboard path needs its own call rather than inheriting the ObjectQL
 * engine's: `NativeSQLStrategy` compiles a raw `SELECT … WHERE` and binds
 * comparands directly, so a widget filtered on `{current_year_start}` never
 * passes through `engine.find()` at all — which is exactly why the token
 * reached SQLite as the literal text and every such widget rendered zero.
 *
 * Inputs are treated as immutable: a `CompiledDataset` lives in the service's
 * registry across requests, so resolving in place would bake one request's
 * user id (and one day's dates) into every later render. New objects are
 * allocated only when the tree actually held a placeholder.
 *
 * [#30526] Exported for `AnalyticsService.queryDataset`, which resolves once
 * ahead of the executor so the answer's `drillScopes` and its numbers read one
 * instant; the executor's own call is then the identity (nothing is left to
 * resolve, so the same trees come back).
 */
export function resolveSelectionTokens(
  compiled: CompiledDataset,
  selection: DatasetSelection,
  context?: ExecutionContext,
): { compiled: CompiledDataset; selection: DatasetSelection } {
  // One instant for the whole call: the intrinsic filter, the runtime filter
  // and each measure filter are resolved in separate passes, and a query whose
  // pieces disagreed about "now" could straddle a period boundary — the primary
  // grid scoped to this month while a measure-scoped sub-query saw the next.
  const tokenCtx = filterTokenContextFrom(context, new Date());
  const resolve = <T>(v: T): T => resolveFilterTokens(v, tokenCtx);

  const filter = resolve(compiled.filter);
  const measureFilters = resolve(compiled.measureFilters);
  const runtimeFilter = resolve(selection.runtimeFilter);
  const timeDimensions = selection.timeDimensions?.map((td) =>
    td.dateRange == null ? td : { ...td, dateRange: resolve(td.dateRange) },
  );

  const compiledChanged =
    filter !== compiled.filter || measureFilters !== compiled.measureFilters;
  const selectionChanged =
    runtimeFilter !== selection.runtimeFilter ||
    (timeDimensions !== undefined &&
      timeDimensions.some((td, i) => td !== selection.timeDimensions![i]));

  return {
    compiled: compiledChanged ? { ...compiled, filter, measureFilters } : compiled,
    selection: selectionChanged ? { ...selection, runtimeFilter, timeDimensions } : selection,
  };
}

/** AND two optional FilterConditions into one (MongoDB-style). */
export function combineFilters(
  a?: FilterCondition,
  b?: FilterCondition,
): FilterCondition | undefined {
  if (a && b) return { $and: [a, b] } as FilterCondition;
  return a ?? b;
}

/**
 * Partition base measures into those the dataset scopes with their own
 * measure-level `filter` and those it does not — the single place that answers
 * "does this measure carry its own filter?".
 *
 * Paired with {@link DatasetExecutor.runMeasurePass}, this is what keeps ONE
 * definition of "how a measure filter is applied" for every grouped pass the
 * executor runs: the current period, each `totals` subset, and the `compareTo`
 * window. `compareTo` used to issue a single shifted query over all base
 * measures with only the base filter, consulting `measureFilters` nowhere on
 * that path — so a measure declared `filter: { stage: 'closed_won' }` was
 * scoped in its own column and unscoped in `<measure>__compare`: two different
 * measures rendered side by side under one label, and biased the worst way
 * (the comparison window is inflated by exactly the rows the measure exists to
 * exclude, so "won deals vs. last month" reads as a collapse). #4820.
 *
 * The remedy is deliberately NOT a second copy of the filter logic on the
 * compare path — two implementations of one rule diverge again at the next
 * change. Both paths call the same split and the same pass.
 */
export function splitMeasuresByFilter(
  measures: Iterable<string>,
  measureFilters: Record<string, FilterCondition | undefined>,
): { unfiltered: string[]; filtered: string[] } {
  const unfiltered: string[] = [];
  const filtered: string[] = [];
  for (const m of measures) (measureFilters[m] ? filtered : unfiltered).push(m);
  return { unfiltered, filtered };
}

/**
 * [#28127] Expand a selection's measures into the base measures the queries
 * must aggregate and the derived measures the executor computes afterwards.
 *
 * A derived measure's `of` may name ANOTHER derived measure (`DatasetSchema`
 * accepts it, and the currency guard judges it at the next level), so the walk
 * follows `of` until it reaches aggregated measures. Before, only the selected
 * measure's own `of` was read: a derived operand was handed to the cube as a
 * base measure, which the live strategies refused (`INVALID_FIELD`, "aggregates
 * field 'total_twice', which object … does not have") and the draft preview
 * answered as a row count — a plausible wrong number.
 *
 * `derived` comes back dependencies first, so {@link evaluateDerivedMeasures}
 * finds every operand already computed on the row. A derived measure that
 * reaches itself through `of` has no value at any depth and is refused
 * `DATASET_INVALID` / 400 with the cycle's path (`DatasetSchema` refuses only
 * the one-step self-reference).
 */
export function expandSelectedMeasures(
  measures: readonly string[],
  derived: readonly DerivedMeasureSpec[],
): { base: Set<string>; derived: DerivedMeasureSpec[] } {
  const derivedByName = new Map(derived.map((d) => [d.name, d]));
  const base = new Set<string>();
  const ordered: DerivedMeasureSpec[] = [];
  const done = new Set<string>();
  const path: string[] = [];
  const visit = (d: DerivedMeasureSpec): void => {
    if (done.has(d.name)) return;
    const at = path.indexOf(d.name);
    if (at >= 0) {
      const cycle = [...path.slice(at), d.name].join(' → ');
      throw datasetInvalidError(
        `[dataset-executor] derived measure "${d.name}" depends on itself: ${cycle}. `
        + 'A derived measure must reach aggregated measures through `of`; remove one of these names from the `of` that closes the cycle.',
      );
    }
    path.push(d.name);
    for (const dep of d.of) {
      const inner = derivedByName.get(dep);
      if (inner) visit(inner);
      else base.add(dep);
    }
    path.pop();
    done.add(d.name);
    ordered.push(d);
  };
  for (const m of measures) {
    if (!derivedByName.has(m)) base.add(m);
  }
  for (const m of measures) {
    const d = derivedByName.get(m);
    if (d) visit(d);
  }
  return { base, derived: ordered };
}

/**
 * Evaluate derived measures on each aggregated row, mutating a shallow copy.
 * Division by zero (and missing operands) yields `null` rather than Infinity/NaN.
 */
export function evaluateDerivedMeasures(
  rows: Record<string, unknown>[],
  derived: DerivedMeasureSpec[],
): Record<string, unknown>[] {
  if (derived.length === 0) return rows;
  return rows.map((row) => {
    const out = { ...row };
    for (const d of derived) {
      out[d.name] = computeDerived(d, out);
    }
    return out;
  });
}

/**
 * Fill the EMPTY-GROUP value into every measure column the assembled grid
 * LISTS but no query REPORTED — by aggregate kind (#4708, objectui#3136).
 *
 * The grid is assembled from several results: the primary query, one
 * supplementary query per measure-scoped filter, and (for `compareTo`) a
 * shifted pass. {@link mergeByDimensions} writes a measure's column only onto
 * rows its source result returned, and a `GROUP BY` over a filtered row set
 * emits NO group at all for a dimension value the filter excludes entirely.
 * The column therefore comes back **absent**, not `0` — and absent renders as
 * "no data for this row", which for a count is the opposite of what the row
 * means. A derived ratio over it goes null as well ({@link computeDerived}
 * treats a missing operand as unknowable), so the blank spreads.
 *
 * The bias runs the worst possible way: the rows that blank are the ones whose
 * numerator the filter excluded — the WORST-performing rows. A `lead_source`
 * that won nothing renders as "no data" while one that won everything renders
 * fine.
 *
 * **Filled strictly by aggregate kind**, never wholesale. `count` /
 * `count_distinct` over an excluded group is unambiguously `0` ("how many rows
 * matched" has an exact answer when the answer is none), and `sum` over the
 * empty set is its identity `0`. `avg` / `min` / `max` are genuinely null —
 * there is nothing to average — and flattening those to `0` would trade this
 * lie for the opposite one, reporting a measurement nobody made. The
 * kind→identity mapping is `emptyGroupValueFor` in `@objectstack/spec/data`,
 * shared with the authoring-side coherence checks so the two cannot drift.
 *
 * **Only rows that already exist are touched** — no group is invented here. A
 * dimension value no query reported at all has genuinely no data and stays out
 * of the grid; this fills the cell, never the row. The one place a row IS
 * invented is {@link fillEmptyTimeBuckets} (#26893), which runs just before this
 * pass and leaves its rows' measure cells empty for this pass to fill — so an
 * invented time bucket reads exactly what an empty group reads, from this one
 * table.
 *
 * Deliberately NOT a `?? 0` in the widget or a `coalesce` in the measure: a
 * consumer-side patch must be repeated by every author of every ratio widget
 * forever, and forgetting it is silent. Only the executor knows which aggregate
 * produced the gap, so only the executor can tell `0` from unknown.
 *
 * Mutates `rows` in place (they are already this pipeline's own copies) and
 * returns them for chaining.
 *
 * @param columnAggregates - Grid column → the aggregate that produced it.
 *   Includes `<measure>__compare` columns, which merge through the same seam.
 */
export function fillEmptyGroups(
  rows: Record<string, unknown>[],
  columnAggregates: Record<string, string | undefined>,
): Record<string, unknown>[] {
  for (const [column, aggregate] of Object.entries(columnAggregates)) {
    const empty = emptyGroupValueFor(aggregate);
    if (empty === undefined) continue;
    for (const row of rows) if (row[column] == null) row[column] = empty;
  }
  return rows;
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * [#48120] The product of decimal numbers as the double nearest to the exact
 * one: `0.1 * 0.2` is `0.02`. Each factor is the decimal it prints as, so the
 * digits are multiplied as whole numbers and the places are added.
 */
function decimalProduct(nums: readonly number[]): number {
  let digits = 1n;
  let exponent = 0;
  for (const n of nums) {
    const [mantissa, e = '0'] = String(n).split('e');
    const [whole, fraction = ''] = mantissa.split('.');
    digits *= BigInt(whole + fraction);
    exponent += Number(e) - fraction.length;
  }
  return Number(`${digits}e${exponent}`);
}

/**
 * [#48120] `difference`, `sum` and `product` of exact amounts are exact too, by
 * the rule the amounts themselves were added with (`decimalTotal`). A `ratio` is
 * the plain quotient.
 */
function computeDerived(d: DerivedMeasureSpec, row: Record<string, unknown>): number | null {
  const vals = d.of.map((name) => num(row[name]));
  if (vals.some((v) => v === null)) return null;
  const nums = vals as number[];
  switch (d.op) {
    case 'ratio': {
      if (nums.length < 2 || nums[1] === 0) return null;
      return nums[0] / nums[1];
    }
    case 'difference':
      // `+ 0`: what is left of nothing is 0, never -0.
      return decimalTotal(nums.map((v, i) => (i === 0 ? v : -v))).sum() + 0;
    case 'sum':
      return decimalTotal(nums).sum() + 0;
    case 'product':
      return decimalProduct(nums);
    default:
      return null;
  }
}

// ── date bucketing (#3588) ───────────────────────────────────────────────────

/** The date-bucket vocabulary shared by the dataset, the selection, and the
 *  bucketing utilities in `@objectstack/core`. */
export type DateGranularityValue = NonNullable<DatasetSelection['dateGranularity']>;

/**
 * The EFFECTIVE bucket size for one date dimension of a selection — the single
 * source of truth for granularity precedence.
 *
 * Precedence, per dimension:
 *   1. a `granularity` already stated on that dimension's `timeDimensions`
 *      entry — never overridden;
 *   2. `selection.dateGranularity` — the presentation's choice, so a widget can
 *      bucket by month without the dataset committing every consumer to it;
 *   3. `datasetDefault` — the dataset dimension's own `dateGranularity`.
 *
 * The unit of precedence is the GRANULARITY, not the entry: a `timeDimensions`
 * entry carrying only a `dateRange` (what `compareTo` needs) states a WINDOW,
 * not a bucket size, and so cannot VETO a bucket size stated elsewhere for a
 * dimension that is being grouped.
 *
 * This answers "how big is the bucket", never "is this dimension bucketed at
 * all" — a separate question, decided per query by `buildQuery`'s
 * `bucketsUnstatedEntry` (#5688), because a window-only entry for a dimension
 * nobody grouped must stay a filter. Every caller here is already past that
 * question: `buildQuery` asks it first, and the post-processing sites in
 * `analytics-service` iterate `selection.dimensions`, which are grouped by
 * definition.
 *
 * **Why this is exported.** The bucket size chosen here decides three things
 * that MUST agree: the `GROUP BY` the query compiles to, the humanized label
 * each bucket key is rendered as, and the half-open `[gte, lt)` range a bucket
 * drills into. When the query layer resolved granularity and the post-processing
 * in `analytics-service` read the dataset default instead, they silently
 * disagreed for every selection that overrode it — a `year` query came back
 * labelled `1970-01` (a year bucket re-formatted as a month), a `day` query
 * collapsed to duplicate month labels, and `quarter`/`year` lost their drill
 * ranges entirely. One function, called from all three sites, is what stops
 * that drift recurring.
 */
export function resolveDimensionGranularity(
  selection: Pick<DatasetSelection, 'timeDimensions' | 'dateGranularity'>,
  dimension: string,
  datasetDefault?: string,
): DateGranularityValue | undefined {
  // `timeDimensions[].granularity` and the compiled cube's `granularities` are
  // both typed as bare strings by their own layers (Cube.js heritage), but the
  // only values that reach here come from the dataset/selection granularity
  // vocabulary — the same five the bucketing utilities accept.
  const stated = (selection.timeDimensions ?? []).find((t) => t.dimension === dimension)?.granularity;
  if (stated) return stated as DateGranularityValue;
  return selection.dateGranularity ?? (datasetDefault as DateGranularityValue | undefined);
}

/**
 * The bucket size a cube dimension DECLARES as its default — the one reading of
 * `analytics_cube.dimensions.granularities` there is, whoever produced the cube.
 *
 * A `time` dimension whose `granularities` lists exactly ONE interval defaults
 * to it; any other shape states no default. That is the reading the dataset
 * compiler's output was built for: it lowers an explicit
 * `dataset.dimensions[].dateGranularity` to a single-entry list and writes the
 * five-entry "all intervals" list when the dataset stated none, and
 * `CubeRegistry.inferFromObject` / the ad-hoc inference mint the same five. A
 * multi-entry list therefore offers several and chooses none.
 *
 * The default is the LOWEST rung of the precedence
 * {@link resolveDimensionGranularity} states: a granularity the request states
 * is never overridden, and nothing here refuses one the list does not name —
 * the compiled-dataset path has never compared a requested granularity against
 * the list, so this reading does not either.
 *
 * Two callers, one rule: {@link DatasetExecutor}'s `granularityOf` for a
 * compiled dataset, and `AnalyticsService`'s query doors for every other cube —
 * an authored one (`AnalyticsServiceConfig.cubes`) included, which is the
 * producer this key is authored on and which never becomes a
 * `CompiledDataset`.
 */
export function declaredDefaultGranularity(
  dimension: { type?: string; granularities?: readonly unknown[] } | undefined,
): DateGranularityValue | undefined {
  if (dimension?.type !== 'time') return undefined;
  // Typed as bare strings by the cube layer (Cube.js heritage); the values are
  // `TimeUpdateInterval`, which is `DateGranularity`'s own member list.
  return dimension.granularities?.length === 1
    ? (String(dimension.granularities[0]) as DateGranularityValue)
    : undefined;
}

// ── ordering + windowing (#3588) ─────────────────────────────────────────────

/**
 * Compare two grouped-cell values for ORDER BY, ascending.
 *
 * Nulls sort LAST regardless of direction (the SQL `NULLS LAST` convention, and
 * the one users expect: an empty bucket shouldn't win a "top 10 by revenue").
 * The caller negates the result for `desc`, so the null branch deliberately
 * returns its verdict BEFORE that negation can flip it — see `compareRows`.
 *
 * Numbers, booleans and numeric strings (which is how some drivers return SUM
 * results) compare numerically so 9 sorts below 10; everything else, a boolean
 * beside the `(restricted)` bucket included, compares as a string.
 * Dates arrive here already bucketed to sort-stable keys ("2026-04", "2026-Q2"),
 * so lexicographic ordering is chronological for them too.
 */
function compareValues(a: unknown, b: unknown): number {
  const aNull = a == null || a === '';
  const bNull = b == null || b === '';
  if (aNull || bNull) return aNull && bNull ? 0 : aNull ? 1 : -1;
  if (a instanceof Date || b instanceof Date) {
    return Number(a instanceof Date ? a.getTime() : a) - Number(b instanceof Date ? b.getTime() : b);
  }
  const an = typeof a === 'number' ? a : Number(a);
  const bn = typeof b === 'number' ? b : Number(b);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return String(a).localeCompare(String(b));
}

/**
 * Order rows by each key in `order`, in the object's own key order (first key is
 * the primary sort). Returns a NEW array; the input is not mutated. Null/empty
 * cells stay last in both directions (see {@link compareValues}).
 *
 * `sortKeys` substitutes the COMPARED value per key (#3680): when it holds a map
 * for an order key, each cell compares by its mapped value — the display label a
 * label-bearing dimension will render as — falling back to the raw cell where
 * unmapped (an orphaned id renders raw too, so sort and display stay
 * consistent). Two cells that render alike, two records of one name or two the
 * caller may not read, order by their stored value once every key of `order`
 * ties, so a page of them is reproducible. The rows themselves are never rewritten here.
 */
export function applyOrdering(
  rows: Record<string, unknown>[],
  order: Record<string, 'asc' | 'desc'> | undefined,
  sortKeys?: Record<string, Map<unknown, unknown>>,
): Record<string, unknown>[] {
  const keys = Object.entries(order ?? {});
  if (keys.length === 0 || rows.length < 2) return rows;
  // Array.prototype.sort is stable (ES2019+), so equal rows keep the order the
  // grouping produced — an important property for reproducible LIMITs.
  return [...rows].sort((ra, rb) => {
    for (const [key, dir] of keys) {
      const map = sortKeys?.[key];
      const av = map?.get(ra[key]) ?? ra[key];
      const bv = map?.get(rb[key]) ?? rb[key];
      const aNull = av == null || av === '';
      const bNull = bv == null || bv === '';
      // Nulls last in BOTH directions — decided before `desc` negation.
      if (aNull || bNull) {
        if (aNull && bNull) continue;
        return aNull ? 1 : -1;
      }
      const c = compareValues(av, bv);
      if (c !== 0) return dir === 'desc' ? -c : c;
    }
    for (const [key, dir] of keys) {
      if (!sortKeys?.[key] || ra[key] == null || rb[key] == null) continue;
      const c = compareValues(ra[key], rb[key]);
      if (c !== 0) return dir === 'desc' ? -c : c;
    }
    return 0;
  });
}

/** Apply `offset`/`limit` to an already-ordered grid. */
export function applyWindow(
  rows: Record<string, unknown>[],
  limit?: number,
  offset?: number,
): Record<string, unknown>[] {
  const start = offset != null && offset > 0 ? offset : 0;
  if (start === 0 && limit == null) return rows;
  return rows.slice(start, limit != null ? start + limit : undefined);
}

/**
 * Validate `order` keys and resolve the EFFECTIVE ordering for a selection.
 *
 * A key must name something the caller actually selected — a dimension, a
 * measure, or a `<measure>__compare` column. An unknown key throws rather than
 * being dropped: silently ignoring `sortBy` is precisely the failure mode this
 * change exists to remove (#3588), and a mistyped sort key that quietly returns
 * arbitrarily-ordered rows is worse than a loud 400.
 *
 * When `limit`/`offset` is requested WITHOUT an order, the selected dimensions
 * ascending become the implicit ordering, so the truncated window is
 * reproducible instead of "whatever the group-by happened to emit".
 *
 * Failing both, a selected TIME dimension defaults to ASCENDING (#3916). A time
 * axis has one order a reader expects — chronological — and until this default
 * existed nothing supplied it anywhere in the stack: the aggregate path has no
 * ordering grammar, so buckets came back in Map-insertion order, and the pivot
 * builds its column headers in row-arrival order. A month-bucketed matrix
 * therefore rendered `2026-07-01, 2026-07-05, …, 2026-07-02`. Bucket keys are
 * minted sort-stable for exactly this (`2026-07`, `2026-Q3`, `2026-W31`), so
 * ascending IS chronological. An explicit `order` still wins outright — this is
 * a default, not a policy — and non-time dimensions keep whatever order the
 * grouping produced unless the caller asks.
 *
 * @param timeDimensions - The selected dimensions the cube types as `time`, in
 *   selection order. The executor resolves these (it owns the cube); passing
 *   them in keeps this function pure and directly testable.
 */
export function resolveOrdering(
  selection: DatasetSelection,
  dimensions: string[],
  timeDimensions: string[] = [],
): Record<string, 'asc' | 'desc'> | undefined {
  const order = selection.order;
  if (order && Object.keys(order).length > 0) {
    const selectable = new Set<string>([
      ...dimensions,
      ...selection.measures,
      ...selection.measures.map((m) => `${m}__compare`),
    ]);
    const unknown = Object.keys(order).filter((k) => !selectable.has(k));
    if (unknown.length) {
      // [#5367] `DATASET_INVALID` / 400 — `selection.order` is request input and
      // the message already lists what was selectable, so the caller can fix it.
      throw datasetInvalidError(
        `[dataset-executor] order key(s) ${unknown.map((k) => `"${k}"`).join(', ')} — ` +
        `not a selected dimension or measure. Selectable here: ` +
        `${[...selectable].join(', ') || '(none)'}.`,
      );
    }
    return order;
  }
  // Implicit, deterministic ordering so a bare `limit` is reproducible.
  if ((selection.limit != null || selection.offset != null) && dimensions.length > 0) {
    return Object.fromEntries(dimensions.map((d) => [d, 'asc' as const]));
  }
  // #3916 — chronological by default on the time axis.
  const timeKeys = timeDimensions.filter((d) => dimensions.includes(d));
  if (timeKeys.length > 0) {
    return Object.fromEntries(timeKeys.map((d) => [d, 'asc' as const]));
  }
  return undefined;
}

// ── compareTo date math (deterministic — no Date.now) ────────────────────────

/**
 * [#18245] The epoch ms one `compareTo` bound denotes.
 *
 * ⭐ **A bare `YYYY-MM-DD` is a CALENDAR DAY, not an instant**, and every piece
 * of arithmetic below it feeds — {@link shiftYear}, {@link shiftRange}'s
 * previous period, {@link bucketOrdinalOfDay} — is calendar arithmetic
 * that no timezone changes: "one year before 2026-09-01" is `2025-09-01` in
 * Shanghai exactly as in New York. So a bare day is carried on the **UTC
 * proxy** `zonedDateStartToUtcMs` yields for an unset zone, which is the
 * pattern `analytics-date-range.ts`'s own header prescribes ("anchors on the
 * reference timezone's calendar day and does its arithmetic on a UTC proxy").
 * ⛔ Threading a zone in HERE instead would put DST in the middle of a year
 * shift: `2026-03-09` is `04:00Z` in `America/New_York` (EDT) and the same
 * clock reading a year earlier is `2025-03-08T23:00` EST — a different day.
 *
 * The other spelling is a real INSTANT (the ISO bound an author may write in
 * the explicit-array arm, which judges arity and bound TYPE but never a bound's
 * VALUE — `date-range-array-arm.ts`). It is parsed as one, unchanged.
 *
 * [#5716] `DATASET_INVALID` / 400 — the string comes from the REQUEST
 * (`selection.timeDimensions[].dateRange`, usually a dashboard's date filter)
 * and no schema refines it into a date. A caller who sends an unparseable bound
 * gets told which bound it was; nothing about it is a server fault.
 */
function boundInstantMs(bound: string): number {
  const ms = bound.length === 10 ? zonedDateStartToUtcMs(bound) : Date.parse(bound);
  if (Number.isNaN(ms)) {
    throw datasetInvalidError(`[dataset-executor] invalid date in dateRange: "${bound}"`);
  }
  return ms;
}

const DAY_MS = 86_400_000;

/**
 * [#18245] The calendar day an instant falls on, in `timezone` — the ONE seam
 * in this module's `compareTo` math that a reference zone reaches.
 *
 * It is `@objectstack/core`'s `bucketDateKey` at its `'day'` granularity: the
 * same shared, `Intl`-backed extraction the runtime's own grouping labels rows
 * with, and the exact inverse of the `zonedDateStartToUtcMs` that
 * `analytics-date-range.ts` renders every preset bound through. ⛔ There is
 * deliberately no second implementation of it here — that is the one this
 * package's shared vocabulary module exists to refuse, and what this function
 * replaced (a local `toISODate` slicing `toISOString()`) was exactly that
 * second implementation, silently pinned to UTC.
 *
 * Callers doing pure calendar-day arithmetic pass NO zone and get the UTC
 * proxy back, round-tripping {@link boundInstantMs} exactly.
 */
function calendarDayAt(ms: number, timezone?: string): string {
  return bucketKeyAt(ms, 'day', timezone);
}

/**
 * [#20760] The canonical bucket key of the instant at `ms`, at `granularity`:
 * `@objectstack/core`'s `bucketDateKey` — the labeller the in-memory grouping
 * faces delegate to, whose label is contracted to equal the drivers' — so this
 * module spells no key of its own.
 */
function bucketKeyAt(ms: number, granularity: BucketGranularity, timezone?: string): string {
  const key = bucketDateKey(ms, granularity, timezone);
  if (key == null) {
    // `bucketDateKey` answers `null` only for an absent or unparseable instant,
    // and every caller here holds a finite epoch ms this module just computed.
    // Loud rather than a fabricated key: same condition, same envelope as an
    // unparseable bound above (#5716).
    throw datasetInvalidError(`[dataset-executor] compareTo date math produced no ${granularity} bucket for ${ms}`);
  }
  return key;
}

/**
 * The same day `years` calendar years on. 29 February goes to 28 February in a
 * year that has none, so a window that ends February still does (#46032):
 * `setUTCFullYear` alone rolls it over to 1 March, one day too many.
 */
function shiftYear(date: string, years: number): string {
  const d = new Date(boundInstantMs(date));
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + years);
  if (d.getUTCMonth() !== month) d.setUTCDate(0); // the last day of the month before
  return calendarDayAt(d.getTime());
}

/**
 * [#17973] Lower one `dateRange` the way `compareTo` reads it — this executor's
 * face in the shared `dateRange` conformance kit
 * (`analyticsDateRangeConformanceFindings`), and the ONE call site
 * {@link DatasetExecutor.runCompare} uses for either arm.
 *
 * ## What was wrong
 *
 * The STRING arm was spelled `[td.dateRange, td.dateRange]` — the degenerate
 * `[range, range]` fallback commit 0da638cd9 removed from every OTHER analytics face.
 * `parseUTC` was handed the preset NAME, so a DECLARED, honoured member of the
 * closed vocabulary was refused. MEASURED on `b3b43b6ea`, `last_30_days` plus
 * `compareTo`:
 *
 * ```
 * DATASET_INVALID  400  [dataset-executor] invalid date in dateRange: "last_30_days"
 * ```
 *
 * ⇒ the diagnostic is not merely unhelpful, it is FALSE, and it sends the
 * author to check a date that is exactly what the schema and the docs tell them
 * to write. This face was not in commit 0da638cd9's kit, so nothing measured it.
 *
 * ## Why it reports INSTANTS while `runCompare` shifts DAYS
 *
 * What is reported here is the window the VOCABULARY resolved, which is what
 * the kit holds every face to. Projecting it onto calendar days is
 * a per-face calendar translation and stays downstream, in
 * {@link inclusiveCalendarDayWindow} — the same split `lowerPreviewDateRange`
 * makes when it leaves the #3777 bare-day widening in its own predicate.
 *
 * ⛔ The ARRAY arm is the CALLER's explicit window and is handed back bound for
 * bound, with the inclusive upper reading it has always had (#16179) — the
 * refusal for anything that is not a two-bound window is
 * `explicitDateRangeWindow`'s, unchanged (commit 86c505286).
 *
 * @throws the ADR-0112 `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED` envelope for a
 *   string outside `DATE_RANGE_PRESETS` — the same envelope the sibling faces
 *   raise, replacing the `DATASET_INVALID` this arm used to answer with.
 */
export function lowerDatasetCompareDateRange(
  dateRange: string | readonly unknown[],
  timezone?: string,
): LoweredDateRangeWindow {
  if (!Array.isArray(dateRange)) {
    const window = resolveAnalyticsDateRangeString(dateRange as string, { timezone });
    return { start: window.start, end: window.end, endExclusive: window.endExclusive };
  }
  const [start, end] = explicitDateRangeWindow(dateRange as readonly unknown[]);
  return { start, end, endExclusive: false };
}

// [#17973] [#27172] [#27272] The calendar days a lowered window covers
// (`inclusiveCalendarDayWindow`) and the bound pair a window filters one column
// by (`dateRangeWindowBounds`) live in `@objectstack/core`, beside the
// lowering: `driver-memory`'s cube face filters by the same rule and cannot
// import this package. Re-exported so this package's faces keep one import.
export { dateRangeWindowBounds };

/**
 * Resolve which time dimension a `compareTo` shifts (#5011).
 *
 * `DatasetCompareTo.dimension` is optional, and this is the rule that makes the
 * omission deterministic. It is an EXECUTOR resolution rule, not consumer-side
 * tolerance (PD #12): the choice is made once, here, at the producer of the
 * comparison — so a dashboard widget, a report, and a raw `queryDataset` caller
 * that all omit it get the same dimension or the same error, and no renderer is
 * ever tempted to guess one on their behalf.
 *
 * Candidates use the executor's own long-standing criterion, unchanged: a
 * `timeDimensions` entry that carries a `dateRange`. That is exactly the set
 * {@link shiftRange} can act on — a time dimension with no window has nothing to
 * shift — so the resolution can never select a dimension the shift then fails on.
 *
 * Ambiguity is loud, never silently first-wins: picking `created_at` when the
 * author meant `close_date` produces a comparison column that is wrong rather
 * than missing, which is the failure mode nobody audits. The message names every
 * candidate so the fix is a copy-paste.
 */
function resolveCompareDimension(selection: DatasetSelection): string {
  const cmp = selection.compareTo!;
  const shiftable = (selection.timeDimensions ?? []).filter(
    (t) => (t as { dateRange?: unknown }).dateRange != null,
  );
  const names = shiftable.map((t) => t.dimension);

  if (cmp.dimension != null) {
    if (!names.includes(cmp.dimension)) {
      // [#5716] `DATASET_INVALID` / 400 for all three refusals in this function.
      // Every one of them is a verdict about the SELECTION as a whole — which
      // `timeDimensions` carry a `dateRange`, and whether `compareTo` can pick
      // one — so it is `datasetInvalidError`, not the member-level
      // `invalidMemberError`: the fix is to add a window or drop `compareTo`,
      // not to correct a misspelled member. Same request, same document, same
      // family as the order-key and totals refusals already enveloped here
      // (#5367).
      throw datasetInvalidError(
        `[dataset-executor] compareTo requires a timeDimension "${cmp.dimension}" with a dateRange. `
        + (names.length > 0
          ? `This selection dates ${names.map((n) => `"${n}"`).join(', ')} — name one of those, or omit compareTo.dimension to let the executor choose when there is only one.`
          : 'This selection declares no timeDimension with a dateRange, so there is no window to shift; give the dimension a dateRange (a dashboard date-range filter is the usual source).'),
      );
    }
    return cmp.dimension;
  }

  if (names.length === 1) return names[0];

  if (names.length === 0) {
    throw datasetInvalidError(
      '[dataset-executor] compareTo needs a dated window to shift, but this selection declares no '
      + 'timeDimension with a dateRange. Give the time dimension a dateRange (a dashboard date-range '
      + 'filter is the usual source), or drop compareTo — a period-over-period comparison is only '
      + 'defined against a bounded window.',
    );
  }

  throw datasetInvalidError(
    `[dataset-executor] compareTo.dimension is ambiguous: ${names.length} time dimensions carry a `
    + `dateRange (${names.map((n) => `"${n}"`).join(', ')}). Name the one to shift — `
    + `compareTo: { kind: '${cmp.kind}', dimension: '${names[0]}' }.`,
  );
}

/**
 * Compute the comparison window for a [start,end] range.
 *
 * `previousPeriod` is `previousWindow` (`@objectstack/spec/shared`), the one
 * statement of the rule, which the Console's object path reads too: a
 * window of whole calendar months steps back by that many months, any other
 * window by its number of days (#45811, ruling record 8094090530).
 *
 * ## Why an unrecognised `kind` is REFUSED here, not fallen through
 *
 * `kind` is declared as the closed pair `'previousPeriod' | 'previousYear'`
 * (`DatasetCompareTo`, re-exported by `spec/contracts/analytics-service.ts`
 * from `DatasetCompareToSchema`). ⚠️ When this refusal was written the wire
 * enforced NOTHING — `DatasetSelection` had no Zod schema anywhere, and
 * `/analytics/dataset/query`'s door projected `compareTo` away before its
 * parse — so a body carrying `compareTo: { kind: 'previousQuarter' }` reached
 * this function with its declared type unenforced. #17551 closed that: the
 * route now parses the whole selection against `DatasetSelectionSchema`.
 *
 * ⛔ That does NOT make this refusal redundant, and the reason is the reason it
 * was written here: `shiftRange` is a PUBLISHED export of this package
 * (`src/index.ts:35`, advertised by `README.md:160`) and this module is
 * reachable in-process through `IAnalyticsService.queryDataset` by a caller
 * that never posted a body at all. The HTTP door is one of its callers, not its
 * only one — which is exactly why the SENTENCE is shared rather than copied
 * (see the `default` arm below).
 *
 * The shape this function used to have — one `if` for `previousYear`, then the
 * previousPeriod arm as a FALL-THROUGH — answered that body with a
 * previous-period window under an ordinary 200. The caller is told nothing, a
 * dashboard renders a window nobody asked for as fact, and no status, header or
 * field in the response distinguishes it from a real answer. That is the
 * silently-wrong answer the refusal families in this package exist to replace,
 * one layer down.
 *
 * So it is the FOURTH member of {@link resolveCompareDimension}'s family —
 * `DATASET_INVALID` / 400, a verdict about the SELECTION, the caller fixes the
 * request — and it is spelled as an exhaustive `switch` so that a third kind
 * added to the contract fails to COMPILE here (`const exhaustive: never`)
 * instead of arriving as a silent previous-period answer a second time.
 *
 * ⛔ This is deliberately the ONLY site in this module that judges `kind`.
 * {@link alignedCompareBucketKey} branches on the same two-valued `kind` and
 * carries no refusal of its own — its docblock states why that is sufficient
 * rather than an omission.
 */
export function shiftRange(range: [string, string], kind: CompareTo['kind']): [string, string] {
  const [start, end] = range;
  switch (kind) {
    case 'previousYear':
      return [shiftYear(start, -1), shiftYear(end, -1)];
    case 'previousPeriod': {
      // Both bounds are CALENDAR days by the time a preset reaches here (#18245),
      // so no zone enters the arithmetic. An explicit bound may still be an ISO
      // instant; the day it falls on is the bound, as {@link shiftYear} reads it.
      const previous = previousWindow(
        calendarDayAt(boundInstantMs(start)),
        calendarDayAt(boundInstantMs(end)),
      );
      if (!previous) {
        // An instant in a year a `YYYY-MM-DD` day cannot spell: no window to step back.
        throw datasetInvalidError(`[dataset-executor] no calendar day in dateRange: "${start}" to "${end}"`);
      }
      return [previous.start, previous.end];
    }
    default: {
      const exhaustive: never = kind;
      // ⛔ The sentence is NOT spelled here. It is the one builder the schema
      // door also raises (`datasetCompareKindRefusalMessage`, @objectstack/spec/api),
      // called with `'runtime'` because this site is reached by a caller that
      // never posted a body — one condition, one wording, and the clause that
      // says WHERE it was refused is the only part that differs (#5240; the
      // date-range family's `analyticsDateRangeRefusalMessage` is the same
      // split, for the same reason).
      throw datasetInvalidError(
        `[dataset-executor] ${datasetCompareKindRefusalMessage(exhaustive, 'runtime')}`,
      );
    }
  }
}

// ── compareTo bucket alignment (#6007) ───────────────────────────────────────

/**
 * The ORDINAL of the bucket a UTC calendar day falls in: a monotone integer
 * that advances by exactly 1 per bucket, at every granularity.
 *
 * This is what makes "the same relative position in the other window" a
 * computable thing rather than an array index. Counting POSITIONS in the two
 * result sets would have been the obvious implementation and is wrong for the
 * reason every gap-sensitive alignment is wrong: a bucket the current window
 * reported no rows for is missing from that array, so every later bucket
 * silently shifts by one and the comparison column lands on its neighbour.
 * Ordinals are computed from the CALENDAR, so a gap costs nothing.
 *
 * @param ymd - a `YYYY-MM-DD` calendar day, already resolved in the reference
 *   zone by {@link inclusiveCalendarDayWindow}; the ordinal is counted on the
 *   UTC proxy, which is zone-free calendar arithmetic (#18245).
 */
export function bucketOrdinalOfDay(ymd: string, granularity: DateGranularityValue): number {
  const ms = boundInstantMs(ymd);
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0-11
  switch (granularity) {
    case 'year':
      return y;
    case 'quarter':
      return y * 4 + Math.floor(m / 3);
    case 'month':
      return y * 12 + m;
    // 1970-01-01 was a Thursday, so shifting by 3 days puts the Monday boundary
    // on a multiple of 7 and the ordinal advances exactly at each ISO week start.
    case 'week':
      return Math.floor((ms + 3 * DAY_MS) / (7 * DAY_MS));
    case 'day':
    default:
      return Math.floor(ms / DAY_MS);
  }
}

/**
 * The canonical bucket KEY at an ordinal — the inverse of
 * {@link bucketOrdinalOfDay}.
 *
 * The keys produced here MUST be byte-identical to the ones the runtime's
 * grouping produced for the primary pass, because they are compared as merge
 * keys: `2026-01`, `2026-Q1`, `2026`, `2026-01-07`, `2026-W03`. That equality is
 * pinned round-trip against `bucketKeyToCalendarRange` rather than asserted by
 * eye — see `dataset-compare-bucket-alignment.test.ts`.
 *
 * [#20760] ⛔ This function spells no key itself. It finds the UTC instant the
 * ordinal's bucket starts at, and `@objectstack/core`'s `bucketDateKey`
 * spells the key of that instant ({@link bucketKeyAt}), so a minted key and a
 * grouped key cannot differ in spelling. A year below 1000 is four digits on both (`0050-06`,
 * `0049-W52`). It replaced a local spelling of each granularity and a private
 * copy of the ISO week rule, which wrote such a year unpadded (`50-06`,
 * `49-W52`).
 */
export function bucketKeyAtOrdinal(ordinal: number, granularity: DateGranularityValue): string {
  switch (granularity) {
    case 'year':
      return bucketKeyAt(wallClockToUtcMs({ year: ordinal, month: 1, day: 1 }), 'year');
    case 'quarter': {
      const year = Math.floor(ordinal / 4);
      const quarter = ordinal - year * 4; // 0..3
      return bucketKeyAt(wallClockToUtcMs({ year, month: quarter * 3 + 1, day: 1 }), 'quarter');
    }
    case 'month': {
      const year = Math.floor(ordinal / 12);
      const month = ordinal - year * 12; // 0..11
      return bucketKeyAt(wallClockToUtcMs({ year, month: month + 1, day: 1 }), 'month');
    }
    case 'week':
      // The Monday the ordinal's ISO week starts on (see bucketOrdinalOfDay).
      return bucketKeyAt(ordinal * 7 * DAY_MS - 3 * DAY_MS, 'week');
    case 'day':
    default:
      return calendarDayAt(ordinal * DAY_MS);
  }
}

/**
 * What {@link alignedCompareBucketKey} answers for a comparison bucket that IS a
 * calendar bucket but has no counterpart in the current window: the row is
 * dropped from the comparison grid, never merged under its own key.
 */
export const NO_CURRENT_COUNTERPART: unique symbol = Symbol('no current-window counterpart');

/**
 * Restate ONE comparison bucket key in CURRENT-period terms (#6007) — the
 * maintainer's ruling of 2026-08-07, direction 1.
 *
 * ## What goes wrong without it
 *
 * When the dimension `compareTo` anchors on is ALSO a grid dimension — a trend
 * chart's own time axis, the standard "this period vs the same period last
 * year" shape — the comparison pass groups the SHIFTED window, so its rows key
 * to shifted buckets. {@link mergeByDimensions} keys on that bucket,
 * and `2025-01` is not `2026-01`, so not one comparison row ever merged: every
 * one of them was APPENDED as a new row. The grid then read half real value and
 * half confident `0` on every row (`fillEmptyGroups` filling the halves each
 * pass never reported), with the shifted buckets sitting in it as rows from
 * outside the very window the caller filtered to. A 2×2 answer came back as
 * 4 rows × 2 columns with a zero in each.
 *
 * ## The two shift-backs
 *
 *  - **`previousYear`** — the shift is a calendar year, so the inverse is a
 *    calendar year forward, applied to the bucket's own first day and re-bucketed.
 *    `2025-01` → `2026-01`, `2025-Q1` → `2026-Q1`, `2025-W03` → `2026-W03`
 *    (the week one year on, which is how a year-over-year weekly trend reads).
 *    It is the inverse of the {@link shiftRange} arithmetic that produced the
 *    window, through the same {@link shiftYear}, so window and key can never
 *    disagree about what "one year" meant. By day, 29 February has no day a year
 *    on: its row is dropped (#46032), as 31 March is against April. It is not
 *    added to a neighbour, which has a figure of its own, and an average or a
 *    distinct count cannot be added. A total over the window still counts it.
 *  - **`previousPeriod`** — an arbitrary run of days has no calendar
 *    counterpart, so alignment is by **bucket ordinal**: the n-th bucket of the
 *    previous window is the n-th bucket of this one, with `n` counted from each
 *    window's own start. This is a semantic the ruling states, not one derived
 *    from anything already here. It holds for a window of whole months too, whose
 *    previous one starts on the first day of a month and may hold more or fewer
 *    days (#45811): December pairs with November, 1 March with 1 February. The
 *    current days past the previous window's last one (29 to 31 March) have no
 *    counterpart, and their `<measure>__compare` answers `null`
 *    (`compare-counterpart.ts`, #45989).
 *
 * ## Fail-closed, in both directions
 *
 * Returns `null` — meaning "leave this row's key alone", i.e. exactly the
 * pre-#6007 behaviour — when the key is not a calendar position at all:
 *
 *  - the key is not a string (the empty bucket keys as `null` on both
 *    aggregation paths, #3839; the two passes' empty buckets already merge with
 *    each other, and "one year after nothing" is not a date);
 *  - the key is not a bucket key of this granularity, so there is no span to
 *    shift (a raw timestamp from an unbucketed date dimension lands here);
 *
 * Returns {@link NO_CURRENT_COUNTERPART} — meaning "drop this row" — when the
 * key IS a bucket of this granularity but its shifted-back bucket falls outside
 * the CURRENT window, or would be the 29 February of a year that has none.
 * The two windows can tile into different bucket counts (a 30-day window straddling a month boundary yields two month buckets, its
 * neighbour one; March has a day 31 and April has none), and the ordinal rule
 * then has a last bucket with no counterpart. Moving it to a bucket the caller did not ask for would be a
 * plausible-looking wrong answer, and keeping its own key is no better: that
 * key is a calendar bucket too, so it either names a CURRENT bucket the value
 * was never aligned to (December 2026 by week: November's own `W49`, the
 * single day 30 November, overwrote the comparison `W44` had put on the
 * current `W49`) or appends a row outside the window the caller filtered to
 * (an extra bar for the month before). The comparison value has
 * nowhere true to go, so it goes nowhere.
 *
 * ## Why this carries no `kind` refusal of its own
 *
 * It branches on the same two-valued `kind` with the same shape {@link shiftRange}
 * used to have — `previousYear` named, the previousPeriod arm taken by everything
 * else — so the obvious reading is that it needs the same refusal. It does not,
 * for three reasons, and the first two are PINNED rather than asserted
 * (`__tests__/dataset-compare-kind-refusal.test.ts`):
 *
 *  - it is **not on the package's public surface**. `src/index.ts` re-exports
 *    `shiftRange` and not this function, and the manifest maps only `.`, so no
 *    consumer outside this package can call it at all — the asymmetry that makes
 *    `shiftRange` owe a refusal and this function not;
 *  - its **only caller is {@link DatasetExecutor.runCompare}**, which calls
 *    `shiftRange` unconditionally — and needs its result to build the very
 *    `shiftedRange` argument passed here — BEFORE the row map that reaches this.
 *    So there is no path on which this function sees a `kind` that `shiftRange`
 *    did not already accept; a refusal here would be unreachable code;
 *  - a throw would **contradict the posture stated above**. Every case this
 *    function declines answers `null` ("leave this row's key alone") or
 *    {@link NO_CURRENT_COUNTERPART} ("drop this row"), and it runs inside a
 *    per-row loop, where failing the whole request is a different contract
 *    from the one this docblock commits to.
 *
 * ⚠️ Export this function, or give it a second caller that does not go through
 * `shiftRange` first, and the pin goes red: that is the moment the `kind`
 * judgment has to be made here too, and the red is what makes it a decision
 * instead of a silent regression.
 *
 * @param currentRange - the selection's own window for the anchor dimension.
 * @param shiftedRange - what {@link shiftRange} made of it.
 * @param origin - the day each window is counted from, when that is not the first
 *   day of the range (`ComparedWindow.origin`).
 */
export function alignedCompareBucketKey(
  key: unknown,
  granularity: DateGranularityValue,
  kind: CompareTo['kind'],
  currentRange: [string, string],
  shiftedRange: [string, string],
  origin: [string, string] = [currentRange[0], shiftedRange[0]],
): string | null | typeof NO_CURRENT_COUNTERPART {
  if (typeof key !== 'string' || key.length === 0) return null;
  const span = bucketKeyToCalendarRange(key, granularity);
  if (!span) return null;

  // No year after a leap year has a 29 February.
  if (kind === 'previousYear' && granularity === 'day' && span.start.endsWith('-02-29')) return NO_CURRENT_COUNTERPART;

  const targetOrdinal =
    kind === 'previousYear'
      ? bucketOrdinalOfDay(shiftYear(span.start, 1), granularity)
      : bucketOrdinalOfDay(span.start, granularity) +
        (bucketOrdinalOfDay(origin[0], granularity) -
          bucketOrdinalOfDay(origin[1], granularity));

  const first = bucketOrdinalOfDay(currentRange[0], granularity);
  const last = bucketOrdinalOfDay(currentRange[1], granularity);
  if (targetOrdinal < first || targetOrdinal > last) return NO_CURRENT_COUNTERPART;
  return bucketKeyAtOrdinal(targetOrdinal, granularity);
}

// ── zero-filled time buckets (#26893) ────────────────────────────────────────

/**
 * The most rows one {@link fillEmptyTimeBuckets} call may leave in the grid —
 * the window's bucket count times the number of other-dimension combinations.
 *
 * A fill whose grid would be larger does not run AT ALL: the answer is the
 * grouped rows exactly as they came back, never a fill cut off part-way, which
 * would draw a series that is dense up to an arbitrary bucket and sparse after
 * it. 2,000 lets a `day` axis span five years as one series (or a year per five
 * series) and stops a `day` axis over ten years, the shape the fill exists for
 * least.
 */
export const MAX_ZERO_FILLED_GRID_ROWS = 2000;

/** What {@link fillEmptyTimeBuckets} walks — built by `DatasetExecutor`. */
export interface TimeBucketFillPlan {
  /** The grid's one bucketed time dimension: the axis the fill walks. */
  axis: string;
  /** Its EFFECTIVE bucket size (`DatasetExecutor.granularityOf`). */
  granularity: DateGranularityValue;
  /** Every grid dimension, in selection order — the merge key, axis included. */
  dimensions: string[];
  /**
   * The bounded window, as the INCLUSIVE `[first, last]` calendar days it
   * covers in the reference zone. Absent when the axis carries no `dateRange`.
   */
  window?: [string, string];
  /**
   * [#44736] With no `window`: the days the selection's own filter bounds the
   * axis by, each side on its own. A side it does not state is not filled past
   * the rows.
   */
  stated?: AxisBounds;
}

/**
 * Invent the time buckets a `GROUP BY` never emitted — the ones no row fell in
 * (#26893).
 *
 * A grouped query answers one row per bucket that HOLDS rows, so a month with
 * no closed-won deal is not a zero in a 12-month revenue trend: it is absent,
 * and a category axis then draws the months either side of it as neighbours,
 * the area between them reading as revenue. Only the executor knows the bucket
 * vocabulary and the window, so the gap is closed here, from the same calendar
 * helpers `compareTo` alignment counts with — {@link bucketOrdinalOfDay} to
 * place a bucket, {@link bucketKeyAtOrdinal} to spell it (core's
 * `bucketDateKey`, the labeller the grouping itself uses) — and ⛔ never by a
 * second date walker in a renderer.
 *
 * **Which buckets.** Every bucket of the plan's `window`, or, with no window,
 * every bucket between the first and last one the rows hold, extended to each
 * side the plan's `stated` bounds name (#44736). ⛔ Never beyond what is known:
 * no window and no rows means no buckets, and an edge nobody stated stays as it
 * came back.
 *
 * **Other dimensions.** Each combination of the other grid dimensions that
 * already holds a row is filled across the axis once; a combination no row
 * holds is not invented (that would be a group, and groups are only ever the
 * query's to report). The null bucket (#3839) is not a calendar position: its
 * rows count for their combination and are left as they are.
 *
 * **Values.** An invented row carries only its dimension columns. Its measure
 * cells are filled by {@link fillEmptyGroups}, which runs after this, so they
 * read what any empty group reads: `0` for count and sum, and avg, min and max
 * left unset (`emptyGroupValueFor` has no value for them). ⛔ No second
 * empty-value table.
 *
 * **Declines** (the rows are returned untouched): an axis key that is not a
 * bucket key of the plan's granularity, and a filled grid larger than
 * {@link MAX_ZERO_FILLED_GRID_ROWS}. `stated` bounds that would pass that limit
 * are dropped instead, and the gaps between the rows are filled as without them.
 *
 * Mutates `rows` in place (they are already this pipeline's own copies) and
 * returns them for chaining; invented rows are appended, and the executor's
 * ordering pass places them.
 */
export function fillEmptyTimeBuckets(
  rows: Record<string, unknown>[],
  plan: TimeBucketFillPlan,
): Record<string, unknown>[] {
  const { axis, granularity, dimensions, window, stated } = plan;
  const others = dimensions.filter((d) => d !== axis);

  const present = new Set<string>();
  const combinations = new Map<string, Record<string, unknown>>();
  let first = Infinity;
  let last = -Infinity;
  for (const row of rows) {
    present.add(dimensionKeyOf(row, dimensions));
    const combination = dimensionKeyOf(row, others);
    if (!combinations.has(combination)) {
      combinations.set(combination, Object.fromEntries(others.map((d) => [d, row[d]])));
    }
    const key = row[axis];
    if (key == null) continue;
    const span = typeof key === 'string' ? bucketKeyToCalendarRange(key, granularity) : null;
    if (!span) return rows;
    const ordinal = bucketOrdinalOfDay(span.start, granularity);
    if (ordinal < first) first = ordinal;
    if (ordinal > last) last = ordinal;
  }
  if (window) {
    // Never narrower than the rows: a comparison row realigned onto the axis
    // may sit outside a window the filter narrowed.
    first = Math.min(first, bucketOrdinalOfDay(window[0], granularity));
    last = Math.max(last, bucketOrdinalOfDay(window[1], granularity));
    // A single series over a known window is filled even when no row came back.
    if (others.length === 0 && combinations.size === 0) combinations.set('', {});
  } else if (stated && last >= first) {
    const from = stated.first === undefined ? first : Math.min(first, bucketOrdinalOfDay(stated.first, granularity));
    const to = stated.last === undefined ? last : Math.max(last, bucketOrdinalOfDay(stated.last, granularity));
    if ((to - from + 1) * combinations.size <= MAX_ZERO_FILLED_GRID_ROWS) [first, last] = [from, to];
  }
  if (!(last >= first) || combinations.size === 0) return rows;
  if ((last - first + 1) * combinations.size > MAX_ZERO_FILLED_GRID_ROWS) return rows;

  for (const combination of combinations.values()) {
    for (let ordinal = first; ordinal <= last; ordinal++) {
      const bucket = bucketKeyAtOrdinal(ordinal, granularity);
      const row = Object.fromEntries(dimensions.map((d) => [d, d === axis ? bucket : combination[d]]));
      const key = dimensionKeyOf(row, dimensions);
      if (present.has(key)) continue;
      present.add(key);
      rows.push(row);
    }
  }
  return rows;
}

/**
 * The calendar day one explicit `dateRange` bound names, in `timezone`: a bare
 * `YYYY-MM-DD` is that day (the query reads it as the whole day, #3777), and an
 * instant is the day it falls on in the reference zone — the zone the query's
 * own buckets are keyed in. `undefined` for a bound that is neither; the fill
 * then reads no window rather than refusing a query the strategy has already
 * answered.
 */
function calendarDayOfBound(bound: string, timezone: string): string | undefined {
  if (bound.length === 10) {
    const ms = zonedDateStartToUtcMs(bound);
    return !Number.isNaN(ms) && calendarDayAt(ms) === bound ? bound : undefined;
  }
  const ms = Date.parse(bound);
  return Number.isNaN(ms) ? undefined : calendarDayAt(ms, timezone);
}

/**
 * The inclusive calendar days a time dimension's `dateRange` covers in
 * `timezone` — the {@link TimeBucketFillPlan} window. A preset goes through the
 * one lowering `compareTo` uses ({@link lowerDatasetCompareDateRange}, then
 * {@link inclusiveCalendarDayWindow}), so a preset's window is the one the
 * query path filtered by; an explicit pair is read bound by bound. On a `date`
 * column (`dateColumn`) a bound is the day it is written on, as the query reads it.
 */
function timeBucketFillWindow(dateRange: unknown, timezone: string, dateColumn = false): [string, string] | undefined {
  if (!Array.isArray(dateRange)) {
    return inclusiveCalendarDayWindow(lowerDatasetCompareDateRange(dateRange as string, timezone), timezone);
  }
  const [start, end] = explicitDateRangeWindow(dateRange);
  const dayOf = (bound: string) =>
    calendarDayOfBound(dateColumn ? String(temporalStorageForm(bound, 'date')) : bound, timezone);
  const first = dayOf(start);
  const last = dayOf(end);
  return first != null && last != null ? [first, last] : undefined;
}

/** The bounds of a balance over a `date` column, each as the day it is written on: the day its query compares with. */
function boundsAsWrittenDays(read: BalanceRead): BalanceRead {
  const day = <T extends { value: unknown }>(bound: T): T => ({ ...bound, value: temporalStorageForm(bound.value, 'date') });
  return { ...read, lower: read.lower.map(day), upper: read.upper.map(day) };
}

/**
 * A `dateRange` as its two inclusive bounds, the form `compareTo` shifts and a
 * balance (#46444) is taken at: the caller's own two bounds untouched, or the
 * first and last calendar day a preset covers in `timezone`.
 */
function inclusiveDayBounds(dateRange: string | readonly unknown[], timezone: string): [string, string] {
  // `explicitDateRangeWindow` refuses an array that is not a two-bound window (commit 86c505286).
  const lowered = lowerDatasetCompareDateRange(dateRange, timezone);
  return Array.isArray(dateRange) ? [lowered.start, lowered.end] : inclusiveCalendarDayWindow(lowered, timezone);
}

/**
 * [#45463] What `compareTo` counted, for the drill behind a `<measure>__compare`
 * number: a caller hands the slot down and reads `outcome` after the call. That
 * stays empty when no exact range says what a row's comparison counted: an
 * anchor grouped by its raw instants, which the comparison is not lined up with.
 */
export interface ComparisonReadRequest {
  /**
   * [#46033] Set by the caller: whether a dimension's column stores days
   * (`date`), which decides what a bound written as an instant names: for the
   * compared window ({@link comparedWindow}), and for the buckets a period owes a
   * line, with or without a `compareTo`. Omit for a host that cannot name the type.
   */
  isDateColumn?: (dimension: string) => boolean;
  /**
   * [#46033] Whether the grid is cut into buckets of the compared dimension. Told by
   * the grid, and handed to its totals, which are taken over the same window.
   */
  bucketed?: boolean;
  outcome?: {
    /** The time dimension whose window was shifted. */
    readonly dimension: string;
    /** The window the comparison ran in, as the query was given it. */
    readonly dateRange: [string, string];
    /**
     * Whether the comparison counted this row's group at all, and the key of the
     * time bucket it counted it in when `dimension` is one of the grid's.
     */
    readonly groupOf: (row: Record<string, unknown>) => { readonly bucket?: string } | undefined;
  };
}

/** [#47027] The lines' reads: a pass of the lines keeps them, and a pass of a total adds them up. */
interface LinesOfTotals {
  readonly kept: KeptLines;
  readonly adding: boolean;
}

export class DatasetExecutor {
  /**
   * @param service - The analytics service the executor issues its queries to.
   * @param orderLabels - Optional sort-key label hook (#3680). When provided,
   *   an order key naming a label-bearing (`select`/`lookup`) dimension sorts
   *   by its display label instead of the stored value. Omit to sort by stored
   *   values everywhere (e.g. the draft-preview path, whose seed rows already
   *   carry display names).
   * @param zeroDecimals - The decimal places each measure is zero at, for
   *   `hideZeroRowsBy` (`zero-rows.ts`). Omit for the undeclared answer.
   * @param notAddedReason - Why a total has no number for a measure
   *   (`totals-not-added.ts`). Omit and such a total is refused by the doors.
   */
  constructor(
    private readonly service: IAnalyticsService,
    private readonly orderLabels?: OrderLabelResolver,
    private readonly zeroDecimals?: ZeroDecimals,
    private readonly notAddedReason?: NotAddedReasonOf,
  ) {}

  /**
   * Execute a dataset selection and return the shaped rows (+ field metadata).
   *
   * @param context - The request's ExecutionContext, threaded into every
   *   underlying `IAnalyticsService.query` so the tenant/RLS read scope is
   *   applied per request (ADR-0021 D-C).
   * @param options.groupCount - [query_dataset totalGroups] Count the
   *   selection's groups before its window cut them (`dataset-group-count.ts`).
   *   For a selection that is ONE query whose order and window the strategy
   *   applied, by that strategy, when it counted. For a grid this executor
   *   windows in memory, as the grid's length before the window, when every
   *   read that built it was vouched whole. The slot is left empty otherwise,
   *   and no read is ever added to fill it.
   * @param options.comparison - [#45463] Told which records the selection's
   *   `compareTo` counted per row. The totals passes do not write to it.
   * @param options.balances - [#46444] Told the bounds each balance column was
   *   read under, those of each totals grouping in `totals`.
   */
  async execute(
    compiledInput: CompiledDataset,
    selectionInput: DatasetSelection,
    context?: ExecutionContext,
    options?: { groupCount?: GroupCountRequest; comparison?: ComparisonReadRequest; balances?: BalanceReadRequest },
  ): Promise<AnalyticsResult> {
    // framework#3582 — expand `{current_quarter_start}` / `{current_user_id}`
    // placeholders BEFORE any query is shaped, once for the whole call so every
    // sub-query (measure-scoped, totals, compareTo) shares one instant.
    const { compiled, selection } = resolveSelectionTokens(compiledInput, selectionInput, context);
    assertHideZeroRowsBySelected(selection);

    // [query_dataset totalGroups] The count reaches the caller's slot only once
    // the whole call has answered. The `totals` reads below can still throw — a
    // missing-source error the service then serves as an empty answer — and a
    // count already written would pair `rowCount: 0` with the groups of a grid
    // that was never served.
    const counted: GroupCountRequest | undefined = options?.groupCount ? {} : undefined;
    const comparison: ComparisonReadRequest = options?.comparison ?? {};
    // [#47027] Kept for the totals below. Without `notAddedReason` the doors
    // judge a total, so then it is always read.
    const kept = selection.totals?.groupings?.length && this.notAddedReason ? new KeptLines() : undefined;
    const result = await this.executeSelection(
      compiled, selection, context, counted, comparison, options?.balances, undefined, kept && { kept, adding: false },
    );

    // Server-side totals (#1753) — re-run the selection grouped by each
    // requested dimension subset, so a subtotal/grand total is the measure's
    // TRUE aggregate over the underlying rows (an avg total is the average of
    // all rows, not of bucket averages). Re-running the full pipeline keeps
    // measure-scoped filters, derived measures, and compareTo consistent with
    // the primary grid. A query of that pass whose measures are sums and counts
    // is answered from the lines where that is the same number
    // (`total-from-lines.ts`). order/limit/offset are dropped: totals cover the whole
    // selection, and an order key may reference a dimension the grouping drops.
    // So is hideZeroRowsBy: a total does not change with the rows listed.
    const groupings = selection.totals?.groupings;
    if (groupings?.length) {
      const selected = new Set(selection.dimensions ?? []);
      const totals: NonNullable<AnalyticsResult['totals']> = [];
      for (const grouping of groupings) {
        const unknown = grouping.filter((d) => !selected.has(d));
        if (unknown.length) {
          // [#5367] `DATASET_INVALID` / 400 — `selection.totals.groupings` is
          // request input, judged against the caller's own `selection.dimensions`.
          throw datasetInvalidError(
            `[dataset-executor] totals grouping [${grouping.join(', ')}] is not a subset of the selected dimensions — unknown: ${unknown.join(', ')}.`,
          );
        }
        // [#46447] A measure this total has no number for is answered empty and
        // named, so that it does not refuse the totals beside it.
        const notAdded = notAddedMeasures(
          compiled.cube, expandSelectedMeasures(selection.measures, compiled.derived).base, compiled.derived,
          grouping, this.notAddedReason,
        );
        const balances: BalanceReadRequest = {};
        const sub = await this.executeSelection(compiled, {
          ...selection,
          dimensions: grouping,
          timeDimensions: this.totalsDates(selection, grouping),
          totals: undefined,
          order: undefined,
          limit: undefined,
          offset: undefined,
          hideZeroRowsBy: undefined,
        }, context, undefined, { isDateColumn: comparison.isDateColumn, bucketed: comparison.bucketed }, balances, notAdded,
        kept && { kept, adding: true });
        if (options?.balances && balances.reads) {
          for (const m of notAdded.keys()) for (const column of [m, `${m}__compare`]) delete balances.reads[column];
          (options.balances.totals ??= []).push(balances);
        }
        // A derived measure has no comparison column in the rows either.
        const isDerived = (m: string) => compiled.derived.some((d) => d.name === m);
        emptyNotAdded(sub.rows, notAdded, selection.measures.flatMap(
          (m) => (selection.compareTo && !isDerived(m) ? [m, `${m}__compare`] : [m]),
        ));
        const named = selection.measures.flatMap((m) => (notAdded.has(m) ? [[m, notAdded.get(m)!] as const] : []));
        totals.push({
          dimensions: grouping,
          rows: sub.rows,
          ...(named.length > 0 ? { notAdded: Object.fromEntries(named) } : {}),
        });
      }
      result.totals = totals;
    }

    if (options?.groupCount && counted?.outcome) options.groupCount.outcome = counted.outcome;
    return result;
  }

  /**
   * [#46357] The dates of one totals pass: a date the grouping leaves out is a
   * window alone, and every other entry stays as it is.
   *
   * A `granularity` its own entry states would go on splitting the subtotal:
   * several rows for one group, and {@link mergeByDimensions} writes a filtered
   * measure on one of them. `selection.dateGranularity` needs nothing here,
   * because {@link buildQuery} fills it in only for a date the pass groups by.
   *
   * `compareTo` shifts the window of these same entries, so its rows are grouped
   * as the total beside them is.
   */
  private totalsDates(selection: DatasetSelection, grouping: string[]): DatasetSelection['timeDimensions'] {
    return selection.timeDimensions?.map((t) => (grouping.includes(t.dimension) ? t : { ...t, granularity: undefined }));
  }

  private async executeSelection(
    compiled: CompiledDataset,
    selection: DatasetSelection,
    context?: ExecutionContext,
    groupCount?: GroupCountRequest,
    comparison?: ComparisonReadRequest,
    balances?: BalanceReadRequest,
    notAdded?: ReadonlyMap<string, NotAddedReason>,
    lines?: LinesOfTotals,
  ): Promise<AnalyticsResult> {
    // Base measures = selected non-derived + the aggregated measures the
    // selected derived ones reach through `of`, at any depth (#28127).
    const { base: baseMeasures, derived: selectedDerived } = expandSelectedMeasures(selection.measures, compiled.derived);

    // Split measures into those with a scoped filter and those without.
    const { unfiltered, filtered } = splitMeasuresByFilter(baseMeasures, compiled.measureFilters);
    // [#46444] A balance is a query of its own too, so it is not in the one query either.
    const hasBalance = [...baseMeasures].some((m) => compiled.balances?.[m]);

    const baseFilter = combineFilters(compiled.filter, selection.runtimeFilter);
    const dimensions = selection.dimensions ?? [];

    // Effective ordering — validated against what this selection projects, with
    // a deterministic dimension order synthesized for a bare `limit` (#3588) and
    // an ascending default on the time axis (#3916).
    const order = resolveOrdering(selection, dimensions, this.timeDimensionsOf(compiled, dimensions));

    // #3680 — order keys naming a select/lookup dimension sort by the DISPLAY
    // label the response will carry, not the stored value / FK id. Resolved
    // over the assembled grid below; identified up front because such a key
    // also disqualifies SQL pushdown (the label is not a column the database
    // could ORDER BY, and a SQL LIMIT would truncate the wrong window).
    const labelOrderKeys = this.orderLabels
      ? Object.keys(order ?? {}).filter(
          (k) => dimensions.includes(k) && this.orderLabels!.isLabelBearing(k),
        )
      : [];

    // Push `order`/`limit`/`offset` down into the SQL only when this selection
    // is ONE query whose columns can satisfy them. With supplementary
    // measure-scoped queries, a compareTo pass, or derived measures in play, the
    // grid is assembled from several results — a sub-query LIMIT would drop rows
    // before the merge and an ORDER BY would name a column that sub-query never
    // selects. Those cases order in memory below instead.
    // hideZeroRowsBy drops rows of the assembled grid, so a SQL LIMIT would cut a
    // page that the drop then leaves short. Not a HAVING: one statement does not
    // see every number of a drawn row (a filtered or derived measure, a compare
    // column, a row that spans groups), and zero has one judge (`zero-rows.ts`).
    const hideZeroRowsBy = selection.hideZeroRowsBy;
    const singleQuery = filtered.length === 0 && !hasBalance && !selection.compareTo && selectedDerived.length === 0;
    const pushDownKeys = new Set<string>([...dimensions, ...unfiltered]);
    const canPushDownWindow =
      singleQuery && !hideZeroRowsBy && labelOrderKeys.length === 0 &&
      Object.keys(order ?? {}).every((k) => pushDownKeys.has(k));
    const windowQuery = canPushDownWindow
      ? { order, limit: selection.limit, offset: selection.offset }
      : undefined;
    // [query_dataset totalGroups] Two ways to count, never a read to count.
    // Pushed down, the one query counts its own groups (`counted`). Windowed
    // here, the grid before the window is the count — but only a grid every
    // read of which came back whole, which `wholeness` records read by read.
    const counted: GroupCountRequest | undefined = groupCount && canPushDownWindow ? {} : undefined;
    const wholeness: WholeGridProof | undefined = groupCount && !canPushDownWindow ? { whole: true } : undefined;

    // [#46472] Told of the balances of this pass that are taken per bucket.
    const buckets: { of?: BalanceBuckets } = {};

    // The current-period pass: unfiltered base measures in one query plus one
    // supplementary query per measure-scoped filter, merged by dimension key.
    const result = await this.runMeasurePass(compiled, selection, {
      measures: [...baseMeasures],
      dimensions,
      baseFilter,
      window: windowQuery,
      groupCount: counted,
      wholeness,
      context,
      balances,
      buckets,
      notAdded,
      lines,
      isDateColumn: comparison?.isDateColumn,
    });

    // compareTo — run the SAME pass over the shifted window and attach.
    let comparedAxis: ComparedAxis | undefined;
    if (selection.compareTo) {
      const compared = await this.runCompare(compiled, selection, [...baseMeasures], dimensions, baseFilter, context, wholeness, comparison, balances, notAdded, buckets, lines);
      result.rows = mergeByDimensions(
        result.rows,
        compared.rows,
        rowKeyColumns(selection, dimensions),
        [...baseMeasures].map((m) => `${m}__compare`),
      );
      for (const m of baseMeasures) result.fields.push({ name: `${m}__compare`, type: 'number' });
      comparedAxis = compared.axis;
    }

    // [#46472] Balances per bucket, and every line they are owed: that grid has no
    // gap left for the fill below.
    const perBucket = buckets.of;
    if (perBucket) fillBalances(result.rows, perBucket, rowKeyColumns(selection, dimensions), BUCKET_CALENDAR, compiled.cube.name);

    // [#26893] Empty time buckets — the rows a `GROUP BY` never emitted for a
    // bucket no row fell in. Before the empty-group fill below, which gives
    // the invented rows' measure cells their value.
    const bucketFill = perBucket ? undefined : this.timeBucketFillPlan(compiled, selection, dimensions, order, context, comparison?.isDateColumn);
    if (bucketFill) fillEmptyTimeBuckets(result.rows, bucketFill);
    // [query_dataset totalGroups] Handed on only for a grid this pass did not
    // grow: an invented bucket is a group the statement never counted.
    if (groupCount && counted?.outcome && !bucketFill && !perBucket) groupCount.outcome = counted.outcome;

    // Empty-group fill (#4708) — a group a query never reported reads `0` for a
    // count/sum and stays null for avg/min/max. See {@link fillEmptyGroups} for
    // why this belongs to the executor and not to every widget author.
    //
    // Placed after EVERY merge and before the derived pass, because each merge
    // is a place a column can go missing and `mergeByDimensions` APPENDS rows:
    //   - a supplementary measure-scoped query omits the groups its filter
    //     excluded (the "won nothing" rows — the original defect);
    //   - a later supplementary query can append rows for dimension keys no
    //     earlier query saw, and those need the same fill;
    //   - the compareTo pass appends a row for every bucket that existed in the
    //     PREVIOUS window and not in this one, on which *every* base measure is
    //     absent — including unfiltered ones, which is why the fill covers all
    //     base measures rather than only the filter-scoped ones. Since #6007
    //     that append is once again the EDGE it was always documented to be
    //     ("this group sold last month and nothing this month"): when the
    //     shifted dimension is the grid's own time axis the comparison keys are
    //     realigned onto the current period first, so the append no longer
    //     fires on every single row and no longer carries a bucket from outside
    //     the caller's window.
    // Running it before the compare merge left that last class blank, so a lead
    // source that sold last month and nothing this month rendered as "no data"
    // instead of 0 — the same worst-row bias, one merge later.
    //
    // Derived measures are evaluated AFTER, so a ratio over a filled 0 computes
    // (0%) instead of being poisoned by an absent operand.
    // [#25778] A duration measure is absent from the cube and carries its
    // aggregate beside it.
    const fillColumns: Record<string, string | undefined> = {};
    for (const m of baseMeasures) {
      const aggregate = compiled.cube.measures?.[m]?.type ?? durationMeasureIn(compiled.durations, m, compiled.cube.name)?.aggregate;
      fillColumns[m] = aggregate;
      if (selection.compareTo) fillColumns[`${m}__compare`] = aggregate;
    }
    fillEmptyGroups(result.rows, fillColumns);
    if (perBucket) blankUndatedBalances(result.rows, perBucket);
    // [#45989] The fill reads "no value here" as "counted, and nothing matched".
    // For the comparison of a bucket the other window has none of (29 to 31 March
    // against February) nothing was counted: its cells are null, for every measure.
    if (comparedAxis) blankUncomparedBuckets(result.rows, baseMeasures, comparedAxis);

    // Derived measures (computed from base + compare columns already present).
    result.rows = evaluateDerivedMeasures(result.rows, selectedDerived);
    for (const d of selectedDerived) result.fields.push({ name: d.name, type: 'number' });

    // Every number a row will show exists by now, and the page is not cut yet.
    if (hideZeroRowsBy) {
      result.rows = withoutZeroRows(
        result.rows, selection.measures, (row) => dimensionKeyOf(row, hideZeroRowsBy), this.zeroDecimals,
      );
    }

    // Order + window the assembled grid (#3588). Every column the caller may
    // sort by exists by now — merged measure-scoped values, `__compare`
    // columns, and derived measures included. When the window could not be
    // pushed down (a multi-query grid, a derived or label-bearing order key),
    // this is the only place it is applied.
    //
    // [#21316] When it WAS pushed down, the strategy that served the one query
    // already ordered and windowed it — the native face in SQL, the ObjectQL
    // face over its aggregated rows — so this re-sorts an already-sorted grid
    // and windows nothing. Re-slicing an already-sliced page applies `offset`
    // twice: `limit 2, offset 1` over five groups answered ONE row, the third,
    // instead of the second and third.
    //
    // #3680 — for label-bearing order keys, substitute the display label as
    // the SORT KEY, resolved over the grid's distinct values BEFORE the window
    // (a "top 10 by account name" must pick the ten by name). Rows keep their
    // raw values — display rewriting stays in `queryDataset`, after the drill
    // metadata snapshots the stored values. A select dimension resolves from
    // field metadata (no query); a lookup costs one batched id→name read.
    let sortKeys: Record<string, Map<unknown, unknown>> | undefined;
    for (const key of labelOrderKeys) {
      const values = [...new Set(result.rows.map((r) => r[key]).filter((v) => v != null))];
      if (values.length === 0) continue;
      const labels = await this.orderLabels!.resolveLabels(key, values);
      if (labels && labels.size > 0) (sortKeys ??= {})[key] = labels;
    }
    result.rows = applyOrdering(result.rows, order, sortKeys);
    // [query_dataset totalGroups] The grid in hand is every group the selection
    // formed — each read that built it answered whole, and every merge and
    // derived pass above keeps or appends rows, never drops one — less the
    // groups hideZeroRowsBy asked to leave out, so its length before the
    // window is the count. Not for a grid the time-bucket
    // fill grew: an invented bucket is no group any read formed.
    if (groupCount && wholeness?.whole && !bucketFill && !perBucket) groupCount.outcome = { groupCount: result.rows.length };
    if (!canPushDownWindow) result.rows = applyWindow(result.rows, selection.limit, selection.offset);

    return result;
  }

  /**
   * Run ONE grouped pass over a set of base measures, honouring each measure's
   * own scoped `filter`: the unfiltered measures in a single query, plus one
   * supplementary query per distinct filter, merged back by dimension key.
   *
   * **This is the executor's only implementation of "how a measure filter is
   * applied", and every window goes through it** — the current period, each
   * `totals` subset (which re-enters via `executeSelection`), and the
   * `compareTo` window. Before #4820 the comparison window had its own,
   * simpler answer: one shifted query over all base measures with only the
   * base filter, so `compiled.measureFilters` was never read on that path.
   * `won_count` counted won deals and `won_count__compare` counted every deal,
   * under one label, in adjacent columns. Only measures carrying a filter were
   * wrong — which is what made it survive: the unfiltered ones next to them
   * compared correctly.
   *
   * The caller supplies the `selection` this pass queries under, which is how
   * the comparison window differs at all: same measures, same dimensions, same
   * filters — a `timeDimensions` shifted by {@link shiftRange}. Nothing else
   * about the two passes may drift, because anything that does becomes a
   * discrepancy between two columns the reader is invited to subtract.
   *
   * Cost: one extra query per distinct measure filter when `compareTo` is set.
   * The alternative — declaring the discrepancy in the response — is not one,
   * since the two columns exist to be directly comparable.
   *
   * @param window - Ordering/window to push into the SQL. Only ever set for a
   *   selection the caller proved is a single self-sufficient query; a pass
   *   that fans out must return its whole grid for the merge.
   */
  private async runMeasurePass(
    compiled: CompiledDataset,
    selection: DatasetSelection,
    opts: {
      measures: string[];
      dimensions: string[];
      baseFilter?: FilterCondition;
      window?: { order?: Record<string, 'asc' | 'desc'>; limit?: number; offset?: number };
      /** [query_dataset totalGroups] Rides on the primary query; set only beside `window`. */
      groupCount?: GroupCountRequest;
      /**
       * [query_dataset totalGroups] Set only WITHOUT `window`: every read this
       * pass issues carries its own request, and the ledger turns `false` on
       * the first one that does not come back vouched whole.
       */
      wholeness?: WholeGridProof;
      context?: ExecutionContext;
      /** [#46444] Told the bounds each balance measure was read under, by measure name plus `suffix`. */
      balances?: BalanceReadRequest;
      suffix?: string;
      /**
       * [#46472] Told of the balances taken per bucket, whose cells of the answer
       * hold the movement until {@link fillBalances} has run.
       */
      buckets?: { of?: BalanceBuckets };
      /**
       * [#46447] Measures no query of this pass asks for. The query of such a
       * measure still runs, without it, because its groups are lines of the total.
       */
      notAdded?: ReadonlyMap<string, NotAddedReason>;
      lines?: LinesOfTotals;
      /** {@link ComparisonReadRequest.isDateColumn}, for the period of a balance per bucket. */
      isDateColumn?: ComparisonReadRequest['isDateColumn'];
    },
  ): Promise<AnalyticsResult> {
    const { measures, dimensions, baseFilter, window, groupCount, wholeness, context, balances, suffix = '', buckets, notAdded, lines, isDateColumn } = opts;
    const asked = (of: string[]) => (notAdded?.size ? of.filter((m) => !notAdded.has(m)) : of);
    // Every query of this pass goes through here.
    const read = async (query: AnalyticsQuery): Promise<AnalyticsResult> => {
      if (!lines) return readTable(query);
      return lines.adding ? lines.kept.total(query) ?? readTable(query) : lines.kept.keep(query, readTable);
    };
    // [#46445] A reverse-sign measure carries its shown sign before anything reads its number.
    const readTable = async (query: AnalyticsQuery): Promise<AnalyticsResult> => {
      // A grand total with nothing left to ask for is one line and no read.
      if (notAdded?.size && query.measures.length === 0 && !query.dimensions?.length) return { rows: [{}], fields: [] };
      if (!query.measures.some((m) => compiled.reversedSigns?.[m])) return this.service.query(query, context);
      const stored = query.order ? { ...query, order: storedOrder(query.order, compiled.reversedSigns) } : query;
      const answer = await this.service.query(withReverseSignApplied(stored), context);
      return { ...answer, rows: withSignsReversed(answer.rows, query.measures, compiled.reversedSigns) };
    };
    const timezone = selection.timezone ?? context?.timezone ?? 'UTC';
    // [#46472] A balance per bucket: its movement is a number of the period like
    // any other, and comes with the query of its filter.
    const axes = this.balanceAxes(compiled, selection, dimensions, measures);
    const inPeriod = measures.filter((m) => !compiled.balances?.[m] || axes.has(m));
    const noted = (query: AnalyticsQuery, of: string[]) => (of.some((m) => axes.has(m)) ? withBalanceApplied(query) : query);
    const { unfiltered, filtered } = splitMeasuresByFilter(inPeriod, compiled.measureFilters);

    // Supplementary queries: one per measure-scoped filter. [#46775] Measures
    // with the same filter read the same rows, so they share one…
    const byFilter = new Map<string, string[]>();
    for (const m of filtered) {
      const key = measureFilterKey(compiled.measureFilters[m]);
      byFilter.set(key, [...(byFilter.get(key) ?? []), m]);
    }
    const extras = [...byFilter.values()].map((of) => {
      const mFilter = combineFilters(baseFilter, compiled.measureFilters[of[0]]);
      // [#33878] The measures' own filter is in this query's `where`, and the
      // query says so: a strategy that compiled it onto the aggregation as well
      // would refuse a related field there, which it serves in `where`.
      const query = withMeasureFilterInWhere(this.buildQuery(compiled, {
        measures: asked(of), dimensions, where: mFilter, selection,
        contextTimezone: context?.timezone,
      }), of);
      return { measures: of, query: noted(query, of) };
    });
    // …and [#46444] one per end of a period a balance is taken at and filter of
    // its own: balances alike in both read the same rows there, so they share it.
    const ends = new Map<string, string[]>();
    for (const m of measures) {
      const balance = compiled.balances?.[m];
      if (!balance || axes.has(m)) continue;
      const key = `${balance.at}:${balance.dimension}:${measureFilterKey(compiled.measureFilters[m])}`;
      ends.set(key, [...(ends.get(key) ?? []), m]);
    }
    for (const of of ends.values()) {
      const balance = balanceQueryOf(
        compiled.cube, selection, compiled.balances[of[0]], of, compiled.filter,
        (dateRange) => inclusiveDayBounds(dateRange, timezone),
      );
      const own = compiled.measureFilters[of[0]];
      const query = withBalanceApplied(this.buildQuery(compiled, {
        measures: asked(of), dimensions, where: combineFilters(balance.where, own), selection: balance.selection,
        contextTimezone: context?.timezone,
      }));
      extras.push({ measures: of, query: own ? withMeasureFilterInWhere(query, of) : query });
      if (balances) for (const m of of) (balances.reads ??= {})[`${m}${suffix}`] = balance.read;
    }

    // Primary query: all other base measures in one pass. When there are none,
    // the supplementary queries build the grid.
    const primary = unfiltered.length > 0 || extras.length === 0;
    let result: AnalyticsResult;
    if (primary) {
      const query = noted(this.buildQuery(compiled, {
        measures: asked(unfiltered),
        dimensions,
        where: baseFilter,
        selection,
        contextTimezone: context?.timezone,
        window,
      }), unfiltered);
      const request: GroupCountRequest | undefined = groupCount ?? (wholeness ? {} : undefined);
      result = await read(request ? withGroupCountRequest(query, request) : query);
      if (wholeness && request) noteWholeRead(wholeness, request, result.rows);
    } else {
      result = { rows: [], fields: [] };
    }

    // The supplementary queries, merged by dimension key.
    const measureNames = new Set(measures);
    for (const [i, { measures: of, query: subQuery }] of extras.entries()) {
      const subRequest: GroupCountRequest | undefined = wholeness ? {} : undefined;
      const sub = await read(subRequest ? withGroupCountRequest(subQuery, subRequest) : subQuery);
      if (wholeness && subRequest) noteWholeRead(wholeness, subRequest, sub.rows);
      result.rows = mergeByDimensions(result.rows, sub.rows, rowKeyColumns(selection, dimensions), of);
      // #5537 — with NO primary query there is nothing carrying the grid's
      // DIMENSION descriptors: only MEASURE ones are appended below. The
      // dimension columns are still in every row (they are the merge key), so
      // the grid silently described only half of itself: a consumer reading
      // column metadata got no `label` and no `type` for the grouped column and
      // fell back to humanizing the raw key — "owner" where the dataset declares
      // "Owner". Adopt them from the FIRST supplementary result, which projects
      // exactly the same dimensions this pass groups by.
      //
      // Deliberately taken from the sub-result rather than re-derived from
      // `compiled.cube` here. `buildFieldMeta` (both strategies) and the
      // draft-preview evaluator are the three producers of this shape, and each
      // decides its own projected set — every `dimensions` entry plus each
      // granular `timeDimensions` entry not already among them (#4033's "one
      // definition, every consumer"). An executor-side reconstruction would be a
      // fourth copy of that rule, free to drift from the very rows it labels;
      // reading the sub-result makes the two paths converge BY CONSTRUCTION, on
      // whatever the active strategy projects. Non-measure entries only, so the
      // measure descriptor stays the one appended below.
      if (!primary && i === 0) {
        for (const f of sub.fields ?? []) {
          if (!measureNames.has(f.name)) result.fields.push(f);
        }
      }
    }
    // The filtered measures, then the balances not taken per bucket: each in the
    // order of the selection, whichever query answered them.
    for (const m of [...filtered, ...measures.filter((name) => compiled.balances?.[name] && !axes.has(name))]) {
      result.fields.push({ name: m, type: 'number' });
    }

    // [#46472] The openings of the balances per bucket: one read per measure
    // filter, whichever end each balance is taken at. They share one date.
    const openings = new Map<string, string[]>();
    for (const m of axes.keys()) {
      const key = measureFilterKey(compiled.measureFilters[m]);
      openings.set(key, [...(openings.get(key) ?? []), m]);
    }
    for (const of of openings.values()) {
      const axis = axes.get(of[0])!;
      const opening = balanceQueryOf(
        compiled.cube, selection, { ...compiled.balances[of[0]], at: 'start' }, of, compiled.filter,
        (dateRange) => inclusiveDayBounds(dateRange, timezone),
      );
      let before: Record<string, unknown>[] = [];
      if (opening.read.lower.length > 0) {
        const own = compiled.measureFilters[of[0]];
        const query = withBalanceApplied(this.buildQuery(compiled, {
          measures: asked(of), dimensions: dimensions.filter((d) => d !== axis.dimension),
          where: combineFilters(opening.where, own), selection: opening.selection, contextTimezone: context?.timezone,
        }));
        before = (await read(own ? withMeasureFilterInWhere(query, of) : query)).rows;
      }
      if (buckets) {
        buckets.of ??= { axis, period: balancePeriodDays(isDateColumn?.(axis.dimension) ? boundsAsWrittenDays(opening.read) : opening.read, timezone), columns: [] };
        for (const m of of) buckets.of.columns.push({ name: `${m}${suffix}`, at: compiled.balances[m].at, measure: m, openings: before });
      }
      if (balances) {
        for (const m of of) {
          (balances.reads ??= {})[`${m}${suffix}`] = {
            ...opening.read, at: compiled.balances[m].at,
            buckets: { granularity: axis.granularity, keyOf: (row) => row[axis.dimension] },
          };
        }
      }
    }

    return result;
  }

  /**
   * [#46472] The balances of a pass whose own date is a bucketed column of the
   * grid, each to that column. One date for all of them: two would each owe the
   * other's buckets a line for every one of their own.
   */
  private balanceAxes(
    compiled: CompiledDataset,
    selection: DatasetSelection,
    dimensions: string[],
    measures: string[],
  ): Map<string, BalanceAxis> {
    return balanceAxesOf(
      compiled.cube, compiled.balances, measures, rowKeyColumns(selection, dimensions),
      (d) => this.granularityOf(compiled, selection, d),
    );
  }

  /**
   * The selected dimensions the compiled cube types as `time`, in selection
   * order (#3916) — the axis {@link resolveOrdering} defaults to ascending.
   *
   * Membership is decided by the DIMENSION's declared type, not by whether the
   * selection happens to bucket it: a `date` dimension left ungranulated groups
   * raw timestamps, and those want chronological order every bit as much as
   * month buckets do. (Both sort correctly — `compareValues` compares Dates and
   * ISO strings chronologically, and bucket keys are minted sort-stable.)
   */
  private timeDimensionsOf(compiled: CompiledDataset, dimensions: string[]): string[] {
    return dimensions.filter((d) => compiled.cube.dimensions[d]?.type === 'time');
  }

  /**
   * The EFFECTIVE bucket size one dimension is grouped at for this selection,
   * or `undefined` when it is not a date dimension or nothing states a size (in
   * which case the runtime groups the raw column).
   *
   * One definition, two readers, deliberately: {@link buildQuery} uses it to
   * decide the `GROUP BY`, and {@link runCompare} uses it to realign the
   * comparison pass's bucket keys (#6007). Those two MUST agree — realigning
   * `month` keys a query grouped by `quarter` would move every comparison value
   * onto a bucket that does not exist — and the way to make them agree is to
   * have one of them, not two that look alike.
   */
  private granularityOf(
    compiled: CompiledDataset,
    selection: DatasetSelection,
    name: string,
  ): DateGranularityValue | undefined {
    const cd = compiled.cube.dimensions[name];
    if (cd?.type !== 'time') return undefined;
    return resolveDimensionGranularity(selection, name, declaredDefaultGranularity(cd));
  }

  /**
   * Whether this selection's answer gets its empty time buckets filled, and
   * over which window (#26893) — `undefined` when it does not.
   *
   * Filled: a grid with exactly ONE bucketed time dimension (bucketed by the
   * same {@link granularityOf} the `GROUP BY` reads). Two bucketed time axes
   * name no single axis to walk, and a raw-timestamp axis has no buckets.
   *
   * Not filled, because filling would change which rows the caller asked for:
   *   - a `limit` or `offset` — a top-N or a page is a choice OF rows, and an
   *     invented bucket would compete for its slots;
   *   - an `order` on anything but a dimension — a measure, a `__compare`
   *     column or a derived measure ranks rows, and a column of invented
   *     zeros reorders the ranking.
   *
   * A `compareTo` answer is filled by this same plan (#27111), and the
   * PRIMARY window decides the buckets: the plan reads the axis's own
   * `dateRange`, never the shifted one. It runs after the comparison merge —
   * when the axis is the anchor, {@link alignedCompareBucketKey} has already
   * restated the comparison rows in primary bucket keys — so every bucket
   * either window holds is a row already, left as the merge made it, and what
   * the fill adds is only a bucket empty in BOTH windows. {@link fillEmptyGroups}
   * then gives that row's `<measure>__compare` cells the empty values its
   * primary cells get, unless the compared window has no such bucket
   * (`compare-counterpart.ts`). An axis with no `dateRange` of its own (the anchor is
   * another, window-only dimension) gets its interior gaps filled, as a plain
   * series does. Every other guard holds for `compareTo` as for a plain series.
   *
   * The window is the axis's own `timeDimensions[].dateRange`, read in the
   * zone {@link buildQuery} resolves the query in (on a `date` column, the days
   * its bounds are written on), less what `runtimeFilter`
   * excludes on the same column. With no `dateRange`, each bound the
   * `runtimeFilter` states there is an edge (#44736, `filter-axis-bounds.ts`):
   * `{ $gte: '{12_months_ago}' }` fills from that month to the first one
   * returned, and past the last one returned nothing, since nobody stated an
   * end. Only the selection's own filter is read: the dataset's intrinsic
   * `filter` scopes every presentation of it and is no widget's period.
   */
  private timeBucketFillPlan(
    compiled: CompiledDataset,
    selection: DatasetSelection,
    dimensions: string[],
    order: Record<string, 'asc' | 'desc'> | undefined,
    context?: ExecutionContext,
    isDateColumn?: ComparisonReadRequest['isDateColumn'],
  ): TimeBucketFillPlan | undefined {
    if (selection.limit != null || selection.offset != null) return undefined;
    if (Object.keys(order ?? {}).some((key) => !dimensions.includes(key))) return undefined;
    const bucketed = dimensions.flatMap((d) => {
      const granularity = this.granularityOf(compiled, selection, d);
      return granularity ? [{ axis: d, granularity }] : [];
    });
    if (bucketed.length !== 1) return undefined;
    const [{ axis, granularity }] = bucketed;
    const td = (selection.timeDimensions ?? []).find((t) => t.dimension === axis && t.dateRange != null);
    const timezone = selection.timezone ?? context?.timezone ?? 'UTC';
    const dateColumn = isDateColumn?.(axis);
    const stated = axisBoundsStatedByFilter(selection.runtimeFilter, compiled.cube, axis, timezone, dateColumn);
    const window = td ? timeBucketFillWindow(td.dateRange, timezone, dateColumn) : undefined;
    return { axis, granularity, dimensions, stated, window: window && narrowDayWindow(window, stated) };
  }

  private buildQuery(
    compiled: CompiledDataset,
    opts: {
      measures: string[];
      dimensions: string[];
      where?: FilterCondition;
      selection: DatasetSelection;
      contextTimezone?: string;
      /**
       * Ordering/window to push DOWN into this query. Set only for a selection
       * the caller proved is a single self-sufficient query (see
       * `canPushDownWindow`); omitted for supplementary/compare sub-queries,
       * which must return their full grid for the merge.
       */
      window?: { order?: Record<string, 'asc' | 'desc'>; limit?: number; offset?: number };
    },
  ): AnalyticsQuery {
    const q: AnalyticsQuery = {
      cube: compiled.cube.name,
      measures: opts.measures,
      dimensions: opts.dimensions,
      // Precedence: explicit selection tz → request's reference tz
      // (ExecutionContext.timezone, ADR-0053 Phase 2) → UTC.
      timezone: opts.selection.timezone ?? opts.contextTimezone ?? 'UTC',
    };
    if (opts.where) q.where = opts.where as Record<string, unknown>;
    // Bucket selected date dimensions. Without this a date dimension groups by
    // the raw timestamp — one bucket per ROW, which is why a "new accounts by
    // month" bar chart drew one bar per account instead of one per month
    // (#3588).
    //
    // Granularity precedence, per dimension:
    //   1. a `granularity` already stated on that dimension's
    //      `selection.timeDimensions` entry — never overridden;
    //   2. `selection.dateGranularity` — the PRESENTATION's choice, so a widget
    //      can bucket by month without the dataset committing every consumer to
    //      that granularity;
    //   3. the dataset dimension's own default (the compiler lowers an explicit
    //      `dateGranularity` to a single-entry `granularities`; the 5-entry
    //      "all granularities" list means the dataset stated no default).
    //
    // Note the unit of precedence is the GRANULARITY, not the entry: a stated
    // `granularity` is never overridden, and an entry that states none does not
    // veto a bucket size the selection or the dataset supplies for a dimension
    // that IS being grouped. That is `resolveDimensionGranularity`'s job, and it
    // is unchanged — see `granularityFor` below.
    //
    // What an entry that carries only a `dateRange` decides is something else:
    // whether the dimension is grouped AT ALL (#5688). It is a WINDOW — a
    // filter, and a dashboard date-range picker is the usual source. A filter
    // removes rows; it does not add a grid column or split rows. Backfilling the
    // dataset's default bucket size onto such an entry turned "by Owner, this
    // quarter" into "by Owner × month": one extra column nobody selected, and
    // one row per owner PER MONTH, with a KPI card then reading the first of
    // them. So the backfill is scoped by {@link bucketsUnstatedEntry} to the
    // entries that are genuinely asking for a bucket.
    //
    // `compareTo` alignment survives that narrowing BY CONSTRUCTION, and this is
    // the pairing to keep in mind before widening or narrowing it again
    // (#3588/#4870 vs #5688 — the two demands meet exactly here):
    //
    //   - the comparison pass re-enters this method through `runMeasurePass`
    //     with the SAME `opts.dimensions` and the same `selection.dateGranularity`,
    //     differing only in the shifted `dateRange`. Both passes therefore reach
    //     the same verdict for the same entry, so the two grids are bucketed
    //     alike or not at all — never one of each, which is the state #4870
    //     fixed (a month-bucketed primary grid merged against raw-timestamp
    //     comparison rows shared no dimension key, and every `__compare` column
    //     came back empty);
    //   - an anchor that IS grouped (listed in `dimensions`, or carrying its own
    //     `granularity`) keeps its bucket on both passes — #3588/#4870 intact;
    //   - an anchor used only as a window is grouped on NEITHER pass, so it is
    //     not a column on either side and the two grids align on the dimensions.
    //
    // The merges key on what these entries make the query group by
    // ({@link rowKeyColumns}), so a bucket added here is part of the key.
    const selTimeDims = opts.selection.timeDimensions ?? [];
    const selDims = new Set(selTimeDims.map((t) => t.dimension));
    const groupedDims = new Set(opts.dimensions);
    const granularityFor = (name: string): string | undefined =>
      this.granularityOf(compiled, opts.selection, name);
    /**
     * Does a caller-supplied entry that stated NO granularity get one filled in?
     *
     * Only when the dimension is one of the grid dimensions this query groups
     * by: it is a column regardless, and leaving it unbucketed would group raw
     * timestamps — one bucket per row, the #3588 defect. An entry carrying its
     * own `granularity` never reaches here (nothing to fill in), and stays
     * grouped.
     *
     * Neither `selection.dateGranularity` nor the dataset dimension's own
     * `dateGranularity` is such a signal: each says how big a bucket is WHEN the
     * date is grouped, not that it is. Reading one as a request to group made a
     * date-range filter behave like a second GROUP BY (#5688, #46376): a widget
     * with `compareTo` sends its window beside its `dateGranularity`, whether or
     * not the date is among its dimensions.
     */
    const bucketsUnstatedEntry = (dimension: string): boolean => groupedDims.has(dimension);
    // Fill in a bucket size for caller-supplied entries that named none — for
    // the entries that are asking to be bucketed at all.
    const resolvedTimeDims = selTimeDims.map((t) => {
      if (t.granularity) return t;
      if (!bucketsUnstatedEntry(t.dimension)) return t;
      const granularity = granularityFor(t.dimension);
      return granularity ? { ...t, granularity } : t;
    });
    const explicitTimeDims: Array<{ dimension: string; granularity: string }> = [];
    for (const name of opts.dimensions) {
      if (selDims.has(name)) continue;
      const granularity = granularityFor(name);
      if (granularity) explicitTimeDims.push({ dimension: name, granularity });
    }
    const mergedTimeDims = [...resolvedTimeDims, ...explicitTimeDims];
    if (mergedTimeDims.length > 0) q.timeDimensions = mergedTimeDims as AnalyticsQuery['timeDimensions'];
    // Ordering/window: pushed down ONLY when the caller vouched for it. The
    // executor always re-applies both over the assembled grid, so omitting them
    // here costs correctness nothing — it only moves the work to memory.
    if (opts.window?.order && Object.keys(opts.window.order).length > 0) q.order = opts.window.order;
    if (opts.window?.limit != null) q.limit = opts.window.limit;
    if (opts.window?.offset != null) q.offset = opts.window.offset;
    return q;
  }

  private async runCompare(
    compiled: CompiledDataset,
    selection: DatasetSelection,
    measures: string[],
    dimensions: string[],
    baseFilter: FilterCondition | undefined,
    context?: ExecutionContext,
    wholeness?: WholeGridProof,
    comparison?: ComparisonReadRequest,
    balances?: BalanceReadRequest,
    notAdded?: ReadonlyMap<string, NotAddedReason>,
    /** [#46472] The current pass's balances per bucket; those of this pass join them when both read one period. */
    primaryBuckets?: { of?: BalanceBuckets },
    lines?: LinesOfTotals,
  ): Promise<{ rows: Record<string, unknown>[]; axis?: ComparedAxis }> {
    const cmp = selection.compareTo!;
    // `dimension` is optional since #5011; resolve it (or fail loudly) before
    // touching a window. Both the "which one?" and the "with a dateRange"
    // questions are answered in one place — see `resolveCompareDimension`.
    const dimension = resolveCompareDimension(selection);
    const td = (selection.timeDimensions ?? []).find((t) => t.dimension === dimension)!;
    // [commit 86c505286] The ARRAY arm goes through the one `explicitDateRangeWindow` every
    // face in this package calls. ⛔ What this replaced filled a missing upper
    // bound in from the lower one, so a one-element array silently became a
    // point window HERE while the primary pass it is compared against may have
    // read the same document as all of history.
    //
    // [#17973] The STRING arm is the CLOSED preset vocabulary, lowered by the one
    // shared `resolveAnalyticsDateRangeString` every other face calls and then
    // projected onto calendar days. ⛔ What this replaced was the
    // degenerate `[range, range]` fallback commit 0da638cd9 removed everywhere else: it
    // handed the preset NAME to this module's date parser, so `last_30_days` —
    // declared, honoured, and exactly what the schema tells an author to write —
    // came back as `DATASET_INVALID "invalid date in dateRange"`. A false
    // diagnostic on a valid input has no repair to send the author to.
    //
    // The timezone precedence is `buildQuery`'s, verbatim, so the comparison
    // window is resolved in the SAME calendar as the primary pass it is
    // compared against — a preset resolved here in UTC while the primary pass
    // read it in the org's zone would misalign the two grids by a day.
    //
    // [#18245] ⭐ And it is threaded a SECOND time, into the projection. Lowering
    // in the org's zone and then reading the resulting INSTANTS on the UTC
    // calendar reproduced the very misalignment the paragraph above prevents —
    // one day, in opposite directions either side of the meridian, under an
    // ordinary `200`. One zone, resolved once, carried to both steps.
    const timezone = selection.timezone ?? context?.timezone ?? 'UTC';
    // [#46033] And a THIRD time, for a window the caller wrote with instants.
    const keys = rowKeyColumns(selection, dimensions);
    const granularity = keys.includes(dimension)
      ? this.granularityOf(compiled, selection, dimension)
      : undefined;
    const bucketed = comparison?.bucketed ?? granularity !== undefined;
    if (comparison) comparison.bucketed = bucketed;
    const { dateRange: shifted, current, compared, origin } = comparedWindow(
      inclusiveDayBounds(td.dateRange as string | readonly unknown[], timezone), cmp.kind, timezone,
      (bounds) => shiftRange(bounds, cmp.kind),
      { dateColumn: comparison?.isDateColumn?.(dimension), wholeDays: bucketed },
    );
    const shiftedTd = (selection.timeDimensions ?? []).map((t) =>
      t.dimension === dimension ? { ...t, dateRange: shifted } : t,
    );
    // Run the SAME pass the current period ran, over the shifted window: same
    // measures, same dimensions, same base filter, and — since #4820 — the same
    // measure-scoped filters, applied by the same supplementary sub-queries.
    // Issuing one flat query here instead is what made `<measure>__compare`
    // report a different measure than the column beside it.
    //
    // Going through `runMeasurePass` (and so `buildQuery`) also keeps the
    // comparison pass bucketing its date dimensions EXACTLY like the primary
    // pass. Hand-rolling the query here skipped granularity resolution, so a
    // bucketed primary grid ("2026-04") was merged against raw-timestamp
    // comparison rows and no dimension key ever matched — every `__compare`
    // column came back empty. The shifted `timeDimensions` still win for their
    // own dimension (rule 1 of the precedence chain); `window` is deliberately
    // omitted — the comparison grid must stay whole for the merge.
    // [#45463] Each row's group as the grid keys it, and the bucket it was counted in.
    const groups = new Map<string, { bucket?: string }>();
    const buckets: { of?: BalanceBuckets } = {};
    const sub = await this.runMeasurePass(
      compiled,
      { ...selection, timeDimensions: shiftedTd },
      { measures, dimensions, baseFilter, wholeness, context, balances, suffix: '__compare', buckets, notAdded, lines, isDateColumn: comparison?.isDateColumn },
    );

    // #6007 — when the anchor is ALSO a grid dimension, the comparison rows key
    // to the SHIFTED buckets they were grouped into, and `mergeByDimensions`
    // keys on them: `2025-01` never equals `2026-01`, so every
    // comparison row was appended instead of merged and the grid came back with
    // twice the rows, a confident `0` in each, and the shifted buckets showing
    // as rows from outside the caller's own window. Restate each comparison
    // bucket key in current-period terms BEFORE the merge — see
    // {@link alignedCompareBucketKey} for the two shift-backs and for every
    // case it deliberately declines to align.
    //
    // Scoped to exactly the shape that is broken, and no wider:
    //   - the anchor must be a column the merge keys by: a GRID dimension, or a
    //     date bucketed by its own entry (#46402). A window-only anchor is not a
    //     column on either pass, so the two grids already align (#5688) and
    //     there is nothing to move;
    //   - it must be BUCKETED. An ungrouped date dimension groups raw
    //     timestamps, which are instants and not bucket keys — there is no
    //     "same bucket, one year on" for them, so they are left alone.
    // Both passes read the bucket size through the same `granularityOf`, so the
    // size realigned here (`granularity`, above) is by construction the size grouped by.

    // [#46472] A balance per bucket of the shifted date is added up in the shifted
    // window, before a bucket with no counterpart is dropped with its movement. On
    // any other date both passes read one period, so the grid is filled once, over
    // the buckets of both.
    const shiftsBalances = buckets.of !== undefined
      && cubeMemberColumn(compiled.cube, buckets.of.axis.dimension) === cubeMemberColumn(compiled.cube, dimension);
    // Under another name for that date the buckets are not aligned to the shifted
    // window: a movement reads 0 there, a balance would read a wrong figure.
    if (buckets.of && shiftsBalances && buckets.of.axis.dimension !== dimension) {
      const { axis, columns } = buckets.of;
      throw datasetInvalidError(
        `[dataset-executor] Balance measure${columns.length > 1 ? 's' : ''} ${columns.map((c) => `"${c.measure}"`).join(', ')} of dataset `
        + `"${compiled.cube.name}" cannot be compared over "${dimension}" while the selection is split by "${axis.dimension}": the two are `
        + `one date. Split by "${dimension}", or name "${axis.dimension}" in \`compareTo\` and in the period.`,
      );
    }
    if (buckets.of && shiftsBalances) {
      const columns = buckets.of.columns.map((c) => ({ ...c, name: c.measure }));
      fillBalances(sub.rows, { ...buckets.of, columns }, keys, BUCKET_CALENDAR, compiled.cube.name);
      if (granularity) {
        for (const { name } of buckets.of.columns) {
          const read = balances?.reads?.[name];
          if (read?.buckets) read.buckets = { ...read.buckets, keyOf: (row) => groups.get(dimensionKeyOf(row, keys))?.bucket };
        }
      }
    } else if (buckets.of) {
      primaryBuckets?.of?.columns.push(...buckets.of.columns);
    }

    // Rename measure columns to `<measure>__compare` so they merge alongside primary.
    // A comparison bucket with no counterpart in the current window is dropped:
    // its own key would merge it onto a bucket it was not aligned to, or append
    // it outside the window (see {@link NO_CURRENT_COUNTERPART}).
    const out: Record<string, unknown>[] = [];
    for (const row of sub.rows) {
      const renamed: Record<string, unknown> = {};
      for (const dim of keys) renamed[dim] = row[dim];
      if (granularity) {
        const aligned = alignedCompareBucketKey(row[dimension], granularity, cmp.kind, current, compared, origin);
        if (aligned === NO_CURRENT_COUNTERPART) continue;
        if (aligned != null) {
          renamed[dimension] = aligned;
          groups.set(dimensionKeyOf(renamed, keys), { bucket: row[dimension] as string });
        }
      } else {
        groups.set(dimensionKeyOf(renamed, keys), {});
      }
      for (const m of measures) renamed[`${m}__compare`] = row[m];
      out.push(renamed);
    }
    if (comparison && (granularity || !keys.includes(dimension))) {
      comparison.outcome = { dimension, dateRange: shifted, groupOf: (row) => groups.get(dimensionKeyOf(row, keys)) };
    }
    return {
      rows: out,
      ...(granularity
        ? { axis: { dimension, granularity, kind: cmp.kind, current, compared, origin, ordinalOfDay: bucketOrdinalOfDay } }
        : {}),
    };
  }
}

/**
 * Key segment for a dimension whose value is null/undefined (#4821).
 *
 * Every other segment {@link dimensionKeyOf} emits begins with a decimal digit
 * (its length prefix), so a segment beginning with anything else cannot be
 * produced by any real value — which is the entire requirement for a sentinel.
 *
 * `undefined` keys the same as `null` deliberately: a row that OMITS the column
 * and a row carrying an explicit null both mean "no value here", and drivers do
 * omit null columns from row objects. Splitting on that would re-introduce, one
 * level down, exactly the cross-query split this key exists to prevent.
 */
const NULL_DIMENSION_SEGMENT = '~';

/**
 * The composite index key for one row's dimension tuple — **length-prefixed**,
 * so no two distinct tuples can share a key and no character is reserved
 * (#4821).
 *
 * ## What was actually wrong
 *
 * The previous key was `dimensions.map((d) => String(row[d] ?? '')).join(SOH)`,
 * where SOH was a **raw U+0001 byte written literally into the source**. #4821
 * was filed against it reading `join('')`, because a raw control byte renders as
 * nothing — in a terminal, in a GitHub issue body, and in this file. So the
 * headline defect it reports (`['ab','c']` and `['a','bc']` both keying `"abc"`)
 * did not in fact reproduce: the separator was present, merely invisible. Two
 * things did:
 *
 *  1. `?? ''` keys a genuinely NULL dimension identically to an empty-string
 *     one, so "unassigned" merges into "blank" — one real group absorbing
 *     another's measures, silently, which is the outcome #4821 describes,
 *     reached through its second mechanism rather than its first.
 *  2. A single-character separator is unambiguous only while no dimension VALUE
 *     contains that character. Dimension values are user data (text fields,
 *     imported records), so that is an assumption, not a guarantee — and it
 *     fails exactly as silently as the issue predicted.
 *
 * A length prefix settles (2) by construction — `2:ab1:c` and `1:a2:bc` differ
 * for every possible input, nothing is reserved, and no invisible byte is left
 * in the source for the next reader to misread (this comment's own issue was
 * filed because of one). (1) is settled separately and explicitly, by
 * {@link NULL_DIMENSION_SEGMENT}.
 *
 * ## Why each segment is still `String()`-coerced
 *
 * Deliberately — and it is NOT the trade-off {@link rebucketCrossObject} makes
 * one file over, whose key JSON-encodes each part. That function re-buckets the
 * rows of ONE aggregate result: every value in a column came back from a single
 * query and so carries a single JS type, which makes JSON free there and buys a
 * real distinction (the empty bucket `null` vs. the literal string `"null"`).
 *
 * This key does the opposite job — it ALIGNS rows across **different queries**:
 * the primary pass against each measure-scoped supplementary pass, and (since
 * #4870) the current window against the shifted `compareTo` window, which now
 * fans out per measure the same way. Nothing guarantees two queries type the
 * same group identically, and {@link compareValues} records this executor's own
 * encounter with it: "numeric strings, which is how some drivers return SUM
 * results". `String()` per segment is what keys numeric `1` and string `'1'` the
 * same, so such rows keep merging. A `JSON.stringify` key renders them `1` vs
 * `"1"` and would split a group that merges correctly today — trading one silent
 * defect for a new one. Pinned by test; do not "simplify" it away.
 */
function dimensionKeyOf(row: Record<string, unknown>, dimensions: string[]): string {
  let key = '';
  for (const d of dimensions) {
    const value = row[d];
    if (value == null) {
      key += NULL_DIMENSION_SEGMENT;
      continue;
    }
    const s = String(value);
    key += `${s.length}:${s}`;
  }
  return key;
}

/** The bucket calendar and row key `balance-buckets.ts` fills by: the ones every other pass here uses. */
const BUCKET_CALENDAR: BucketCalendar = {
  ordinalOfDay: bucketOrdinalOfDay, keyAtOrdinal: bucketKeyAtOrdinal, rowKeyOf: dimensionKeyOf,
};

/**
 * The columns that tell one row of a pass from another: the pass's dimensions,
 * and the bucket of each `timeDimensions` entry that states its own
 * `granularity` on a date not among them (#46402). That date is grouped by, so
 * a merge keyed on the dimensions alone finds several rows for one key and puts
 * the number on whichever of them the database returned last.
 *
 * {@link projectedDimensions} is the query's own rule for what it groups by.
 */
function rowKeyColumns(selection: DatasetSelection, dimensions: string[]): string[] {
  return projectedDimensions({ measures: [], dimensions, timeDimensions: selection.timeDimensions });
}

/**
 * Left-merge `extra` rows onto `base` rows by their dimension-key tuple,
 * copying the listed value columns. Rows in `extra` with no base match are
 * appended (outer-ish merge so comparison-only buckets still surface).
 *
 * Rows are matched by {@link dimensionKeyOf} — read its notes before changing
 * how the key is built. Both the ambiguity it removes and the type coercion it
 * keeps are load-bearing, and both fail silently when got wrong.
 */
export function mergeByDimensions(
  base: Record<string, unknown>[],
  extra: Record<string, unknown>[],
  dimensions: string[],
  valueColumns: string[],
): Record<string, unknown>[] {
  const keyOf = (row: Record<string, unknown>) => dimensionKeyOf(row, dimensions);
  const index = new Map<string, Record<string, unknown>>();
  for (const row of base) index.set(keyOf(row), row);

  for (const row of extra) {
    const key = keyOf(row);
    const target = index.get(key);
    if (target) {
      for (const c of valueColumns) target[c] = row[c];
    } else {
      const fresh: Record<string, unknown> = {};
      for (const d of dimensions) fresh[d] = row[d];
      for (const c of valueColumns) fresh[c] = row[c];
      index.set(key, fresh);
      base.push(fresh);
    }
  }
  return base;
}
