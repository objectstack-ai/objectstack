// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41874] Tables created before the exact text collation, as drift: what the
 * catalog holds, what the table should hold, and the one statement that moves
 * it there.
 *
 * `mysql-text-collation.ts` names the exact collation (`utf8mb4_0900_bin` on
 * MySQL 8.0.17+, `utf8mb4_nopad_bin` on MariaDB) on every table the driver
 * creates from that release on. A table created earlier keeps the database
 * default (`utf8mb4_0900_ai_ci`, `utf8mb4_general_ci`), so on one database the
 * old tables fold case and accents and the new ones do not. The maintainer's
 * ruling (record 7854025657) moves the old ones by an operator act, never at
 * boot. This module is the read and the act; it decides nothing about WHEN the
 * act runs.
 *
 * - {@link readTableTextCollationState} reads one table: its default
 *   collation, every text column's character set and collation, and the
 *   foreign keys that touch a text column of it (either side).
 * - {@link diffTableTextCollation} compares that against the collation the
 *   same gate `mysql-text-collation.ts` applies to a new table would name
 *   ({@link readExactTextCollation}): no verdict (a database that is not
 *   utf8mb4, an older server) means no drift, because a new table there is
 *   created at the default too.
 * - {@link tableTextCollationConversionSql} is the conversion: ONE
 *   `ALTER TABLE` that sets the table default and restates every drifting
 *   column with the exact collation, so the table either converts whole or
 *   not at all. Each column is restated from `SHOW CREATE TABLE`, the
 *   server's own re-enterable spelling, with only its character set and
 *   collation replaced: NOT NULL, DEFAULT, COMMENT, a CHECK and a generation
 *   expression are kept as the server prints them, on both families (the
 *   catalog's DEFAULT spelling differs on MariaDB, which is why
 *   `mysql-column-restatement.ts` declines there; this does not read it).
 * - {@link convertTableTextCollation} runs it under a bounded metadata-lock
 *   wait, after reading the table again.
 *
 * ## What blocks a table, and why the rest cannot fail
 *
 * Measured on MySQL 8.0.46 and MariaDB 10.11.14 (readings record 7854773282,
 * section 5, and this module's live suite):
 *
 * - **The stored bytes do not change** and a unique index only loosens: two
 *   values equal under the binary collation are equal under the folding one,
 *   so no existing row can violate an index after the conversion. A prefix
 *   index on TEXT, the hash-shadow generated column and its unique index, and
 *   MySQL's functional NULL-safe unique all survive it.
 * - **A foreign key on a text column refuses it**: MySQL answers ER 3780
 *   ("Referencing column … and referenced column … are incompatible") and
 *   MariaDB ER 1833 ("Cannot change column … used in a foreign key
 *   constraint"), because the two sides of a key must share a collation and
 *   one `ALTER TABLE` reaches one table. The driver creates no foreign keys,
 *   so one there was added by hand; the table is reported BLOCKED, naming the
 *   key, and is never converted.
 * - **A text column whose character set is not utf8mb4** blocks the table
 *   too: the exact collation belongs to utf8mb4, so converting it would also
 *   change its character set and the key widths derived from it.
 *
 * ## The JSON alias on MariaDB
 *
 * MariaDB stores a JSON column as `LONGTEXT … COLLATE utf8mb4_bin` with a
 * `json_valid` CHECK named after the column, and a new table keeps it there
 * (the alias names its own collation). Such a column is not text drift and is
 * never restated; `CONVERT TO CHARACTER SET`, which would move it, is not
 * used. MySQL's JSON type has no collation at all.
 *
 * Module-local functions, not `SqlDriver` methods: the class's `.d.ts`
 * carries its protected members, so a method would move a published entry
 * point.
 */

import type { Knex } from 'knex';
import type { ManagedDriftEntry } from './schema-drift.js';
import { isMariaDbServerVersion } from './mysql-column-restatement.js';
import { readExactTextCollation } from './mysql-text-collation.js';

/** A text column as the catalog holds it. */
export interface TextColumnCollation {
  name: string;
  /** `COLUMN_TYPE`, e.g. `varchar(255)`, `enum('a','b')`. */
  columnType: string;
  charset: string | null;
  collation: string;
}

/** A foreign key with a text column of the table on one side. */
export interface TextForeignKey {
  name: string;
  table: string;
  column: string;
  referencedTable: string;
  referencedColumn: string;
}

/** One table's text collations, as {@link readTableTextCollationState} reads them. */
export interface TableTextCollationState {
  table: string;
  /** `information_schema.TABLES.TABLE_COLLATION`: what a later `ADD COLUMN` inherits. */
  tableCollation: string | null;
  /** Every column that has a collation, MariaDB's JSON alias excluded. */
  columns: TextColumnCollation[];
  foreignKeys: TextForeignKey[];
}

/** The row array of a `knex.raw` answer: mysql2 answers `[rows, fields]`. */
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

type Runner = Knex | Knex.Transaction;

/**
 * The text collations of `table`, or `undefined` when the database has no
 * such table. Three catalog reads, plus a fourth on MariaDB for the JSON
 * alias's CHECK.
 */
export async function readTableTextCollationState(knex: Runner, table: string): Promise<TableTextCollationState | undefined> {
  const tableRow = rowsOf(await knex.raw(
    'SELECT TABLE_COLLATION AS co, VERSION() AS sv FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  ))[0];
  if (!tableRow) return undefined;
  const columnRows = rowsOf(await knex.raw(
    'SELECT COLUMN_NAME AS nm, COLUMN_TYPE AS ct, CHARACTER_SET_NAME AS cs, COLLATION_NAME AS co '
      + 'FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLLATION_NAME IS NOT NULL '
      + 'ORDER BY ORDINAL_POSITION',
    [table],
  ));
  const jsonAlias = new Set<string>();
  if (isMariaDbServerVersion(tableRow.sv)) {
    const checks = rowsOf(await knex.raw(
      "SELECT CONSTRAINT_NAME AS nm, CHECK_CLAUSE AS cc FROM information_schema.CHECK_CONSTRAINTS "
        + "WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND LEVEL = 'Column'",
      [table],
    ));
    for (const c of checks) {
      const name = String(c.nm);
      if (String(c.cc) === `json_valid(${quoteIdentifier(name)})`) jsonAlias.add(name);
    }
  }
  const columns: TextColumnCollation[] = columnRows
    .filter((r) => !jsonAlias.has(String(r.nm)))
    .map((r) => ({
      name: String(r.nm),
      columnType: String(r.ct),
      charset: r.cs ? String(r.cs) : null,
      collation: String(r.co),
    }));
  const textColumns = new Set(columns.map((c) => c.name));
  const keyRows = rowsOf(await knex.raw(
    'SELECT CONSTRAINT_NAME AS nm, TABLE_NAME AS tb, COLUMN_NAME AS cl, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc '
      + 'FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL '
      + 'AND (TABLE_NAME = ? OR (REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ?)) '
      + 'ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION',
    [table, table],
  ));
  const foreignKeys: TextForeignKey[] = keyRows
    .map((r) => ({
      name: String(r.nm),
      table: String(r.tb),
      column: String(r.cl),
      referencedTable: String(r.rt),
      referencedColumn: String(r.rc),
    }))
    .filter((k) => (k.table === table && textColumns.has(k.column)) || (k.referencedTable === table && textColumns.has(k.referencedColumn)));
  return {
    table,
    tableCollation: tableRow.co ? String(tableRow.co) : null,
    columns,
    foreignKeys,
  };
}

/** What {@link diffTableTextCollation} found on one table. */
export interface TableTextCollationDrift {
  table: string;
  /** The exact collation a table created now names. */
  to: string;
  /** The table's default collation, when it is not {@link to}. */
  tableCollation: string | null;
  /** The text columns not at {@link to}, in catalog order. */
  columns: TextColumnCollation[];
  /** Why the conversion would fail or change more than the comparison; empty when it can run. */
  blocked: string[];
}

/**
 * The drift of `state` against `to`, or `null` when the table already
 * compares exactly (its default and every text column at `to`).
 */
export function diffTableTextCollation(state: TableTextCollationState, to: string): TableTextCollationDrift | null {
  const columns = state.columns.filter((c) => c.collation !== to);
  const tableDrifts = state.tableCollation !== to;
  if (columns.length === 0 && !tableDrifts) return null;
  const blocked: string[] = [];
  for (const k of state.foreignKeys) {
    blocked.push(
      `foreign key ${k.name} (${k.table}.${k.column} → ${k.referencedTable}.${k.referencedColumn}) joins a text column `
        + 'of this table to another, and both sides of a key must share a collation',
    );
  }
  for (const c of columns) {
    if ((c.charset ?? '').toLowerCase() !== 'utf8mb4') {
      blocked.push(`column ${c.name} is CHARACTER SET ${c.charset ?? 'unknown'}, not utf8mb4, so the conversion would also change its character set`);
    }
  }
  return { table: state.table, to, tableCollation: tableDrifts ? state.tableCollation : null, columns, blocked };
}

/**
 * The exact collation this database gives a new table, or `null` when it
 * gives none (the same gate and the same read as `mysql-text-collation.ts`).
 * Every caller that asks whether an existing table drifts asks this first:
 * where a new table is created at the default, an old one at the default is
 * not drift.
 */
export async function exactTextCollationTarget(knex: Runner): Promise<string | null> {
  return (await readExactTextCollation(knex)).collation;
}

/**
 * Every drift of `tables` on this database: one read of the gate, then one
 * {@link readTableTextCollationState} per table. Absent tables are skipped;
 * nothing is reported on a database the gate leaves at its default.
 */
export async function detectTextCollationDrift(knex: Runner, tables: Iterable<string>): Promise<TableTextCollationDrift[]> {
  const to = await exactTextCollationTarget(knex);
  if (to === null) return [];
  const out: TableTextCollationDrift[] = [];
  for (const table of tables) {
    const state = await readTableTextCollationState(knex, table);
    if (!state) continue;
    const drift = diffTableTextCollation(state, to);
    if (drift) out.push(drift);
  }
  return out;
}

/** A back-quoted MySQL identifier. */
function quoteIdentifier(name: string): string {
  return `\`${name.replace(/`/g, '``')}\``;
}

/** The column definitions of a `SHOW CREATE TABLE` answer, keyed by column name: the text after the name, without its trailing comma. */
export function showCreateColumnDefinitions(createTableSql: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of createTableSql.split('\n')) {
    const m = /^\s+`((?:[^`]|``)+)` (.*?),?$/.exec(line);
    if (m) out.set(m[1]!.replace(/``/g, '`'), m[2]!);
  }
  return out;
}

