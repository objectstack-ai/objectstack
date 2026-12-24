/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45082: a child field that is "set on create, then fixed"
 * (`readonlyWhen: 'true'`) can be filled on a new line, in the form of the
 * parent and in the line grid of a record page, and is locked on a stored line
 * in both. The rule itself is the grid's
 * (`GridField.newLineLock-45082.test.tsx` in `@object-ui/fields`); here the two
 * hosts hand it the child field as the server serves it.
 */
import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();

const ORDER = { name: 'order', fields: { ref: { type: 'text', label: 'Ref' } } };
const LINE = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', reference: 'order', label: 'Order' },
    unit: { type: 'text', label: 'Unit', required: true, readonlyWhen: 'true' },
    quantity: { type: 'number', label: 'Quantity' },
  },
};

const source = (lines: unknown[]) => ({
  getObjectSchema: vi.fn(async (name: string) => (name === 'order_line' ? LINE : ORDER)),
  findOne: vi.fn(async () => ({ id: 'o1', ref: 'A' })),
  find: vi.fn(async () => ({ data: lines })),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  bulk: vi.fn(),
  onMutation: () => () => {},
});

const STORED = { id: 'l1', order: 'o1', unit: 'box', quantity: 2 };
const locked = () => (screen.getAllByLabelText('Unit') as HTMLInputElement[]).map((el) => el.disabled);

async function addLine(linesBefore: number) {
  await waitFor(() => expect(screen.queryAllByLabelText('Unit')).toHaveLength(linesBefore));
  fireEvent.click(await screen.findByTestId('line-items-add'));
  await waitFor(() => expect(screen.getAllByLabelText('Unit')).toHaveLength(linesBefore + 1));
}

function form(mode: 'create' | 'edit', lines: unknown[]) {
  render(
    <MasterDetailForm
      schema={{
        objectName: 'order',
        mode,
        ...(mode === 'edit' ? { recordId: 'o1' } : {}),
        fields: ['ref'],
        details: [{ childObject: 'order_line', relationshipField: 'order' }],
      } as never}
      dataSource={source(lines) as never}
    />,
  );
}

function recordPage(lines: unknown[]) {
  const session: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };
  render(
    <RecordContextProvider objectName="order" recordId="o1" data={{ id: 'o1', ref: 'A' }} objectSchema={ORDER} dataSource={source(lines) as never}>
      <RecordEditSessionContext.Provider value={session}>
        <RecordBodyTableEditor objectName="order_line" relationshipField="order" />
      </RecordEditSessionContext.Provider>
    </RecordContextProvider>,
  );
}

describe('a child field that is fixed after creation is open on a new line (objectstack#45082)', () => {
  it('the create form of the parent', async () => {
    form('create', []);
    await addLine(0);
    expect(locked()).toEqual([false]);
  });

  it('the edit form of the parent: the stored line stays locked', async () => {
    form('edit', [STORED]);
    await addLine(1);
    expect(locked()).toEqual([true, false]);
  });

  it('the line grid of a record page: the stored line stays locked', async () => {
    recordPage([STORED]);
    await addLine(1);
    expect(locked()).toEqual([true, false]);
  });
});
