/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45082: a child field that is "set on create, then fixed"
 * (`readonlyWhen: 'true'`) can be filled on a new line, in the form of the
 * parent and in the line grid of a record page, and is locked on a stored line
 * in both. The rule itself is the grid's
 * (`GridField.newLineLock-45082.test.tsx` in `@object-ui/fields`); here the two
 * hosts hand it the child field as the server serves it.
 *
 * A column that is locked for another reason stays locked on every line, a new
 * one too: one this PERSON may not write (the server refuses the whole save over
 * it), and a computed amount whose inputs this reader is not served.
 */
import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MePermissionsProvider } from '@object-ui/permissions';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from './LineItemsPanel';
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
const locked = (label = 'Unit') => (screen.getAllByLabelText(label) as HTMLInputElement[]).map((el) => el.disabled);

/** Mounts `ui` for one person; without `perms`, with nobody to ask. */
const show = (ui: React.ReactElement, perms?: unknown) =>
  render(perms ? <MePermissionsProvider initialPermissions={perms as never}>{ui}</MePermissionsProvider> : ui);

async function addLine(linesBefore: number) {
  await waitFor(() => expect(screen.queryAllByLabelText('Unit')).toHaveLength(linesBefore));
  fireEvent.click(await screen.findByTestId('line-items-add'));
  await waitFor(() => expect(screen.getAllByLabelText('Unit')).toHaveLength(linesBefore + 1));
}

function form(mode: 'create' | 'edit', lines: unknown[], perms?: unknown, columns?: unknown[]) {
  show(
    <MasterDetailForm
      schema={{
        objectName: 'order',
        mode,
        ...(mode === 'edit' ? { recordId: 'o1' } : {}),
        fields: ['ref'],
        details: [{ childObject: 'order_line', relationshipField: 'order', ...(columns ? { columns } : {}) }],
      } as never}
      dataSource={source(lines) as never}
    />,
    perms,
  );
}

function recordPage(lines: unknown[], perms?: unknown) {
  const session: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };
  show(
    <RecordContextProvider objectName="order" recordId="o1" data={{ id: 'o1', ref: 'A' }} objectSchema={ORDER} dataSource={source(lines) as never}>
      <RecordEditSessionContext.Provider value={session}>
        <RecordBodyTableEditor objectName="order_line" relationshipField="order" />
      </RecordEditSessionContext.Provider>
    </RecordContextProvider>,
    perms,
  );
}

function panel(lines: unknown[], perms?: unknown) {
  show(
    <SchemaRendererProvider dataSource={source(lines) as never}>
      <LineItemsPanel
        schema={{
          childObject: 'order_line', relationshipField: 'order', parentObject: 'order', parentId: 'o1',
          columns: [{ name: 'unit' }, { name: 'quantity' }],
        } as never}
      />
    </SchemaRendererProvider>,
    perms,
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

const GRANT = { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true };
const person = (fields: Record<string, unknown>, line: Record<string, unknown> = GRANT) => ({
  authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [],
  objects: { order: GRANT, order_line: line },
  fields,
});
/** May read the quantity of a line, and not write it. */
const READER = person({ 'order_line.quantity': { readable: true, editable: false } });

describe('a column the person may not write stays locked on every line (objectstack#45082)', () => {
  it.each([
    ['the edit form of the parent', (perms: unknown) => form('edit', [STORED], perms)],
    ['the line grid of a record page', (perms: unknown) => recordPage([STORED], perms)],
    ['a line items block', (perms: unknown) => panel([STORED], perms)],
  ])('%s: on a stored, a duplicated and a new line', async (_host, open) => {
    open(READER);
    await addLine(1);
    fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    // The copy lands below its source: stored, duplicated, new.
    expect(locked('Quantity')).toEqual([true, true, true]);
    // The author's own lock beside it still opens on the two that are not stored.
    expect(locked()).toEqual([true, false, false]);
  });

  it('CONTROL: a person who may write it gets it open on all three', async () => {
    form('edit', [STORED], person({}));
    await addLine(1);
    fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    expect(locked('Quantity')).toEqual([false, false, false]);
  });

  it('the create form of the parent: on a new and a duplicated line', async () => {
    form('create', [], READER);
    await addLine(0);
    fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    expect(locked('Quantity')).toEqual([true, true]);
    expect(locked()).toEqual([false, false]);
  });

  it('the create form asks the create question: a person who may add lines and not edit them fills in both', async () => {
    form('create', [], person({}, { ...GRANT, allowEdit: false }));
    await addLine(0);
    expect(locked('Quantity')).toEqual([false]);
    expect(locked()).toEqual([false]);
  });
});

describe('a computed amount whose inputs the reader is not served stays locked on every line (objectstack#45082)', () => {
  it('on a stored and a new line', async () => {
    form('edit', [STORED], person({ 'order_line.price': { readable: false, editable: false } }), [
      { name: 'unit' },
      { name: 'quantity', label: 'Quantity', type: 'number', computed: true, expr: 'price * 2' },
    ]);
    await addLine(1);
    expect(locked('Quantity')).toEqual([true, true]);
  });
});