/**
 * `definition` (a column's `SHOW CREATE TABLE` text after its name) with its
 * character set and collation replaced by utf8mb4 and `to`, or `undefined`
 * when it does not start with the catalog's `COLUMN_TYPE` — then nothing is
 * restated, rather than a guess.
 */
export function withExactCollation(definition: string, columnType: string, to: string): string | undefined {
  if (!definition.startsWith(columnType)) return undefined;
  let rest = definition.slice(columnType.length);
  rest = rest.replace(/^ CHARACTER SET \w+/, '');
  rest = rest.replace(/^ COLLATE \w+/, '');
  return `${columnType} CHARACTER SET utf8mb4 COLLATE ${to}${rest}`;
}

/**
 * The one `ALTER TABLE` that converts `drift`, from the table's
 * `SHOW CREATE TABLE` text. Throws when a drifting column's definition cannot
 * be read back from it, so no statement leaves a column out.
 */
export function tableTextCollationConversionSql(drift: TableTextCollationDrift, createTableSql: string): string {
  const definitions = showCreateColumnDefinitions(createTableSql);
  const parts = [`DEFAULT CHARACTER SET utf8mb4 COLLATE ${drift.to}`];
  for (const c of drift.columns) {
    const definition = definitions.get(c.name);
    const restated = definition === undefined ? undefined : withExactCollation(definition, c.columnType, drift.to);
    if (restated === undefined) {
      throw new Error(
        `[schema-drift] cannot restate ${drift.table}.${c.name}: its SHOW CREATE TABLE definition does not start with `
          + `its column type ${c.columnType}; the table is not converted`,
      );
    }
    parts.push(`MODIFY ${quoteIdentifier(c.name)} ${restated}`);
  }
  return `ALTER TABLE ${quoteIdentifier(drift.table)} ${parts.join(', ')}`;
}

