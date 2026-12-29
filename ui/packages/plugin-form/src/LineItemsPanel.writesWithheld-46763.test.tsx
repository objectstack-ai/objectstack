/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46763 — on the page of a record its reader may only read, the
 * line panel draws the lines and no control that writes them, whatever its
 * author wrote.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { RecordContextProvider, RecordWritesWithheldContext, SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();
afterEach(cleanup);

const CHILD = {
  name: 'order_line',
  fields: { order: { type: 'master_detail', reference: 'sales_order', label: 'Order' }, note: { type: 'text', label: 'Note' } },
};

function mount(withheld: boolean) {
  const ds = {
    getObjectSchema: vi.fn(async (name: string) => (name === CHILD.name ? CHILD : null)),
    find: vi.fn().mockResolvedValue({ data: [{ id: 'L1', order: 'SO1', note: 'gift wrap' }] }),
  };
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <RecordContextProvider objectName="sales_order" recordId="SO1" data={{ id: 'SO1' }} objectSchema={{ name: 'sales_order', fields: {} }} dataSource={ds as any}>
        <RecordWritesWithheldContext.Provider value={withheld}>
          <LineItemsPanel schema={{ childObject: CHILD.name, relationshipField: 'order', columns: [{ name: 'note', label: 'Note' }] } as any} />
        </RecordWritesWithheldContext.Provider>
      </RecordContextProvider>
    </SchemaRendererProvider>,
  );
}

describe('LineItemsPanel under a record that is only read (objectstack#46763)', () => {
  it('shows the lines, and no add, remove, cell or Save', async () => {
    mount(true);
    expect(await screen.findByText('gift wrap')).toBeTruthy();
    expect(screen.queryByTestId('line-items-add')).toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('textbox')).toEqual([]);
  });

  it('is the author\'s panel for every other reader', async () => {
    mount(false);
    expect(await screen.findByDisplayValue('gift wrap')).toBeTruthy();
    expect(screen.getByTestId('line-items-add')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Save/ })).toBeTruthy();
  });
});
