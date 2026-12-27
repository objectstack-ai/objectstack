// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The roll-up `summary` core: what a roll-up IS (the descriptor), what it reads
 * over an empty child collection, and how ONE descriptor's value is computed
 * for ONE parent.
 *
 * Lifted out of `engine.ts` verbatim by #6063 for a single reason: the one-off
 * backfill of pre-#6013 `NULL` rows (`os migrate summary-nulls`) must write the
 * value the engine itself would write — not a second implementation that agrees
 * today. Three call sites now share this file:
 *
 *   1. {@link ObjectQL.initializeSummaryFields} — the insert-time seed (#5749 /
 *      PR #6013): a brand-new parent starts at {@link summaryEmptySetValue}.
 *   2. `ObjectQL.recomputeSummaries` — the child-write recompute: aggregate,
 *      then the same empty-set fallback.
 *   3. `backfillSummaryNulls` (`./summary-backfill.js`, #6063) — the existing
 *      rows the insert-time seed structurally cannot reach.
 *
 * The same reasoning `scan-value-shapes.ts` gives for importing the write-path
 * predicate applies here: a second "what does this roll-up equal" drifting by
 * one clause would let a migration write values the engine then disagrees with
 * on the next child write — a column that changes under a user who changed
 * nothing.
 */

import { ROLLUP_AGGREGATE_OPTION } from './record-currency-aggregate-door.js';

/** A roll-up `summary` field on a parent object that aggregates a child. */
export interface SummaryDescriptor {
  parentObject: string;
  summaryField: string;
  /**
   * The child object aggregated — `summaryOperations.object`.
   *
   * [#6063] Present on the descriptor itself so the PARENT-side view is usable
   * on its own. The child-side index is keyed by this name, so the recompute
   * path never needed it as a field; the backfill iterates parents and does.
   */
  childObject: string;
  /** FK field on the child pointing back to the parent. */
  fkField: string;
  fn: 'count' | 'sum' | 'min' | 'max' | 'avg';
  /**
   * Child field aggregated — `summaryOperations.field`. Absent on a `count`,
   * which counts the child rows and reads no field (the spec's
   * `summaryFunctionReadsField`); every other function carries one.
   */
  sourceField?: string;
  /**
   * Optional predicate (a query `where` FilterCondition) restricting which child
   * rows are aggregated. ANDed with the parent-FK match when the aggregate runs.
   * Undefined ⇒ aggregate every child of the parent.
   */
  filter?: Record<string, unknown>;
}

/**
 * The value a roll-up summary takes over an **empty** child collection (#5749).
 *
 * `count` and `sum` are defined on the empty set — zero children is zero, not
 * "unknown" — while `min`/`max`/`avg` are not, so those stay `null`. This is the
 * ONE place that list is written down: {@link aggregateSummaryValue} uses it for
 * the post-aggregate fallback (an aggregate over no rows returns
 * `null`/`undefined` on every driver), `ObjectQL.initializeSummaryFields` uses
 * it to seed a brand-new parent row with the same value the first recompute
 * would have produced, and `backfillSummaryNulls` (#6063) reads it to decide
 * which columns a stored `NULL` is even a defect in. Three sites, one list — a
 * parent that has never had a child and a parent whose last child was deleted
 * are the SAME logical state and must read the same value.
 */
export function summaryEmptySetValue(fn: SummaryDescriptor['fn']): number | null {
  return fn === 'count' || fn === 'sum' ? 0 : null;
}

/**
 * Does a stored `null` in this roll-up's column mean "never computed"?
 *
 * Only for the functions that HAVE an empty-set value: a `null` `count`/`sum`
 * is a hole (the correct value is 0 or the real aggregate), while a `null`
 * `min`/`max`/`avg` is the legitimate reading of "no child rows" and must be
 * left exactly as it is. #6063's scope narrowing is this predicate, and it is
 * derived from {@link summaryEmptySetValue} rather than re-listing the
 * functions, so the two can never disagree.
 */
export function summaryNullIsBackfillable(fn: SummaryDescriptor['fn']): boolean {
  return summaryEmptySetValue(fn) !== null;
}

/**
 * The engine surface one roll-up aggregate needs — deliberately the single
 * verb, so nothing here can write.
 */
export interface SummaryAggregateEngine {
  aggregate(object: string, query: any, options?: any): Promise<any[]>;
}

/**
 * Compute ONE roll-up descriptor's value for ONE parent id.
 *
 * The parent-FK match is ANDed with the descriptor's optional predicate so only
 * matching child rows are aggregated (e.g. sum receipts where
 * `{ status: 'received' }`), and an aggregate over no rows — `null`/`undefined`
 * on every driver — falls back to {@link summaryEmptySetValue}.
 *
 * Driver-agnostic by construction: it speaks the engine's aggregate contract,
 * never SQL, so a deployment on any driver gets the same value (#6063 ruling 3).
 */
export async function aggregateSummaryValue(
  engine: SummaryAggregateEngine,
  desc: SummaryDescriptor,
  parentId: string,
  execCtx?: unknown,
): Promise<unknown> {
  const fkMatch = { [desc.fkField]: parentId };
  // [ADR-0144 D6, amended] The channel claims "these rows are one parent's",
  // so it rides only an equality on one concrete id. This function is a public
  // export: a `parentId` that is an operator object (`{ $ne: null }`) or an
  // empty value would turn the one-parent premise into a sum across parents,
  // so such a call asks the aggregate as any caller does, and the
  // record-currency door judges it as it judges any caller.
  const id: unknown = parentId;
  const oneParent = (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id));
  const where = desc.filter ? { $and: [fkMatch, desc.filter] } : fkMatch;
  const rows = await engine.aggregate(desc.childObject, {
    where,
    aggregations: [{
      function: desc.fn,
      ...(desc.fn === 'count' ? {} : { field: desc.sourceField }),
      alias: 'value',
    }],
    context: execCtx,
  // [ADR-0144 D6, amended] The rows are one parent's, through `fkField`: a
  // child amount that follows that parent's currency through it is one
  // currency, which the record-currency door admits on this channel alone.
  }, oneParent ? { [ROLLUP_AGGREGATE_OPTION]: desc.fkField } : undefined);
  const value = rows?.[0]?.value;
  return value == null ? summaryEmptySetValue(desc.fn) : value;
}

/**
 * [#46215] {@link aggregateSummaryValue} of several descriptors for ONE parent,
 * in one aggregate. `descs` read the same rows ({@link summaryRowsKey}); the
 * values come back in their order.
 */
export async function aggregateSummaryValuesTogether(
  engine: SummaryAggregateEngine,
  descs: readonly SummaryDescriptor[],
  parentId: string,
  execCtx?: unknown,
): Promise<unknown[]> {
  const [{ childObject, fkField, filter }] = descs as [SummaryDescriptor];
  const fkMatch = { [fkField]: parentId };
  const rows = await engine.aggregate(childObject, {
    where: filter ? { $and: [fkMatch, filter] } : fkMatch,
    aggregations: descs.map((desc, at) => ({
      function: desc.fn,
      ...(desc.fn === 'count' ? {} : { field: desc.sourceField }),
      alias: `value_${at}`,
    })),
    context: execCtx,
  }, { [ROLLUP_AGGREGATE_OPTION]: fkField });
  return descs.map((desc, at) => rows?.[0]?.[`value_${at}`] ?? summaryEmptySetValue(desc.fn));
}

/** The same for two descriptors that aggregate the same child rows of a parent. */
export const summaryRowsKey = (desc: SummaryDescriptor): string =>
  JSON.stringify([desc.childObject, desc.fkField, desc.filter ?? null]);

/**
 * The most parent ids one grouped roll-up aggregate names in its `$in`. A
 * batch touching more parents asks one grouped aggregate per chunk, so the
 * bound-parameter count of a statement stays far below every dialect's limit
 * (SQLite 32766, PostgreSQL 65535) whatever the batch size.
 */
export const SUMMARY_GROUPED_AGGREGATE_CHUNK = 500;

/**
 * Compute ONE roll-up descriptor's value for EVERY parent id a batch touched,
 * in one grouped aggregate per {@link SUMMARY_GROUPED_AGGREGATE_CHUNK} ids
 * (`where fk in (…) group by fk`), instead of one aggregate per parent.
 *
 * The value each parent gets is the value {@link aggregateSummaryValue} gives
 * it alone: the same function over the same rows — the parent-FK match ANDed
 * with the descriptor's optional predicate — and the same empty-set fallback
 * for a parent no row matched, which a grouped aggregate answers by leaving
 * its group out. Keys of the answer are the ids as handed in.
 *
 * [ADR-0144 D6, amended] Every group is one parent's rows, through `fkField`,
 * so the roll-up channel rides this aggregate as it rides the one-parent one:
 * grouped by the master_detail, a child amount that follows its parent's
 * currency is one currency per group. It rides only when every id is one
 * concrete id, for the reason {@link aggregateSummaryValue} gives.
 */
export async function aggregateSummaryValues(
  engine: SummaryAggregateEngine,
  desc: SummaryDescriptor,
  parentIds: readonly string[],
  execCtx?: unknown,
): Promise<Map<string, unknown>> {
  const found = new Map<string, unknown>();
  // The aggregate's alias must not be the group key's name, or the two
  // columns of one answer row would collide.
  const alias = desc.fkField === 'value' ? 'summary_value' : 'value';
  for (let start = 0; start < parentIds.length; start += SUMMARY_GROUPED_AGGREGATE_CHUNK) {
    const chunk = parentIds.slice(start, start + SUMMARY_GROUPED_AGGREGATE_CHUNK);
    const concrete = chunk.every((id: unknown) => (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id)));
    const fkMatch = { [desc.fkField]: { $in: chunk } };
    const where = desc.filter ? { $and: [fkMatch, desc.filter] } : fkMatch;
    const rows = await engine.aggregate(desc.childObject, {
      where,
      groupBy: [desc.fkField],
      aggregations: [{
        function: desc.fn,
        ...(desc.fn === 'count' ? {} : { field: desc.sourceField }),
        alias,
      }],
      context: execCtx,
    }, concrete ? { [ROLLUP_AGGREGATE_OPTION]: desc.fkField } : undefined);
    for (const row of rows ?? []) {
      const key = row?.[desc.fkField];
      if (key == null || key === '') continue;
      found.set(String(key), row?.[alias]);
    }
  }
  const values = new Map<string, unknown>();
  for (const id of parentIds) {
    const value = found.get(String(id));
    values.set(id, value == null ? summaryEmptySetValue(desc.fn) : value);
  }
  return values;
}

