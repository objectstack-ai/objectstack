// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48129, ruling record 8296609929] An amount with more decimals than its
 * currency has is refused, on a `currency` field that asks for it:
 * `currencyConfig: { maxDecimals: 'currency' }`.
 *
 * Without the key, and under `'any'`, an amount is stored as sent, whatever its
 * decimals (rulings 5791803339 and 5805782503, which the record above changes
 * for a field declaring `'currency'` only).
 *
 * ## What is judged
 *
 * The value the write stores, after the hooks: the insert row, or the stored
 * row with the update's payload over it. It is refused, never rounded, with the
 * field entry a `number` past its `scale` gets (`max_scale`).
 *
 * - An update is judged when it writes the amount, or the field its currency is
 *   read from (the code field, or the `master_detail` a child amount follows).
 * - An amount that stays as it is stored, in the currency it is stored in,
 *   passes: a record from before the declaration stays open to every other edit.
 * - An amount that stays as it is while its currency changes is judged against
 *   the new one.
 * - Where no currency is known there is no limit, nor for a code CLDR does not
 *   list: a `fixed` business code, such as `BTC`.
 *
 * ## What is not
 *
 * A stored `expression` is rounded by the engine (`stored-currency-rounding.ts`)
 * and a home amount by its conversion. A `readonly` field is judged for its
 * shape only, as by every other limit here (`ReadonlyValueScope`). A restore
 * from the recycle bin writes the stored row back and passes no write check.
 */

import { currencyCodesOver, currencyDigitsOf, storedCurrencyInputOf, storedCurrencySourceOf, type StoredCurrencySource } from '../stored-currency-rounding.js';
import type { HomeAmountServing } from '../home-amount-projection.js';
import { PARENT_CODE_UNREAD } from './record-currency-code.js';
import { ValidationError, buildFieldError, decimalPlacesOf, type FieldValidationError, type ValidationMessageContext } from './record-validator.js';

type Row = Record<string, unknown>;

/** One `currency` field that refuses an amount its currency cannot hold. */
interface LimitedAmount {
  readonly name: string;
  readonly def: { readonly label?: string };
  readonly currency: StoredCurrencySource;
  /** The field of the record the currency is read from, when one is. */
  readonly input: string | undefined;
}

/** One row a write stores. */
export interface AmountWrite {
  /** The row as the write leaves it. */
  readonly image: Row;
  /** An update's payload; absent on an insert, whose every field is written. */
  readonly payload?: Row;
  /** The row an update changes. */
  readonly stored?: Row | null;
}

const has = (row: Row, key: string): boolean => Object.prototype.hasOwnProperty.call(row, key);

/** The fields of an object that declare the refusal, in declaration order. */
function limitedAmountsOf(fields: unknown): LimitedAmount[] {
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return [];
  const limited: LimitedAmount[] = [];
  for (const [name, def] of Object.entries(fields as Record<string, unknown>)) {
    const field = (def ?? {}) as { label?: string; readonly?: unknown; system?: unknown; expression?: unknown; currencyConfig?: { maxDecimals?: unknown } | null };
    if (field.currencyConfig?.maxDecimals !== 'currency' || field.readonly === true || field.system === true || field.expression) continue;
    const currency = storedCurrencySourceOf(def, fields);
    if (currency) limited.push({ name, def: field, currency, input: storedCurrencyInputOf(currency) });
  }
  return limited;
}

/** The number an amount holds; `undefined` for an empty one, and for a value the validator answers. */
function amountOf(value: unknown): number | undefined {
  const amount = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof amount === 'number' && Number.isFinite(amount) ? amount : undefined;
}

const codeOf = (code: unknown): unknown => (typeof code === 'string' ? code.trim() : code ?? '');

/** Does `payload` write an amount this module judges, or the field one reads its currency from? */
export function touchesLimitedAmount(fields: unknown, payload: Row | null | undefined): boolean {
  return payload != null && limitedAmountsOf(fields).some(({ name, input }) => has(payload, name) || (input !== undefined && has(payload, input)));
}

/**
 * Judge the amounts `writes` store, each row against its own currency. Answers
 * a function that throws the {@link ValidationError} of the `k`-th write, so a
 * batch that goes on past a refused row still reads its currencies once.
 *
 * Nothing is read unless a declared field is written an amount with decimals,
 * and a row whose amount stays as it is stored reads nothing more than its two
 * codes.
 */
export async function currencyDecimalsOver(
  fields: unknown,
  writes: ReadonlyArray<AmountWrite | undefined>,
  serving: () => HomeAmountServing,
  organizationOf: (row: Row) => string | undefined,
  messages?: ValidationMessageContext,
): Promise<(k: number) => void> {
  const limited = limitedAmountsOf(fields);
  const asked: Array<{ k: number; amount: LimitedAmount; write: AmountWrite; actual: number; held: boolean }> = [];
  if (limited.length > 0) {
    writes.forEach((write, k) => {
      if (!write) return;
      const { image, payload, stored } = write;
      for (const amount of limited) {
        const moves = payload === undefined || (amount.input !== undefined && has(payload, amount.input));
        if (!moves && !has(payload!, amount.name)) continue;
        const value = amountOf(image[amount.name]);
        const actual = value === undefined ? 0 : decimalPlacesOf(value);
        if (actual === 0) continue;
        const held = stored != null && amountOf(stored[amount.name]) === value;
        if (held && !moves) continue;
        asked.push({ k, amount, write, actual, held });
      }
    });
  }
  if (asked.length === 0) return () => {};
  const codes = await currencyCodesOver(
    [...new Set(asked.map(({ amount }) => amount))],
    [...new Set(asked.flatMap(({ write, held }) => (held ? [write.image, write.stored!] : [write.image])))],
    serving(),
    organizationOf,
  );
  const refused = new Map<number, FieldValidationError[]>();
  for (const { k, amount, write, actual, held } of asked) {
    const code = codes?.(amount, write.image);
    // The currency guard has answered a parent the writer may not read.
    if (code === PARENT_CODE_UNREAD) continue;
    const scale = currencyDigitsOf(code);
    if (scale === undefined || actual <= scale) continue;
    if (held && codeOf(codes?.(amount, write.stored!)) === codeOf(code)) continue;
    const error = buildFieldError({ field: amount.name, code: 'max_scale', def: amount.def, constraint: { scale, actual, currency: codeOf(code) } }, messages);
    refused.set(k, [...(refused.get(k) ?? []), error]);
  }
  return (k) => {
    const errors = refused.get(k);
    if (errors) throw new ValidationError(errors);
  };
}
