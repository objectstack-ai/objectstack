// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0155 D2, ADR-0170 D3] Which statements of `driver-sql` carry MySQL's
 * plan hint for a fixed-read leaf (`MYSQL_FIXED_READ_LEAF_PLAN_HINT`,
 * `@objectstack/core`, which says what it does and why).
 *
 * MySQL reads the hint on a statement's TOP `SELECT` alone, so the door that
 * owns the statement states it, ⛔ never the filter compiler, whose builder may
 * be a subquery (a composed `ReadableIds` scope, a joined related object) or a
 * predicate lifted out of its statement (a measure's own filter). Every read
 * door calls {@link hintFixedReadLeafPlan} once: `find` and its `explain`
 * (`readStatement`), `count`, `aggregate`, `distinct` and
 * `findWithWindowFunctions`.
 *
 * A predicate `UPDATE` or `DELETE` carries none: knex renders a hint on a
 * `SELECT` only. Its plan is the one it had before.
 */

import type { Knex } from 'knex';
import { MYSQL_FIXED_READ_LEAF_PLAN_HINT } from '@objectstack/core';
import { isComposedReadableIds, isFixedReadLeaf } from '@objectstack/spec/data';

/**
 * Does `value` (a condition, or a list of them) hold a fixed-read leaf,
 * wherever it sits, a composed `ReadableIds` scope included? Over-answering is
 * harmless: `applyFilters` refuses a misplaced leaf before anything runs.
 */
function holdsFixedReadLeaf(value: unknown, seen: Set<object> = new Set()): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (isFixedReadLeaf(value)) return true;
  if (seen.has(value)) return false;
  seen.add(value);
  if (isComposedReadableIds(value)) return holdsFixedReadLeaf(value.scope, seen);
  if (Array.isArray(value)) return value.some((member) => holdsFixedReadLeaf(member, seen));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value).some((member) => holdsFixedReadLeaf(member, seen));
}

/**
 * State the hint on `builder`, a statement's top `SELECT`, when it runs on
 * MySQL and any of `conditions`, the conditions compiled into the statement,
 * holds a fixed-read leaf. Call it once per statement.
 */
export function hintFixedReadLeafPlan(builder: Knex.QueryBuilder, ...conditions: readonly unknown[]): void {
  if ((builder.client as { dialect?: string } | undefined)?.dialect !== 'mysql') return;
  if (conditions.some((condition) => holdsFixedReadLeaf(condition))) builder.hintComment(MYSQL_FIXED_READ_LEAF_PLAN_HINT);
}