/**
 * [#26950] The matched rows a predicate delete hands the recompute, less every
 * foreign key that names a row the same delete removed.
 *
 * A roll-up over its own object (a `summary` aggregating `object` through a
 * self-reference) can name, from one matched row, a parent that is itself a
 * matched row. That parent is gone after the delete, so it has no roll-up left
 * to recompute, and asking would answer not-found for a row the delete itself
 * took: a `SummaryRecomputeError` on a delete that succeeded. The by-id delete
 * never meets this, because it deletes one row and its children's own deletes
 * recompute it while it still exists. Only self-referencing descriptors are
 * touched; every other foreign key is handed over as read.
 */
export function withoutDeletedSelfParents(
  object: string,
  rows: Array<Record<string, unknown>>,
  deletedIds: ReadonlyArray<string | number>,
  descriptors: readonly SummaryDescriptor[],
): Array<Record<string, unknown>> {
  const selfKeys = descriptors.filter((desc) => desc.parentObject === object).map((desc) => desc.fkField);
  if (selfKeys.length === 0 || deletedIds.length === 0) return rows;
  const gone = new Set(deletedIds.map(String));
  return rows.map((row) => {
    let out = row;
    for (const key of selfKeys) {
      const v = row?.[key];
      if (v != null && gone.has(String(v))) {
        if (out === row) out = { ...row };
        out[key] = null;
      }
    }
    return out;
  });
}
