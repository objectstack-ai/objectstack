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
 * rulings move the old ones by an operator act, never at boot (record
 * 7854025657), and that act is the operator's own statement against the
 * database: the platform reports each table with the statement that converts
 * it and runs nothing (record 7868849106, 「只提示,不提供命令」). This module
 * is the read and the report; nothing here alters a table.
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
 * - {@link detectTextCollationDriftEntries} is what the drift report calls:
 *   one finding per drifting table, carrying that statement and
 *   {@link TEXT_COLLATION_DRIFT_REMEDY}. The op it carries,
 *   `convert_text_collation`, has no reconciler arm, so the boot, the
 *   artifact-pinned boot and `os migrate apply` all report it as not applied.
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

/**
 * The sentence every unblocked collation finding ends with. There is no
 * command to name (ruling 7868849106): the operator runs the statement the
 * finding shows. The docs page carries the steps.
 */
export const TEXT_COLLATION_DRIFT_REMEDY =
  'ObjectStack does not run this statement: not at boot and not through "os migrate apply". To make text on this '
  + 'table compare exactly, take a backup and run the statement above against the database yourself; '
  + '"os migrate plan" stops listing the table once it is converted. Steps: https://objectstack.ai/docs/protocol/objectql/query-syntax';

/**
 * The drift finding for one table, in the shape every other drift finding
 * travels: `type_mismatch`, `needs_confirm` (it rewrites the table and is
 * one-way in practice), the statement in the message, and `applyLimit`
 * naming what blocks it. Report-only: no reconciler arm performs
 * `convert_text_collation`, on any dialect.
 */
export function textCollationDriftEntry(drift: TableTextCollationDrift, sql: string | undefined, remedy: string = TEXT_COLLATION_DRIFT_REMEDY): ManagedDriftEntry {
  const from = [
    ...(drift.tableCollation !== null ? [`table default ${drift.tableCollation}`] : []),
    ...[...new Set(drift.columns.map((c) => c.collation))].map((co) => `${drift.columns.filter((c) => c.collation === co).length} text column(s) at ${co}`),
  ].join(', ');
  const what =
    `${drift.table}: text compares by ${from}, which folds case, accents or trailing spaces, where a table created `
      + `now uses ${drift.to} and compares exactly.`;
  const statement = sql
    ? ` The statement that converts it: ${sql};`
    : ' Its columns could not be read back from SHOW CREATE TABLE, so no statement is shown.';
  const entry: ManagedDriftEntry = {
    kind: 'type_mismatch',
    table: drift.table,
    remoteName: drift.table,
    ...(drift.columns[0] ? { column: drift.columns[0].name } : {}),
    expected: drift.to,
    // '' is unreachable for a drifting table (it has a table default or a drifting column); it only satisfies the string type.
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
    entry.message =
      `${what} The conversion is BLOCKED: ${entry.applyLimit}.${statement} Until the block is removed, that statement is `
        + 'refused (a foreign key) or changes more than the comparison (another character set). ObjectStack runs nothing on this table.';
    return entry;
  }
  entry.message = `${what}${statement} ${remedy}`;
  return entry;
}

/**
 * Is `knex` a MySQL-family connection? The same spellings `SqlDriver` reads
 * for `isMysql` (`mysql`, `mysql2`), read off the knex client here because
 * the drift host carries the connection and not the driver's flags.
 */
export function isMysqlFamilyKnex(knex: Runner): boolean {
  const client = (knex as any)?.client;
  const dialect = String(client?.dialect ?? '');
  const spelling = String(client?.config?.client ?? '');
  return dialect === 'mysql' || spelling === 'mysql' || spelling === 'mysql2';
}

/**
 * The collation findings for `tables`, as the drift report carries them: one
 * read of the gate, then per table one {@link readTableTextCollationState}
 * and, for a drifting table, its `SHOW CREATE TABLE` for the statement.
 * Empty off the MySQL family and on a database the gate leaves at its
 * default.
 */
export async function detectTextCollationDriftEntries(knex: Runner, tables: Iterable<string>): Promise<ManagedDriftEntry[]> {
  if (!isMysqlFamilyKnex(knex)) return [];
  const out: ManagedDriftEntry[] = [];
  for (const drift of await detectTextCollationDrift(knex, tables)) {
    let sql: string | undefined;
    try {
      sql = await previewTextCollationConversion(knex, drift);
    } catch {
      // A column the server's own definition does not start with its catalog
      // type: the finding still stands, without a statement to run.
      sql = undefined;
    }
    out.push(textCollationDriftEntry(drift, sql));
  }
  return out;
}

/** Per connection, the tables whose collation finding the boot already warned. */
const bootWarnedTables = new WeakMap<object, Set<string>>();

/**
 * [#41874] The boot's `[schema-drift]` line for one existing MySQL-family
 * table still on a folding collation: the finding {@link detectTextCollationDriftEntries}
 * gives `os migrate plan`, warned once per table per connection. Report-only
 * (ruling 7868849106): nothing here, or anywhere the boot reaches, converts
 * it. Called by the boot after the table's column and index drift; off the
 * MySQL family it reads nothing. A read that fails is warned and the boot
 * goes on, as a failed drift introspection is.
 */
export async function warnTextCollationDriftAtBoot(
  knex: Runner,
  logger: { warn: (msg: string, meta?: any) => void },
  table: string,
): Promise<void> {
  if (!isMysqlFamilyKnex(knex)) return;
  let warned = bootWarnedTables.get(knex);
  if (warned?.has(table)) return;
  let entries: ManagedDriftEntry[];
  try {
    entries = await detectTextCollationDriftEntries(knex, [table]);
  } catch (e: any) {
    logger.warn(`[schema-drift] could not read the text collations of '${table}' for drift detection`, e?.message ?? e);
    return;
  }
  if (!warned) bootWarnedTables.set(knex, (warned = new Set()));
  warned.add(table);
  for (const d of entries) logger.warn(`[schema-drift] ${d.message}`);
}
