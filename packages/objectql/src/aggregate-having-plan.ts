// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47176] The `having` of an ordered or cut aggregate, as a condition the
 * driver's own statement applies to the groups before it orders, cuts and
 * counts them (`aggregate-order-cut.ts`).
 *
 * `having-filter.ts` defines what a `having` keeps. This module hands down the
 * part of it SQL answers alike on every dialect, and names the rest:
 *
 * - a column the query makes a NUMBER (`count`, `count_distinct`, `sum`, `avg`,
 *   `min` / `max` of a number field, a grouped number field), compared with
 *   numbers: equality, the ordering operators, `$between`, `$in`, `$nin`;
 * - any column tested for having a value: `$null`, `$exists`, and `null` as the
 *   comparand of an equality (a list refuses one at its own door);
 * - `$and`, `$or` and `$not` over those.
 *
 * Text, dates and the operators on them are not handed down: a database
 * compares text by its collation and a date by its column type, the engine by
 * neither. A condition of that kind is almost always on a grouped field, where
 * `where` says the same thing before any group is formed.
 *
 * ⛔ A condition that is not handed down is never applied to a page after the
 * statement: the order, the cut and the count would be of other groups.
 */

import type { AggregatedColumnClass } from './having-filter.js';

/**
 * The most values one `having` may hand down: each is a parameter of the
 * statement, and a database bounds those.
 */
export const AGGREGATE_HAVING_VALUES_MAX = 500;

/**
 * A condition over the columns of the aggregated row. Two-valued: a comparison
 * or a list holds of no column without a value, so `not` of one holds there.
 * `driver-sql` compiles the same shape (`sql-driver-aggregate-having.ts`).
 */
export type AggregateGroupCondition =
  | { readonly kind: 'and' | 'or'; readonly of: readonly AggregateGroupCondition[] }
  | { readonly kind: 'not'; readonly of: AggregateGroupCondition }
  /** The column has no value. */
  | { readonly kind: 'empty'; readonly column: string }
  | { readonly kind: 'compare'; readonly column: string; readonly op: '=' | '>' | '>=' | '<' | '<='; readonly value: number }
  | { readonly kind: 'in'; readonly column: string; readonly values: readonly number[] };

/** The condition to hand down (`undefined`: the `having` filters nothing), or why it cannot be. */
export type AggregateHavingPlan =
  | { readonly condition: AggregateGroupCondition | undefined }
  | { readonly reason: string };

/** Thrown inside the walk only; {@link planAggregateHaving} answers it as `reason`. */
class NotHandedDown {
  constructor(readonly reason: string) {}
}

const ORDERING = { $gt: '>', $gte: '>=', $lt: '<', $lte: '<=' } as const;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function isOperatorObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || value instanceof Date) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) => key.startsWith('$'));
}

/**
 * Plan `having` against the aggregated row's column `classes`
 * (`aggregatedRowColumnClasses`). Every door that refuses a `having` for what it
 * is has already run.
 */
export function planAggregateHaving(
  having: unknown,
  classes: ReadonlyMap<string, AggregatedColumnClass | undefined>,
): AggregateHavingPlan {
  if (having === null || typeof having !== 'object' || Object.keys(having).length === 0) return { condition: undefined };
  let values = 0;

  const number = (column: string, op: string, value: unknown): number => {
    if (classes.get(column) !== 'numeric') {
      throw new NotHandedDown(`its condition on '${column}', which is not a number column of the row`);
    }
    if (!isNumber(value)) throw new NotHandedDown(`its \`${op}\` on '${column}', whose comparand is not a number`);
    values += 1;
    if (values > AGGREGATE_HAVING_VALUES_MAX) throw new NotHandedDown(`more than ${AGGREGATE_HAVING_VALUES_MAX} values`);
    return value;
  };
  const not = (of: AggregateGroupCondition): AggregateGroupCondition => ({ kind: 'not', of });
  const empty = (column: string): AggregateGroupCondition => ({ kind: 'empty', column });
  const equals = (column: string, op: string, value: unknown): AggregateGroupCondition => (
    value === null ? empty(column) : { kind: 'compare', column, op: '=', value: number(column, op, value) }
  );
  const oneOf = (column: string, op: string, list: unknown): AggregateGroupCondition => {
    if (!Array.isArray(list)) throw new NotHandedDown(`its \`${op}\` on '${column}', whose comparand is not a list`);
    // An empty list holds nothing, which SQL has no `in ()` for.
    if (list.length === 0) return { kind: 'or', of: [] };
    return { kind: 'in', column, values: list.map((member) => number(column, op, member)) };
  };

  const operator = (column: string, op: string, target: unknown): AggregateGroupCondition => {
    switch (op) {
      case '$eq': return equals(column, op, target);
      case '$ne': return not(equals(column, op, target));
      case '$gt': case '$gte': case '$lt': case '$lte':
        return { kind: 'compare', column, op: ORDERING[op], value: number(column, op, target) };
      case '$between': {
        const [low, high] = Array.isArray(target) && target.length === 2 ? target : [undefined, undefined];
        return {
          kind: 'and',
          of: [
            { kind: 'compare', column, op: '>=', value: number(column, op, low) },
            { kind: 'compare', column, op: '<=', value: number(column, op, high) },
          ],
        };
      }
      case '$in': return oneOf(column, op, target);
      case '$nin': return not(oneOf(column, op, target));
      case '$null': case '$exists': {
        if (typeof target !== 'boolean') throw new NotHandedDown(`its \`${op}\` on '${column}', whose comparand is not a boolean`);
        return target === (op === '$null') ? empty(column) : not(empty(column));
      }
      default: throw new NotHandedDown(`its \`${op}\` on '${column}'`);
    }
  };

  const walk = (node: unknown): AggregateGroupCondition => {
    if (node === null || typeof node !== 'object') throw new NotHandedDown('a branch that is not a condition');
    return {
      kind: 'and',
      of: Object.entries(node).flatMap(([key, value]): AggregateGroupCondition[] => {
        if (key === '$and' || key === '$or') {
          return [{ kind: key === '$and' ? 'and' : 'or', of: (Array.isArray(value) ? value : [value]).map(walk) }];
        }
        if (key === '$not') return [not(walk(value))];
        if (isOperatorObject(value)) return Object.entries(value).map(([op, target]) => operator(key, op, target));
        return [equals(key, '$eq', value)];
      }),
    };
  };

  try {
    return { condition: walk(having) };
  } catch (error) {
    if (error instanceof NotHandedDown) return { reason: error.reason };
    throw error;
  }
}
