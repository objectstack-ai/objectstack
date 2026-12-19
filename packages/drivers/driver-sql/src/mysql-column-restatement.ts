// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37333] Restating a MySQL column whole, and reading a TEXT column's DEFAULT.
 *
 * MySQL changes a column's nullability, length or (on TEXT) DEFAULT only by
 * `ALTER TABLE … MODIFY`, which restates the WHOLE column definition: whatever
 * the statement does not repeat is gone. The schema sync's in-place arms
 * (`applyDriftOpInPlace`) used to repeat the data type, a character length and
 * the nullability only. Measured on MySQL 8.0 at 2a745661: a relaxed or
 * tightened column lost its DEFAULT (TEXT `DEFAULT (_utf8mb4'd')` and varchar
 * `DEFAULT 'd'` alike), a `decimal(18,2)` came back `decimal(10,0)` with its
 * stored cents rounded away, a `datetime(3)` lost its fractional seconds, and
 * a widened `varchar` lost its NOT NULL and its DEFAULT.
 *
 * {@link readMysqlColumnCatalog} reads the column as `information_schema`
 * holds it and {@link restatedMysqlColumnSql} writes it back, changing only
 * what the caller names: the full `COLUMN_TYPE`, character set and collation,
 * nullability, DEFAULT (a literal, or an expression in the form MySQL took
 * it), `ON UPDATE`, `AUTO_INCREMENT` and comment.
 *
 * {@link mysqlTextColumnDefault} reads the DEFAULT of a TEXT column, which
 * MySQL takes only in the expression form `DEFAULT ('d')` (#37320) and reports
 * as the charset-introduced, backslash-escaped `_utf8mb4\'d\'`. The differ
 * reads that spelling as the literal it carries, so a changed, removed or
 * absent declared default on such a column is reported like any other.
 *
 * Module-local functions, not `SqlDriver` methods: the class's `.d.ts`
 * carries its protected members, so a method would move a published entry
 * point.
 */

import type { Knex } from 'knex';
import type { PhysicalDefault } from './schema-drift.js';

/** One column, as `information_schema.COLUMNS` holds it. */
export interface MysqlColumnCatalog {
  /** `DATA_TYPE`, e.g. `text`, `varchar`, `decimal`. */
  dataType: string;
  /** `COLUMN_TYPE`, the full type, e.g. `varchar(255)`, `decimal(18,2)`, `int unsigned`. */
  columnType: string;
  nullable: boolean;
  /** `COLUMN_DEFAULT`, raw: the catalog's backslash escaping included. */
  columnDefault: string | null;
  /** `EXTRA`, e.g. `DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3)`. */
  extra: string;
  charset: string | null;
  collation: string | null;
  comment: string;
  /**
   * The server is MariaDB (`VERSION()` names it). MariaDB spells
   * `COLUMN_DEFAULT` otherwise than MySQL 8 — a string literal comes quoted,
   * a nullable column with no default reads as the text `NULL`, and `EXTRA`
   * never says `DEFAULT_GENERATED` — so {@link restatedMysqlColumnSql} would
   * write a wrong DEFAULT there; the caller declines the restatement.
   */
  mariadb: boolean;
}

/** Whether a `VERSION()` answer names a MariaDB server (e.g. `10.11.6-MariaDB-1:10.11.6+maria~ubu2204`). */
export function isMariaDbServerVersion(version: unknown): boolean {
  return typeof version === 'string' && /mariadb/i.test(version);
}

/** The row array of a `knex.raw` answer: mysql2 answers `[rows, fields]`. */
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

/**
 * The column as the catalog holds it, or `undefined` when there is no such
 * column, or it is a generated column (its generation expression is not
 * restated here, so no `MODIFY` may be built from this).
 */
export async function readMysqlColumnCatalog(
  knex: Knex | Knex.Transaction,
  table: string,
  column: string,
): Promise<MysqlColumnCatalog | undefined> {
  const row = rowsOf(
    await knex.raw(
      'SELECT DATA_TYPE AS dt, COLUMN_TYPE AS ct, IS_NULLABLE AS nl, COLUMN_DEFAULT AS dv, EXTRA AS ex, '
        + 'CHARACTER_SET_NAME AS cs, COLLATION_NAME AS co, COLUMN_COMMENT AS cm, VERSION() AS sv '
        + 'FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [table, column],
    ),
  )[0];
  if (!row) return undefined;
  const extra = String(row.ex ?? '');
  if (/\bGENERATED\b/i.test(extra.replace(/DEFAULT_GENERATED/gi, ''))) return undefined;
  return {
    dataType: String(row.dt ?? '').toLowerCase(),
    columnType: String(row.ct ?? ''),
    nullable: String(row.nl).toUpperCase() !== 'NO',
    columnDefault: row.dv === null || row.dv === undefined ? null : String(row.dv),
    extra,
    charset: row.cs ? String(row.cs) : null,
    collation: row.co ? String(row.co) : null,
    comment: String(row.cm ?? ''),
    mariadb: isMariaDbServerVersion(row.sv),
  };
}

/**
 * The SQL text of an expression DEFAULT as `SHOW CREATE TABLE` prints it,
 * from the catalog's spelling, which escapes every quote and backslash of it
 * once more (measured on 8.0.46: `('it''s \\ x')` is held as
 * `_latin1\'it\\\'s \\\\ x\'` and printed `_latin1'it\'s \\ x'`).
 */
export function unescapeMysqlColumnDefault(raw: string): string {
  return raw.replace(/\\([\s\S])/g, '$1');
}

/**
 * The column definition that follows `MODIFY <column>`, restating `cat` with
 * `change` applied. `defaultSql`: absent keeps the catalog's DEFAULT, `null`
 * gives the column none (a nullable column then defaults to NULL), and a
 * string is the SQL that follows `DEFAULT`.
 */
export function restatedMysqlColumnSql(
  knex: Knex | Knex.Transaction,
  cat: MysqlColumnCatalog,
  change: { columnType?: string; nullable?: boolean; defaultSql?: string | null } = {},
): string {
  const lit = (v: string) => knex.raw('?', [v]).toQuery();
  const parts = [change.columnType ?? cat.columnType];
  if (cat.charset) parts.push(`CHARACTER SET ${cat.charset}`);
  if (cat.collation) parts.push(`COLLATE ${cat.collation}`);
  parts.push((change.nullable ?? cat.nullable) ? 'NULL' : 'NOT NULL');
  const defaultSql = change.defaultSql === undefined ? catalogDefaultSql(cat, lit) : change.defaultSql;
  if (defaultSql !== null) parts.push(`DEFAULT ${defaultSql}`);
  const onUpdate = /\bon update (current_timestamp(?:\(\d*\))?)/i.exec(cat.extra);
  if (onUpdate) parts.push(`ON UPDATE ${onUpdate[1]}`);
  if (/\bauto_increment\b/i.test(cat.extra)) parts.push('AUTO_INCREMENT');
  if (cat.comment) parts.push(`COMMENT ${lit(cat.comment)}`);
  return parts.join(' ');
}

/** The catalog's DEFAULT as the SQL that follows `DEFAULT`, or `null` for none. */
function catalogDefaultSql(cat: MysqlColumnCatalog, lit: (v: string) => string): string | null {
  if (cat.columnDefault === null) return null;
  if (!/\bDEFAULT_GENERATED\b/i.test(cat.extra)) return lit(cat.columnDefault);
  const expr = unescapeMysqlColumnDefault(cat.columnDefault);
  // `CURRENT_TIMESTAMP(n)` on a DATETIME / TIMESTAMP is restated in the form
  // it was declared in; every other expression in its parentheses.
  return /^current_timestamp(\(\d*\))?$/i.test(expr) ? expr : `(${expr})`;
}

/** MySQL's backslash escapes inside a string literal; any other escaped character stands for itself. */
const MYSQL_STRING_ESCAPES: Readonly<Record<string, string>> = {
  '0': '\u0000',
  b: '\b',
  n: '\n',
  r: '\r',
  t: '\t',
  Z: '\u001a',
};

const INTRODUCED_STRING = /^_[A-Za-z0-9]+'((?:[^'\\]|\\[\s\S]|'')*)'$/;

/**
 * The DEFAULT of a MySQL TEXT column, read from the catalog's raw spelling
 * (knex `columnInfo().defaultValue`): the charset-introduced string MySQL
 * reports for `DEFAULT ('d')` is the literal it carries; `undefined` for any
 * other spelling, which the caller reads as on every column
 * (`physicalDefaultLiteral`).
 */
export function mysqlTextColumnDefault(raw: unknown): PhysicalDefault | undefined {
  if (typeof raw !== 'string') return undefined;
  const m = INTRODUCED_STRING.exec(unescapeMysqlColumnDefault(raw.trim()));
  if (!m) return undefined;
  const text = m[1]!.replace(/''|\\([\s\S])/g, (all, ch: string | undefined) =>
    ch === undefined ? "'" : (ch === '%' || ch === '_' ? all : (MYSQL_STRING_ESCAPES[ch] ?? ch)));
  return { kind: 'literal', text };
}
