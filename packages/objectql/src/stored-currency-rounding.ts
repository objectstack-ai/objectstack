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
 * The rule and the arithmetic are the home amount's (ADR-0144, Open item 3):
 * `divideToPlaces` over the decimal the number spells, to the digits of
 * `CURRENCY_FRACTION_DIGITS`. The line grid rounds the value it sends with the
 * same two (`GridField.ts`).
 *
 * The currency is the field's own: its `fixed` code, the code on the record or
 * on the parent it follows (`record`), or the organization's (`dynamic`). With
 * no currency known, or one the table does not list (a `fixed` business code),
 * nothing is rounded: there are no decimal places to round to.
 *
 * A parent the writer's read door does not return is not a parent with no
 * code: its amount keeps the value the row stores while the write moves none of
 * its inputs ({@link computeRounded}), and a write that moves one is refused by
 * the currency guard, which reads the parent through the serving of the passes
 * after the hooks.
 */

import { CURRENCY_FRACTION_DIGITS } from '@objectstack/spec/data';
import { divideToPlaces, formatScaledDecimal, toScaledDecimal } from '@objectstack/formula';
import type { HomeAmountServing } from './home-amount-projection.js';
import {
  PARENT_CODE_UNREAD,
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
  readonly name: string;
  readonly currency?: StoredCurrencySource;
}

/** The decimal places of `entry`'s currency on `record`; `undefined` when none are known, {@link PARENT_CODE_UNREAD} when the writer may not read the parent that says. */
export type CurrencyDigits = (entry: CurrencyPlanEntry, record: Readonly<Record<string, unknown>>) => number | undefined | typeof PARENT_CODE_UNREAD;

/** The currency code of `entry`'s amount on `record`, as stored; `undefined` or blank when none is known, {@link PARENT_CODE_UNREAD} as for {@link CurrencyDigits}. */
export type CurrencyCodes = (entry: CurrencyPlanEntry, record: Readonly<Record<string, unknown>>) => unknown;

/** What a stored amount holds, given the value its expression computed on `record`. */
export type AmountRounding = (entry: CurrencyPlanEntry, record: Record<string, unknown>, value: unknown) => unknown;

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

/** The decimal places CLDR gives the currency `code`; `undefined` for a code it does not list. */
export function currencyDigitsOf(code: unknown): number | undefined {
  const key = typeof code === 'string' ? code.trim() : '';
  return Object.prototype.hasOwnProperty.call(CURRENCY_FRACTION_DIGITS, key) ? CURRENCY_FRACTION_DIGITS[key] : undefined;
}

/**
 * Read what the currencies of `plan` need over `records` (the organizations'
 * currencies, the codes of the parents followed) and answer each amount's
 * currency code. Nothing is read for a plan that needs neither. A code on the
 * record itself is read when it is asked for, so a computed one is current.
 */
export async function currencyCodesOver(
  plan: ReadonlyArray<CurrencyPlanEntry>,
  records: ReadonlyArray<Record<string, unknown>>,
  serving: HomeAmountServing,
  organizationOf: (record: Record<string, unknown>) => string | undefined,
): Promise<CurrencyCodes | undefined> {
  const sources = plan.flatMap(({ currency }) => (currency ? [currency] : []));
  if (sources.length === 0) return undefined;
  const home = new Map<string | undefined, string | undefined>();
  if (sources.some(({ mode }) => mode === 'organization')) {
    for (const id of new Set(records.map(organizationOf))) home.set(id, await (serving.currencyToRound ?? serving.homeCurrency)(id));
  }
  const followed = sources.flatMap((source) => (source.mode === 'record' && source.path ? [source] : []));
  const follow = await followParentCurrencyCodes(followed, records, serving.parentRows);
  return ({ currency }, record) => {
    if (currency === undefined) return undefined;
    if (currency.mode === 'fixed') return currency.code;
    if (currency.mode === 'organization') return home.get(organizationOf(record as Record<string, unknown>));
    return (currency.path ? follow(record as Record<string, unknown>) : record)[currency.codeField];
  };
}

