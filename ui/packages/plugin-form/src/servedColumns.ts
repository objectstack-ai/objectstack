/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which of a line table's authored columns, and which total, this reader has
 * the values for (objectstack#44800).
 *
 * A field is refused in two ways: a permission set's field rule, which
 * `checkField` answers, and the field's own `requiredPermissions`, which only
 * the served definition shows (`servedFieldTest`, `@object-ui/core`). Both leave
 * the value out of the row.
 */

import { servedFieldTest, type ServedFieldsPrincipal } from '@object-ui/core';

export interface ServedColumn {
  name?: unknown;
  computed?: unknown;
  expr?: unknown;
}

export interface ServedColumnsOptions {
  objectName: string;
  /** The object definition served to this reader; `null` until it has loaded. */
  objectSchema: { fields?: unknown } | null | undefined;
  perms: ServedFieldsPrincipal & { checkField(object: string, field: string, action: 'read'): boolean };
}

/** The names a computed column's arithmetic reads: `qty`, or `record.qty`. */
const operandsOf = (expr: unknown): string[] =>
  typeof expr === 'string' ? (expr.match(/[A-Za-z_]\w*/g) ?? []).filter((name) => name !== 'record') : [];

/**
 * The verdict per column name. A computed column need not name a field of the
 * child, so it is judged by what its expression reads: a field, or another
 * computed column of the table.
 */
function columnTest(
  columns: readonly ServedColumn[],
  { objectName, objectSchema, perms }: ServedColumnsOptions,
): (name: string) => boolean {
  const isServed = servedFieldTest(objectSchema, perms);
  const hasValue = (name: string, seen: readonly string[]): boolean => {
    if (seen.includes(name)) return true;
    const computed = columns.find((c) => c?.name === name && c.computed === true);
    if (computed) return operandsOf(computed.expr).every((operand) => hasValue(operand, [...seen, name]));
    return isServed(name) && (!perms.isLoaded || perms.checkField(objectName, name, 'read'));
  };
  return (name) => hasValue(name, []);
}

/** The authored columns without those the reader has no values for. */
export function servedColumns<T extends ServedColumn>(columns: T[], options: ServedColumnsOptions): T[] {
  const hasValue = columnTest(columns, options);
  return columns.filter((c) => typeof c?.name !== 'string' || hasValue(c.name));
}

/**
 * The column a table's total sums, or `undefined` when the reader has no values
 * for it. Such a sum is 0, which is a wrong statement and not a missing one, so
 * it is neither shown nor written to the parent.
 */
export function servedAmountField(
  amountField: string | undefined,
  columns: readonly ServedColumn[],
  options: ServedColumnsOptions,
): string | undefined {
  return amountField && columnTest(columns, options)(amountField) ? amountField : undefined;
}
