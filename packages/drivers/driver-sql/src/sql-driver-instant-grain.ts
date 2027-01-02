// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41733] An equality-family comparison on a `Field.datetime` column compares
 * at the grain a read PRESENTS: the millisecond. [#41995] So does an ordering
 * one (`$gt` / `$gte` / `$lt` / `$lte` / `$between`), section below.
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
 * [#46510] A long list is the same test written once for the whole list
 * (`instant-long-list.ts`): one disjunct for each member is past
 * what SQLite, PostgreSQL and the query builder take.
 *
 * ## What is left as it was
 *
 * A comparand that is not an instant — `null`, a value the canonical form does
 * not recognise, a list with such a member, a `$between` that is not a pair —
 * keeps the plain comparison it compiled to before, so its answer (and its
 * refusal, where it has one) does not move.
 *
 * ## [#41995] The ordering family, on the same grain
 *
 * Ruling 7838010433 (on #41733): 「都按显示的毫秒比」 — the ordering operators
 * compare at the presented millisecond too, on every dialect. A stored value
 * IS the millisecond it presents as, so with `t` the comparand's millisecond:
 *
 * | Operator | Lowered to |
 * |---|---|
 * | `$gt` | `col >= t + 1 ms` (nothing, on the last representable millisecond) |
 * | `$gte` | `col >= t` |
 * | `$lt` | `col < t` |
 * | `$lte` | `col < t + 1 ms` (`col IS NOT NULL`, on the last representable millisecond) |
 * | `$between [a, b]` | `col >= a AND col < b + 1 ms` |
 *
 * A comparand finer than the millisecond names the millisecond it falls in:
 * the canonical form reads it as `Date.parse` does, which drops the digits
 * past the millisecond, so `$gt '…00.123999Z'` is `$gt '…00.123Z'`. The
 * consequence the ruling accepted: a delta read "later than the last row I
 * read" no longer re-delivers that row on PostgreSQL, and a row stamped later
 * within the same millisecond is not delivered either, as on SQLite and MySQL,
 * which store the millisecond itself. None of the five is a negative, so no
 * NULL arm is added: a row with no value is neither before nor after one.
 *
 * ## [#43021] A column coarser than the millisecond
 *
 * SQL Server's `datetime` and `smalldatetime` round a bound to the nearest
 * value they can hold, so `t` and `t + 1 ms` could be one value there. Their
 * two bounds are the first values the column can hold at or after each
 * (`sql-driver-mssql-coarse-instant.ts`); the statements are the ones above.
 */

import type { Knex } from 'knex';
import { temporalStorageForm } from '@objectstack/core';
import { applyLongInstantList } from './instant-long-list.js';
import { coarseInstantColumn, firstHeldFrom } from './sql-driver-mssql-coarse-instant.js';

/** The equality-family operators this module lowers. The bare `{ field: value }` spelling is `$eq`. */
export type InstantGrainOperator = '$eq' | '$ne' | '$in' | '$nin';

const INSTANT_GRAIN_OPERATORS: ReadonlySet<string> = new Set<InstantGrainOperator>(['$eq', '$ne', '$in', '$nin']);

/** Is `op` one of the equality-family operators {@link applyInstantGrainEquality} lowers? */
export function isInstantGrainOperator(op: string): op is InstantGrainOperator {
  return INSTANT_GRAIN_OPERATORS.has(op);
}

/** What the lowering reads from the driver: the column's kind, the comparand's storage form and the client its catalog readings are kept by. */
export interface InstantGrainHost {
  readonly knex: Knex;
  temporalFieldKind(table: string | null | undefined, field: string): 'datetime' | 'date' | 'time' | null;
  coerceFilterValue(table: string | null, field: string, value: unknown): unknown;
}

/** The canonical millisecond form, four-digit year: the only spelling whose next millisecond is also one. */
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The last millisecond that has a canonical form. */
const LAST_INSTANT = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/** The canonical form of `value`, or `null` when it is not an instant that has one (see the module head). */
function canonicalInstant(value: unknown): string | null {
  if (value == null) return null;
  const canonical = temporalStorageForm(value, 'datetime');
  return typeof canonical === 'string' && CANONICAL_INSTANT.test(canonical) ? canonical : null;
}

/** The millisecond one instant comparand names, as its bounds in the column's storage form. */
interface MillisecondRange {
  /** `null` when the column can hold nothing at or after it (a coarse column's last value). */
  lo: unknown | null;
  /** `null` on the last representable millisecond: nothing stored lies above it. */
  hi: unknown | null;
}

/**
 * The half-open millisecond `value` names on `table.field` (stored as `column`), or `null` when
 * `value` is not an instant the canonical form recognises (see the module head).
 */
function millisecondRange(host: InstantGrainHost, table: string | null, field: string, column: string, value: unknown): MillisecondRange | null {
  const canonical = canonicalInstant(value);
  if (canonical === null) return null;
  const next = new Date(Date.parse(canonical) + 1).toISOString();
  const coarse = coarseInstantColumn(host.knex.client, table, column);
  const bound = (instant: string): unknown | null => {
    const held = coarse === undefined ? instant : firstHeldFrom(coarse, instant);
    return held === null ? null : host.coerceFilterValue(table, field, held);
  };
  return { lo: bound(canonical), hi: CANONICAL_INSTANT.test(next) ? bound(next) : null };
}

/** One SQL fragment with its bindings, in order. */
interface Fragment {
  sql: string;
  bindings: unknown[];
}

const NOTHING: Fragment = { sql: '1 = 0', bindings: [] };
const anyValue = (col: Fragment): Fragment => ({ sql: `${col.sql} is not null`, bindings: [...col.bindings] });

const inRange = (col: Fragment, r: MillisecondRange): Fragment =>
  r.lo === null ? NOTHING
  : r.hi === null
    ? { sql: `${col.sql} >= ?`, bindings: [...col.bindings, r.lo] }
    : { sql: `(${col.sql} >= ? and ${col.sql} < ?)`, bindings: [...col.bindings, r.lo, ...col.bindings, r.hi] };

const outOfRange = (col: Fragment, r: MillisecondRange): Fragment =>
  r.lo === null ? anyValue(col)
  : r.hi === null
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
  const instants = members.map(canonicalInstant);
  if (instants.includes(null)) return false;
  const col: Fragment = columnExpr ?? { sql: '??', bindings: [column] };
  const negative = op === '$ne' || op === '$nin';
  const stored = (instant: number): unknown => host.coerceFilterValue(table, localField, new Date(instant).toISOString());
  if (applyLongInstantList(builder, logicalOp, col, instants.map((i) => Date.parse(i!)), negative, stored, LAST_INSTANT)) return true;
  const ranges = instants.map((instant) => millisecondRange(host, table, localField, column, instant)!);
  const test = negative
    ? joined(ranges.map((r) => outOfRange(col, r)), 'and')
    : joined(ranges.map((r) => inRange(col, r)), 'or');
  const predicate = negative
    ? { sql: `(${col.sql} is null or ${test.sql})`, bindings: [...col.bindings, ...test.bindings] }
    : test;
  (builder as any)[logicalOp === 'or' ? 'orWhereRaw' : 'whereRaw'](predicate.sql, predicate.bindings);
  return true;
}

/** [#41995] The ordering operators {@link applyInstantGrainOrdering} lowers. */
export type InstantGrainOrderingOperator = '$gt' | '$gte' | '$lt' | '$lte' | '$between';

const INSTANT_GRAIN_ORDERING_OPERATORS: ReadonlySet<string> = new Set<InstantGrainOrderingOperator>([
  '$gt', '$gte', '$lt', '$lte', '$between',
]);

/** Is `op` one of the ordering operators {@link applyInstantGrainOrdering} lowers? */
export function isInstantGrainOrderingOperator(op: string): op is InstantGrainOrderingOperator {
  return INSTANT_GRAIN_ORDERING_OPERATORS.has(op);
}

/** Every stored value at or after the start of `r`'s millisecond. */
const atOrAfter = (col: Fragment, r: MillisecondRange): Fragment =>
  r.lo === null ? NOTHING : { sql: `${col.sql} >= ?`, bindings: [...col.bindings, r.lo] };

/** Every stored value after `r`'s millisecond; on the last representable one, none. */
const after = (col: Fragment, r: MillisecondRange): Fragment =>
  r.hi === null ? NOTHING : { sql: `${col.sql} >= ?`, bindings: [...col.bindings, r.hi] };

/** Every stored value before `r`'s millisecond. */
const before = (col: Fragment, r: MillisecondRange): Fragment =>
  r.lo === null ? anyValue(col) : { sql: `${col.sql} < ?`, bindings: [...col.bindings, r.lo] };

/** Every stored value at or before `r`'s millisecond; on the last representable one, every value. */
const atOrBefore = (col: Fragment, r: MillisecondRange): Fragment =>
  r.hi === null ? anyValue(col) : { sql: `${col.sql} < ?`, bindings: [...col.bindings, r.hi] };

/**
 * [#41995] Emit the ordering `op` against `comparand` on a `Field.datetime`
 * column at the millisecond grain (the table in the module head), attached to
 * `builder` by `logicalOp`. Returns `false` — nothing emitted, the caller
 * compiles the comparison as it always has — when the column is not a declared
 * `datetime`, a comparand is not an instant, or a `$between` is not a pair (so
 * its arity refusal is still the caller's). Arguments as
 * {@link applyInstantGrainEquality}.
 */
export function applyInstantGrainOrdering(
  host: InstantGrainHost,
  builder: Knex.QueryBuilder,
  logicalOp: 'and' | 'or',
  table: string | null,
  localField: string,
  column: string,
  columnExpr: { sql: string; bindings: unknown[] } | null,
  op: InstantGrainOrderingOperator,
  comparand: unknown,
): boolean {
  if (host.temporalFieldKind(table, localField) !== 'datetime') return false;
  const members = op === '$between' ? comparand : [comparand];
  if (!Array.isArray(members) || members.length !== (op === '$between' ? 2 : 1)) return false;
  const ranges: MillisecondRange[] = [];
  for (const member of members) {
    const range = millisecondRange(host, table, localField, column, member);
    if (range === null) return false;
    ranges.push(range);
  }
  const col: Fragment = columnExpr ?? { sql: '??', bindings: [column] };
  const predicate =
    op === '$gt' ? after(col, ranges[0])
      : op === '$gte' ? atOrAfter(col, ranges[0])
        : op === '$lt' ? before(col, ranges[0])
          : op === '$lte' ? atOrBefore(col, ranges[0])
            : joined([atOrAfter(col, ranges[0]), atOrBefore(col, ranges[1])], 'and');
  (builder as any)[logicalOp === 'or' ? 'orWhereRaw' : 'whereRaw'](predicate.sql, predicate.bindings);
  return true;
}
