// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46444] `DatasetMeasureSchema.balance`: everything up to one end of the
 * reader's period. A sum or a count takes it, over one date dimension that the
 * dataset declares; anything else is refused when the dataset is parsed.
 */

import { describe, expect, it } from 'vitest';
import { DatasetMeasureSchema, DatasetSchema } from './dataset.zod';

const DAY = { name: 'posted', field: 'day', type: 'date' as const };
const DUE = { name: 'due', field: 'due_on', type: 'date' as const };
const ITEM = { name: 'item', field: 'item', type: 'string' as const };
const stock = (balance: unknown, dimensions: unknown[] = [ITEM, DAY], more = {}) => DatasetSchema.safeParse({
  name: 'stock', label: 'Stock', object: 'entry', dimensions,
  measures: [{ name: 'closing', aggregate: 'sum', field: 'qty', balance, ...more }],
});
const issues = (parsed: ReturnType<typeof stock>) => parsed.error?.issues.map((i) => i.path.join('.'));

describe('DatasetMeasureSchema.balance', () => {
  it.each([{ at: 'start' }, { at: 'end' }, { at: 'end', dimension: 'posted' }])('accepts %j as written', (balance) => {
    expect(stock(balance).data?.measures[0].balance).toEqual(balance);
  });

  it('goes with a count too, with or without a field', () => {
    for (const measure of [{ aggregate: 'count' }, { aggregate: 'count', field: 'qty' }]) {
      expect(DatasetMeasureSchema.safeParse({ name: 'stock_qty', ...measure, balance: { at: 'end' } }).success).toBe(true);
    }
  });

  it.each([
    ['an average', { aggregate: 'avg', field: 'qty' }],
    ['a maximum', { aggregate: 'max', field: 'qty' }],
    ['a distinct count', { aggregate: 'count_distinct', field: 'qty' }],
    ['a derived measure', { derived: { op: 'sum', of: ['opening', 'moved'] } }],
    ['a duration', { aggregate: 'sum', duration: { from: 'a', to: 'b', unit: 'days' } }],
  ])('refuses %s', (_name, measure) => {
    const parsed = DatasetMeasureSchema.safeParse({ name: 'stock_qty', ...measure, balance: { at: 'end' } });
    expect(parsed.error?.issues.map((i) => i.path)).toEqual([['balance']]);
  });

  it('names one date dimension, or the dataset has exactly one', () => {
    expect(issues(stock({ at: 'end' }, [ITEM]))).toEqual(['measures.0.balance']);
    expect(issues(stock({ at: 'end' }, [DAY, DUE]))).toEqual(['measures.0.balance']);
    expect(stock({ at: 'end' }, [DAY, DUE]).error?.issues[0].message).toContain('posted, due');
    expect(stock({ at: 'end', dimension: 'due' }, [DAY, DUE]).success).toBe(true);
    expect(issues(stock({ at: 'end', dimension: 'item' }))).toEqual(['measures.0.balance.dimension']);
    expect(issues(stock({ at: 'end', dimension: 'nope' }))).toEqual(['measures.0.balance.dimension']);
  });

  it('points the words of other tools at the key', () => {
    for (const key of ['openingBalance', 'closingBalance', 'cumulative', 'runningTotal', 'rollingWindow']) {
      const parsed = DatasetMeasureSchema.safeParse({ name: 'stock_qty', aggregate: 'sum', field: 'qty', [key]: {} });
      expect(parsed.error?.issues[0].message).toContain('`balance`');
    }
    expect(stock({ offset: 'end' }).error?.issues.some((i) => i.message.includes('`at`'))).toBe(true);
    expect(stock({ at: 'middle' }).success).toBe(false);
  });
});
