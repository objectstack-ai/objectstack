/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41749 — an inline child grid's lookup column carries its child
 * field's declared `lookupFilters` and `allowCreate`, so the cell's picker
 * queries and offers what the same field's picker on the record form does.
 *
 * The spec's inline column declares neither key: they are the child FIELD's,
 * carried onto the column in memory by the derivation, as the field's hand lock
 * is. Pinned on the derivation (derived columns, hydrated authored columns, a
 * typed authored column) and then across the seam: the columns `deriveDetail`
 * hands the grid drive the cell's candidate query.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererContext } from '@object-ui/react';
import { LineItemsField, preloadGridField } from '@object-ui/fields';
import { en } from '@object-ui/i18n';
import { deriveColumns, deriveDetail, hydrateColumns } from './deriveMasterDetail';

// The line grid renders behind `@object-ui/fields`' lazy face; load its body
// before the first render, as the record forms' mount-time preload does.
await preloadGridField();

afterEach(cleanup);

const booleanLabel = (value: boolean) => (value ? en.common.yes : en.common.no);

const ACTIVE_ONLY = [{ field: 'active', operator: 'eq', value: true }];

const lineSchema = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', label: 'Order', reference: 'sales_order', inlineEdit: 'grid' },
    pack_spec: { type: 'lookup', label: 'Pack Spec', reference: 'pack_spec', lookupFilters: ACTIVE_ONLY, allowCreate: false },
    product: { type: 'lookup', label: 'Product', reference: 'product' },
    qty: { type: 'number', label: 'Qty' },
  },
};

const columnNamed = (cols: readonly Record<string, unknown>[], name: string) => cols.find((c) => c.name === name);

describe('the derivation carries a lookup field\'s lookupFilters and allowCreate onto its column (objectstack#41749)', () => {
  it('a derived lookup column carries both keys as the field declares them', () => {
    const cols = deriveColumns(lineSchema, { relationshipField: 'order', booleanLabel });
    expect(columnNamed(cols, 'pack_spec')).toMatchObject({ type: 'lookup', reference: 'pack_spec', lookupFilters: ACTIVE_ONLY, allowCreate: false });
  });

  it('an untyped authored column hydrates both keys from its child field', () => {
    const cols = hydrateColumns([{ name: 'pack_spec', label: 'Pack' }], lineSchema, { booleanLabel });
    expect(cols[0]).toMatchObject({ type: 'lookup', label: 'Pack', lookupFilters: ACTIVE_ONLY, allowCreate: false });
  });

  it('a typed authored lookup column over the same object carries both keys: the column cannot declare them', () => {
    const cols = hydrateColumns([{ name: 'pack_spec', type: 'lookup', reference: 'pack_spec' }], lineSchema, { booleanLabel });
    expect(cols[0]).toMatchObject({ lookupFilters: ACTIVE_ONLY, allowCreate: false });
  });

  it('a typed authored lookup column pointed at another object carries neither: the filter names that field\'s target', () => {
    const cols = hydrateColumns([{ name: 'pack_spec', type: 'lookup', reference: 'other_spec' }], lineSchema, { booleanLabel });
    expect(cols[0]).not.toHaveProperty('lookupFilters');
    expect(cols[0]).not.toHaveProperty('allowCreate');
  });

  it('CONTROL: a lookup field declaring neither key, and a non-lookup column, carry neither, as before', () => {
    const cols = deriveColumns(lineSchema, { relationshipField: 'order', booleanLabel });
    for (const name of ['product', 'qty']) {
      expect(columnNamed(cols, name)).not.toHaveProperty('lookupFilters');
      expect(columnNamed(cols, name)).not.toHaveProperty('allowCreate');
    }
  });
});

describe('the derivation carries dependsOn, and a person field\'s keys (objectstack#45414)', () => {
  const DEPENDS_ON = [{ field: 'product', param: 'item' }];
  const SALES_ONLY = [{ field: 'department', operator: 'eq', value: 'sales' }];
  const child = {
    ...lineSchema,
    fields: {
      ...lineSchema.fields,
      offer: { type: 'lookup', label: 'Offer', reference: 'offer', dependsOn: DEPENDS_ON },
      agent: { type: 'user', label: 'Agent', lookupFilters: SALES_ONLY, dependsOn: ['product'] },
    },
  };

  it.each([
    ['derived', () => deriveColumns(child, { relationshipField: 'order', booleanLabel })],
    ['named by its author', () => hydrateColumns([{ name: 'offer' }, { name: 'agent' }], child, { booleanLabel })],
    ['typed by its author', () => hydrateColumns([{ name: 'offer', type: 'lookup', reference: 'offer' }, { name: 'agent', type: 'user' }], child, { booleanLabel })],
  ])('a column %s carries them, with the label of each parent', (_how, columns) => {
    expect(columnNamed(columns(), 'offer')).toMatchObject({ dependsOn: DEPENDS_ON, dependsOnLabels: { product: 'Product' } });
    expect(columnNamed(columns(), 'agent')).toMatchObject({ lookupFilters: SALES_ONLY, dependsOn: ['product'] });
  });

  it('a person column over a field of another object, and a column pointed elsewhere, carry none', () => {
    const cols = hydrateColumns([{ name: 'offer', type: 'user' }, { name: 'agent', type: 'lookup', reference: 'offer' }], child, { booleanLabel });
    for (const col of cols) for (const key of ['lookupFilters', 'dependsOn', 'dependsOnLabels']) expect(col).not.toHaveProperty(key);
  });
});

describe('the derived grid\'s lookup cell queries through the field\'s filter and offers no "+ New" (objectstack#41749)', () => {
  const PACK_SPECS = [
    { id: 'ps1', name: 'Carton', active: true },
    { id: 'ps2', name: 'Crate', active: false },
  ];
  const ds = {
    find: vi.fn(async (_object: string, params?: { $filter?: Record<string, unknown> }) => {
      const filter = params?.$filter ?? {};
      const rows = PACK_SPECS.filter((r) =>
        Object.entries(filter).every(([k, v]) => (r as Record<string, unknown>)[k] === v),
      );
      return { data: rows.map((r) => ({ ...r })), total: rows.length };
    }),
    findOne: vi.fn(async () => null),
  };

  it('opens the Pack Spec cell of a new line: the request carries active = true, and only Carton is offered', async () => {
    const { columns } = deriveDetail('order_line', lineSchema, 'sales_order', { booleanLabel });
    render(
      <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
        <LineItemsField value={[{ pack_spec: null, product: null, qty: null }]} onChange={() => {}} field={{ columns } as never} />
      </SchemaRendererContext.Provider>,
    );
    // One trigger per lookup cell, in column order.
    const packCell = screen.getAllByTestId('lookup-trigger')[columns.filter((c) => c.type === 'lookup').findIndex((c) => c.name === 'pack_spec')];
    await act(async () => {
      fireEvent.click(packCell);
    });
    await waitFor(() => expect(ds.find).toHaveBeenCalledWith('pack_spec', expect.anything()));
    for (const [object, params] of ds.find.mock.calls) {
      if (object === 'pack_spec') expect((params as { $filter?: unknown }).$filter).toMatchObject({ active: true });
    }
    await waitFor(() => expect(screen.getAllByRole('option').some((o) => (o.textContent ?? '').includes('Carton'))).toBe(true));
    expect(screen.getAllByRole('option').some((o) => (o.textContent ?? '').includes('Crate'))).toBe(false);
    expect(screen.queryByTestId('lookup-create-new')).toBeNull();
  });
});
