// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47176] The `having` of an ordered or cut aggregate, compiled into the WHERE
 * of the outer statement that orders, cuts and counts the groups
 * (`sql-driver-aggregation.ts`, `__os_groups`): a window over it counts the
 * groups it kept, and the cut is taken from those.
 *
 * The engine hands the condition (`objectql` `aggregate-having-plan.ts`, whose
 * shape {@link AggregateGroupCondition} is), already reduced to what SQL
 * answers alike on every dialect, and it is held to the answer `having` has
 * everywhere else, which is over the SERVED row:
 *
 * - a number column is compared as the double its row is served with, parsed
 *   from the column's text on the dialects that hand a client that text
 *   (`doubleAccumulationOperand`), so `0.1` equals an exact decimal `0.1`;
 * - a column that answers an identity over nothing (a `sum`'s 0) is compared,
 *   and tested for a value, as that identity;
 * - every leaf is two-valued: of a column with no value no comparison holds, and
 *   its negation does; nor of a stored NaN.
 */

import { doubleAccumulationOperand } from '@objectstack/core';
import type { SqlDialectName } from './schema-drift.js';

/** A condition over the grouped statement's columns, as the engine hands it. */
export type AggregateGroupCondition =
  | { readonly kind: 'and' | 'or'; readonly of: readonly AggregateGroupCondition[] }
  | { readonly kind: 'not'; readonly of: AggregateGroupCondition }
  | { readonly kind: 'empty'; readonly column: string }
  | { readonly kind: 'compare'; readonly column: string; readonly op: '=' | '>' | '>=' | '<' | '<='; readonly value: number }
  | { readonly kind: 'in'; readonly column: string; readonly values: readonly number[] };

const COMPARISONS: ReadonlySet<unknown> = new Set(['=', '>', '>=', '<', '<=']);
const isNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value);

/** Is this a condition the engine composed? Judged before anything compiles: `op` goes into the statement's text. */
export function isAggregateGroupCondition(value: unknown): value is AggregateGroupCondition {
  const c = value as { kind?: unknown; of?: unknown; column?: unknown; op?: unknown; value?: unknown; values?: unknown } | null;
  if (c === null || typeof c !== 'object') return false;
  switch (c.kind) {
    case 'and': case 'or': return Array.isArray(c.of) && c.of.every(isAggregateGroupCondition);
    case 'not': return isAggregateGroupCondition(c.of);
    case 'empty': return typeof c.column === 'string';
    case 'compare': return typeof c.column === 'string' && COMPARISONS.has(c.op) && isNumber(c.value);
    case 'in': return typeof c.column === 'string' && Array.isArray(c.values) && c.values.length > 0 && c.values.every(isNumber);
    default: return false;
  }
}

/** The columns a condition names, for the check that the statement projects each. */
export function aggregateGroupConditionColumns(c: AggregateGroupCondition): string[] {
  switch (c.kind) {
    case 'and': case 'or': return c.of.flatMap(aggregateGroupConditionColumns);
    case 'not': return aggregateGroupConditionColumns(c.of);
    default: return [c.column];
  }
}

/** `ref`, a number column of the derived table, as the double its row is served with. */
function servedDoubleSql(ref: string, dialect: SqlDialectName): string {
  switch (dialect) {
    case 'postgres': case 'mysql': return doubleAccumulationOperand(ref, dialect);
    case 'oracle': return `cast(${ref} as binary_double)`;
    case 'mssql': return `cast(${ref} as float)`;
    default: return `cast(${ref} as real)`;
  }
}

/**
 * The predicate, and its bindings in the order its text reads them.
 * `refOf` names a column of the derived table, quoted; `identities` is what a
 * column answers over nothing, for the columns that answer something.
 */
export function aggregateGroupConditionSql(
  condition: AggregateGroupCondition,
  dialect: SqlDialectName,
  refOf: (column: string) => string,
  identities: ReadonlyMap<string, number>,
): { sql: string; bindings: number[] } {
  const bindings: number[] = [];
  const served = (column: string): string => {
    const double = servedDoubleSql(refOf(column), dialect);
    const identity = identities.get(column);
    return identity === undefined ? double : `coalesce(${double}, ${String(identity)})`;
  };
  const compile = (c: AggregateGroupCondition): string => {
    switch (c.kind) {
      case 'and': case 'or':
        if (c.of.length === 0) return c.kind === 'and' ? '1 = 1' : '1 = 0';
        return `(${c.of.map(compile).join(` ${c.kind} `)})`;
      case 'not': return `not (${compile(c.of)})`;
      case 'empty': return identities.has(c.column) ? '1 = 0' : `${refOf(c.column)} is null`;
      case 'compare': case 'in': {
        const list = c.kind === 'in' ? c.values : [c.value];
        bindings.push(...list);
        const test = c.kind === 'in' ? `in (${list.map(() => '?').join(', ')})` : `${c.op} ?`;
        // PostgreSQL alone stores NaN, and orders it above every number.
        if (dialect === 'postgres') return `coalesce(nullif(${served(c.column)}, 'NaN') ${test}, false)`;
        const comparison = `${served(c.column)} ${test}`;
        return identities.has(c.column) ? comparison : `(${refOf(c.column)} is not null and ${comparison})`;
      }
    }
  };
  return { sql: compile(condition), bindings };
}
