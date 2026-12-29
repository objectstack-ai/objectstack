// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] `find`'s ORDER BY on a single-choice field (`select`, `radio`), in
 * the order its options are declared.
 *
 * The column stores the option's code, so ordered by the stored value a
 * priority sorts high, low, normal. Ruling 7986059903: ascending is the order
 * of the dropdown and descending its reverse, for every caller. The declared
 * codes are the engine's to know: it hands them down on the query under
 * {@link OPTION_ORDER_DIRECTIVE}, and a sorted field they name is ordered by
 *
 * ```sql
 * ORDER BY CASE CAST(priority AS text)
 *            WHEN 'low' THEN 0 WHEN 'normal' THEN 1 WHEN 'high' THEN 2
 *            ELSE CASE WHEN priority IS NULL THEN 4 ELSE 3 END END,
 *          priority
 * ```
 *
 * - **Always ascending.** Descending reverses the positions of the declared
 *   codes, not the direction, so a value the options no longer list comes after
 *   every listed one in both directions, and an empty value after those.
 * - **The column itself is the next key**, in the direction asked for: it
 *   orders the values no option lists among themselves, and says nothing about
 *   two rows of one option, which fall to the caller's next key.
 * - **The column is compared as text**, except on SQLite, which compares any
 *   two types. An external table may store the code as a native enum or a
 *   number, and there a comparison with a code the type does not have is an
 *   error (PostgreSQL, SQL Server) or a match with 0 (MySQL).
 *
 * No index orders by the expression. A field the directive does not name is
 * ordered by its stored value, as before.
 */

import type { Knex } from 'knex';

/**
 * The query key `find` reads the declared codes from. A `Symbol.for` key the
 * engine sets after every middleware has run: no request can carry it.
 */
export const OPTION_ORDER_DIRECTIVE: unique symbol = Symbol.for('objectstack.driver.find.optionOrder');

/** Each option-ordered field's codes, in the order they are declared. */
export type OptionOrderDirective = ReadonlyMap<string, readonly string[]>;

/**
 * The directive on `query`, checked, or `undefined` when none rides there. One
 * built wrong is our own plumbing, refused rather than half-read.
 */
export function optionOrderDirectiveOf(query: unknown): OptionOrderDirective | undefined {
  if (query === null || typeof query !== 'object') return undefined;
  const directive = (query as Record<symbol, unknown>)[OPTION_ORDER_DIRECTIVE];
  if (directive === undefined) return undefined;
  const wellFormed = directive instanceof Map
    && [...directive].every(([field, codes]) => typeof field === 'string' && Array.isArray(codes) && codes.length > 0
      && codes.every((code) => typeof code === 'string'));
  if (!wellFormed) {
    throw new Error('find(): the engine-internal option-order directive is malformed; the query was NOT run.');
  }
  return directive as OptionOrderDirective;
}

/** The type a column is read as before it is compared with a code, by knex's `client.dialect`. */
const TEXT_OF: Readonly<Record<string, string>> = {
  mssql: 'cast(?? as nvarchar(4000))',
  mysql: 'cast(?? as char)',
  oracle: 'to_char(??)',
  postgresql: 'cast(?? as text)',
};

/** The rank `column` is ordered by in the declared order of `codes`: always ascending, the column itself the next key. */
export function declaredOptionRank(
  dialect: string,
  column: string,
  codes: readonly string[],
  direction: 'asc' | 'desc',
): { readonly sql: string; readonly bindings: string[] } {
  const listed = [...new Set(codes)];
  const last = listed.length - 1;
  const arms = listed.map((_, i) => `when ? then ${direction === 'desc' ? last - i : i}`).join(' ');
  return {
    sql: `case ${TEXT_OF[dialect] ?? '??'} ${arms} else case when ?? is null then ${listed.length + 1} else ${listed.length} end end`,
    bindings: [column, ...listed, column],
  };
}

/**
 * [#46607] What a JSON-stored column is ordered by, by knex's `client.dialect`.
 * PostgreSQL has no order for `json` (42883), so the column is ordered by the
 * text it stores, as SQLite orders it, whose JSON column is that text. The same
 * text groups the rows of a latest-per read, which `json` cannot do either.
 */
const JSON_ORDER_OF: Readonly<Record<string, string>> = { postgresql: 'cast(?? as text)' };

/** The expression that orders `column`, one `??` in it. */
export function orderedColumnSql(dialect: string, storedJson: boolean): string {
  return (storedJson ? JSON_ORDER_OF[dialect] : undefined) ?? '??';
}

/** One ORDER BY key, as {@link orderByKey} reads it. */
export interface OrderByKey {
  readonly column: string;
  readonly direction: 'asc' | 'desc';
  /** The declared codes to order by, in place of the stored value. */
  readonly codes?: readonly string[];
  /** Whether the column is JSON-stored (`SqlDriver.isJsonColumn`). */
  readonly storedJson?: boolean;
}

/** Order `builder` by one key: its declared options, the text of a JSON-stored column, or the column. */
export function orderByKey(builder: Knex.QueryBuilder, key: OrderByKey): Knex.QueryBuilder {
  const { codes, column, direction } = key;
  if (codes !== undefined) return orderByDeclaredOption(builder, column, codes, direction);
  const ordered = orderedColumnSql(builder.client.dialect, key.storedJson === true);
  return ordered === '??' ? builder.orderBy(column, direction) : builder.orderByRaw(`${ordered} ${direction}`, [column]);
}

/** Order `builder` by `column` in the declared order of `codes`. */
export function orderByDeclaredOption(
  builder: Knex.QueryBuilder,
  column: string,
  codes: readonly string[],
  direction: 'asc' | 'desc',
): Knex.QueryBuilder {
  const rank = declaredOptionRank(builder.client.dialect, column, codes, direction);
  return builder.orderByRaw(rank.sql, rank.bindings).orderBy(column, direction);
}