/** {@link currencyCodesOver}, answered as each amount's decimal places. */
export async function currencyDigitsOver(
  plan: ReadonlyArray<CurrencyPlanEntry>,
  records: ReadonlyArray<Record<string, unknown>>,
  serving: HomeAmountServing,
  organizationOf: (record: Record<string, unknown>) => string | undefined,
): Promise<CurrencyDigits | undefined> {
  const codes = await currencyCodesOver(plan, records, serving, organizationOf);
  return codes && ((entry, record) => {
    const code = codes(entry, record);
    return code === PARENT_CODE_UNREAD ? PARENT_CODE_UNREAD : currencyDigitsOf(code);
  });
}

/** `value` rounded half away from zero to `digits` decimals; as it is when it is no finite number or no digits are known. */
export function roundToCurrency(value: unknown, digits: number | undefined): unknown {
  if (digits === undefined || typeof value !== 'number') return value;
  const exact = toScaledDecimal(value);
  return exact === undefined ? value : Number(formatScaledDecimal(divideToPlaces(exact, { digits: 1n, scale: 0 }, digits)));
}

/** The rounding `digits` gives; an amount whose parent the writer may not read is left as computed. */
export function roundingOf(digits: CurrencyDigits | undefined): AmountRounding {
  return (entry, record, value) => {
    const places = digits?.(entry, record);
    return places === PARENT_CODE_UNREAD ? value : roundToCurrency(value, places);
  };
}

/**
 * Compute `plan` over `rows` in place through `apply`, each amount rounded.
 *
 * `stored[k]` is the stored row `rows[k]` updates by id, absent on an insert and
 * on an update by condition; `copyOf` copies it in the shape of `rows`, a column
 * it lacks read as `null` where theirs is. An
 * amount whose parent the writer may not read keeps the value it stores there
 * when the update computes what the stored row computes, so an edit of another
 * field neither stores a long value nor touches the amount. That answer takes
 * one more pass over the stored rows, made only for such an amount.
 */
export async function computeRounded(
  plan: ReadonlyArray<CurrencyPlanEntry>,
  rows: Array<Record<string, unknown>>,
  stored: ReadonlyArray<Readonly<Record<string, unknown>> | null | undefined> | undefined,
  copyOf: (row: Record<string, unknown>) => Record<string, unknown>,
  digits: CurrencyDigits | undefined,
  apply: (rows: Array<Record<string, unknown>>, rounding: AmountRounding, again: boolean) => Promise<void>,
): Promise<void> {
  const round = roundingOf(digits);
  const asked = stored ? rows.map((row) => ({ ...row })) : [];
  let unread = false;
  await apply(rows, (entry, record, value) => {
    if (digits?.(entry, record) === PARENT_CODE_UNREAD) unread = true;
    return round(entry, record, value);
  }, false);
  if (!unread || !stored) return;
  // What each amount computes on the stored row, the other amounts read as they are stored.
  const at = new Map<Record<string, unknown>, number>();
  const before = rows.map((_, k) => copyOf({ ...stored[k] }));
  before.forEach((row, k) => at.set(row, k));
  const computed = before.map(() => new Map<string, unknown>());
  await apply(before, (entry, record, value) => {
    const k = at.get(record)!;
    computed[k]!.set(entry.name, value);
    return stored[k]?.[entry.name];
  }, true);
  rows.forEach((row, k) => {
    at.set(row, k);
    for (const { name } of plan) {
      if (name in asked[k]!) row[name] = asked[k]![name];
      else delete row[name];
    }
  });
  await apply(rows, (entry, record, value) => {
    const k = at.get(record)!;
    const unmoved = stored[k] != null && Object.is(computed[k]!.get(entry.name), value);
    return unmoved && digits?.(entry, record) === PARENT_CODE_UNREAD ? stored[k]![entry.name] : round(entry, record, value);
  }, true);
}
