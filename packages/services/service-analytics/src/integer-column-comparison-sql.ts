// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43343] A value with a fraction, compared with a field stored as an integer,
 * in this package's own SQL on PostgreSQL.
 *
 * A `rating` is stored in an integer column, and `rating > 3.5` is a fair
 * question about one. SQLite and MySQL answer it. PostgreSQL gives a bound
 * parameter the type of the column it meets, reads `'3.5'` as an integer and
 * refuses the statement (`22P02`), which left as a 500. So there both sides are
 * compared as `numeric`, which is exact for every integer:
 *
 * ```sql
 * CAST("stars" AS numeric) > CAST($1 AS numeric)
 * ```
 *
 * ## Which fields
 *
 * The declared type decides ({@link numericColumnFor}): `rating` is the one
 * field type stored as an integer. `driver-sql` casts in its own filters too,
 * and reads the column's type from the catalog instead
 * (`sql-driver-integer-column-comparand.ts`), because an external table may
 * keep any number field in an integer column. `NativeSQLStrategy` declines
 * external objects (ADR-0062 D6), so none reaches a statement it runs.
 *
 * ## Why the column is cast too
 *
 * A `rating` column an earlier release created is a `real`. Beside a `numeric`,
 * PostgreSQL compares a `real` as a double, and 3.3 would no longer match the
 * 3.3 it stores. Cast to `numeric`, it reads as 3.3.
 *
 * The cast comparison cannot use an index on the column. A whole number keeps
 * the statement it always had, and its index.
 */

import { numberComparandDoorVerdict, numericColumnFor } from '@objectstack/spec/data';
import type { StrategyContext } from '@objectstack/spec/contracts';
import type { DatasetScopedStrategyContext } from './strategies/types.js';
import { sqlDialectFor, type AnalyticsSqlDialect } from './text-match-sql.js';

/** Renders one side of a comparison, the column or a placeholder, as the comparison needs it. */
export type ComparisonSide = (sql: string) => string;

const asWritten: ComparisonSide = (sql) => sql;
const asNumeric: ComparisonSide = (sql) => `CAST(${sql} AS numeric)`;

/**
 * Whether PostgreSQL refuses `value` as an integer although it is a number. A
 * read scope's comparand may be numeric text (the `where` door has narrowed its
 * own to numbers by here). Text that is no number is left for the database.
 */
function isNumberNoIntegerReads(type: string, value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && !Number.isInteger(value);
  if (typeof value !== 'string' || /^-?\d+$/.test(value)) return false;
  return numberComparandDoorVerdict({ type }, value).verdict === 'narrows';
}

/**
 * How to render both sides of a comparison between a field declared `type` and
 * `values` (every member of a list, both bounds of a range).
 */
export function integerColumnComparison(
  dialect: AnalyticsSqlDialect,
  type: string | undefined,
  values: readonly unknown[],
): ComparisonSide {
  if (dialect !== 'postgres' || type === undefined || numericColumnFor(type)?.kind !== 'integer') return asWritten;
  return values.some((value) => isNumberNoIntegerReads(type, value)) ? asNumeric : asWritten;
}

/** {@link integerColumnComparison} for a `where` leaf: the dialect and the declared type, asked of the context. */
export function whereIntegerColumnComparison(
  ctx: StrategyContext,
  target: { object: string; field: string },
  values: readonly unknown[],
): ComparisonSide {
  const type = (ctx as DatasetScopedStrategyContext).declaredFieldType?.(target.object, target.field);
  return integerColumnComparison(sqlDialectFor(ctx, target.object), type, values);
}
