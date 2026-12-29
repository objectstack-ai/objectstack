/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The amounts of a document's lines, by the currency each is in: what the
 * Subtotal, Tax and Total under a form's lines are drawn from, and what decides
 * whether the lines have ONE total to store on the document.
 */

import React from 'react';
import { recordCurrencyReadField, resolveFieldCurrency } from '@object-ui/i18n';
import { decimalSum } from '@object-ui/fields';
import { isExpressionComputedField } from '@object-ui/core';
import { isBlankRow } from './masterDetailTx';
import { followedColumnCurrencies, type parentCurrencyFieldsOf } from './parentCurrencyColumns';
import { servedAmountField, type ServedColumnsOptions } from './servedColumns';

/** The field shape `resolveFieldCurrency` reads — the one currency resolver. */
export type CurrencyFieldDef = Parameters<typeof resolveFieldCurrency>[0];

type Row = Readonly<Record<string, unknown>>;

/** One collection's amount field, with what says which currency it is in. */
export interface LineAmountField {
  amountField: string;
  /** The child object's definition of `amountField`. */
  amountFieldDef: CurrencyFieldDef;
  /** The child fields that follow the header's currency (`parentCurrencyFieldsOf`). */
  parentCurrencyFields: ReturnType<typeof parentCurrencyFieldsOf>;
  relationshipField: string | undefined;
}

/**
 * The currency of a collection's amounts, line by line (objectui#11132): the
 * header's code for an amount that follows the header (ADR-0144 D2 as amended),
 * else what `resolveFieldCurrency` answers for the amount field on that line,
 * as the line grid reads it: the line's own code (objectstack#45940), the
 * field's fixed currency, else the tenant default. `undefined` when none is
 * known. ⛔ No constant: the totals used to print a literal `¥`.
 */
export function amountCurrencyOf(
  { amountField, amountFieldDef, parentCurrencyFields }: LineAmountField,
  tenantCurrency: string | undefined,
  header: Row | null | undefined,
): (line?: Row) => string | undefined {
  if (parentCurrencyFields && amountField in parentCurrencyFields) {
    const followed = followedColumnCurrencies(parentCurrencyFields, header, tenantCurrency)?.[amountField];
    return () => followed;
  }
  return (line) => resolveFieldCurrency(amountFieldDef, tenantCurrency, line);
}

/**
 * The amounts in each currency, in the order the lines name them. A line with no
 * amount names no currency. An amount with no known currency stands on its own.
 *
 * A line the save skips (`isBlankRow`: a seeded `initialRows` line nobody has
 * edited, a line that holds only what the form filled) is skipped here too: a
 * non-zero default amount on such a line would otherwise count in the totals on
 * screen and in the stored one while no child record carries it.
 */
export function amountsByCurrency(
  lines: readonly Record<string, any>[],
  { amountField, relationshipField }: LineAmountField,
  currencyOf: (line: Row) => string | undefined,
): Map<string | undefined, number[]> {
  const amounts = new Map<string | undefined, number[]>();
  for (const line of lines) {
    if (line[amountField] == null || line[amountField] === '' || isBlankRow(line, relationshipField)) continue;
    const currency = currencyOf(line);
    amounts.set(currency, [...(amounts.get(currency) ?? []), Number(line[amountField])]);
  }
  return amounts;
}

/**
 * What a document stores as the total of its lines: their sum, or `sum: null`
 * and why there is no one number to store.
 */
export type LineTotal =
  | { sum: number }
  | { sum: null; why: 'several' }
  | { sum: null; why: 'other'; lines: string; total: string };

function serverWorksOut(def: unknown): boolean {
  const type = (def as { type?: unknown } | null | undefined)?.type;
  return type === 'summary' || type === 'formula' || isExpressionComputedField(def);
}

/**
 * The total to store in the header's field `totalFieldDef` (objectstack#46852).
 *
 * None when the lines are in more than one currency: their sum is an amount in
 * none of them, and the server refuses that sum at its own doors (a roll-up at
 * registration, an ungrouped aggregate at the query). None either when every
 * line is in one currency and the total field is in another, whose sign the
 * number would be read with.
 *
 * The second is judged only on a currency the amount field or its line STATES
 * (its own code, the header's, a fixed one). An amount that only defaults to the
 * organization's currency says nothing about the currency a document is in.
 *
 * A total the server works out (a `summary`, a `formula`, an `expression`) is the
 * server's: what is written here is not kept, and nothing is left empty.
 */
export function lineTotal(
  lines: readonly Record<string, any>[],
  field: LineAmountField,
  totalFieldDef: unknown,
  tenantCurrency: string | undefined,
  header: Row | null | undefined,
): LineTotal {
  const amounts = amountsByCurrency(lines, field, amountCurrencyOf(field, tenantCurrency, header));
  // Exactly: the stored total has no more decimals than the amounts.
  const sum = decimalSum([...amounts.values()].flat());
  if (serverWorksOut(totalFieldDef)) return { sum };
  if (amounts.size > 1) return { sum: null, why: 'several' };
  const [stated] = amountsByCurrency(lines, field, amountCurrencyOf(field, undefined, header)).keys();
  const total = (totalFieldDef as { type?: unknown } | null | undefined)?.type === 'currency'
    ? resolveFieldCurrency(totalFieldDef as CurrencyFieldDef, tenantCurrency, header)
    : undefined;
  return stated && total && stated !== total ? { sum: null, why: 'other', lines: stated, total } : { sum };
}

/**
 * May the lines' total be written: is this reader sent the code of the currency
 * each line is in? Where the code is a field of the line that they may not
 * read, yen and dollars look alike here, and one sum of both would be stored.
 */
export function lineCurrencyServed(amountField: string, options: ServedColumnsOptions): boolean {
  const def = (options.objectSchema?.fields as Record<string, unknown> | undefined)?.[amountField];
  const code = recordCurrencyReadField(def as Parameters<typeof recordCurrencyReadField>[0]);
  return !code || code.expand || servedAmountField(code.field, options) !== undefined;
}

/** What stands beside the lines when their document stores no total. */
export function noLineTotalMessage(
  total: LineTotal,
  t: (key: string, vars?: Record<string, unknown>) => string,
): string | null {
  if (total.sum !== null) return null;
  return total.why === 'several'
    ? t('form.lineItems.noTotalSeveralCurrencies')
    : t('form.lineItems.noTotalOtherCurrency', { lines: total.lines, total: total.total });
}

/** The note under the lines, on its own line at the end where the total would stand. */
export const NoLineTotal: React.FC<{ children: string }> = ({ children }) => (
  <p className="text-end text-xs text-muted-foreground" role="status" data-testid="line-items-no-total">{children}</p>
);
