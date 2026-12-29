/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `record:line_items` table over a child field that stores an object
 * (objectstack#45162): the grid's column is a text column, so the type of the
 * child FIELD has to reach the grid, or the cell writes `[object Object]`. How
 * each type is then drawn is pinned in `@object-ui/fields`
 * (`GridField.objectValues-45162.test.tsx`).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel, type LineItemsPanelSchema } from './LineItemsPanel';

registerAllFields();
afterEach(cleanup);

const CHILD = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', reference: 'order', label: 'Order' },
    item: { type: 'text', label: 'Item' },
    qty: { type: 'number', label: 'Quantity' },
    site: { type: 'address', label: 'Site' },
    spot: { type: 'location', label: 'Spot' },
    size: { type: 'composite', label: 'Size' },
  },
};
const ROWS = [
  {
    id: 'L1', item: 'Bearing', qty: 12,
    site: { street: '1 Market St', city: 'San Francisco', state: 'CA', postalCode: '94105', country: 'USA' },
    spot: { lat: 37.7937, lng: -122.3965 },
    size: { width: 10, height: 20 },
  },
  { id: 'L2', item: 'Bolt', qty: 3, site: null, spot: null, size: null },
];
const NAMES = ['item', 'qty', 'site', 'spot', 'size'];

async function table(schema: Partial<LineItemsPanelSchema>) {
  const dataSource = {
    getObjectSchema: vi.fn().mockResolvedValue(CHILD),
    find: vi.fn().mockResolvedValue({ data: ROWS }),
  } as any;
  render(
    <SchemaRendererProvider dataSource={dataSource}>
      <LineItemsPanel
        schema={{
          childObject: CHILD.name, relationshipField: 'order', parentObject: 'order', parentId: 'O1',
          columns: NAMES.map((name) => ({ name })), ...schema,
        } as LineItemsPanelSchema}
      />
    </SchemaRendererProvider>,
  );
  await screen.findByText('1 Market St, San Francisco, CA 94105, USA');
  return [...document.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].slice(1, 1 + NAMES.length));
}
const SITE = ['1 Market St, San Francisco, CA 94105, USA', '37.7937, -122.3965', 'Width 10 · Height 20'];

describe('record:line_items: fields that store an object (objectstack#45162)', () => {
  it('read-only, with columns that name their fields', async () => {
    const [first, second] = await table({ readonly: true });
    expect(first.map((td) => td.textContent)).toEqual(['Bearing', '12', ...SITE]);
    expect(second.map((td) => td.textContent)).toEqual(['Bolt', '3', '—', '—', '—']);
  });

  it('read-only, with a column the author typed `text`', async () => {
    const columns = [{ name: 'item' }, { name: 'site', label: 'Site', type: 'text' as const }];
    const [first] = await table({ readonly: true, columns });
    expect(first[1].textContent).toBe(SITE[0]);
  });

  it('in edit: the text and the number have their boxes, the objects have none, empty ones included', async () => {
    for (const cells of await table({})) {
      expect(cells.map((td) => td.querySelectorAll('input, textarea').length)).toEqual([1, 1, 0, 0, 0]);
    }
  });
});
