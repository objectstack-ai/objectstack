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
import { CURRENCY_FRACTION_DIGITS } from '@objectstack/spec/browser-safe';
import { resolveFieldCurrency } from './currency.js';
import { isUntouchedNewRow, lineIdOf, type ColumnCurrencies, type GridColumn, type LineFieldAccess } from './widgets/GridField.js';
import { currencyDisplayWidth } from './widgets/number-format.js';
import { sameValue } from './widgets/pickOverwriteRule.js';

type CurrencyFieldDef = Parameters<typeof resolveFieldCurrency>[0];

type Row = Readonly<Record<string, unknown>> | null | undefined;
type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The decimal places an amount of `field` may have, or `undefined` where there
 * is no limit. `currencyConfig.maxDecimals` decides (objectstack#48129):
 *
 * - `any`: more decimals are meant, so none.
 * - `currency`: the limit the server refuses past, read off the same table. It
 *   has none where no currency is known, nor for a code CLDR does not list.
 * - not declared: the width the amount is drawn at, and none while a
 *   `record`-mode amount's record names no currency: KWD keeps a third place,
 *   so there is nothing to judge by.
 */
export function currencyPlacesOf(
  field: CurrencyFieldDef,
  tenantCurrency: string | undefined,
  record: Row,
): number | undefined {
  const declared = field?.currencyConfig?.maxDecimals;
  if (declared === 'any') return undefined;
  const currency = resolveFieldCurrency(field, tenantCurrency, record);
  if (declared === 'currency') {
    const code = currency?.trim() ?? '';
    return Object.prototype.hasOwnProperty.call(CURRENCY_FRACTION_DIGITS, code) ? CURRENCY_FRACTION_DIGITS[code] : undefined;
  }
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

/** One refused amount of a line table. */
export interface LineAmountRefusal {
  /** The line's position in `rows`, from 0. */
  row: number;
  /** The column the amount is in. */
  field: string;
  message: string;
}

export interface LineAmountRefusalsInput {
  columns: readonly GridColumn[];
  rows: readonly Record<string, unknown>[];
  /** The lines as they are stored, matched to `rows` by id. */
  storedRows: readonly Record<string, unknown>[] | undefined;
  tenantCurrency: string | undefined;
  /** As the line grid reads them (its props of these names). */
  columnCurrencies: ColumnCurrencies | undefined;
  columnFields: Readonly<Record<string, unknown>> | undefined;
  fieldAccess: LineFieldAccess | undefined;
  t: Translate;
}

/**
 * {@link amountRefusals} on every line of a line table (objectstack#48064), for
 * the grid that draws the lines and for the host that saves them: what the grid
 * marks is what the save waits for. Not judged: a line the save skips
 * untouched, an amount worked out, and one in a field the save leaves out
 * ({@link LineFieldAccess}), which is not the person's to correct.
 */
export function lineAmountRefusals({
  columns, rows, storedRows, tenantCurrency, columnCurrencies, columnFields, fieldAccess, t,
}: LineAmountRefusalsInput): LineAmountRefusal[] {
  const typed = columns.filter((c) => c.type === 'currency' && !c.computed);
  if (typed.length === 0) return [];
  // A column the host names a currency for is in that one; named with none, its
  // document holds no code yet.
  const fields = Object.fromEntries(typed.map((c) => {
    if (!columnCurrencies || !Object.prototype.hasOwnProperty.call(columnCurrencies, c.name)) {
      return [c.name, { ...(columnFields?.[c.name] as object | undefined), type: 'currency' }];
    }
    const code = columnCurrencies[c.name];
    const { maxDecimals } = (columnFields?.[c.name] as CurrencyFieldDef)?.currencyConfig ?? {};
    return [c.name, {
      type: 'currency',
      currencyConfig: { ...(code ? { currencyMode: 'fixed', defaultCurrency: code } : { currencyMode: 'record' }), maxDecimals },
    }];
  }));
  const labelOf = (name: string) => typed.find((c) => c.name === name)?.label || name;
  return rows.flatMap((line, row) => {
    if (isUntouchedNewRow(line)) return [];
    const id = lineIdOf(line);
    const stored = id === undefined ? undefined : storedRows?.find((r) => sameValue(lineIdOf(r), id));
    const amountsOf = (r: Record<string, unknown> | undefined) => Object.fromEntries(typed.map((c) => [c.name, r?.[c.name]]));
    // The line as it stands names the currency; only its stored amounts are spared.
    const saved = { ...line, ...amountsOf(stored) };
    const refused = amountRefusals({ fields, changes: amountsOf(line), saved, tenantCurrency, labelOf, t });
    return Object.entries(refused ?? {})
      .filter(([field]) => fieldAccess?.mayWrite(field, id === undefined ? 'new' : 'stored') !== false)
      .map(([field, message]) => ({ row, field, message }));
  });
}

/** Refused lines in one text, each by its number: what a save that was not sent says. */
export function refusedLinesText(refused: readonly LineAmountRefusal[], t: Translate): string {
  return refused
    .map(({ row, message }) => `${t('detail.bodyTableRow', { row: row + 1, defaultValue: 'Row {{row}}' })}: ${message}`)
    .join('; ');
}
