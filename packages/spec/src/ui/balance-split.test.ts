// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { judgeBalanceSplit } from './balance-split';

/** Two dates: `posted` and its namesakes read one column, `due` another. */
const COLUMN: Record<string, string> = { posted: 'day', posted_month: 'day', posted_text: 'day', due: 'due_on', item: 'item' };
const judge = (
  balances: Array<[measure: string, dimension: string]>,
  columns: string[],
  sizes: Record<string, string> = {},
) => judgeBalanceSplit({
  balances: balances.map(([measure, dimension]) => ({ measure, dimension })),
  columns,
  columnOf: (d) => COLUMN[d] ?? d,
  granularityOf: (d) => sizes[d],
});

describe('judgeBalanceSplit: may a grid split these balances by these columns', () => {
  it('no column of the balance’s date: one balance per line, and no axis', () => {
    expect(judge([['closing', 'posted']], ['item'])).toEqual({ ok: true, axes: new Map() });
    expect(judge([['closing', 'posted']], [])).toEqual({ ok: true, axes: new Map() });
    // Another date is not the balance's own, whatever its bucket size.
    expect(judge([['closing', 'posted']], ['due'])).toEqual({ ok: true, axes: new Map() });
  });

  it('one bucketed column: the axis names the COLUMN of the grid, which may be a namesake of the balance’s dimension', () => {
    expect(judge([['closing', 'posted']], ['item', 'posted_month'], { posted_month: 'month' }))
      .toEqual({ ok: true, axes: new Map([['closing', { dimension: 'posted_month', granularity: 'month' }]]) });
  });

  it('refuses the bare date', () => {
    expect(judge([['closing', 'posted']], ['item', 'posted']))
      .toEqual({ ok: false, reason: 'no-bucket-size', measure: 'closing', column: 'posted' });
  });

  it('refuses the date in two columns, bucketed or not, before it asks for a bucket size', () => {
    for (const sizes of [undefined, { posted: 'month', posted_month: 'year' }]) {
      expect(judge([['closing', 'posted']], ['posted', 'item', 'posted_month'], sizes))
        .toEqual({ ok: false, reason: 'date-twice', measure: 'closing', columns: ['posted', 'posted_month'] });
    }
  });

  it('refuses two balances on two dates when both dates are columns, and names the first pair', () => {
    const sizes = { posted: 'month', due: 'month' };
    expect(judge([['closing', 'posted'], ['opening', 'posted'], ['owed', 'due']], ['posted', 'due'], sizes))
      .toEqual({ ok: false, reason: 'two-dates', measures: ['closing', 'owed'], columns: ['posted', 'due'] });
    // Split by one of them, each balance is answered.
    expect(judge([['closing', 'posted'], ['owed', 'due']], ['posted'], sizes).ok).toBe(true);
  });

  it('judges the balances in their order: the first fault is the answer', () => {
    expect(judge([['owed', 'due'], ['closing', 'posted']], ['posted', 'due'], { due: 'month' }))
      .toEqual({ ok: false, reason: 'no-bucket-size', measure: 'closing', column: 'posted' });
  });
});
