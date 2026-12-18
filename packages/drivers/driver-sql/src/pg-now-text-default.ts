// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41904] The `NOW()` column DEFAULT of a non-temporal PostgreSQL column on a
 * table an earlier release created.
 *
 * Since #37333 `nowColumnDefault` gives a PostgreSQL column whose field
 * declares `NOW()` and whose type is not temporal (a `text`, `string`,
 * `textarea`, … field — a `text` / `character varying` column) the canonical
 * UTC instant as text, `PG_NOW_TEXT_COLUMN_DEFAULT_SQL`, which stores
 * `YYYY-MM-DDTHH:MM:SS.sssZ` as SQLite and MySQL do. Before, it gave the bare
 * `knex.fn.now()`, which PostgreSQL's catalog reports as `CURRENT_TIMESTAMP`
 * on such a column, and which a character column stores as the SERVER's zone
 * text (measured on PostgreSQL 16, server zone `Asia/Shanghai`:
 * `'2026-12-18 20:49:51.633741+08'`). The additive sync never revisits an
 * existing column, so the old table kept that DEFAULT, and the differ read it
 * as an expression it never acts on: an insert that omits the field (raw SQL,
 * another tool, a driver-level insert — the engine resolves `NOW()` itself)
 * stored the server-zone text there and the canonical instant on a fresh
 * database, and `os migrate plan` said nothing.
 *
 * Ruling 7837987172 (option B): report it as drift and restate the column
 * DEFAULT (`set_column_default`, `safe`); stored rows are NOT rewritten.
 *
 * The recognition is exact, because an expression DEFAULT is otherwise never
 * acted on (`physicalDefaultLiteral`: the differ cannot tell a platform
 * `NOW()` default from a DBA's sequence). All of these hold, or nothing is
 * reported:
 *
 *   - the dialect is PostgreSQL (SQLite and MySQL have their own arms);
 *   - the field declares the `NOW()` token and is single-valued;
 *   - its type is not one `nowColumnDefault` gives a temporal DEFAULT
 *     ({@link PG_TEMPORAL_NOW_FIELD_TYPES}): a `timestamptz` column under a
 *     `datetime` field stores the instant itself under `CURRENT_TIMESTAMP`,
 *     which is no drift;
 *   - the physical column is character data ({@link isPgCharacterColumn});
 *   - the physical DEFAULT is one of the two spellings the catalog reports
 *     for the platform's old emission ({@link PG_PRE_CANONICAL_NOW_DEFAULT}).
 *     Anything else stays untouched.
 */

import { isMultiValueField, isNowDefaultToken } from '@objectstack/spec/data';

/**
 * The field types `nowColumnDefault` gives a temporal DEFAULT on PostgreSQL:
 * `datetime` (`CURRENT_TIMESTAMP` on a `timestamptz`), `date` and `time` (a
 * UTC-pinned expression on a `date` / `time` column). Every other type takes
 * the canonical text default since #37333.
 */
const PG_TEMPORAL_NOW_FIELD_TYPES: ReadonlySet<string> = new Set(['datetime', 'date', 'time']);

/**
 * The catalog spellings of the `NOW()` DEFAULT the platform emitted on a
 * non-temporal PostgreSQL column before #37333, as `information_schema.columns
 * .column_default` (and so knex `columnInfo()`) reports them. Measured on
 * PostgreSQL 16 on a `text` and a `character varying` column:
 * `DEFAULT CURRENT_TIMESTAMP` (what `knex.fn.now()` compiles to) reads back
 * `CURRENT_TIMESTAMP`, and `DEFAULT now()` reads back `now()` — no cast on
 * either. Anchored: `CURRENT_TIMESTAMP(3)`, `LOCALTIMESTAMP`,
 * `transaction_timestamp()` or any other expression is not recognised.
 */
const PG_PRE_CANONICAL_NOW_DEFAULT = /^(current_timestamp|now\(\))$/i;

/** A PostgreSQL character-data column, as `columnInfo()` spells its `data_type`. */
function isPgCharacterColumn(type: string | undefined): boolean {
  return /^(text|character varying|character)$/i.test(String(type ?? '').trim());
}

/**
 * Does this field's declaration give its PostgreSQL column the canonical
 * text `NOW()` DEFAULT on a fresh database — the `NOW()` token, on a
 * single-valued field of a type `nowColumnDefault` treats as non-temporal?
 * The apply arm asks this before it restates the DEFAULT, so it restates
 * exactly what `nowColumnDefault` gives a new column of that type.
 */
export function declaresPgNowTextDefault(field: { type?: unknown; multiple?: unknown; defaultValue?: unknown } | undefined): boolean {
  if (!field || !isNowDefaultToken(field.defaultValue)) return false;
  const type = String(field.type ?? '');
  if (PG_TEMPORAL_NOW_FIELD_TYPES.has(type)) return false;
  return !isMultiValueField({ type, multiple: field.multiple === true });
}

/**
 * Is this physical PostgreSQL column one the platform built under a `NOW()`
 * declaration before #37333 — a character column carrying the old
 * `CURRENT_TIMESTAMP` / `now()` DEFAULT — while the declaration now gives a
 * fresh column the canonical text default? See the module docblock for why
 * each condition is required.
 */
export function isPgPreCanonicalNowTextDefault(args: {
  dialect: string;
  field: { type?: unknown; multiple?: unknown; defaultValue?: unknown };
  column: { type: string; defaultValue?: unknown };
}): boolean {
  const { dialect, field, column } = args;
  if (dialect !== 'postgres') return false;
  if (!declaresPgNowTextDefault(field)) return false;
  if (!isPgCharacterColumn(column.type)) return false;
  return typeof column.defaultValue === 'string' && PG_PRE_CANONICAL_NOW_DEFAULT.test(column.defaultValue.trim());
}

/**
 * The finding's message: what the column stores today, what a fresh database
 * stores, that restating the DEFAULT rewrites no stored row, and the remedy
 * (`remedy`, the differ's sentence for a `safe` column entry).
 */
export function pgPreCanonicalNowTextDefaultMessage(table: string, column: string, actual: string, remedy: string): string {
  return (
    `${table}.${column}: the field declares the NOW() default, but the text column carries DEFAULT ${actual}, ` +
    `which stores the database server's local time as text (such as '2026-12-17 14:51:43.445089+08') for every ` +
    `insert that omits the field, where a new database stores the UTC instant 'YYYY-MM-DDTHH:MM:SS.sssZ'. ` +
    `Restating the default is non-destructive: rows already stored in the server-zone spelling are NOT rewritten. ` +
    remedy
  );
}
