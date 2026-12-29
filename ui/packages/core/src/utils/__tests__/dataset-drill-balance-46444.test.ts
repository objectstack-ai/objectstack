/**
 * objectstack#46444 — a click on a balance number lists by the range the
 * balance read, in place of the period, wherever the period is stated.
 */
import { describe, expect, it } from 'vitest';
import { balanceDrillPeriod, buildDatasetDrillFilter, sharedBalanceRanges } from '../dataset-format';

const before = (lt: string) => ({ posted: { field: 'day', lt } });
const OPENING = before('2026-03-01');
const CLOSING = before('2026-04-01');
const ROW = { opening: OPENING, closing: CLOSING, value: CLOSING, opening__compare: before('2026-02-01'), all: {} };
const MARCH = { posted: { field: 'day', gte: '2026-03-01', lt: '2026-04-01' } };

describe('sharedBalanceRanges', () => {
  it.each([
    ['no balance in the answer', undefined, ['moved'], null],
    ['a number of the period', [ROW], ['moved'], null],
    ['one balance', [ROW], ['opening'], OPENING],
    ['two balances of one end', [ROW], ['closing', 'value'], CLOSING],
    ['a balance over no period', [ROW], ['all'], {}],
    ['an opening beside a closing', [ROW], ['opening', 'closing'], undefined],
    ['a balance beside a number of the period', [ROW], ['moved', 'closing'], undefined],
  ])('%s', (_name, answer, measures, expected) => {
    expect(sharedBalanceRanges(answer, 0, measures)).toEqual(expected);
  });

  it('reads the comparison number by its own column, and lists nothing without one', () => {
    expect(sharedBalanceRanges([ROW], 0, ['opening'], true)).toEqual(ROW.opening__compare);
    expect(sharedBalanceRanges([ROW], 0, ['closing'], true)).toBeUndefined();
  });

  it('a row with no range for a balance other rows have one for opens nothing (objectstack#46472)', () => {
    expect(sharedBalanceRanges([ROW, {}], 1, ['closing'])).toBeUndefined();
    expect(sharedBalanceRanges([ROW, {}], 1, ['moved'])).toBeNull();
    expect(sharedBalanceRanges([{}], 0, ['closing'])).toBeNull();
  });
});

describe('balanceDrillPeriod', () => {
  const list = (balance: any, ranges: any, filter: unknown) => {
    const period = balanceDrillPeriod(balance, ranges, filter);
    return buildDatasetDrillFilter({ item: 'bolt' }, ['item'], { item: 'item' }, period.runtimeFilter, period.ranges);
  };

  it('takes the place of the period of the answer and of the filter', () => {
    const expected = { item: 'bolt', day: { $lt: '2026-03-01' } };
    expect(list(OPENING, MARCH, undefined)).toEqual(expected);
    expect(list(OPENING, undefined, { day: { $gte: '2026-03-01', $lte: '2026-03-31' } })).toEqual(expected);
    expect(list(OPENING, MARCH, { $and: [{ day: { $between: ['2026-03-01', '2026-03-31'] } }] })).toEqual(expected);
    expect(list(OPENING, MARCH, [['day', '>=', '2026-03-01'], ['day', '<=', '2026-03-31']])).toEqual(expected);
  });

  it('keeps every other condition, and the ranges on another date', () => {
    const other = { due: { field: 'due', gte: '2026-01-01', lt: '2026-02-01' } };
    expect(balanceDrillPeriod(CLOSING, { ...MARCH, ...other }, { kind: 'buy', due: { $gte: '2026-01-01' }, day: { $gte: '2026-03-01', $null: false } }))
      .toEqual({ ranges: { ...other, ...CLOSING }, runtimeFilter: { kind: 'buy', due: { $gte: '2026-01-01' }, day: { $null: false } } });
  });

  it('without an end it lists every record that has a date', () => {
    expect(list({ posted: { field: 'day' } }, undefined, { day: { $gte: '2026-03-01' } })).toEqual({ item: 'bolt', day: { $null: false } });
  });

  it.each([[null], [{}]])('changes nothing for %j', (balance) => {
    const filter = { day: { $gte: '2026-03-01' } };
    const period = balanceDrillPeriod(balance, MARCH, filter);
    expect(period.ranges).toBe(MARCH);
    expect(period.runtimeFilter).toBe(filter);
  });
});
