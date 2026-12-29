/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `record:line_items` table writes a number as its child FIELD declares it
 * (objectstack#44864): the decimals of its `scale`, and a percent with its
 * sign. The column names the field and nothing else, so what the field declares
 * has to be carried onto the column. How a number is then written is pinned in
 * `@object-ui/fields` (`GridField.numberFormat-44864.test.tsx`).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel, type LineItemsPanelSchema } from './LineItemsPanel';
import { deriveColumns } from './deriveMasterDetail';

registerAllFields();
afterEach(cleanup);

const CHILD = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', reference: 'order', label: 'Order' },
    item: { type: 'text', label: 'Item' },
    qty: { type: 'number', label: 'Quantity' },
    price: { type: 'number', precision: 15, scale: 5, label: 'Unit price' },
    discount: { type: 'percent', max: 100, percentDisplay: 'plain', label: 'Discount' },
    margin: { type: 'formula', returnType: 'percent', scale: 1, label: 'Margin' },
  },
};
const ROW = { id: 'L1', item: 'Bearing', qty: 1200, price: 1234.56789, discount: 2, margin: 0.075 };

async function cells(columns: LineItemsPanelSchema['columns']) {
  const dataSource = {
    getObjectSchema: vi.fn().mockResolvedValue(CHILD),
    find: vi.fn().mockResolvedValue({ data: [ROW] }),
  } as any;
  const schema: LineItemsPanelSchema = {
    childObject: CHILD.name, relationshipField: 'order', parentObject: 'order', parentId: 'O1', readonly: true, columns,
  };
  render(
    <SchemaRendererProvider dataSource={dataSource}>
      <LineItemsPanel schema={schema} />
    </SchemaRendererProvider>,
  );
  await screen.findByText('Bearing');
  await screen.findByText('1,234.56789');
  return [...document.querySelectorAll('tbody tr:first-child td')].slice(1).map((td) => td.textContent);
}

describe('record:line_items: numbers as their fields declare them (objectstack#44864)', () => {
  it('a column that names the field and nothing else', async () => {
    const names = ['item', 'qty', 'price', 'discount', 'margin'].map((name) => ({ name }));
    expect(await cells(names)).toEqual(['Bearing', '1,200', '1,234.56789', '2%', '7.5%']);
  });

  it('a column the author typed `number`', async () => {
    const typed = [{ name: 'item' }, ...['price', 'discount'].map((name) => ({ name, label: name, type: 'number' as const }))];
    expect(await cells(typed)).toEqual(['Bearing', '1,234.56789', '2%']);
  });

  it('a derived column carries what its field declares, and a plain number carries nothing', () => {
    const cols = deriveColumns(CHILD, { relationshipField: 'order', booleanLabel: String });
    const carried = Object.fromEntries(cols.map((c) => [c.name, (c as { numberField?: unknown }).numberField]));
    expect(carried).toMatchObject({ price: { type: 'number', scale: 5 }, discount: { type: 'percent', max: 100 } });
    expect(carried.qty).toBeUndefined();
  });
});
