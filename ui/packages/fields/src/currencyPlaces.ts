/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Whether a typed amount fits the currency it is in (objectstack#47742).
 *
 * An amount with more decimal places than its currency has is refused, in the
 * record form's words, wherever it is typed: a list cell, the record page, a
 * form. ⛔ It is never rounded: the number a person typed is money, and another
 * number must not be stored in its place without a word.
 */
import { resolveFieldCurrency } from './currency.js';
import { currencyDisplayWidth } from './widgets/number-format.js';

type CurrencyFieldDef = Parameters<typeof resolveFieldCurrency>[0];

type Row = Readonly<Record<string, unknown>> | null | undefined;
type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The decimal places an amount of `field` may have, or `undefined` while a
 * `record`-mode amount's record names no currency: KWD keeps a third place, so
 * there is nothing to judge by.
 */
export function currencyPlacesOf(
  field: CurrencyFieldDef,
  tenantCurrency: string | undefined,
  record: Row,
): number | undefined {
  const currency = resolveFieldCurrency(field, tenantCurrency, record);
  if (currency === undefined && field?.currencyConfig?.currencyMode === 'record') return undefined;
  return currencyDisplayWidth(currency);
}

/** Decimal places of a number, from its canonical text (`1e-7` has seven). */
function decimalPlacesOf(n: number): number {
  const [mantissa, exponent = '0'] = String(n).split('e');
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
}

/** Why `value` is refused for having more than `places` decimal places, or `null`. */
export function currencyPlacesRefusal(value: unknown, places: number | undefined, label: string, t: Translate): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (places === undefined || decimalPlacesOf(value) <= places) return null;
  // The record form's sentences; the defaults are the `en` pack's words, for a
  // host with no language pack.
  return places === 0
    ? t('validation.wholeNumber', { field: label, defaultValue: '{{field}} must be a whole number' })
    : t('validation.decimalPlaces', { field: label, places, defaultValue: 'Decimal places allowed in {{field}}: {{places}}' });
}

export interface AmountRefusalsInput {
  /** The object's fields, by name. */
  fields: Readonly<Record<string, unknown>> | null | undefined;
  /** What is about to be written. */
  changes: Readonly<Record<string, unknown>>;
  /**
   * The record as it is stored. A value it already holds is not judged: one
   * stored with more places (an import, the API) is not the person's to correct
   * before they may save something else.
   */
  saved: Row;
  /** The tenant's default currency (`useLocalization`). */
  tenantCurrency: string | undefined;
  /** What a field is called in the sentence. */
  labelOf: (name: string) => string;
  t: Translate;
}

/**
 * The amounts of `changes` refused for their decimal places, each with the
 * sentence to show, by field name; `null` when there is none. For a host that
 * saves a field without a form.
 */
export function amountRefusals({ fields, changes, saved, tenantCurrency, labelOf, t }: AmountRefusalsInput): Record<string, string> | null {
  const record = { ...saved, ...changes };
  const refused: Record<string, string> = {};
  for (const [name, value] of Object.entries(changes)) {
    const def = fields?.[name] as ({ type?: unknown } & NonNullable<CurrencyFieldDef>) | undefined;
    if (def?.type !== 'currency' || Object.is(saved?.[name], value)) continue;
    const reason = currencyPlacesRefusal(value, currencyPlacesOf(def, tenantCurrency, record), labelOf(name), t);
    if (reason !== null) refused[name] = reason;
  }
  return Object.keys(refused).length > 0 ? refused : null;
}
