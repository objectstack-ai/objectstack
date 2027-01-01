/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A child field's `nullLabel` reaches its line column, derived or authored (objectstack#46047). */

import { describe, it, expect } from 'vitest';
import { deriveColumns, hydrateColumns } from './deriveMasterDetail';

const child = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', reference: 'order' },
    limit: { type: 'currency', label: 'Limit', nullLabel: '不限' },
    qty: { type: 'number', label: 'Qty' },
  },
} as never;
const opts = { booleanLabel: (value: boolean) => String(value) };
const wordOf = (columns: readonly { name: string }[], name: string) =>
  (columns.find((c) => c.name === name) as { nullLabel?: string } | undefined)?.nullLabel;

describe('the word of an empty amount on a line column (objectstack#46047)', () => {
  it('is carried onto a derived column and onto an authored one, typed or not', () => {
    const derived = deriveColumns(child, { relationshipField: 'order', ...opts });
    expect(wordOf(derived, 'limit')).toBe('不限');
    expect(derived.find((c) => c.name === 'qty')).not.toHaveProperty('nullLabel');
    expect(wordOf(hydrateColumns([{ name: 'limit' }] as never, child, opts), 'limit')).toBe('不限');
    expect(wordOf(hydrateColumns([{ name: 'limit', type: 'currency' }] as never, child, opts), 'limit')).toBe('不限');
  });
});
