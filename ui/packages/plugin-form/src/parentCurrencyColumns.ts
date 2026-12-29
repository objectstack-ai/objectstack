/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0144 D2 as amended, on a header-and-lines form: a line amount whose
 * `currencyField` is `MASTER_DETAIL.CODE` through the very relation the lines
 * hang under is in the header's currency. The line grid's columns carry no
 * field definition, so this host, which holds the child schema and the live
 * header record, names those columns' currency (`GridField`'s
 * `columnCurrencies`). Read through the one resolver, `resolveFieldCurrency`.
 */
import { recordCurrencyPath, resolveFieldCurrency, withFollowedParent, type FieldCurrencyConfig } from '@object-ui/i18n';
import { summaryDeclaresCurrency, type ColumnCurrencies } from '@object-ui/fields';
import { FILE_REFERENCE_TYPES, STRUCTURED_JSON_TYPES } from '@objectstack/spec/browser-safe';

type CurrencyDef = { currencyConfig?: FieldCurrencyConfig };

/**
 * The child fields whose currency follows the header through
 * `relationshipField`, by name, or `undefined` when none does (the common
 * case). A path through another `master_detail` follows another parent, never
 * this header, so it is not named.
 */
export function parentCurrencyFieldsOf(
  childFields: Readonly<Record<string, unknown>> | null | undefined,
  relationshipField: string | undefined,
): Readonly<Record<string, CurrencyDef>> | undefined {
  if (!childFields || typeof childFields !== 'object' || !relationshipField) return undefined;
  let out: Record<string, CurrencyDef> | undefined;
  for (const [name, def] of Object.entries(childFields)) {
    if (recordCurrencyPath(def as CurrencyDef)?.via !== relationshipField) continue;
    (out ??= {})[name] = def as CurrencyDef;
  }
  return out;
}

/**
 * The child fields a line grid's column does not say enough about, by name, or
 * `undefined` when there is none: `GridField`'s `columnFields`.
 *
 *  - One that holds an amount of money (`currency`, a `formula` returning
 *    `currency`, or a `summary` that declares one): the grid reads a pick's
 *    target currency off it, as the record form does (objectstack#36249), and
 *    the currency each line's amount is in (objectstack#45940).
 *  - One that stores an object (an address, a location, a composite, …), or a
 *    file with no cell of its own (a video): the grid draws it as a list does,
 *    and does not open a text box over it (objectstack#45162). An address is
 *    edited part by part, and its `requiredParts` are read off it too.
 */
export function currencyFieldDefsOf(
  childFields: Readonly<Record<string, unknown>> | null | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (!childFields || typeof childFields !== 'object') return undefined;
  let out: Record<string, unknown> | undefined;
  for (const [name, def] of Object.entries(childFields)) {
    const d = def as { type?: unknown; returnType?: unknown } | null;
    if (!d || typeof d !== 'object') continue;
    const money = d.type === 'currency' || (d.type === 'formula' && d.returnType === 'currency')
      || (d.type === 'summary' && summaryDeclaresCurrency(d));
    const object = STRUCTURED_JSON_TYPES.has(d.type as string) || FILE_REFERENCE_TYPES.has(d.type as string);
    if (money || object) (out ??= {})[name] = def;
  }
  return out;
}

/**
 * The currency of each following column, read off the live header record. A
 * header with no code yet maps the column to `undefined`: no symbol, never the
 * tenant's, as the resolver answers a following row with a blank parent.
 */
export function followedColumnCurrencies(
  fields: Readonly<Record<string, CurrencyDef>> | undefined,
  header: Readonly<Record<string, unknown>> | null | undefined,
  tenantCurrency: string | undefined,
): ColumnCurrencies | undefined {
  if (!fields) return undefined;
  const out: Record<string, string | undefined> = {};
  for (const [name, def] of Object.entries(fields)) {
    out[name] = resolveFieldCurrency(def, tenantCurrency, withFollowedParent(undefined, def, header ?? {}));
  }
  return out;
}

/**
 * The currency of each amount on ONE line, for the `computeRow` a host runs
 * itself (objectstack#45940): `followed` for the columns that follow the
 * header, and for every other amount its own field's currency read on that
 * line, as the grid reads it (`columnFields`, {@link currencyFieldDefsOf}).
 */
export function lineColumnCurrencies(
  line: Readonly<Record<string, unknown>>,
  followed: ColumnCurrencies | undefined,
  columnFields: Readonly<Record<string, unknown>> | undefined,
  tenantCurrency: string | undefined,
): ColumnCurrencies {
  const own = Object.entries(columnFields ?? {}).map(([name, def]) => [name, resolveFieldCurrency(def as CurrencyDef, tenantCurrency, line)]);
  return { ...Object.fromEntries(own), ...followed };
}
