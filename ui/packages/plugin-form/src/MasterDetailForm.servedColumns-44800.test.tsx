/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The two forms that edit a parent's lines ask the rule `record:line_items`
 * asks (objectstack#44800, `servedColumns.ts`): no column, no total and no
 * roll-up over a field the reader is not served.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import React from 'react';

import { MePermissionsProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { RecordContextProvider } from '@object-ui/react';
import { MasterDetailForm } from './MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext } from './RecordBodyTableEditor';

registerAllFields();
afterEach(cleanup);

const LINE_FIELDS = {
  po: { type: 'master_detail', label: 'PO', reference: 'po' },
  qty: { type: 'number', label: 'Quantity' },
};
/** What the server sends a reader without the capability `amount` asks for. */
const TRIMMED = { name: 'po_line', fields: LINE_FIELDS };
const WHOLE = { name: 'po_line', fields: { ...LINE_FIELDS, amount: { type: 'number', label: 'Amount' } } };
const PO = {
  name: 'po',
  fields: { ref: { type: 'text', label: 'Ref' }, worth: { type: 'number', label: 'Worth' }, tax: { type: 'number', label: 'Tax' } },
  fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'po_line', amountField: 'amount' }],
};

function setUp(served: typeof TRIMMED) {
  const parent: Record<string, unknown> = { id: 'po1', ref: 'PO-1', worth: 10, tax: 10 };
  const line: Record<string, unknown> = { id: 'l1', po: 'po1', qty: 3, ...('amount' in served.fields ? { amount: 60 } : {}) };
  const dataSource: any = {
    getObjectSchema: vi.fn(async (o: string) => (o === 'po_line' ? served : PO)),
    findOne: vi.fn(async () => ({ ...parent })),
    find: vi.fn(async (o: string) => ({ data: o === 'po_line' ? [{ ...line }] : [] })),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    batchTransaction: vi.fn(async (ops: any[]) => {
      for (const op of ops) Object.assign(op.object === 'po' ? parent : line, op.data);
      return { results: ops.map((op) => ({ id: op.id, ...op.data })) };
    }),
  };
  const permissions: any = {
    authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [], systemPermissions: [], fields: {},
    objects: Object.fromEntries(['po', 'po_line'].map((o) => [o, { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true }])),
  };
  return { parent, line, dataSource, permissions };
}

const headings = () =>
  screen.getAllByRole('columnheader').map((h) => h.textContent?.trim() ?? '').filter((h) => h !== '#' && h !== '');

describe('MasterDetailForm (objectstack#44800)', () => {
  async function open(served: typeof TRIMMED, detail: Record<string, unknown> = {}, form: Record<string, unknown> = {}) {
    const all = setUp(served);
    const view = render(
      <MePermissionsProvider initialPermissions={all.permissions}>
        <MasterDetailForm
          dataSource={all.dataSource}
          schema={{
            objectName: 'po', mode: 'edit', recordId: 'po1', fields: ['ref'],
            details: [{
              childObject: 'po_line', relationshipField: 'po',
              columns: [{ name: 'qty' }, { name: 'amount' }], amountField: 'amount', totalField: 'worth',
              ...detail,
            }],
            ...form,
          } as any}
        />
      </MePermissionsProvider>,
    );
    await screen.findByLabelText('Quantity');
    await waitFor(() => expect((screen.getByTestId('md-form-submit') as HTMLButtonElement).disabled).toBe(false));
    return { ...all, view };
  }

  async function saveQuantity(all: Awaited<ReturnType<typeof open>>, value: string) {
    await act(async () => { fireEvent.change(screen.getByLabelText('Quantity'), { target: { value } }); });
    await act(async () => { fireEvent.click(screen.getByTestId('md-form-submit')); });
    await waitFor(() => expect(all.dataSource.batchTransaction).toHaveBeenCalledTimes(1));
  }

  it.each([
    ['untyped columns', {}],
    ['fully typed columns', { columns: [{ name: 'qty', label: 'Quantity', type: 'number' }, { name: 'amount', label: 'Amount', type: 'number' }] }],
  ])('%s: draws no refused column and no total, and a save leaves the parent total as it was', async (_case, detail) => {
    const all = await open(TRIMMED, detail);
    expect(headings()).toEqual(['Quantity']);
    expect(screen.queryByTestId('line-items-total')).toBeNull();
    await saveQuantity(all, '4');
    expect(all.line.qty).toBe(4);
    expect(all.parent.worth).toBe(10);
  });

  it('CONTROL: a reader served the column sees it and writes the sum', async () => {
    const all = await open(WHOLE);
    expect(headings()).toEqual(['Quantity', 'Amount']);
    expect(screen.getByTestId('line-items-total').textContent).toBe('60');
    await saveQuantity(all, '4');
    expect(all.parent.worth).toBe(60);
  });

  it.each([[TRIMMED, false], [WHOLE, true]] as const)(
    'draws the document totals only when it has every amount (%#)',
    async (served, drawn) => {
      const { view } = await open(served, {}, { taxRateField: 'tax', fields: ['ref', 'tax'] });
      await waitFor(() => expect(/subtotal/i.test(view.container.textContent ?? '')).toBe(drawn));
    },
  );
});

