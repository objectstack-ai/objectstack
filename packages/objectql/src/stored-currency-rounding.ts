// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46822] A stored computed `currency` value is rounded once, half away from
 * zero, to the decimal places of its currency before it is stored.
 *
 * A `currency` field takes no `scale` (its currency decides), so the rounding a
 * computed `number` gets never reached it: 1.05 x 1.05 dollars stored 1.1025
 * under a printed 1.10, a roll-up added up the long values, and a save that
 * sent the 1.1 the line grid shows was reported as replaced.
 *
 * The rule and the arithmetic are the home amount's (ADR-0144 D7 parameter 3):
 * `divideToPlaces` over the decimal the number spells, to the digits of
 * `CURRENCY_FRACTION_DIGITS`. The line grid rounds the value it sends with the
 * same two (`GridField.ts`).
 *
 * The currency is the field's own: its `fixed` code, the code on the record or
 * on the parent it follows (`record`), or the organization's (`dynamic`). With
 * no currency known, or one the table does not list (a `fixed` business code),
 * nothing is rounded: there are no decimal places to round to.
 */

import { CURRENCY_FRACTION_DIGITS } from '@objectstack/spec/data';
import { divideToPlaces, formatScaledDecimal, toScaledDecimal } from '@objectstack/formula';
import type { HomeAmountServing } from './home-amount-projection.js';
import {
  followParentCurrencyCodes,
  recordCurrencyFieldOf,
  recordCurrencyInputOf,
  recordCurrencyPathOf,
  type RecordCurrencyPath,
} from './validation/record-currency-code.js';

/** Where a stored computed amount's currency is read. */
export type StoredCurrencySource =
  | { readonly mode: 'fixed'; readonly code: string }
  | { readonly mode: 'record'; readonly codeField: string; readonly path?: RecordCurrencyPath }
  | { readonly mode: 'organization' };

/** One amount of a write plan, as this module reads it. */
interface CurrencyPlanEntry {
  readonly currency?: StoredCurrencySource;
}

/** The decimal places of `entry`'s currency on `record`; `undefined` when none are known. */
export type CurrencyDigits = (entry: CurrencyPlanEntry, record: Readonly<Record<string, unknown>>) => number | undefined;

/** The currency of a `currency` field; `undefined` for any other field, and for a `record` amount that names no code field. */
export function storedCurrencySourceOf(def: unknown, fields: unknown): StoredCurrencySource | undefined {
  const { type, currencyConfig } = (def ?? {}) as { type?: unknown; currencyConfig?: { currencyMode?: unknown; defaultCurrency?: unknown } | null };
  if (type !== 'currency') return undefined;
  if (currencyConfig?.currencyMode === 'record') {
    const codeField = recordCurrencyFieldOf(def);
    if (codeField === undefined) return undefined;
    const path = recordCurrencyPathOf(codeField, fields);
    return { mode: 'record', codeField, ...(path ? { path } : {}) };
  }
  const code = currencyConfig?.currencyMode === 'fixed' ? currencyConfig.defaultCurrency : undefined;
  return typeof code === 'string' && code !== '' ? { mode: 'fixed', code } : { mode: 'organization' };
}

/** The field of the record that says which currency the amount is in, when one does: the amount depends on it as on an operand. */
export function storedCurrencyInputOf(source: StoredCurrencySource | undefined): string | undefined {
  return source?.mode === 'record' ? recordCurrencyInputOf(source) : undefined;
}

function digitsOf(code: unknown): number | undefined {
  const key = typeof code === 'string' ? code.trim() : '';
  return Object.prototype.hasOwnProperty.call(CURRENCY_FRACTION_DIGITS, key) ? CURRENCY_FRACTION_DIGITS[key] : undefined;
}

/**
 * Read what the currencies of `plan` need over `records` (the organizations'
 * currencies, the codes of the parents followed) and answer each amount's
 * decimal places. Nothing is read for a plan that needs neither. A code on the
 * record itself is read when it is asked for, so a computed one is current.
 */
export async function currencyDigitsOver(
  plan: ReadonlyArray<CurrencyPlanEntry>,
  records: ReadonlyArray<Record<string, unknown>>,
  serving: HomeAmountServing,
  organizationOf: (record: Record<string, unknown>) => string | undefined,
): Promise<CurrencyDigits | undefined> {
  const sources = plan.flatMap(({ currency }) => (currency ? [currency] : []));
  if (sources.length === 0) return undefined;
  const home = new Map<string | undefined, string | undefined>();
  if (sources.some(({ mode }) => mode === 'organization')) {
    for (const id of new Set(records.map(organizationOf))) home.set(id, await serving.homeCurrency(id));
  }
  const followed = sources.flatMap((source) => (source.mode === 'record' && source.path ? [source] : []));
  const follow = await followParentCurrencyCodes(followed, records, serving.parentRows);
  return ({ currency }, record) => {
    if (currency === undefined) return undefined;
    if (currency.mode === 'fixed') return digitsOf(currency.code);
    if (currency.mode === 'organization') return digitsOf(home.get(organizationOf(record as Record<string, unknown>)));
    return digitsOf((currency.path ? follow(record as Record<string, unknown>) : record)[currency.codeField]);
  };
}

/** `value` rounded half away from zero to `digits` decimals; as it is when it is no finite number or no digits are known. */
export function roundToCurrency(value: unknown, digits: number | undefined): unknown {
  if (digits === undefined || typeof value !== 'number') return value;
  const exact = toScaledDecimal(value);
  return exact === undefined ? value : Number(formatScaledDecimal(divideToPlaces(exact, { digits: 1n, scale: 0 }, digits)));
}
