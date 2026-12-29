/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43151 — a related list reads the names of the lookups it draws
 * and of no other. The record page's one request answers whole rows with only
 * the drawn lookups expanded, so every other lookup reaches the list as a bare
 * id; reading a name for each cost one request per lookup no column shows.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { RelatedList } from '../RelatedList';
import { RelatedListCompactContext } from '../relatedListCompact';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

const lineSchema = (nameField: string) => ({
  name: 'line',
  nameField,
  fields: {
    title: { type: 'text', label: 'Title' },
    order: { type: 'lookup', label: 'Order', reference: 'order' },
    product: { type: 'lookup', label: 'Product', reference: 'product' },
    warehouse: { type: 'lookup', label: 'Warehouse', reference: 'warehouse' },
    quantity: { type: 'number', label: 'Quantity' },
  },
});
const ROWS = [{ id: 'l1', title: 'First line', order: 'o1', product: 'p1', warehouse: 'w1', quantity: 2 }];
const NAMES: Record<string, Array<{ id: string; name: string }>> = {
  product: [{ id: 'p1', name: 'Blue chair' }],
  warehouse: [{ id: 'w1', name: 'North store' }],
};

function show(columns: string[] | undefined, opts: { nameField?: string; compact?: boolean } = {}) {
  const line = lineSchema(opts.nameField ?? 'title');
  const find = vi.fn(async (object: string) => ({ data: NAMES[object] ?? [], total: (NAMES[object] ?? []).length }));
  const view = render(
    <RelatedListCompactContext.Provider value={opts.compact === true}>
      <RelatedList
        title="Lines"
        type="table"
        api="line"
        objectName="line"
        referenceField="order"
        parentId="o1"
        columns={columns as any}
        data={ROWS}
        dataSource={{
          find,
          getObjectSchema: vi.fn(async (name: string) => (name === 'line' ? line : { name, nameField: 'name', fields: { name: { type: 'text' } } })),
        } as any}
      />
    </RelatedListCompactContext.Provider>,
  );
  return { ...view, asked: () => find.mock.calls.map(([object]) => object) };
}

describe('RelatedList — the names it reads (objectstack#43151)', () => {
  it('reads the names of the lookup a column shows, and of no lookup its columns leave out', async () => {
    const { asked } = show(['title', 'product']);
    await waitFor(() => expect(asked()).toContain('product'));
    expect(asked()).toEqual(['product']);
  });

  it('a list that names no column still reads every lookup, as it may draw any', async () => {
    const { asked } = show(undefined);
    await waitFor(() => expect([...asked()].sort()).toEqual(['product', 'warehouse']));
  });

  it('a compact row named by a lookup its columns leave out reads that name, never the id', async () => {
    const { asked, container } = show(['quantity'], { nameField: 'product', compact: true });
    await waitFor(() => expect(container.querySelector('[data-related-card-row]')).toHaveTextContent('Blue chair'));
    expect(asked()).toEqual(['product']);
  });
});
