// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48129 (record 8296609929): `currencyConfig.maxDecimals` says what a write
 * with more decimals than the currency's own gets. The engine half is pinned in
 * `packages/objectql/src/validation/currency-decimals.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { CurrencyConfigSchema, FieldSchema } from './field.zod';

const at = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) =>
  result.success ? [] : result.error!.issues.map((i) => [i.path.join('.'), i.message] as const);

describe('currencyConfig.maxDecimals (#48129)', () => {
  it('takes `currency` and `any` under every mode', () => {
    for (const maxDecimals of ['currency', 'any'] as const) {
      for (const mode of [{}, { currencyMode: 'fixed', defaultCurrency: 'USD' }, { currencyMode: 'record', currencyField: 'code' }]) {
        expect(CurrencyConfigSchema.parse({ ...mode, maxDecimals })).toMatchObject({ ...mode, maxDecimals });
      }
    }
  });

  it('has no default: an undeclared field can be told from `any`', () => {
    expect(CurrencyConfigSchema.parse({})).toEqual({ currencyMode: 'dynamic' });
  });

  it('takes no number: the limit is the currency\'s', () => {
    for (const maxDecimals of [2, '2', 'none', null]) expect(at(CurrencyConfigSchema.safeParse({ maxDecimals })).map(([path]) => path)).toEqual(['maxDecimals']);
  });

  it('is refused where the engine stores no amount a caller sent, `any` included', () => {
    const refused = (field: object) => at(FieldSchema.safeParse(field)).filter(([path]) => path === 'currencyConfig.maxDecimals');
    for (const maxDecimals of ['currency', 'any']) {
      const currencyConfig = { currencyMode: 'fixed', defaultCurrency: 'USD', maxDecimals };
      expect(refused({ type: 'currency', currencyConfig })).toEqual([]);
      expect(refused({ type: 'currency', expression: 'record.qty * 1.05', currencyConfig })[0]![1]).toContain('computed from its `expression`');
      expect(refused({ type: 'formula', returnType: 'currency', expression: 'record.qty * 1.05', currencyConfig })[0]![1]).toContain('a `formula` field');
      expect(refused({ type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'sum' }, currencyConfig })[0]![1]).toContain('a `summary` field');
    }
  });

  it('is what the refused decimal-places keys point at', () => {
    for (const key of ['precision', 'decimals', 'scale']) {
      expect(at(CurrencyConfigSchema.safeParse({ [key]: 2 }))[0]![1]).toContain('`currencyConfig.maxDecimals: \'currency\'`');
    }
    expect(at(FieldSchema.safeParse({ type: 'currency', scale: 2 }))[0]![1]).toContain('`currencyConfig.maxDecimals: \'currency\'`');
  });
});
