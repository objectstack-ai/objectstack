// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a SQLite boolean filter reads a cell that may still hold a text
 * spelling: the read-side floor of the boolean storage convergence.
 *
 * Every write stores a declared scalar `Field.boolean` / `Field.toggle` in its
 * canonical form (`formatInput`, `sqliteBooleanBinding`), and the local boot
 * convergence (`backfillCanonicalBooleans`) rewrites the text an older writer
 * left (`'true'`, `'false'`, `'1.0'`, `'0.0'`). A cell can still hold that text
 * when no convergence ran over it: the Turso remote face has none, a boot that
 * skips schema sync runs none, and a convergence that failed leaves its column
 * as it was. The row read presents such a cell as its boolean
 * (`presentStoredBoolean`), so a filter must select it as that boolean too:
 * correctness never depends on a convergence having run. That is ADR-0053
 * D-B3, read for this column kind: the convergence makes the column clean and
 * indexable, and until a column is PROVED clean its filters read it through
 * {@link sqliteBooleanCellSql}.
 *
 * A column is proved clean when it is recorded in `canonicalBooleanFields`:
 * by the local convergence when it ends with no legacy text in the column (or
 * created the table empty), and on the remote face by a read-only probe that
 * finds none. Nothing else marks a column, so the default is the floor.
 *
 * The spellings come from `SQLITE_BOOLEAN_TEXT_SPELLINGS`, the one table the
 * write door, the convergence and the read presentation share, so this
 * expression cannot read a spelling as a boolean the write door would refuse.
 */

import { SQLITE_BOOLEAN_TEXT_SPELLINGS } from './sql-driver-sqlite-serialisation.js';
import type { SqlDriver } from './sql-driver.js';

/** The spellings `pick` keeps, as a SQL list of string literals (module constants, never a caller's value). */
function spellingList(pick: (s: (typeof SQLITE_BOOLEAN_TEXT_SPELLINGS)[number]) => boolean): string {
  return SQLITE_BOOLEAN_TEXT_SPELLINGS.filter(pick).map((s) => `'${s.text}'`).join(', ');
}

/** How many times {@link sqliteBooleanCellSql} names its column (one binding each for a `??` column). */
export const SQLITE_BOOLEAN_CELL_EXPR_REFS = 3;

/**
 * A SQLite boolean cell read as the canonical text a boolean comparand is bound
 * as (`sqliteBooleanBinding`: `'1'` / `'0'`): every spelling of true reads
 * `'1'`, every spelling of false reads `'0'`, NULL stays NULL, and any other
 * cell is read as it is stored, so it equals neither.
 *
 * The `in` lists take the column's own affinity: on an INTEGER or NUMERIC
 * column `'1'` matches the integer `1` and `'true'` matches the text, and on
 * the TEXT column the remote face gives a `toggle` every spelling matches as
 * text. The `case` result carries no affinity, so it compares with the bound
 * `'1'` / `'0'` as text.
 */
export function sqliteBooleanCellSql(columnSql: string): string {
  return (
    `(case when ${columnSql} in (${spellingList((s) => s.value)}) then '1' ` +
    `when ${columnSql} in (${spellingList((s) => !s.value)}) then '0' else ${columnSql} end)`
  );
}

/**
 * The predicate a cell holding a legacy text spelling satisfies: the cells a
 * convergence would rewrite, and the ones a probe counts before a column is
 * proved clean.
 */
export function sqliteLegacyBooleanTextSql(columnSql: string): string {
  return `(typeof(${columnSql}) = 'text' and ${columnSql} in (${spellingList((s) => s.legacy)}))`;
}

/** What {@link needsBooleanTextCellRead} reads off the driver. */
export type BooleanTextCellHost = {
  readonly booleanFields: SqlDriver['booleanFields'];
  readonly canonicalBooleanFields: SqlDriver['canonicalBooleanFields'];
  readonly isSqlite: SqlDriver['isSqlite'];
  readonly jsonFields: SqlDriver['jsonFields'];
};

/**
 * Must a filter on `table.field` read the column through
 * {@link sqliteBooleanCellSql}? Only on SQLite, only for a declared scalar
 * boolean / toggle (a `multiple` one is a JSON column), and only until the
 * column is proved clean.
 */
export function needsBooleanTextCellRead(host: BooleanTextCellHost, table: string | null | undefined, field: string): boolean {
  if (!table || !host.isSqlite) return false;
  if (host.booleanFields[table]?.includes(field) !== true) return false;
  if (host.jsonFields[table]?.includes(field) === true) return false;
  return host.canonicalBooleanFields[table]?.has(field) !== true;
}
