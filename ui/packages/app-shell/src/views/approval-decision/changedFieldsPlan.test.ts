/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { changedFieldsOf } from './changedFieldsPlan';

const FIELDS = {
  discount: { type: 'percent' },
  amount: { type: 'currency' },
  note: { type: 'textarea' },
};

describe('changedFieldsOf (objectstack#40400)', () => {
  it('lists each held field with its prior value and the value as this request opened', () => {
    const row = {
      prior_values: { discount: 0, note: null },
      opening_reading: { discount: 25, note: 'Close by year end', amount: 90 },
      payload: { discount: 30, note: 'older text', amount: 90 },
    };
    expect(changedFieldsOf(row, { fields: FIELDS })).toEqual([
      { key: 'discount', prior: 0, requested: 25 },
      { key: 'note', prior: null, requested: 'Close by year end' },
    ]);
  });

  it('falls back to the submitted snapshot when the request holds no opening reading of the field', () => {
    expect(changedFieldsOf({ prior_values: { amount: 120 }, payload: { amount: 90 } }, { fields: FIELDS })).toEqual([
      { key: 'amount', prior: 120, requested: 90 },
    ]);
  });

  it('lists nothing for a set that is null, absent or empty, or a row with none', () => {
    const payload = { discount: 25 };
    expect(changedFieldsOf({ prior_values: null, payload })).toEqual([]);
    expect(changedFieldsOf({ payload })).toEqual([]);
    expect(changedFieldsOf({ prior_values: {}, payload })).toEqual([]);
    expect(changedFieldsOf(null)).toEqual([]);
  });

  it('orders by the page, then by the set; skips a field put back, one neither row serves, and bookkeeping', () => {
    const row = {
      prior_values: { note: 'a', amount: 120, discount: 0, vendor: 'x', updated_at: '2026-01-01', id: 'r1' },
      opening_reading: { note: 'b', amount: '120', discount: 25, updated_at: '2026-02-01', id: 'r1' },
    };
    expect(changedFieldsOf(row, { fields: FIELDS, order: ['discount', 'amount'] }).map((f) => f.key)).toEqual([
      'discount',
      'note',
    ]);
  });

  it('lists only the fields the page draws for this reader', () => {
    const row = { prior_values: { discount: 0, amount: 120 }, opening_reading: { discount: 25, amount: 90 } };
    expect(changedFieldsOf(row, { drawable: (key) => key !== 'amount' }).map((f) => f.key)).toEqual(['discount']);
  });
});
