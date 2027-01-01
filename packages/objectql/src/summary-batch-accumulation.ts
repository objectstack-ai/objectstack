// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25579] Batch equals one-by-one, for a child rule that reads a parent
 * roll-up `summary` one hop through a reference (ruling 6377847361, letter C:
 * 「批量等于逐条，并发不保证」).
 *
 * ## The hole this closes
 *
 * A bulk insert resolves the related rows its predicate rules read ONCE for
 * the whole batch (`resolvePredicateRelated`), and the roll-up recompute runs
 * once AFTER the batch is written. So every row of one batch read the parent's
 * summary as it stood before the batch: "each supplier has at most one primary
 * contact" (`record.is_primary == true && record.supplier.primary_contact_count
 * > 0`) refused a second primary written one by one and admitted two written
 * in one import.
 *
 * ## What this does
 *
 * Accumulates, IN MEMORY, the rows of the batch the rules have already
 * admitted, per roll-up descriptor and per parent id, and overlays each later
 * row's related binding with the summary value those rows move it to — the
 * value the recompute would have written had the earlier rows been inserted
 * one at a time. ⛔ Nothing here reads the database: the stored row the hop
 * resolved is the base, and the batch's own admitted rows are the delta.
 *
 * - A row the rules REFUSE is never accepted, so it moves nothing a later row
 *   reads. The batch's success semantics (which rows land, which error) are
 *   the engine's, unchanged; only the value the rule reads moves.
 * - The summary's `filter` is evaluated on the new row by the in-memory
 *   aggregation's own walker ({@link matchesAggregationFilter}), so a row the
 *   filter excludes counts for nothing, as it counts for nothing in the
 *   recompute.
 * - [#34466] The same value reaches a field-level `parent.` predicate
 *   (`requiredWhen: parent.line_count >= 3`): the master-detail header it
 *   reads is one row, not a related binding, and {@link
 *   BatchSummaryAccumulator.overlayRow} overlays it the same way. An unbound
 *   header stays unbound.
 *
 * ## Which roll-ups accumulate exactly
 *
 * `count`, and `sum` / `min` / `max` over number values: each is a function of
 * the stored value and the new rows alone. These do NOT, and keep reading the
 * stored value, as before:
 *
 * - `avg` — the stored average does not say how many rows it averages.
 * - `sum` / `min` / `max` meeting a value that is not a number (a date, a
 *   text), or a stored value that is not one.
 * - a summary whose `filter` reads through another reference, in either
 *   spelling (a dotted path, or the nested one-level form
 *   `{ account: { status: 'x' } }`): the new row does not carry the related
 *   record. Or one the walker refuses.
 *
 * [#34821] A formula or stored computed field of the parent calculated from
 * an accumulated roll-up (`remaining = budget - total`) is computed again
 * over the moved values, as the recompute's write and the next read compute
 * it one by one: the caller hands the accumulator what computes them
 * ({@link BatchSummaryAccumulator.setDependents}), the same
 * {@link SummaryDependents} the predicate update's fold below reads.
 *
 * Concurrent writes are out of scope: two batches in flight each read the
 * stored value they started from.
 */

import { decimalTotal } from '@objectstack/core';
import type { SummaryAggregateEngine, SummaryDescriptor } from './summary-aggregate.js';
import { SUMMARY_GROUPED_AGGREGATE_CHUNK, summaryEmptySetValue } from './summary-aggregate.js';
import { ROLLUP_AGGREGATE_OPTION } from './record-currency-aggregate-door.js';
import { declaredFieldClasses, declaredJsonStoredFields, matchesAggregationFilter } from './having-filter.js';
import type { RelatedFieldBinding, RelatedRecordBinding } from './validation/rule-validator.js';
import { isNoOperatorObject } from './no-operator-object-door.js';
import { FILTER_TOKEN_WRAPPED_RE } from '@objectstack/spec/data';
import { selectedStoredColumns } from './declared-read-columns.js';
import { isFederatedObject } from './federated-object.js';
import { planStoredExpressions, storedExpressionsReading } from './engine-top-level.js';
import { baseQuantitiesTouched, baseQuantityOutputs, planBaseQuantities } from './base-quantity-projection.js';
import { homeAmountOutputs, homeAmountsTouched, planHomeAmounts } from './home-amount-projection.js';

/** One parent's delta from the batch's admitted rows, for one descriptor. */
interface ParentDelta {
  count: number;
  /** [#47904] Added as the recompute adds: `0.7` and `0.1` are `0.8`. */
  sum: ReturnType<typeof decimalTotal>;
  min: number | undefined;
  max: number | undefined;
}

export interface BatchSummaryAccumulator {
  /**
   * The binding a row's rules read: `binding` with every related row that is a
   * roll-up's parent carrying the summary value the batch's admitted rows move
   * it to. Copies; the shared binding is never mutated. A binding no admitted
   * row moves is returned as it is.
   */
  overlay(binding: RelatedRecordBinding | undefined): RelatedRecordBinding | undefined;
  /**
   * [#34466] `row`, a stored row of `object`, carrying the summary values the
   * batch's admitted rows move it to: the master-detail header a field-level
   * `parent.` predicate (`requiredWhen`) reads, which reaches the rules as one
   * row and not as a related binding. A copy; `row` itself is never mutated.
   * A row no admitted row moves, and an unbound header (`null` /
   * `undefined`, the fail-closed signal), are returned as they are.
   *
   * [#34821] `visible`, when given, names the only columns of `row` the
   * reader was served (the insert preview's caller-visible header): no other
   * column is moved or computed onto the copy, so it reads as served — the
   * same at every row — and decides nothing it did not decide at the first.
   * A roll-up the reader was not served is still moved, from the stored
   * parent, for the visible fields calculated from it.
   */
  overlayRow<R extends Record<string, unknown> | null | undefined>(object: string, row: R, visible?: ReadonlySet<string>): R;
  /** Count `row` in. Call it only once the row's rules have admitted it. */
  accept(row: Record<string, unknown>): void;
  /**
   * [#34821] The roll-ups this accumulator moves whose parent object is one of
   * `objects` (the parents the batch's rules read), per parent object: their
   * fields and the parents `rows` name. What {@link setDependents} is loaded
   * for.
   */
  foldedSummaries(rows: readonly unknown[], objects: ReadonlySet<string>): Map<string, { fields: Set<string>; parentIds: Set<string> }>;
  /** [#34821] Hand the accumulator what computes a parent's fields calculated from its moved roll-ups ({@link SummaryDependents}). */
  setDependents(dependents: SummaryDependents): void;
}

const ACCUMULABLE: ReadonlySet<SummaryDescriptor['fn']> = new Set(['count', 'sum', 'min', 'max']);

/** Does the filter name a dotted path anywhere — a read through another reference? */
function filterNamesDottedPath(cond: unknown): boolean {
  if (Array.isArray(cond)) return cond.some(filterNamesDottedPath);
  if (!cond || typeof cond !== 'object') return false;
  for (const [key, value] of Object.entries(cond as Record<string, unknown>)) {
    if (!key.startsWith('$') && key.includes('.')) return true;
    if (key === '$and' || key === '$or' || key === '$not') {
      if (filterNamesDottedPath(value)) return true;
    }
  }
  return false;
}

/**
 * [#34465] Does the filter read through a reference anywhere, in either
 * spelling: a dotted path (`{ 'account.kind': 'x' }`), or the nested
 * one-level form (`{ account: { status: 'x' } }`, a plain object holding a
 * key that is no operator beneath a field), which is the form a summary
 * filter reads a related record with. The in-memory walker does not refuse
 * the nested form: it compares the row's scalar id with the object and
 * answers "no match" for every state, so the predicate update's fold must
 * leave such a roll-up out before any statement, as it leaves the dotted one.
 */
function filterReadsThroughReference(cond: unknown): boolean {
  if (filterNamesDottedPath(cond)) return true;
  if (Array.isArray(cond)) return cond.some(filterReadsThroughReference);
  if (!cond || typeof cond !== 'object') return false;
  for (const [key, value] of Object.entries(cond as Record<string, unknown>)) {
    if (key === '$and' || key === '$or' || key === '$not') {
      if (filterReadsThroughReference(value)) return true;
      continue;
    }
    if (key.startsWith('$')) continue;
    // An empty object beneath a field is the nested form too, as the engine reads it (`isNoOperatorObject`).
    if (isNoOperatorObject(value)) return true;
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
      && Object.keys(value).some((inner) => !inner.startsWith('$'))) return true;
  }
  return false;
}

/** A single reference id, or `undefined` for an empty or multi-value slot. */
function singleId(value: unknown): string | undefined {
  if (value == null || value === '' || Array.isArray(value) || typeof value === 'object') return undefined;
  return String(value);
}

/**
 * The accumulator for one bulk insert of `childObject`, or `undefined` when
 * no roll-up aggregates it exactly — the common case, which then pays nothing.
 *
 * `descriptors` are the roll-ups that aggregate `childObject` (the engine's
 * child-side summary index); `childFields` is its declared field map, read for
 * the filter walker's temporal and JSON-stored column rules.
 */
export function createBatchSummaryAccumulator(
  descriptors: readonly SummaryDescriptor[],
  childFields: unknown,
): BatchSummaryAccumulator | undefined {
  // [#34821] The screen the predicate update's fold applies: a filter reading
  // through a reference in the nested form is no more exact than a dotted one.
  const live = descriptors.filter((d) => ACCUMULABLE.has(d.fn) && !filterReadsThroughReference(d.filter));
  if (live.length === 0) return undefined;
  const classes = declaredFieldClasses(childFields);
  const jsonStored = declaredJsonStoredFields(childFields);
  /** Descriptor → parent id → delta. A descriptor that met a value it cannot accumulate is dropped. */
  const deltas = new Map<SummaryDescriptor, Map<string, ParentDelta>>();
  const dropped = new Set<SummaryDescriptor>();

  let dependents: SummaryDependents | undefined;

  const accept = (row: Record<string, unknown>): void => {
    for (const desc of live) {
      if (dropped.has(desc)) continue;
      const parentId = singleId(row[desc.fkField]);
      if (parentId === undefined) continue;
      if (desc.filter) {
        let matched: boolean;
        try {
          matched = matchesAggregationFilter(row, desc.filter as any, 0, classes, jsonStored);
        } catch {
          // The walker refuses this filter: no exact answer, so this roll-up
          // keeps reading the stored value for the rest of the batch.
          dropped.add(desc);
          continue;
        }
        if (!matched) continue;
      }
      let value: number | undefined;
      if (desc.fn !== 'count') {
        // A non-count roll-up always names its field (the spec refuses one
        // without); a definition that reached the registry without it reads
        // no value, as an absent column would.
        const raw = desc.sourceField === undefined ? undefined : row[desc.sourceField];
        if (raw == null) continue; // an aggregate skips a null, as SQL does
        if (typeof raw !== 'number' || !Number.isFinite(raw)) { dropped.add(desc); continue; }
        value = raw;
      }
      let byParent = deltas.get(desc);
      if (!byParent) deltas.set(desc, (byParent = new Map()));
      const delta = byParent.get(parentId) ?? { count: 0, sum: decimalTotal(), min: undefined, max: undefined };
      delta.count += 1;
      if (value !== undefined) {
        delta.sum.add(value);
        delta.min = delta.min === undefined ? value : Math.min(delta.min, value);
        delta.max = delta.max === undefined ? value : Math.max(delta.max, value);
      }
      byParent.set(parentId, delta);
    }
    // [#34821] One by one, the recompute writes every parent the row names
    // after its insert; the next write starts from the row that write stored.
    if (!dependents?.advance) return;
    const named = new Map<string, { object: string; parentId: string }>();
    for (const desc of live) {
      const parentId = singleId(row[desc.fkField]);
      if (parentId !== undefined) named.set(`${desc.parentObject}|${parentId}`, { object: desc.parentObject, parentId });
    }
    for (const { object, parentId } of named.values()) {
      const values = movedOf(object, parentId);
      if (values) dependents.advance(object, parentId, values);
    }
  };

  /** The summary value `stored` moves to under `delta`, or `undefined` when it cannot be said exactly. */
  const moved = (desc: SummaryDescriptor, stored: unknown, delta: ParentDelta): number | undefined => {
    const base = stored == null ? summaryEmptySetValue(desc.fn) : stored;
    if (base !== null && (typeof base !== 'number' || !Number.isFinite(base))) return undefined;
    switch (desc.fn) {
      case 'count': return (base ?? 0) + delta.count;
      case 'sum': return decimalTotal([base ?? 0, delta.sum.sum()]).sum();
      case 'min': return delta.min === undefined ? (base ?? undefined) : base === null ? delta.min : Math.min(base, delta.min);
      case 'max': return delta.max === undefined ? (base ?? undefined) : base === null ? delta.max : Math.max(base, delta.max);
      default: return undefined;
    }
  };

  /**
   * The summary values the admitted rows move parent `parentId` (a row of
   * `object`) to, or `undefined` when none moves. Each is moved from the value
   * `row` carries, or, for a roll-up `row` was not handed or not served
   * (`visible`), and for no row, from the stored parent the dependents read:
   * both are read before the batch writes anything.
   */
  const movedOf = (object: string, parentId: string, row?: Record<string, unknown>, visible?: ReadonlySet<string>): Record<string, number> | undefined => {
    const stored = dependents?.stored?.(object, parentId);
    let out: Record<string, number> | undefined;
    for (const [desc, byParent] of deltas) {
      if (dropped.has(desc) || desc.parentObject !== object) continue;
      const delta = byParent.get(parentId);
      if (!delta) continue;
      const carried = row !== undefined && desc.summaryField in row && (!visible || visible.has(desc.summaryField));
      const from = carried ? row : stored && desc.summaryField in stored ? stored : undefined;
      if (!from) continue;
      const value = moved(desc, from[desc.summaryField], delta);
      if (value === undefined) continue;
      (out ??= {})[desc.summaryField] = value;
    }
    return out;
  };

  /** A copy of `row` (a stored row of `object`) with every summary the admitted rows move, or `undefined` when none moves. */
  const patchRow = (object: string, row: Record<string, unknown>, visible?: ReadonlySet<string>): Record<string, unknown> | undefined => {
    const parentId = singleId(row.id);
    if (parentId === undefined) return undefined;
    const values = movedOf(object, parentId, row, visible);
    if (!values) return undefined;
    /** A column the reader was handed, and (with `visible`) served. */
    const served = (field: string): boolean => field in row && (!visible || visible.has(field));
    let patched: Record<string, unknown> | undefined;
    for (const [field, value] of Object.entries(values)) {
      if (!served(field)) continue; // the reader was not handed this roll-up
      patched ??= { ...row };
      patched[field] = value;
    }
    // [#34821] A formula or stored computed field of the parent calculated
    // from a moved roll-up is computed again with the moved values, as the
    // predicate update's fold computes it.
    const computed = dependents?.(object, parentId, values);
    if (computed) {
      for (const [field, value] of Object.entries(computed)) {
        if (!served(field)) continue;
        patched ??= { ...row };
        patched[field] = value;
      }
    }
    return patched;
  };

  const overlay = (binding: RelatedRecordBinding | undefined): RelatedRecordBinding | undefined => {
    if (!binding || deltas.size === 0) return binding;
    let out: Record<string, RelatedFieldBinding> | undefined;
    for (const [fk, entry] of Object.entries(binding)) {
      const related = entry.row;
      if (!related) continue;
      const patched = patchRow(entry.object, related);
      if (patched) {
        out ??= { ...binding };
        out[fk] = { ...entry, row: patched };
      }
    }
    return out ?? binding;
  };

  const overlayRow = <R extends Record<string, unknown> | null | undefined>(object: string, row: R, visible?: ReadonlySet<string>): R => {
    if (!row || deltas.size === 0) return row;
    return (patchRow(object, row, visible) as R | undefined) ?? row;
  };

  const foldedSummaries = (rows: readonly unknown[], objects: ReadonlySet<string>): Map<string, { fields: Set<string>; parentIds: Set<string> }> => {
    const out = new Map<string, { fields: Set<string>; parentIds: Set<string> }>();
    for (const desc of live) {
      if (!objects.has(desc.parentObject)) continue;
      let entry = out.get(desc.parentObject);
      if (!entry) out.set(desc.parentObject, (entry = { fields: new Set(), parentIds: new Set() }));
      entry.fields.add(desc.summaryField);
      for (const row of rows) {
        const parentId = row && typeof row === 'object' ? singleId((row as Record<string, unknown>)[desc.fkField]) : undefined;
        if (parentId !== undefined) entry.parentIds.add(parentId);
      }
    }
    return out;
  };

  return { accept, overlay, overlayRow, foldedSummaries, setDependents: (fn) => { dependents = fn; } };
}

/**
 * [#34465] Batch equals one-by-one for a PREDICATE update (`multi: true`)
 * whose rules read a parent roll-up — the third door of the family after the
 * bulk insert above (ruling 6377847361, C) and `updateMany` (ruling record
 * 6928862195, B), inheriting both (route A, recorded on the card).
 *
 * A predicate update judges every matched row before its one `updateMany`
 * statement, against related rows and master-detail headers read ONCE for
 * the batch, and recomputes the roll-ups once after it. One by one, the k-th
 * update is judged while the rows before it already stand in their new state
 * and the rest (the k-th included) in their stored one, with the roll-ups
 * recomputed between. So for each roll-up a rule reads, this computes that
 * value exactly:
 *
 * - a base read in the database ({@link loadPredicateUpdateSummaryBases}),
 *   one grouped aggregate per read roll-up and chunk of parents. For `count`,
 *   `sum` and `avg` (its sum and non-null count) the base is every child as
 *   stored, the matched rows included; for `min` / `max` it is the children
 *   OUTSIDE the matched set (`id` not in it), since an extreme cannot be
 *   taken back out;
 * - folded in memory with the matched rows: as row k is judged, every row
 *   before it has left its stored contribution and taken the one the update
 *   gives it.
 *
 * `count`, `sum`, `min`, `max` and `avg` are all exact, a reparent included
 * (a row leaves one parent and joins another). The batch is still judged in
 * full before the one statement, so it stays all-or-nothing. A roll-up whose
 * value the fold cannot say exactly keeps reading the value the binding
 * carries (the stored one, as before), the limits the insert arm names: a
 * value that is not a number, and a `filter` reading through a reference
 * (a dotted path, or the nested one-level form `{ account: { status: 'x' } }`)
 * or one the in-memory walker refuses; and a `min` / `max` under a parent holding more
 * than {@link MIN_MAX_EXCLUDED_ID_BUDGET} matched rows, whose exclusion
 * would not fit one statement.
 */

/**
 * The most matched ids one `min` / `max` base aggregate excludes (`id $nin`).
 * Parents are packed so a statement names at most this many, plus at most
 * {@link SUMMARY_GROUPED_AGGREGATE_CHUNK} parent ids: far below every
 * dialect's bound-parameter limit (SQLite 32766, PostgreSQL 65535).
 */
export const MIN_MAX_EXCLUDED_ID_BUDGET = 5000;

/**
 * [#34821] Why a predicate update's fold leaves a roll-up unfolded, so its
 * rules read the value the binding carries (the stored one): its `filter`
 * reads through a reference or the in-memory walker refuses it; a value that
 * is not a number; or a `min` / `max` whose exclusion does not fit
 * {@link MIN_MAX_EXCLUDED_ID_BUDGET}. Each stands the roll-up down for every
 * parent of that update.
 */
export type SummaryFoldStandDown = 'filter' | 'not_a_number' | 'exclusion_budget';

/** [#34821] Told once per roll-up a fold stands down, with why: the trace that makes the published limit observable. */
export type SummaryFoldStandDownSink = (desc: SummaryDescriptor, reason: SummaryFoldStandDown) => void;

/**
 * [#34821] Add to `into` every field a condition's value reads as a
 * `{ $field }` comparand, an `addDays: { $field }` offset included (the
 * fold's walker resolves both against the row); `false` when one names no
 * field by a string.
 */
function addFieldReferents(value: unknown, into: Set<string>): boolean {
  if (Array.isArray(value)) return value.every((v) => addFieldReferents(v, into));
  if (!value || typeof value !== 'object' || value instanceof Date) return true;
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (key === '$field') {
      if (typeof inner !== 'string' || inner === '') return false;
      into.add(inner.split('.')[0]!);
      continue;
    }
    if (!addFieldReferents(inner, into)) return false;
  }
  return true;
}

/** The fields a filter names, as keys or as `{ $field }` referents, or `undefined` when it holds a condition this cannot read the fields of. */
function filterFieldNames(cond: unknown, into: Set<string>): Set<string> | undefined {
  if (Array.isArray(cond)) {
    for (const c of cond) if (!filterFieldNames(c, into)) return undefined;
    return into;
  }
  if (!cond || typeof cond !== 'object') return into;
  for (const [key, value] of Object.entries(cond as Record<string, unknown>)) {
    if (key === '$and' || key === '$or' || key === '$not') {
      if (!filterFieldNames(value, into)) return undefined;
      continue;
    }
    if (key.startsWith('$')) return undefined;
    into.add(key.split('.')[0]!);
    if (!addFieldReferents(value, into)) return undefined;
  }
  return into;
}

/**
 * [#34821] Whether a patch can move roll-up `desc` at all: it writes the
 * foreign key, the source field (not a `count`'s) or a field the filter names
 * (as a key, or as a `{ $field }` comparand or `addDays` offset), or holds a
 * filter this cannot read the fields of. A patch that cannot leaves every matched
 * row's contribution where it stands, so the roll-up is not folded and its
 * rules read the stored value, as the by-id update reads it, at no cost: a
 * base aggregated from the children differs from the stored value only where
 * that is stale or held at a column scale.
 */
export function summaryPatchCanMove(desc: SummaryDescriptor, patch: Readonly<Record<string, unknown>>): boolean {
  if (desc.fkField in patch) return true;
  // A `count` counts rows, whatever its source field holds.
  if (desc.fn !== 'count' && desc.sourceField !== undefined && desc.sourceField in patch) return true;
  if (!desc.filter) return false;
  const named = filterFieldNames(desc.filter, new Set());
  if (!named) return true;
  for (const field of named) if (field in patch) return true;
  return false;
}

/** The one column an update stores without its payload naming it: the driver stamps it. */
const DRIVER_STAMPED_COLUMN = 'updated_at';

/** Does a filter value resolve against something other than the row: a `{today}` or `{current_user_id}` placeholder, or a `$now` anchor? */
function namesPlaceholder(cond: unknown): boolean {
  if (typeof cond === 'string') return FILTER_TOKEN_WRAPPED_RE.test(cond);
  if (Array.isArray(cond)) return cond.some(namesPlaceholder);
  if (!cond || typeof cond !== 'object' || cond instanceof Date) return false;
  return Object.entries(cond as Record<string, unknown>).some(([key, value]) => key === '$now' || namesPlaceholder(value));
}

/**
 * [#44309] Is roll-up `desc` a function of columns the payload of an update
 * would have to name before it could move? Not when it reads something else
 * too, and an update then recomputes it whatever it writes, as before:
 *
 * - its filter reads through a reference, or holds a placeholder (the clock,
 *   the caller), so its answer moves without this row being written;
 * - it reads a column nothing in the payload vouches for: a `formula`, a name
 *   the object does not declare, or the time stamp the driver writes itself.
 */
function readsPayloadColumnsOnly(desc: SummaryDescriptor, stored: ReadonlySet<string>): boolean {
  if (filterReadsThroughReference(desc.filter) || namesPlaceholder(desc.filter)) return false;
  const read = filterFieldNames(desc.filter, new Set());
  if (!read) return false;
  if (desc.fn !== 'count' && desc.sourceField !== undefined) read.add(desc.sourceField);
  for (const field of read) if (!stored.has(field) || field === DRIVER_STAMPED_COLUMN) return false;
  return true;
}

/**
 * [#44309] `payload` naming, besides its own fields, every column the engine
 * calculates from one of them: a stored computed field whose expression reads
 * it, a home amount and its rate, a base quantity and its factor, and what is
 * calculated from those in turn.
 * The write adds such a column only when its value differs from the row it read,
 * so its absence does not say that the total is right. The added values are
 * placeholders: only the names are judged.
 */
function withCalculatedNames(payload: Readonly<Record<string, unknown>>, childSchema: unknown): Record<string, unknown> {
  const named: Record<string, unknown> = { ...payload };
  const add = (field: string) => { if (!(field in named)) named[field] = undefined; };
  const expressions = planStoredExpressions(childSchema);
  const homeAmounts = planHomeAmounts(childSchema);
  const baseQuantities = planBaseQuantities(childSchema);
  if (expressions.length === 0 && homeAmounts.length === 0 && baseQuantities.length === 0) return named;
  for (let size = -1; size !== Object.keys(named).length;) {
    size = Object.keys(named).length;
    for (const entry of storedExpressionsReading(expressions, new Set(Object.keys(named)))) add(entry.name);
    homeAmountOutputs(homeAmountsTouched(homeAmounts, named)).forEach(add);
    baseQuantityOutputs(baseQuantitiesTouched(baseQuantities, named)).forEach(add);
  }
  return named;
}

/**
 * [#44309] The foreign keys of the roll-ups over a child that an update storing
 * `payload` can move: what it hands the recompute, so a parent no figure of
 * which can move is neither aggregated nor written. `payload` is the FINAL one,
 * after the hooks, the strips, the stored computed fields and the home amounts.
 *
 * Judged on the fields the payload NAMES and the columns calculated from them
 * ({@link withCalculatedNames}), never on whether a value differs from the row
 * read before the write. That row is read without a lock, so another write may
 * have moved it since; and a request sent again after `ERR_SUMMARY_RECOMPUTE`
 * stores the value the row already holds, and must still recompute the parent
 * the first one left stale.
 *
 * Every key for an external object, whose database may compute a column the
 * engine never sees written, and for a schema with no field map to judge by.
 */
export function summaryKeysMoved(
  descriptors: readonly SummaryDescriptor[],
  payload: Readonly<Record<string, unknown>>,
  childSchema: { fields?: unknown } | null | undefined,
): string[] {
  if (descriptors.length === 0) return [];
  const stored = isFederatedObject(childSchema) ? undefined : selectedStoredColumns(childSchema, undefined);
  const named = withCalculatedNames(payload, childSchema);
  const moved = descriptors.filter((desc) => !stored || !readsPayloadColumnsOnly(desc, stored) || summaryPatchCanMove(desc, named));
  return [...new Set(moved.map((desc) => desc.fkField))];
}

/**
 * [#44309] `rows` (one row, several, or none) holding `keys` alone. The
 * recompute finds its parents in the foreign keys of the rows it is handed, so
 * a key left out names no parent, in a deferral scope's record of them too.
 */
export function summaryKeyRows(rows: unknown, keys: readonly string[]): Record<string, unknown>[] {
  return (Array.isArray(rows) ? rows : [rows])
    .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
    .map((row) => Object.fromEntries(keys.map((key) => [key, row[key]])));
}

/** Whether a roll-up's base counts the matched rows as stored (else it leaves them out). */
function baseHoldsMatched(fn: SummaryDescriptor['fn']): boolean {
  return fn === 'count' || fn === 'sum' || fn === 'avg';
}

/** One matched row of a predicate update: as stored, and as the update leaves it. */
export interface MatchedRowStates {
  previous: Record<string, unknown>;
  next: Record<string, unknown>;
}

/** One parent's base, as the database aggregates it (see {@link baseHoldsMatched}). */
export interface SummaryBase {
  count: number;
  sum: number;
  /** Rows whose source value is not null (an `avg`'s denominator). */
  nonNull: number;
  min: number | null;
  max: number | null;
}

/** Descriptor → parent id → base. A descriptor absent from the map is not folded. */
export type SummaryBases = Map<SummaryDescriptor, Map<string, SummaryBase>>;

/** A database value as a finite number, or `undefined` when it is not one. */
function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/**
 * Read, for each roll-up in `descriptors` and each parent the matched rows
 * name (as stored or as left), its base: every child as stored for `count` /
 * `sum` / `avg`, the children outside the matched set for `min` / `max`. A
 * descriptor whose answer is not a number (a `min` over dates), or whose
 * exclusion does not fit {@link MIN_MAX_EXCLUDED_ID_BUDGET}, is left out, and
 * its roll-up is not folded.
 */
export async function loadPredicateUpdateSummaryBases(
  engine: SummaryAggregateEngine,
  descriptors: readonly SummaryDescriptor[],
  matched: readonly MatchedRowStates[],
  execCtx?: unknown,
  standDown?: SummaryFoldStandDownSink,
): Promise<SummaryBases> {
  const bases: SummaryBases = new Map();
  for (const desc of descriptors) {
    if (filterReadsThroughReference(desc.filter)) { standDown?.(desc, 'filter'); continue; }
    if (desc.fn !== 'count' && desc.sourceField === undefined) continue;
    const holdsMatched = baseHoldsMatched(desc.fn);
    const parents = new Set<string>();
    /** Parent id (as stored) → the matched ids the database still holds under it. */
    const heldUnder = new Map<string, string[]>();
    for (const { previous, next } of matched) {
      const was = singleId(previous[desc.fkField]);
      const now = singleId(next[desc.fkField]);
      if (was !== undefined) parents.add(was);
      if (now !== undefined) parents.add(now);
      const id = singleId(previous.id);
      if (!holdsMatched && was !== undefined && id !== undefined) {
        const list = heldUnder.get(was) ?? [];
        list.push(id);
        heldUnder.set(was, list);
      }
    }
    if (parents.size === 0) continue;
    // Pack the parents into statements: at most one chunk of parent ids, and
    // (min / max) at most the budget of excluded ids.
    const statements: string[][] = [];
    let current: string[] = [];
    let excludedInCurrent = 0;
    let fits = true;
    for (const id of parents) {
      const held = heldUnder.get(id)?.length ?? 0;
      if (held > MIN_MAX_EXCLUDED_ID_BUDGET) { fits = false; break; }
      if (current.length >= SUMMARY_GROUPED_AGGREGATE_CHUNK || excludedInCurrent + held > MIN_MAX_EXCLUDED_ID_BUDGET) {
        statements.push(current);
        current = [];
        excludedInCurrent = 0;
      }
      current.push(id);
      excludedInCurrent += held;
    }
    if (!fits) { standDown?.(desc, 'exclusion_budget'); continue; }
    if (current.length > 0) statements.push(current);
    const byParent = new Map<string, SummaryBase>();
    // The aggregate's aliases must not be the group key's name.
    const alias = desc.fkField === 'value' ? 'summary_value' : 'value';
    const countAlias = desc.fkField === 'value_count' ? 'summary_value_count' : 'value_count';
    let numeric = true;
    for (const chunk of statements) {
      if (!numeric) break;
      const excluded = chunk.flatMap((id) => heldUnder.get(id) ?? []);
      const clauses: Record<string, unknown>[] = [{ [desc.fkField]: { $in: chunk } }];
      if (excluded.length > 0) clauses.push({ id: { $nin: excluded } });
      if (desc.filter) clauses.push(desc.filter);
      if (desc.fn === 'avg') clauses.push({ [desc.sourceField!]: { $ne: null } });
      const aggregations = desc.fn === 'avg'
        ? [{ function: 'sum', field: desc.sourceField, alias }, { function: 'count', alias: countAlias }]
        : [{ function: desc.fn, ...(desc.fn === 'count' ? {} : { field: desc.sourceField }), alias }];
      const rows = await engine.aggregate(desc.childObject, {
        where: clauses.length === 1 ? clauses[0] : { $and: clauses },
        groupBy: [desc.fkField],
        aggregations,
        context: execCtx,
      // [ADR-0144 D6, amended] Each group is one parent's rows through
      // `fkField`, the channel the roll-up's own grouped aggregate rides; every
      // id here is one concrete id (`singleId`).
      }, { [ROLLUP_AGGREGATE_OPTION]: desc.fkField });
      for (const row of rows ?? []) {
        const key = row?.[desc.fkField];
        if (key == null || key === '') continue;
        const raw = row?.[alias];
        const value = raw == null ? undefined : finiteNumber(raw);
        const rawCount = desc.fn === 'avg' ? finiteNumber(row?.[countAlias] ?? 0) : 0;
        if ((raw != null && value === undefined) || rawCount === undefined) { numeric = false; break; }
        const base: SummaryBase = { count: 0, sum: 0, nonNull: 0, min: null, max: null };
        if (desc.fn === 'count') base.count = value ?? 0;
        else if (desc.fn === 'sum') base.sum = value ?? 0;
        else if (desc.fn === 'min') base.min = value ?? null;
        else if (desc.fn === 'max') base.max = value ?? null;
        else if (desc.fn === 'avg') { base.sum = value ?? 0; base.nonNull = rawCount; }
        byParent.set(String(key), base);
      }
    }
    if (!numeric) { standDown?.(desc, 'not_a_number'); continue; }
    // A parent no row matched has the empty set's base.
    for (const id of parents) if (!byParent.has(id)) byParent.set(id, { count: 0, sum: 0, nonNull: 0, min: null, max: null });
    bases.set(desc, byParent);
  }
  return bases;
}

export interface PredicateUpdateSummaryFold {
  /** {@link BatchSummaryAccumulator.overlay}, with the values the rows judged so far move the roll-ups to. */
  overlay(binding: RelatedRecordBinding | undefined): RelatedRecordBinding | undefined;
  /** {@link BatchSummaryAccumulator.overlayRow}, for the master-detail header. */
  overlayRow<R extends Record<string, unknown> | null | undefined>(object: string, row: R): R;
  /** Matched row `i` has been judged: from here on it counts in the state the update leaves it. */
  advance(i: number): void;
  /** The roll-ups this fold moves, per parent object: their fields and the parents they are read for. */
  foldedSummaries(): Map<string, { fields: Set<string>; parentIds: Set<string> }>;
  /** Hand the fold what computes a parent's fields calculated from its folded roll-ups ({@link SummaryDependents}). */
  setDependents(dependents: SummaryDependents): void;
}

/**
 * The fields of parent `parentId` (a row of `object`) calculated from its
 * roll-ups, as a rule reads them before the next matched row: computed over
 * that parent with `moved` (the folded roll-up values) in place of the stored
 * ones; `undefined` when none is.
 *
 * `advance`, when present, is told after each matched row is judged, once per
 * parent that row names (as stored or as left) and with the roll-ups as that
 * row leaves them: one by one, the recompute writes each such parent after the
 * child's update, and the NEXT recompute's write starts from the row that
 * write stored, not from the row as stored before the update. A stored
 * computed field that reads its own stored value (a high-water mark), or a
 * chain of them declared against their reading order, only comes out as one
 * by one when the fold carries that image forward the same way.
 */
export type SummaryDependents = ((object: string, parentId: string, moved: Readonly<Record<string, number | null>>) => Record<string, unknown> | undefined) & {
  advance?: (object: string, parentId: string, moved: Readonly<Record<string, number | null>>) => void;
  /**
   * [#34821] The parent row as stored before the write, as the dependents
   * read it: the base the bulk insert's accumulator moves a roll-up from when
   * the reader's row does not carry it.
   */
  stored?: (object: string, parentId: string) => Readonly<Record<string, unknown>> | undefined;
};

/** What one row adds to one parent's roll-up. */
interface Contribution { parentId: string; value: number | undefined }

/**
 * The matched rows' part of one parent's roll-up, relative to its base: a bag,
 * so a row can leave it again. Over a base that holds the matched rows as
 * stored (count / sum / avg) the bag starts empty and goes negative as rows
 * leave; `values` (min / max only) never does.
 */
interface Bag { count: number; sum: ReturnType<typeof decimalTotal>; nonNull: number; values: Map<number, number> }

/**
 * The fold for one predicate update, or `undefined` when no roll-up is folded
 * (`bases` empty — the common case, which then pays nothing). `matched` is in
 * the order the rows are judged; before any {@link
 * PredicateUpdateSummaryFold.advance}, every matched row counts as stored.
 */
export function createPredicateUpdateSummaryFold(
  bases: SummaryBases,
  matched: readonly MatchedRowStates[],
  childFields: unknown,
  standDown?: SummaryFoldStandDownSink,
): PredicateUpdateSummaryFold | undefined {
  if (bases.size === 0) return undefined;
  const classes = declaredFieldClasses(childFields);
  const jsonStored = declaredJsonStoredFields(childFields);
  const live = new Map(bases);

  /** The row's contribution to `desc`, `null` for none, or why it cannot be said exactly. */
  const contributionOf = (desc: SummaryDescriptor, row: Record<string, unknown>): Contribution | null | SummaryFoldStandDown => {
    const parentId = singleId(row[desc.fkField]);
    if (parentId === undefined) return null;
    if (desc.filter) {
      try {
        if (!matchesAggregationFilter(row, desc.filter as any, 0, classes, jsonStored)) return null;
      } catch {
        return 'filter';
      }
    }
    if (desc.fn === 'count') return { parentId, value: undefined };
    const raw = row[desc.sourceField!];
    if (raw == null) return { parentId, value: undefined };
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return 'not_a_number';
    return { parentId, value: raw };
  };

  /** Descriptor → [previous, next] contribution per matched row. */
  const contributions = new Map<SummaryDescriptor, Array<[Contribution | null, Contribution | null]>>();
  for (const desc of [...live.keys()]) {
    const list: Array<[Contribution | null, Contribution | null]> = [];
    let inexact: SummaryFoldStandDown | undefined;
    for (const { previous, next } of matched) {
      const was = contributionOf(desc, previous);
      const now = contributionOf(desc, next);
      if (typeof was === 'string' || typeof now === 'string') { inexact = typeof was === 'string' ? was : now as SummaryFoldStandDown; break; }
      list.push([was, now]);
    }
    if (inexact === undefined) contributions.set(desc, list);
    else { live.delete(desc); standDown?.(desc, inexact); }
  }
  if (live.size === 0) return undefined;

  const bags = new Map<SummaryDescriptor, Map<string, Bag>>();
  const move = (desc: SummaryDescriptor, c: Contribution | null, sign: 1 | -1): void => {
    if (!c) return;
    let byParent = bags.get(desc);
    if (!byParent) bags.set(desc, (byParent = new Map()));
    const bag = byParent.get(c.parentId) ?? { count: 0, sum: decimalTotal(), nonNull: 0, values: new Map<number, number>() };
    bag.count += sign;
    if (c.value !== undefined) {
      bag.sum.add(sign * c.value);
      bag.nonNull += sign;
      if (baseHoldsMatched(desc.fn)) { byParent.set(c.parentId, bag); return; }
      const left = (bag.values.get(c.value) ?? 0) + sign;
      if (left > 0) bag.values.set(c.value, left);
      else bag.values.delete(c.value);
    }
    byParent.set(c.parentId, bag);
  };
  // A min / max base leaves the matched rows out: they start in the bag as stored.
  for (const [desc, list] of contributions) if (!baseHoldsMatched(desc.fn)) for (const [was] of list) move(desc, was, 1);

  /** The roll-up's value for `parentId` in the current state, or `undefined` when this fold does not say it. */
  const valueOf = (desc: SummaryDescriptor, parentId: string): number | null | undefined => {
    const base = live.get(desc)?.get(parentId);
    if (!base) return undefined;
    const bag = bags.get(desc)?.get(parentId);
    const extreme = (pick: (a: number, b: number) => number, start: number | null): number | null => {
      let out = start;
      for (const v of bag?.values.keys() ?? []) out = out === null ? v : pick(out, v);
      return out;
    };
    switch (desc.fn) {
      case 'count': return base.count + (bag?.count ?? 0);
      case 'sum': return decimalTotal([base.sum, bag?.sum.sum() ?? 0]).sum();
      case 'min': return extreme(Math.min, base.min);
      case 'max': return extreme(Math.max, base.max);
      case 'avg': {
        const n = base.nonNull + (bag?.nonNull ?? 0);
        return n === 0 ? summaryEmptySetValue('avg') : decimalTotal([base.sum, bag?.sum.sum() ?? 0]).average(n);
      }
      default: return undefined;
    }
  };

  let dependents: SummaryDependents | undefined;

  /** The folded roll-up values of one parent in the current state, or `undefined` when this fold moves none of them. */
  const movedOf = (object: string, parentId: string): Record<string, number | null> | undefined => {
    const moved: Record<string, number | null> = {};
    let any = false;
    for (const desc of live.keys()) {
      if (desc.parentObject !== object) continue;
      const value = valueOf(desc, parentId);
      if (value === undefined) continue;
      moved[desc.summaryField] = value;
      any = true;
    }
    return any ? moved : undefined;
  };

  const patchRow = (object: string, row: Record<string, unknown>): Record<string, unknown> | undefined => {
    const parentId = singleId(row.id);
    if (parentId === undefined) return undefined;
    const moved = movedOf(object, parentId);
    if (!moved) return undefined;
    let patched: Record<string, unknown> | undefined;
    for (const [field, value] of Object.entries(moved)) {
      if (!(field in row)) continue;
      patched ??= { ...row };
      patched[field] = value;
    }
    // A formula or stored computed field of the parent calculated from a
    // folded roll-up (`remaining = budget - spent`) is computed again over
    // the parent with the folded values, as the recompute's write and the
    // next read would compute it.
    const computed = dependents?.(object, parentId, moved);
    if (computed) {
      for (const [field, value] of Object.entries(computed)) {
        if (!(field in row)) continue;
        patched ??= { ...row };
        patched[field] = value;
      }
    }
    return patched;
  };

  const overlay = (binding: RelatedRecordBinding | undefined): RelatedRecordBinding | undefined => {
    if (!binding) return binding;
    let out: Record<string, RelatedFieldBinding> | undefined;
    for (const [fk, entry] of Object.entries(binding)) {
      if (!entry.row) continue;
      const patched = patchRow(entry.object, entry.row);
      if (patched) {
        out ??= { ...binding };
        out[fk] = { ...entry, row: patched };
      }
    }
    return out ?? binding;
  };

  const overlayRow = <R extends Record<string, unknown> | null | undefined>(object: string, row: R): R => {
    if (!row) return row;
    return (patchRow(object, row) as R | undefined) ?? row;
  };

  const advance = (i: number): void => {
    for (const [desc, list] of contributions) {
      const pair = list[i];
      if (!pair) continue;
      move(desc, pair[0], -1);
      move(desc, pair[1], 1);
    }
    // One by one, the recompute writes every parent the row names, after the row's update.
    const states = matched[i];
    if (!dependents?.advance || !states) return;
    const named = new Map<string, { object: string; parentId: string }>();
    for (const desc of live.keys()) {
      for (const state of [states.previous, states.next]) {
        const parentId = singleId(state?.[desc.fkField]);
        if (parentId !== undefined) named.set(`${desc.parentObject}|${parentId}`, { object: desc.parentObject, parentId });
      }
    }
    for (const { object, parentId } of named.values()) {
      const moved = movedOf(object, parentId);
      if (moved) dependents.advance(object, parentId, moved);
    }
  };

  const foldedSummaries = (): Map<string, { fields: Set<string>; parentIds: Set<string> }> => {
    const out = new Map<string, { fields: Set<string>; parentIds: Set<string> }>();
    for (const [desc, byParent] of live) {
      let entry = out.get(desc.parentObject);
      if (!entry) out.set(desc.parentObject, (entry = { fields: new Set(), parentIds: new Set() }));
      entry.fields.add(desc.summaryField);
      for (const id of byParent.keys()) entry.parentIds.add(id);
    }
    return out;
  };

  return { overlay, overlayRow, advance, foldedSummaries, setDependents: (fn) => { dependents = fn; } };
}
