/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48461: Duplicate row in a line grid does not take the value of a
 * child field that declares `clone: false`. The copy starts there as a line
 * added with Add does: on the field's default, or empty.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';

import { registerAllFields, preloadGridField } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();
await preloadGridField();
afterEach(cleanup);

const COLUMNS = [
  { name: 'item', type: 'text' },
  { name: 'serial', type: 'text' },
  { name: 'origin', type: 'text' },
  { name: 'position', type: 'number' },
];

async function copyOfFirst(clone: false | undefined) {
  const own = clone === false ? { clone } : {};
  const childSchema = {
    name: 'order_line',
    fields: {
      order: { type: 'master_detail', reference: 'order' },
      item: { type: 'text' },
      serial: { type: 'text', ...own },
      origin: { type: 'text', defaultValue: 'stock', ...own },
      position: { type: 'number', ...own },
    },
  };
  const { container } = render(
    <SchemaRendererProvider
      dataSource={{
        getObjectSchema: vi.fn().mockResolvedValue(childSchema),
        find: vi.fn().mockResolvedValue({ data: [
          { id: 'L1', order: 'O1', item: 'Desk', serial: 'S-1', origin: 'import', position: 10 },
          { id: 'L2', order: 'O1', item: 'Lamp', serial: 'S-2', origin: 'import', position: 20 },
        ] }),
        create: vi.fn(), update: vi.fn(), delete: vi.fn(),
      } as any}
    >
      <LineItemsPanel
        schema={{ childObject: 'order_line', relationshipField: 'order', parentObject: 'order', parentId: 'O1', columns: COLUMNS, sortField: 'position' } as any}
      />
    </SchemaRendererProvider>,
  );
  await waitFor(() => expect(screen.getByDisplayValue('Desk')).toBeTruthy());
  fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
  await waitFor(() => expect(screen.getAllByDisplayValue('Desk')).toHaveLength(2));
  const line = screen.getAllByDisplayValue('Desk')[1].closest('tr')!;
  expect(container.contains(line)).toBe(true);
  return [...line.querySelectorAll('input')].map((input) => input.value);
}

describe('Duplicate row and a child field that declares `clone: false`', () => {
  it('starts the copy on the default or empty, and keeps its place in the order', async () => {
    expect(await copyOfFirst(false)).toEqual(['Desk', '', 'stock', '15']);
  });

  it('CONTROL: without the setting the copy holds the whole line', async () => {
    expect(await copyOfFirst(undefined)).toEqual(['Desk', 'S-1', 'import', '15']);
  });
});