/** The `SHOW CREATE TABLE` text of `table`. */
async function showCreateTable(knex: Runner, table: string): Promise<string> {
  const row = rowsOf(await knex.raw(`SHOW CREATE TABLE ${quoteIdentifier(table)}`))[0] ?? {};
  const sql = row['Create Table'];
  if (typeof sql !== 'string') throw new Error(`[schema-drift] SHOW CREATE TABLE ${table} answered no definition`);
  return sql;
}

/** The statement that would convert `drift`, read from the server: what a plan shows. */
export async function previewTextCollationConversion(knex: Runner, drift: TableTextCollationDrift): Promise<string> {
  return tableTextCollationConversionSql(drift, await showCreateTable(knex, drift.table));
}

/** What {@link convertTableTextCollation} did to one table. */
export type TextCollationConversionOutcome =
  | { table: string; status: 'converted'; sql: string }
  | { table: string; status: 'unchanged' }
  | { table: string; status: 'blocked'; reasons: string[] };

/**
 * Converts `table` to the exact collation, reading it again first: a table
 * already exact answers `unchanged`, a blocked one answers `blocked` with its
 * reasons and is not altered, and otherwise the one statement runs, on a
 * pinned connection whose metadata-lock wait is bounded to `lockWaitSeconds`
 * (restored after). A refused statement throws: the table is then as it was,
 * because one `ALTER TABLE` converts whole or not at all.
 */
