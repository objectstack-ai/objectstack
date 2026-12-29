// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46822: which currency a stored computed amount is rounded to, and how.
 * Through every write door, over HTTP and SQLite:
 * `packages/runtime/src/stored-expression-currency-46822.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { planStoredExpressions, storedExpressionsReading } from './engine-top-level.js';
import type { HomeAmountServing } from './home-amount-projection.js';
import { currencyDigitsOver, roundToCurrency, storedCurrencySourceOf } from './stored-currency-rounding.js';

const FIELDS = {
  head: { type: 'master_detail', reference: 'head' },
  code: { type: 'text' },
  own: { type: 'currency', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
  followed: { type: 'currency', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'record', currencyField: 'head.code' } },
  plain: { type: 'currency', expression: 'record.raw * 1.0' },
  fixed: { type: 'currency', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'KWD' } },
  crypto: { type: 'currency', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'BTC' } },
  count: { type: 'number', expression: 'record.raw * 1.0' },
};
const entries = planStoredExpressions({ fields: FIELDS });
const names = (list: Array<{ name: string }>) => list.map((entry) => entry.name);

describe('the currency a stored computed amount is rounded to (#46822)', () => {
  it('is the code of the record, of the parent followed, of the organization of each row, or the fixed one', async () => {
    const asked: unknown[] = [];
    const serving = {
      homeCurrency: async (id: string | undefined) => { asked.push(id); return id === 'o1' ? 'JPY' : undefined; },
      parentRows: async (master: string, ids: readonly string[]) => { asked.push([master, ...ids]); return new Map([['h1', { id: 'h1', code: 'KWD' }]]); },
    } as unknown as HomeAmountServing;
    const rows = [
      { organization_id: 'o1', head: 'h1', code: 'USD' },
      { organization_id: 'o1', head: 'gone', code: null },
      { organization_id: 'o2', code: 'constructor' },
    ];
    const digits = (await currencyDigitsOver(entries, rows, serving, (row) => row.organization_id as string))!;
    expect(rows.map((row) => Object.fromEntries(entries.map((entry) => [entry.name, digits(entry, row)])))).toEqual([
      { own: 2, followed: 3, plain: 0, fixed: 3, crypto: undefined, count: undefined },
      { own: undefined, followed: undefined, plain: 0, fixed: 3, crypto: undefined, count: undefined },
      { own: undefined, followed: undefined, plain: undefined, fixed: 3, crypto: undefined, count: undefined },
    ]);
    // Each organization, and all the parents together, are read once.
    expect(asked).toEqual(['o1', 'o2', ['head', 'h1', 'gone']]);
  });

  it('reads nothing for a plan of no amounts', async () => {
    expect(await currencyDigitsOver(entries.filter(({ name }) => name === 'count'), [{}], {} as HomeAmountServing, () => undefined)).toBeUndefined();
  });

  it('is an input of the amount: a new code, or another parent, moves it', () => {
    expect(names(storedExpressionsReading(entries, new Set(['code'])))).toEqual(['own']);
    expect(names(storedExpressionsReading(entries, new Set(['head'])))).toEqual(['followed']);
  });

  it('is none for a field that is no amount, and for an amount in a currency no field names', () => {
    expect(storedCurrencySourceOf({ type: 'number' }, {})).toBeUndefined();
    expect(storedCurrencySourceOf({ type: 'currency', currencyConfig: { currencyMode: 'record' } }, {})).toBeUndefined();
    expect(storedCurrencySourceOf({ type: 'currency', currencyConfig: { currencyMode: 'fixed' } }, {})).toEqual({ mode: 'organization' });
  });
});

describe('roundToCurrency (#46822)', () => {
  it.each([
    [1.1025, 2, 1.1], [1.005, 2, 1.01], [-1.005, 2, -1.01], [2.5, 0, 3], [-2.5, 0, -3], [1.2345, 3, 1.235],
    [-0.001, 2, 0], [1e21, 2, 1e21], [1.1025, undefined, 1.1025], [null, 2, null], ['1.1025', 2, '1.1025'], [Infinity, 2, Infinity],
  ])('%s to %s decimals is %s', (value, digits, rounded) => {
    expect(roundToCurrency(value, digits)).toBe(rounded);
  });
});
