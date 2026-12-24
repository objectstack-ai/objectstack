/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44719 — a person adds a line and fills in the one column they may
 * edit; the save names no column they may only read. The server refuses the
 * whole document for such a field, whatever its value, so an empty cell or a
 * default sent along lost the document. Each line surface, through the real
 * `MePermissionsProvider`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MePermissionsProvider } from '@object-ui/permissions';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';
import {
  RecordBodyTableEditor,
  RecordEditSessionContext,
  buildRecordEditBatch,
  type BodyTableEditHandle,
  type RecordEditSession,
} from './RecordBodyTableEditor';

registerAllFields();
afterEach(cleanup);

const GRANT = { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true };
const READ_ONLY = { readable: true, editable: false };
const permissions = (fields: Record<string, unknown>): any => ({
  authenticated: true,
  userId: 'u-sales',
  tenantId: null,
  positions: [],
  permissionSets: ['sales'],
  objects: { order: GRANT, order_line: GRANT },
  fields,
});
const SALES = permissions({ 'order_line.discount': READ_ONLY, 'order_line.grade': READ_ONLY });
const UNRESTRICTED = permissions({});

const ORDER = { name: 'order', fields: { name: { type: 'text', label: 'Name' } } };
const LINE = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', label: 'Order', reference: 'order' },
    item: { type: 'text', label: 'Item' },
    discount: { type: 'number', label: 'Discount' },
    grade: { type: 'text', label: 'Grade', defaultValue: 'std' },
  },
};
const COLUMNS = [
  { name: 'item', label: 'Item', type: 'text' },
  { name: 'discount', label: 'Discount', type: 'number' },
  { name: 'grade', label: 'Grade', type: 'text' },
];

const makeDataSource = (): any => ({
  getObjectSchema: vi.fn(async (name: string) => (name === 'order_line' ? LINE : ORDER)),
  find: vi.fn(async () => ({ data: [] })),
  findOne: vi.fn(async () => ({ id: 'o1', name: 'First' })),
  create: vi.fn(),
  update: vi.fn(),
  batchTransaction: vi.fn(async (_ops: any[]) => ({ results: [{ id: 'o1' }, { id: 'l1' }] })),
  onMutation: () => () => {},
});

async function addLine(container: HTMLElement) {
  const at = (selector: string) =>
    waitFor(() => {
      const el = container.querySelector<HTMLInputElement>(selector);
      if (!el) throw new Error(`${selector} is not drawn yet`);
      return el;
    });
  const add = await at('[data-testid="line-items-add"]');
  await act(async () => { fireEvent.click(add); });
  const item = await at('[data-cell="0-0"]');
  await act(async () => { fireEvent.change(item, { target: { value: 'Desk' } }); });
}

const lineCreate = (ops: any[]) => ops.find((op) => op.object === 'order_line' && op.action === 'create')?.data;

async function throughForm(perms: any, mode: 'create' | 'edit') {
  const dataSource = makeDataSource();
  const schema: any = {
    type: 'object-master-detail-form',
    objectName: 'order',
    mode,
    ...(mode === 'edit' ? { recordId: 'o1' } : {}),
    details: [{ childObject: 'order_line', relationshipField: 'order', columns: COLUMNS }],
  };
  const { container } = render(
    <MePermissionsProvider initialPermissions={perms}>
      <MasterDetailForm dataSource={dataSource} schema={schema} />
    </MePermissionsProvider>,
  );
  await addLine(container);
  await act(async () => { fireEvent.submit(container.querySelector('form')!); });
  await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
  return lineCreate(dataSource.batchTransaction.mock.calls[0][0]);
}

async function throughPanel(perms: any) {
  const dataSource = makeDataSource();
  const schema: any = { childObject: 'order_line', relationshipField: 'order', parentObject: 'order', parentId: 'o1', columns: COLUMNS };
  const { container } = render(
    <MePermissionsProvider initialPermissions={perms}>
      <SchemaRendererProvider dataSource={dataSource}>
        <LineItemsPanel schema={schema} />
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  await addLine(container);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /save/i })); });
  await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
  return lineCreate(dataSource.batchTransaction.mock.calls[0][0]);
}

async function throughRecordPage(perms: any) {
  const dataSource = makeDataSource();
  let handle: BodyTableEditHandle | undefined;
  const session = {
    register: (h: BodyTableEditHandle) => { handle = h; return () => {}; },
    reportDirty: () => {},
    saving: false,
  } as RecordEditSession;
  const { container } = render(
    <MePermissionsProvider initialPermissions={perms}>
      <SchemaRendererProvider dataSource={dataSource}>
        <RecordContextProvider {...({ objectName: 'order', recordId: 'o1', data: { id: 'o1' }, objectSchema: ORDER, dataSource } as any)}>
          <RecordEditSessionContext.Provider value={session}>
            <RecordBodyTableEditor {...({ id: 'lines', objectName: 'order_line', relationshipField: 'order' } as any)} />
          </RecordEditSessionContext.Provider>
        </RecordContextProvider>
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  await addLine(container);
  return lineCreate(buildRecordEditBatch('order', 'o1', {}, [{ id: 'lines', ...handle!.snapshot()! }]).ops);
}

describe.each([
  { surface: 'the master-detail create form', save: (p: any) => throughForm(p, 'create'), parent: { $ref: 0 } },
  { surface: 'the master-detail edit form', save: (p: any) => throughForm(p, 'edit'), parent: 'o1' },
  // The panel starts a line on no defaults, so `grade` is empty there.
  { surface: 'the line items block', save: throughPanel, parent: 'o1', grade: null },
  { surface: "the record page's line table", save: throughRecordPage, parent: 'o1' },
])('$surface (objectstack#44719)', ({ save, parent, grade = 'std' }) => {
  it('a new line does not name the columns the person may not edit', async () => {
    expect(await save(SALES)).toEqual({ item: 'Desk', order: parent });
  });

  it('CONTROL: a person who may edit them sends the same line whole', async () => {
    expect(await save(UNRESTRICTED)).toEqual({ item: 'Desk', discount: null, grade, order: parent });
  });
});