/**
 * The form writes no total it cannot work out, so for this reader the parent's
 * stored total stays as it was: a correct one for every reader is a roll-up
 * summary field, which the server computes (the build says so,
 * `form-total-amount-unreadable`).
 */
describe('MasterDetailForm: no total is sent for a reader who may not read the amount (objectstack#45942)', () => {
  const CLOSED = { 'po_line.amount': { readable: false, editable: false } };

  async function save(mode: 'create' | 'edit', served: typeof TRIMMED, fields: Record<string, unknown>) {
    const { dataSource, permissions } = setUp(served);
    render(
      <MePermissionsProvider initialPermissions={{ ...permissions, fields }}>
        <MasterDetailForm
          dataSource={dataSource}
          schema={{
            objectName: 'po', mode, ...(mode === 'edit' ? { recordId: 'po1' } : {}), fields: ['ref'],
            details: [{
              childObject: 'po_line', relationshipField: 'po',
              columns: [{ name: 'qty' }, { name: 'amount' }], amountField: 'amount', totalField: 'worth',
            }],
          } as any}
        />
      </MePermissionsProvider>,
    );
    if (mode === 'create') await act(async () => { fireEvent.click(await screen.findByTestId('line-items-add')); });
    const quantity = await screen.findByLabelText('Quantity');
    await waitFor(() => expect((screen.getByTestId('md-form-submit') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.change(quantity, { target: { value: '4' } }); });
    const amount = screen.queryByLabelText('Amount');
    if (amount) await act(async () => { fireEvent.change(amount, { target: { value: '80' } }); });
    await act(async () => { fireEvent.click(screen.getByTestId('md-form-submit')); });
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    const ops: any[] = dataSource.batchTransaction.mock.calls[0][0];
    expect(ops.find((op) => op.object === 'po_line')?.data.qty).toBe(4);
    return { dataSource, parentWrites: ops.filter((op) => op.object === 'po').map((op) => op.data ?? {}) };
  }

  it.each([
    ['create', 'a field the server does not serve', TRIMMED, {}],
    ['create', 'a field a permission set closes', WHOLE, CLOSED],
    ['edit', 'a field a permission set closes', WHOLE, CLOSED],
  ] as const)('%s, %s', async (mode, _case, served, fields) => {
    const { dataSource, parentWrites } = await save(mode, served as typeof TRIMMED, fields);
    for (const data of parentWrites) expect(data).not.toHaveProperty('worth');
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it.each(['create', 'edit'] as const)('CONTROL: %s by a reader of the amount sends the sum', async (mode) => {
    const { parentWrites } = await save(mode, WHOLE, {});
    expect(parentWrites).toContainEqual(expect.objectContaining({ worth: 80 }));
  });
});

/**
 * Whoever may open Setup is served the whole definition, and no field rule
 * names a field `requiredPermissions` closes: only the rows lack the values.
 */
describe('MasterDetailForm: no total is sent for a reader served the whole definition but not the amount (objectstack#45942)', () => {
  const AMOUNT = (expression: string) => ({ type: 'number', label: 'Amount', expression });
  const PRICE = { type: 'number', label: 'Price', requiredPermissions: ['view_prices'] };
  const OWN = { name: 'po_line', fields: { ...LINE_FIELDS, price: PRICE, amount: AMOUNT('record.qty * record.price') } };
  const DEEP = {
    name: 'po_line',
    fields: { ...LINE_FIELDS, price: PRICE, net: AMOUNT('record.qty * record.price'), amount: AMOUNT('record.net * 2') },
  };
  const PRICED = { name: 'po_line', fields: { ...LINE_FIELDS, amount: { ...PRICE, label: 'Amount' } } };
  const LINKED = {
    name: 'po_line',
    fields: { ...LINE_FIELDS, product: { type: 'lookup', reference: 'product' }, amount: AMOUNT('record.qty * record.product.price') },
  };
  const THROUGH = {
    name: 'po_line',
    fields: { ...LINKED.fields, hop: AMOUNT('record.qty * record.product.price'), amount: AMOUNT('record.hop * 2') },
  };

  async function parentWrites(mode: 'create' | 'edit', served: { name: string; fields: object }, held: string[], amounts: object, fields = {}) {
    const { dataSource, permissions } = setUp(served as typeof TRIMMED);
    dataSource.find = vi.fn(async (o: string) => ({ data: o === 'po_line' ? [{ id: 'l1', po: 'po1', qty: 3, ...amounts }] : [] }));
    render(
      <MePermissionsProvider initialPermissions={{ ...permissions, systemPermissions: ['setup.access', ...held], fields }}>
        <MasterDetailForm
          dataSource={dataSource}
          schema={{
            objectName: 'po', mode, ...(mode === 'edit' ? { recordId: 'po1' } : {}), fields: ['ref'],
            details: [{ childObject: 'po_line', relationshipField: 'po', columns: [{ name: 'qty' }], amountField: 'amount', totalField: 'worth' }],
          } as any}
        />
      </MePermissionsProvider>,
    );
    if (mode === 'create') await act(async () => { fireEvent.click(await screen.findByTestId('line-items-add')); });
    const quantity = await screen.findByLabelText('Quantity');
    await waitFor(() => expect((screen.getByTestId('md-form-submit') as HTMLButtonElement).disabled).toBe(false));
    // What is drawn under the lines is what the save is about to write.
    const drawn = screen.queryByTestId('line-items-total') !== null;
    await act(async () => { fireEvent.change(quantity, { target: { value: '4' } }); });
    await act(async () => { fireEvent.click(screen.getByTestId('md-form-submit')); });
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    const ops: any[] = dataSource.batchTransaction.mock.calls[0][0];
    expect(ops.find((op) => op.object === 'po_line')?.data.qty).toBe(4);
    expect(ops.some((op) => op.object === 'po' && 'worth' in (op.data ?? {}))).toBe(drawn);
    return ops.filter((op) => op.object === 'po').map((op) => op.data ?? {});
  }

  it.each([
    ['edit', 'a field the amount reads', OWN],
    ['create', 'a field the amount reads', OWN],
    ['edit', 'a field it reads through another computed field', DEEP],
    ['edit', 'the amount itself', PRICED],
    ['create', 'the amount itself', PRICED],
    ['edit', 'a field of the linked record', LINKED],
    ['edit', 'a field of the linked record, read through another computed field', THROUGH],
  ] as const)('%s, closed: %s', async (mode, _case, served) => {
    for (const data of await parentWrites(mode, served, [], {})) expect(data).not.toHaveProperty('worth');
  });

  it('edit, a field the amount reads closed by a permission set', async () => {
    const closed = { 'po_line.price': { readable: false, editable: false } };
    for (const data of await parentWrites('edit', OWN, ['view_prices'], {}, closed)) expect(data).not.toHaveProperty('worth');
  });

  it.each([
    ['own fields', OWN, { price: 5, amount: 15 }, 20],
    ['a linked record', LINKED, { product: 'p1', amount: 0 }, 0],
  ] as const)('CONTROL: a holder of the capability sends the sum: %s', async (_case, served, amounts, sum) => {
    expect(await parentWrites('edit', served, ['view_prices'], amounts)).toContainEqual(expect.objectContaining({ worth: sum }));
  });
});

describe('RecordBodyTableEditor (objectstack#44800)', () => {
  it.each([[TRIMMED, null], [WHOLE, '60']] as const)(
    'draws the total of the placing group only over a field the reader is served (%#)',
    async (served, total) => {
      const { dataSource, permissions } = setUp(served);
      render(
        <MePermissionsProvider initialPermissions={permissions}>
          <RecordContextProvider objectName="po" recordId="po1" data={{ id: 'po1' }} objectSchema={PO} dataSource={dataSource}>
            <RecordEditSessionContext.Provider value={{ register: () => () => {}, reportDirty: () => {}, saving: false }}>
              <RecordBodyTableEditor objectName="po_line" relationshipField="po" />
            </RecordEditSessionContext.Provider>
          </RecordContextProvider>
        </MePermissionsProvider>,
      );
      await screen.findByLabelText('Quantity');
      expect(screen.queryByTestId('line-items-total')?.textContent ?? null).toBe(total);
    },
  );

  it.each([[{}, null], [{ amount: 60 }, '60']] as const)(
    'draws no total over an amount of a linked record that the lines came back without (%#)',
    async (amounts, total) => {
      const { dataSource, permissions } = setUp(TRIMMED);
      const linked = {
        name: 'po_line',
        fields: {
          ...LINE_FIELDS,
          product: { type: 'lookup', reference: 'product' },
          amount: { type: 'number', label: 'Amount', expression: 'record.qty * record.product.price' },
        },
      };
      dataSource.getObjectSchema = vi.fn(async (o: string) => (o === 'po_line' ? linked : PO));
      dataSource.find = vi.fn(async () => ({ data: [{ id: 'l1', po: 'po1', qty: 3, ...amounts }] }));
      render(
        <MePermissionsProvider initialPermissions={{ ...permissions, systemPermissions: ['setup.access'] }}>
          <RecordContextProvider objectName="po" recordId="po1" data={{ id: 'po1' }} objectSchema={PO} dataSource={dataSource}>
            <RecordEditSessionContext.Provider value={{ register: () => () => {}, reportDirty: () => {}, saving: false }}>
              <RecordBodyTableEditor objectName="po_line" relationshipField="po" />
            </RecordEditSessionContext.Provider>
          </RecordContextProvider>
        </MePermissionsProvider>,
      );
      await screen.findByLabelText('Quantity');
      expect(screen.queryByTestId('line-items-total')?.textContent ?? null).toBe(total);
      expect(dataSource.find).toHaveBeenCalledTimes(1);
    },
  );
});
