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
  uiReadonly?: unknown;
}

export interface ServedColumnsOptions {
  objectName: string;
  /** The object definition served to this reader; `null` until it has loaded. */
  objectSchema: { fields?: unknown } | null | undefined;
  perms: ServedFieldsPrincipal & { checkField(object: string, field: string, action: 'read'): boolean };
}

/** The verdict per FIELD of the child: may this reader read it, as far as the client can tell. */
function readableFieldTest({ objectName, objectSchema, perms }: ServedColumnsOptions): (name: string) => boolean {
  const isServed = servedFieldTest(objectSchema, perms);
  return (name) => isServed(name) && (!perms.isLoaded || perms.checkField(objectName, name, 'read'));
}

/** The names a computed column's arithmetic reads: `qty`, or `record.qty`. */
export const operandsOf = (expr: unknown): string[] =>
  typeof expr === 'string' ? (expr.match(/[A-Za-z_]\w*/g) ?? []).filter((name) => name !== 'record') : [];

/**
 * The columns this reader has values for.
 *
 * A computed column need not name a field of the child, so it is judged by what
 * its expression reads: a field, or another computed column. Where a value is
 * missing there, working it out again would put 0 over the line's amount. Such a
 * column keeps the value stored on the line, locked, when the reader may read
 * that field, and is left out when they may not.
 */
export function servedColumns<T extends ServedColumn>(columns: T[], options: ServedColumnsOptions): T[] {
  const isReadable = readableFieldTest(options);
  const hasOperands = (column: ServedColumn, seen: readonly unknown[] = []): boolean =>
    operandsOf(column.expr).every((operand) => {
      if (isReadable(operand) || seen.includes(operand)) return true;
      const other = columns.find((c) => c?.name === operand && c.computed === true);
      return !!other && hasOperands(other, [...seen, operand]);
    });
  const { perms, objectName } = options;
  return columns.flatMap((c): T[] => {
    if (typeof c?.name !== 'string') return [c];
    if (c.computed !== true) return isReadable(c.name) ? [c] : [];
    if (perms.isLoaded && !perms.checkField(objectName, c.name, 'read')) return [];
    if (hasOperands(c)) return [c];
    return isReadable(c.name) ? [{ ...c, computed: undefined, expr: undefined, uiReadonly: true }] : [];
  });
}

/**
 * The child field a table's total sums, or `undefined` when the reader may not
 * read it. That sum is 0, which is a wrong statement and not a missing one, so
 * it is neither shown nor written to the parent.
 */
export function servedAmountField(amountField: string | undefined, options: ServedColumnsOptions): string | undefined {
  return amountField && readableFieldTest(options)(amountField) ? amountField : undefined;
}
