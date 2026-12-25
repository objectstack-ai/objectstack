// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { decimalDigits, orderedColumnFacts } from './ordered-column-facts.js';

describe('decimalDigits: only a declared decimal has them', () => {
  it.each([
    ['numeric', 12, 2, { numericPrecision: 12, numericScale: 2 }],
    ['decimal', '10', '0', { numericPrecision: 10, numericScale: 0 }],
    // `numeric` with no digits declared.
    ['numeric', null, null, {}],
    // PostgreSQL counts an integer's and a float's precision in bits.
    ['integer', 32, 0, {}],
    ['double precision', 53, null, {}],
    ['character varying', null, null, {}],
  ])('%s (%s, %s)', (data_type, numeric_precision, numeric_scale, expected) => {
    expect(decimalDigits({ data_type, numeric_precision, numeric_scale })).toEqual(expected);
  });

  it('reaches the facts of a column, and leaves the others as columnInfo() answers them', async () => {
    const row = { is_nullable: 'YES', column_default: null, max_length: null };
    const rows = [
      { ...row, column_name: 'id', data_type: 'bigint', numeric_precision: 64, numeric_scale: 0 },
      { ...row, column_name: 'amount', data_type: 'numeric', numeric_precision: 12, numeric_scale: 2 },
    ];
    const facts = await orderedColumnFacts({ raw: async () => ({ rows }) } as never, 'postgres', 'orders');
    expect(facts.get('id')).toEqual({ type: 'bigint', nullable: true, maxLength: null, defaultValue: null });
    expect(facts.get('amount')).toMatchObject({ type: 'numeric', numericPrecision: 12, numericScale: 2 });
  });
});
