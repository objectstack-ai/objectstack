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

import { isExpressionComputedField, readsOnlyOwnFields, servedFieldTest, type ServedFieldsPrincipal } from '@object-ui/core';
import { operandsOf } from './deriveMasterDetail';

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

type FieldDef = { expression?: unknown; requiredPermissions?: unknown } | undefined;

/** A field's `expression`, bare or in the `{ dialect, source }` envelope a build writes. */
function expressionSource(def: FieldDef): string | undefined {
  if (!isExpressionComputedField(def)) return undefined;
  const { expression } = def as { expression: string | { source: string } };
  return typeof expression === 'string' ? expression : expression.source;
}

/**
 * Does the server leave this field's value out of the reader's rows, though the
 * definition it served names the field (objectstack#45942)?
 *
 * Whoever may open Setup or Studio is served the whole definition, and nothing
 * they are sent names a field that `requiredPermissions` closes. The rows leave
 * its value out all the same, and with it every value computed from it. Their
 * definition does hold the declarations, so they are read here.
 */
function valueWithheld(name: string, { objectName, objectSchema, perms }: ServedColumnsOptions, seen: readonly string[] = []): boolean {
  const def = (objectSchema?.fields as Record<string, FieldDef> | undefined)?.[name];
  if (!def || !perms.isLoaded || seen.includes(name)) return false;
  if (!perms.checkField(objectName, name, 'read')) return true;
  if (Array.isArray(def.requiredPermissions) && !perms.hasCapabilities(def.requiredPermissions)) return true;
  return operandsOf(expressionSource(def)).some((operand) => valueWithheld(operand, { objectName, objectSchema, perms }, [...seen, name]));
}

/**
 * The child field a table's total sums, or `undefined` when the reader may not
 * read it. That sum is 0, which is a wrong statement and not a missing one, so
 * it is neither shown nor written to the parent.
 *
 * `stored` is the lines as they were read. An amount that reaches through a
 * reference can be withheld for a field of the referenced object, whose
 * definition is not here; a stored line without the amount then says so.
 */
export function servedAmountField(
  amountField: string | undefined,
  options: ServedColumnsOptions,
  stored: readonly Record<string, unknown>[] = [],
): string | undefined {
  if (!amountField || !readableFieldTest(options)(amountField) || valueWithheld(amountField, options)) return undefined;
  const source = expressionSource((options.objectSchema?.fields as Record<string, FieldDef> | undefined)?.[amountField]);
  const reachesOut = source !== undefined && !readsOnlyOwnFields(source);
  return reachesOut && stored.some((line) => !(amountField in line)) ? undefined : amountField;
}