export async function convertTableTextCollation(
  knex: Knex,
  table: string,
  lockWaitSeconds: number,
): Promise<TextCollationConversionOutcome> {
  return knex.transaction(async (trx) => {
    const to = await exactTextCollationTarget(trx);
    const state = to === null ? undefined : await readTableTextCollationState(trx, table);
    const drift = to === null || !state ? null : diffTableTextCollation(state, to);
    if (!drift) return { table, status: 'unchanged' };
    if (drift.blocked.length > 0) return { table, status: 'blocked', reasons: drift.blocked };
    const sql = tableTextCollationConversionSql(drift, await showCreateTable(trx, table));
    const prior = rowsOf(await trx.raw('SELECT @@session.lock_wait_timeout AS lw'))[0] ?? {};
    await trx.raw('SET SESSION lock_wait_timeout = ?', [lockWaitSeconds]);
    try {
      await trx.raw(sql);
    } finally {
      try {
        await trx.raw('SET SESSION lock_wait_timeout = ?', [Number(prior.lw ?? lockWaitSeconds)]);
      } catch {
        // Best-effort: never mask the refusal being thrown past this block.
      }
    }
    return { table, status: 'converted', sql };
  });
}

/**
 * The drift finding for one table, in the shape every other drift finding
 * travels: `type_mismatch`, `needs_confirm` (it rewrites the table and is
 * one-way in practice, so nothing applies it unattended), the statement in
 * the message, and `applyLimit` naming what blocks it. `remedy` is the
 * sentence that names the operator command.
 */
export function textCollationDriftEntry(drift: TableTextCollationDrift, sql: string | undefined, remedy: string): ManagedDriftEntry {
  const from = [
    ...(drift.tableCollation !== null ? [`table default ${drift.tableCollation}`] : []),
    ...[...new Set(drift.columns.map((c) => c.collation))].map((co) => `${drift.columns.filter((c) => c.collation === co).length} text column(s) at ${co}`),
  ].join(', ');
  const what =
    `${drift.table}: text compares by ${from}, which folds case, accents or trailing spaces, where a table created `
      + `now uses ${drift.to} and compares exactly.`;
  const entry: ManagedDriftEntry = {
    kind: 'type_mismatch',
    table: drift.table,
    remoteName: drift.table,
    ...(drift.columns[0] ? { column: drift.columns[0].name } : {}),
    expected: drift.to,
    actual: drift.tableCollation ?? drift.columns[0]?.collation ?? '',
    severity: 'warning',
    category: 'needs_confirm',
    op: {
      type: 'convert_text_collation',
      table: drift.table,
      column: drift.columns[0]?.name ?? '',
      to: drift.to,
      columns: drift.columns.map((c) => c.name),
    },
    message: '',
  };
  if (drift.blocked.length > 0) {
    entry.applyLimit = drift.blocked.join('; ');
    entry.message = `${what} The conversion is BLOCKED: ${entry.applyLimit}. Nothing converts this table until that changes.`;
    return entry;
  }
  entry.message = `${what}${sql ? ` The conversion is one statement: ${sql}.` : ''} ${remedy}`;
  return entry;
}
