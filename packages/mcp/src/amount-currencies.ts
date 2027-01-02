// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isTenantCurrencyRollupSource } from '@objectstack/spec/data';

/**
 * [#35138, #47750] The currency of the amounts `aggregate_records` and
 * `query_records` answer, as `currencies` carries it beside the rows and the
 * `source` line states it. Without it a client reads a bare number and leaves
 * the currency out, or names one nobody told it.
 *
 * ## Which currency
 *
 * Read off the served field's own declaration (`currencyConfig`, ADR-0144),
 * the chain `query_dataset`'s columns and the Console resolve by:
 *
 * - `fixed`: the field's own code.
 * - `dynamic`, the mode an absent one reads as: the organization's default
 *   currency. That is a `currency` field and a summary that declares it
 *   (`isTenantCurrencyRollupSource`, `@objectstack/spec/data`), and a formula
 *   whose `returnType` is `currency`.
 * - `record`: nothing here. Each record names its own in its code field, and an
 *   aggregate over it is answered only grouped by that field
 *   (`record-currency-aggregate-door.ts`), so the code is already in the row.
 *
 * ## None set is a fact, not known is silence
 *
 * `null` says that the organization has set no default currency, as
 * `/auth/me/localization` answers it. When the setting could not be read, or
 * the bridge cannot say, the amount is left out: a client told "not set" on a
 * failed read would repeat it as a fact.
 */

/** The organization's default currency: its ISO 4217 code, `null` when none is set, `undefined` when that is not known. */
export type OrganizationCurrency = string | null | undefined;

/** Asks for the {@link OrganizationCurrency}, and only when an amount is in it. */
export type OrganizationCurrencyRead = () => Promise<OrganizationCurrency>;

/** The amounts of one answer that are in one currency, as the `source` line states them. */
export interface StatedAmounts {
  readonly currency: string | null;
  /** The amounts' fields; absent when the statement holds for every amount of the page. */
  readonly fields?: readonly string[];
}

/**
 * The aggregate functions whose value is an amount in the field's currency:
 * the ones that read the amount (ADR-0144 Open item 10, the set
 * `@objectstack/objectql`'s `record-currency-aggregate-door.ts` judges).
 * `count` reads no amount and `count_distinct` counts values, so neither
 * answers a currency.
 */
export const AMOUNT_AGGREGATE_FUNCTIONS: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max']);

type DeclaredCurrency = { readonly kind: 'fixed'; readonly code: string } | { readonly kind: 'organization' | 'record' };

/** The currency the field `name` declares for its amounts, or `undefined` when it is no amount or the caller is not served it. */
function declaredCurrencyOf(fields: Readonly<Record<string, unknown>>, name: unknown): DeclaredCurrency | undefined {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(fields, name)) return undefined;
  const def = fields[name] as { type?: unknown; returnType?: unknown; currencyConfig?: unknown } | null | undefined;
  if (def === null || typeof def !== 'object') return undefined;
  const config = (def.currencyConfig ?? {}) as { currencyMode?: unknown; defaultCurrency?: unknown };
  const mode = config.currencyMode ?? 'dynamic';
  if (mode === 'fixed') {
    const code = config.defaultCurrency;
    return typeof code === 'string' && code !== '' ? { kind: 'fixed', code } : undefined;
  }
  if (mode === 'record') return { kind: 'record' };
  const formula = def.type === 'formula' && def.returnType === 'currency' && mode === 'dynamic';
  return formula || isTenantCurrencyRollupSource(def) ? { kind: 'organization' } : undefined;
}

/** Each of `amounts` with its currency; one that is not known, or is each record's own, is left out. */
async function currenciesOf(
  amounts: ReadonlyArray<readonly [string, DeclaredCurrency]>,
  read: OrganizationCurrencyRead,
): Promise<Record<string, string | null>> {
  const organization = amounts.some(([, c]) => c.kind === 'organization') ? await read().catch(() => undefined) : undefined;
  return Object.fromEntries(amounts.flatMap(([key, c]) => {
    const currency = c.kind === 'fixed' ? c.code : c.kind === 'organization' ? organization : undefined;
    return currency === undefined ? [] : [[key, currency] as const];
  }));
}

/** The currency of each amount column of an aggregate, by the column's alias. Empty when there is none to name. */
export async function aggregateCurrencies(
  aggregations: ReadonlyArray<{ readonly function: string; readonly field?: string; readonly alias: string }>,
  fields: Readonly<Record<string, unknown>> | undefined,
  read: OrganizationCurrencyRead,
): Promise<Record<string, string | null>> {
  if (fields === undefined) return {};
  return currenciesOf(aggregations.flatMap((a) => {
    const declared = AMOUNT_AGGREGATE_FUNCTIONS.has(a.function) ? declaredCurrencyOf(fields, a.field) : undefined;
    return declared ? [[a.alias, declared] as const] : [];
  }), read);
}

/**
 * The currency of each amount field the records of a page hold a value in, by
 * the field's name, and the same told for the `source` line. The line names the
 * fields only where one statement would not hold for every amount on the page:
 * two currencies, an amount that is not stated, or related records beside it.
 */
export async function pageCurrencies(
  page: unknown,
  fields: Readonly<Record<string, unknown>> | undefined,
  hasRelated: boolean,
  read: OrganizationCurrencyRead,
): Promise<{ readonly currencies: Record<string, string | null>; readonly stated: readonly StatedAmounts[] }> {
  const records = (page as { records?: unknown } | null | undefined)?.records;
  if (fields === undefined || !Array.isArray(records)) return { currencies: {}, stated: [] };
  const held = new Set(records.flatMap((record: unknown) => (
    record !== null && typeof record === 'object'
      ? Object.entries(record).flatMap(([name, value]) => (value === null || value === undefined ? [] : [name]))
      : []
  )));
  const amounts = [...held].flatMap((name) => {
    const declared = declaredCurrencyOf(fields, name);
    return declared ? [[name, declared] as const] : [];
  });
  const currencies = await currenciesOf(amounts, read);
  const byCurrency = new Map<string | null, string[]>();
  for (const [name, currency] of Object.entries(currencies)) byCurrency.set(currency, [...(byCurrency.get(currency) ?? []), name]);
  const holdsForAll = byCurrency.size === 1 && Object.keys(currencies).length === amounts.length && !hasRelated;
  return {
    currencies,
    stated: [...byCurrency].map(([currency, names]) => (holdsForAll ? { currency } : { currency, fields: names })),
  };
}

/** `value` with `currencies` beside its rows; as it came when there is none to name, or it is no plain object. */
export function withCurrencies(value: unknown, currencies: Readonly<Record<string, string | null>>): unknown {
  if (Object.keys(currencies).length === 0 || value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return { ...(value as Record<string, unknown>), currencies };
}
