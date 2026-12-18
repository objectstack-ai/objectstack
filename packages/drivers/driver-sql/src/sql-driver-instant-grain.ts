// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41733] An equality-family comparison on a `Field.datetime` column compares
 * at the grain a read PRESENTS: the millisecond.
 *
 * ## Why equality cannot be `=`
 *
 * A read presents an instant at the millisecond (`Date#toISOString`, the
 * canonical `YYYY-MM-DDTHH:MM:SS.sssZ` of ADR-0053). PostgreSQL stores a
 * `timestamptz` at the MICROSECOND, so an instant the database stamped itself
 * (`updated_at` on every update, a `NOW()` default) is presented as the stored
 * value cut at the millisecond, and `col = <the presented value>` matches no row
 * (measured on PostgreSQL 16: 200 of 200 stamps). SQL Server's `datetime2` and
 * Oracle's `TIMESTAMP` are finer than the millisecond too. MySQL's
 * `DATETIME(3)` and SQLite's canonical text store the millisecond itself, so on
 * those two the range below and the equality it replaces select the same rows.
 *
 * ## The choice, recorded
 *
 * The comparison is lowered here, in the driver, rather than storing at the
 * millisecond on PostgreSQL. Storing coarser would need a column-type
 * migration of every existing `timestamptz` column and would still leave the
 * other finer-grained dialects; the lowering is a property of the comparison,
 * holds on every dialect whatever the column's storage grain, and is the one
 * `judgeCallerUpdatePrecondition` (`@objectstack/objectql`) already applies to
 * a by-id update's `expect` (#41708): an instant names the half-open range of
 * its millisecond.
 *
 * | Operator | Lowered to |
 * |---|---|
 * | `$eq` (and the bare `{ field: value }`) | `col >= t AND col < t + 1 ms` |
 * | `$in` | the disjunction of its members' ranges |
 * | `$ne` | `col IS NULL OR col < t OR col >= t + 1 ms` |
 * | `$nin` | `col IS NULL OR` the conjunction of its members' complements |
 *
 * The NULL arm of the two negatives is the one every negative operator of this
 * driver carries (#5298): a row with no value is not equal to one.
 *
 * ## What is left as it was
 *
 * A comparand that is not an instant — `null`, a value the canonical form does
 * not recognise, a list with such a member — keeps the plain comparison it
 * compiled to before, so its answer (and its refusal, where it has one) does
 * not move. The ordering operators are untouched: this module lowers the
 * equality family only.
 */

import type { Knex } from 'knex';
import { temporalStorageForm } from '@objectstack/core';

/** The equality-family operators this module lowers. The bare `{ field: value }` spelling is `$eq`. */
export type InstantGrainOperator = '$eq' | '$ne' | '$in' | '$nin';

const INSTANT_GRAIN_OPERATORS: ReadonlySet<string> = new Set<InstantGrainOperator>(['$eq', '$ne', '$in', '$nin']);

/** Is `op` one of the equality-family operators {@link applyInstantGrainEquality} lowers? */
export function isInstantGrainOperator(op: string): op is InstantGrainOperator {
  return INSTANT_GRAIN_OPERATORS.has(op);
}

/** What the lowering reads from the driver: the column's kind and the comparand's storage form. */
export interface InstantGrainHost {
  temporalFieldKind(table: string | null | undefined, field: string): 'datetime' | 'date' | 'time' | null;
  coerceFilterValue(table: string | null, field: string, value: unknown): unknown;
}

/** The canonical millisecond form, four-digit year: the only spelling whose next millisecond is also one. */
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The millisecond one instant comparand names, as its bounds in the column's storage form. */
interface MillisecondRange {
  lo: unknown;
  /** `null` on the last representable millisecond: nothing stored lies above it. */
  hi: unknown | null;
}

/**
 * The half-open millisecond `value` names on `table.field`, or `null` when
 * `value` is not an instant the canonical form recognises (see the module head).
 */
function millisecondRange(host: InstantGrainHost, table: string | null, field: string, value: unknown): MillisecondRange | null {
  if (value == null) return null;
  const canonical = temporalStorageForm(value, 'datetime');
  if (typeof canonical !== 'string' || !CANONICAL_INSTANT.test(canonical)) return null;
  const next = new Date(Date.parse(canonical) + 1).toISOString();
  return {
    lo: host.coerceFilterValue(table, field, canonical),
    hi: CANONICAL_INSTANT.test(next) ? host.coerceFilterValue(table, field, next) : null,
  };
}

/** One SQL fragment with its bindings, in order. */
interface Fragment {
  sql: string;
  bindings: unknown[];
}

const inRange = (col: Fragment, r: MillisecondRange): Fragment =>
  r.hi === null
    ? { sql: `${col.sql} >= ?`, bindings: [...col.bindings, r.lo] }
    : { sql: `(${col.sql} >= ? and ${col.sql} < ?)`, bindings: [...col.bindings, r.lo, ...col.bindings, r.hi] };

const outOfRange = (col: Fragment, r: MillisecondRange): Fragment =>
  r.hi === null
    ? { sql: `${col.sql} < ?`, bindings: [...col.bindings, r.lo] }
    : { sql: `(${col.sql} < ? or ${col.sql} >= ?)`, bindings: [...col.bindings, r.lo, ...col.bindings, r.hi] };

const joined = (parts: Fragment[], word: 'and' | 'or'): Fragment => ({
  sql: parts.length === 1 ? parts[0].sql : `(${parts.map((p) => p.sql).join(` ${word} `)})`,
  bindings: parts.flatMap((p) => p.bindings),
});

/**
 * Emit `op` against `comparand` on a `Field.datetime` column at the millisecond
 * grain, attached to `builder` by `logicalOp`. Returns `false` — nothing
 * emitted, the caller compiles the comparison as it always has — when the
 * column is not a declared `datetime` or a comparand is not an instant.
 *
 * `columnExpr` is the storage-normalising expression the caller reads the
 * column through, when it has one (`SqlDriver#filterColumnExpr`, the SQLite
 * legacy-form repair); otherwise the bare column identifier is used.
 * `comparand` is the value AS WRITTEN — each bound is put in storage form here.
 */
export function applyInstantGrainEquality(
  host: InstantGrainHost,
  builder: Knex.QueryBuilder,
  logicalOp: 'and' | 'or',
  table: string | null,
  localField: string,
  column: string,
  columnExpr: { sql: string; bindings: unknown[] } | null,
  op: InstantGrainOperator,
  comparand: unknown,
): boolean {
  if (host.temporalFieldKind(table, localField) !== 'datetime') return false;
  const list = op === '$in' || op === '$nin';
  const members = list ? comparand : [comparand];
  if (!Array.isArray(members) || members.length === 0) return false;
  const ranges: MillisecondRange[] = [];
  for (const member of members) {
    const range = millisecondRange(host, table, localField, member);
    if (range === null) return false;
    ranges.push(range);
  }
  const col: Fragment = columnExpr ?? { sql: '??', bindings: [column] };
  const negative = op === '$ne' || op === '$nin';
  const test = negative
    ? joined(ranges.map((r) => outOfRange(col, r)), 'and')
    : joined(ranges.map((r) => inRange(col, r)), 'or');
  const predicate = negative
    ? { sql: `(${col.sql} is null or ${test.sql})`, bindings: [...col.bindings, ...test.bindings] }
    : test;
  (builder as any)[logicalOp === 'or' ? 'orWhereRaw' : 'whereRaw'](predicate.sql, predicate.bindings);
  return true;
}
