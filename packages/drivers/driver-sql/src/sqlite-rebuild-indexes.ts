// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43351] Keeps the indexes no metadata declares through a SQLite table
 * rebuild (`rebuildSqliteTablePatched` in `sql-driver-schema-sync.ts`).
 *
 * The rebuild drops the original table, and SQLite drops its indexes with it.
 * The index sync that follows builds only what metadata declares, so an index
 * an operator made by hand was lost, and with a UNIQUE one its guarantee.
 *
 * The rebuild calls {@link readSqliteTableIndexes} before the swap and
 * {@link restoreUndeclaredIndexes} after the rename, in the same transaction:
 * a statement that fails rolls the whole rebuild back. A DECLARED index is left
 * to the sync, which skips a name that exists: putting a stale one back here
 * would keep its old shape.
 *
 * ## ⛔ The lost column is found by reading, never by trying the statement
 *
 * SQLite builds that accept double-quoted string literals in DDL (sql.js, which
 * `@objectstack/driver-sqlite-wasm` runs on) read `ON t("gone")` over a missing
 * column as the constant `'gone'`. The statement succeeds, and a UNIQUE index
 * on a constant refuses every second row.
 */

import type { Knex } from 'knex';

/** One index of a SQLite table, as the catalog holds it. */
export interface SqliteTableIndex {
  readonly name: string;
  readonly unique: boolean;
  /** The stored `CREATE INDEX`; `null` for one that is part of the table's own definition. */
  readonly sql: string | null;
  /** The plain key columns. An expression key part has no column here. */
  readonly columns: readonly string[];
}

/** An index the rebuild did not put back, and why. */
export interface IndexNotRestored {
  readonly index: SqliteTableIndex;
  /** The dropped columns it needs. Empty: it has no statement to run again. */
  readonly droppedColumns: readonly string[];
}

const quoteIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** The indexes of `table`, without the one its primary key carries. */
export async function readSqliteTableIndexes(knex: Knex, table: string): Promise<SqliteTableIndex[]> {
  const stored: Array<{ name: string; sql: string | null }> = await knex.raw(
    `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND lower(tbl_name) = lower(?)`,
    [table],
  );
  const sqlByName = new Map(stored.map((r) => [r.name, r.sql]));
  const listed: Array<{ name: string; unique: number; origin: string }> = await knex.raw(
    `PRAGMA index_list(${quoteIdentifier(table)})`,
  );
  const out: SqliteTableIndex[] = [];
  for (const row of listed) {
    if (row.origin === 'pk') continue;
    const parts: Array<{ name: string | null }> = await knex.raw(`PRAGMA index_info(${quoteIdentifier(row.name)})`);
    out.push({
      name: row.name,
      unique: Number(row.unique) === 1,
      sql: sqlByName.get(row.name) ?? null,
      columns: parts.map((p) => p.name).filter((n): n is string => n != null),
    });
  }
  // `index_list` answers newest first; put them back in the order they were made.
  return out.reverse();
}

const WORD = /[\p{L}\p{N}_$]+/uy;

/**
 * Every identifier the key list and the WHERE clause of a stored `CREATE INDEX`
 * use, lower-cased (SQLite's names are case-insensitive). String literals and
 * comments are passed over. The index's and the table's own names stand before
 * the first parenthesis and are not among them. A function or collation name
 * is: it errs towards naming an index that could have been put back, never
 * towards building a broken one.
 */
function identifiersInKey(sql: string): Set<string> {
  const names = new Set<string>();
  let inKey = false;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === '-' && sql[i + 1] === '-') {
      i = endAfter(sql, '\n', i + 2);
    } else if (ch === '/' && sql[i + 1] === '*') {
      i = endAfter(sql, '*/', i + 2);
    } else if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch;
      let end = endAfter(sql, close, i + 1);
      // A doubled quote is that quote, inside the name or the literal.
      while (ch !== '[' && sql[end] === close) end = endAfter(sql, close, end + 1);
      if (inKey && ch !== "'") names.add(sql.slice(i + 1, end - 1).split(close + close).join(close).toLowerCase());
      i = end;
    } else {
      WORD.lastIndex = i;
      const word = WORD.exec(sql)?.[0];
      if (word && inKey) names.add(word.toLowerCase());
      if (ch === '(') inKey = true;
      i += word?.length ?? 1;
    }
  }
  return names;
}

/** The position after the next `mark` from `from`, or the end of the text. */
function endAfter(sql: string, mark: string, from: number): number {
  const at = sql.indexOf(mark, from);
  return at < 0 ? sql.length : at + mark.length;
}

/** The dropped columns `index` cannot do without. */
function droppedColumnsOf(index: SqliteTableIndex, dropped: Iterable<string>): string[] {
  const used = index.sql === null ? new Set<string>() : identifiersInKey(index.sql);
  for (const c of index.columns) used.add(c.toLowerCase());
  return [...dropped].filter((c) => used.has(c.toLowerCase()));
}

/**
 * Run the stored statement of every index in `indexes` again, except one whose
 * name metadata declares (`declared`, the sync builds it) and one that cannot
 * come back. Answers the latter, for the caller to log once the rebuild has
 * committed.
 */
export async function restoreUndeclaredIndexes(
  trx: Knex,
  indexes: readonly SqliteTableIndex[],
  opts: { dropped: Iterable<string>; declared: Iterable<string> },
): Promise<IndexNotRestored[]> {
  const declared = new Set([...opts.declared].map((n) => n.toLowerCase()));
  const dropped = [...opts.dropped];
  const notRestored: IndexNotRestored[] = [];
  for (const index of indexes) {
    if (declared.has(index.name.toLowerCase())) continue;
    const droppedColumns = droppedColumnsOf(index, dropped);
    if (droppedColumns.length > 0 || index.sql === null) {
      notRestored.push({ index, droppedColumns });
      continue;
    }
    // ⛔ No bindings argument: with one, knex reads a `?` in this text as a placeholder.
    await trx.raw(index.sql);
  }
  return notRestored;
}

/** The log line for an index the rebuild did not put back. */
export function notRestoredMessage(table: string, { index, droppedColumns }: IndexNotRestored): string {
  const what = `${index.unique ? 'UNIQUE ' : ''}index '${index.name}' on "${table}"`;
  const lost = index.unique ? ' The uniqueness it kept is no longer enforced.' : '';
  if (droppedColumns.length > 0) {
    return `[schema-drift] ${what} was removed with the dropped column ${droppedColumns.map((c) => `'${c}'`).join(', ')}.${lost}`;
  }
  return (
    `[schema-drift] ${what} was NOT put back after the table rebuild: it was part of the table's own definition ` +
    `(${index.columns.join(', ')}), so there is no statement to run again.${lost} ` +
    `Declare it in the object's metadata, or create it again with CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX.`
  );
}
