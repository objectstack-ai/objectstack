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
  objects: { order: GRANT, order_line: GRANT, product: GRANT },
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

describe('a cell of a new line that the person may not edit (objectstack#44719)', () => {
  // The save leaves such a value out, so a cell that took one would show a
  // value the line does not get.
  async function disabledCells(perms: any) {
    const schema: any = {
      type: 'object-master-detail-form',
      objectName: 'order',
      mode: 'create',
      details: [{ childObject: 'order_line', relationshipField: 'order', columns: COLUMNS }],
    };
    const { container } = render(
      <MePermissionsProvider initialPermissions={perms}>
        <MasterDetailForm dataSource={makeDataSource()} schema={schema} />
      </MePermissionsProvider>,
    );
    await addLine(container);
    return COLUMNS.filter((_, i) => container.querySelector<HTMLInputElement>(`[data-cell="0-${i}"]`)!.disabled).map((c) => c.name);
  }

  it('is disabled', async () => {
    expect(await disabledCells(SALES)).toEqual(['discount', 'grade']);
  });

  it('CONTROL: takes a value for a person who may edit it', async () => {
    expect(await disabledCells(UNRESTRICTED)).toEqual([]);
  });
});

describe('a pick in the line grid (objectstack#44719)', () => {
  const PRODUCT = { name: 'product', nameField: 'name', fields: { name: { type: 'text', label: 'Name' }, discount: { type: 'number', label: 'Discount' }, item: { type: 'text', label: 'Item' } } };
  const DESK = { id: 'p1', name: 'Desk', item: 'Oak desk', discount: 5 };

  async function pickDesk(perms: any) {
    const dataSource = makeDataSource();
    dataSource.getObjectSchema = vi.fn(async (name: string) => {
      if (name === 'product') return PRODUCT;
      if (name !== 'order_line') return ORDER;
      return { ...LINE, fields: { ...LINE.fields, product: { type: 'lookup', label: 'Product', reference: 'product' } } };
    });
    dataSource.find = vi.fn(async (name: string) => ({ data: name === 'product' ? [{ ...DESK }] : [], total: 1 }));
    dataSource.findOne = vi.fn(async () => ({ ...DESK }));
    const schema: any = {
      type: 'object-master-detail-form',
      objectName: 'order',
      mode: 'create',
      details: [{ childObject: 'order_line', relationshipField: 'order', columns: [{ name: 'product', label: 'Product', type: 'lookup', reference: 'product' }, ...COLUMNS] }],
    };
    const { container } = render(
      <MePermissionsProvider initialPermissions={perms}>
        <SchemaRendererProvider dataSource={dataSource}>
          <MasterDetailForm dataSource={dataSource} schema={schema} />
        </SchemaRendererProvider>
      </MePermissionsProvider>,
    );
    fireEvent.click(await screen.findByTestId('line-items-add'));
    fireEvent.click(await screen.findByTestId('lookup-trigger'));
    fireEvent.click((await screen.findAllByRole('option')).find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes('Desk'))!);
    const cell = (at: string) => container.querySelector<HTMLInputElement>(`[data-cell="${at}"]`)!;
    await waitFor(() => expect(cell('0-1')).toHaveValue('Oak desk'));
    const discount = cell('0-2').value;
    await act(async () => { fireEvent.submit(container.querySelector('form')!); });
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    return { discount, sent: lineCreate(dataSource.batchTransaction.mock.calls[0][0]) };
  }

  it('leaves the cell the person may not edit empty, so the line shows what it saves', async () => {
    expect(await pickDesk(SALES)).toEqual({ discount: '', sent: { product: 'p1', item: 'Oak desk', order: { $ref: 0 } } });
  });

  it('CONTROL: a person who may edit it gets it filled and saved', async () => {
    expect(await pickDesk(UNRESTRICTED)).toEqual({
      discount: '5',
      sent: { product: 'p1', item: 'Oak desk', discount: 5, grade: 'std', order: { $ref: 0 } },
    });
  });
});

describe('what the lines store is what the screen and the document total say (objectstack#45309)', () => {
  type Surface = 'create' | 'edit' | 'panel' | 'page';
  const PRODUCT = { name: 'product', nameField: 'name', fields: { name: { type: 'text', label: 'Name' }, list_price: { type: 'number', label: 'List price' } } };
  const DESK = { id: 'p1', name: 'Desk', list_price: 25 };
  const STORED = { id: 'l1', order: 'o1', product: 'p1', quantity: 2, unit_price: 25, amount: 50 };
  const AMOUNT = { type: 'number', label: 'Amount' };
  /** The amount as the server works it out on every write, and as a plain field only the grid works out. */
  const SERVER_AMOUNT = { ...AMOUNT, expression: 'quantity * unit_price' };
  const GRID_AMOUNT = { name: 'amount', label: 'Amount', type: 'number', computed: true, expr: 'quantity * unit_price' };

  interface Case { perms: any; rows?: any[]; columns?: any[]; amount?: any }

  /** One surface over `order_line`, with what its table shows and what its save sends. */
  async function mountLines(surface: Surface, { perms, rows = [], columns, amount = SERVER_AMOUNT }: Case) {
    const cols = columns ?? [
      { name: 'product', label: 'Product', type: 'lookup', reference: 'product' },
      { name: 'quantity', label: 'Quantity', type: 'number' },
      { name: 'unit_price', label: 'Unit price', type: 'number' },
      GRID_AMOUNT,
    ];
    const line = {
      name: 'order_line',
      fields: {
        order: { type: 'master_detail', label: 'Order', reference: 'order' },
        product: { type: 'lookup', label: 'Product', reference: 'product', lookupAutofill: [{ source: 'list_price', target: 'unit_price' }] },
        quantity: { type: 'number', label: 'Quantity' },
        unit_price: { type: 'number', label: 'Unit price' },
        amount,
      },
    };
    const order = {
      name: 'order',
      fields: { name: { type: 'text', label: 'Name' }, total: { type: 'number', label: 'Total' } },
      fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'order_line', formColumns: cols, amountField: 'amount' }],
    };
    const dataSource = makeDataSource();
    dataSource.getObjectSchema = vi.fn(async (name: string) => (name === 'product' ? PRODUCT : name === 'order_line' ? line : order));
    dataSource.find = vi.fn(async (name: string) => ({ data: name === 'product' ? [{ ...DESK }] : rows.map((r) => ({ ...r })), total: 1 }));
    dataSource.findOne = vi.fn(async (name: string) => (name === 'product' ? { ...DESK } : { id: 'o1', name: 'First', total: 50 }));
    let handle: BodyTableEditHandle | undefined;
    const session = { register: (h: BodyTableEditHandle) => { handle = h; return () => {}; }, reportDirty: () => {}, saving: false } as RecordEditSession;
    const detail = { childObject: 'order_line', relationshipField: 'order', columns: cols, amountField: 'amount', totalField: 'total' };
    const body =
      surface === 'panel' ? <LineItemsPanel schema={{ ...detail, parentObject: 'order', parentId: 'o1' } as any} />
        : surface === 'page' ? (
          <RecordContextProvider {...({ objectName: 'order', recordId: 'o1', data: { id: 'o1' }, objectSchema: order, dataSource } as any)}>
            <RecordEditSessionContext.Provider value={session}>
              <RecordBodyTableEditor {...({ id: 'lines', objectName: 'order_line', relationshipField: 'order' } as any)} />
            </RecordEditSessionContext.Provider>
          </RecordContextProvider>
        ) : (
          <MasterDetailForm
            dataSource={dataSource}
            schema={{ type: 'object-master-detail-form', objectName: 'order', mode: surface, ...(surface === 'edit' ? { recordId: 'o1' } : {}), details: [detail] } as any}
          />
        );
    const { container } = render(
      <MePermissionsProvider initialPermissions={perms}>
        <SchemaRendererProvider dataSource={dataSource}>{body}</SchemaRendererProvider>
      </MePermissionsProvider>,
    );
    await screen.findByTestId('line-items-total');
    if (rows.length > 0) await waitFor(() => expect(container.querySelector('[data-cell="0-1"]')).toBeTruthy());
    const cell = (at: string) => container.querySelector<HTMLInputElement>(`[data-cell="${at}"]`)!;
    return {
      cell,
      footer: () => screen.getByTestId('line-items-total').textContent,
      type: (at: string, value: string) => act(async () => { fireEvent.change(cell(at), { target: { value } }); }),
      async save() {
        let ops: any[];
        if (surface === 'page') ops = buildRecordEditBatch('order', 'o1', {}, [{ id: 'lines', ...handle!.snapshot()! }]).ops;
        else {
          await act(async () => {
            if (surface === 'panel') fireEvent.click(screen.getByRole('button', { name: /save/i }));
            else fireEvent.submit(container.querySelector('form')!);
          });
          await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
          ops = dataSource.batchTransaction.mock.calls[0][0];
        }
        return {
          lines: ops.filter((op) => op.object === 'order_line').map((op) => op.data),
          // The record page writes no total of its own; the header's roll-up is the server's there.
          total: surface === 'page' ? undefined : ops.find((op) => op.object === 'order')?.data.total,
        };
      },
    };
  }

  const parentOf = (surface: Surface) => (surface === 'create' ? { $ref: 0 } : 'o1');
  const totalOf = (surface: Surface, total: number | undefined) => (surface === 'page' ? undefined : total);
  const ALL: Surface[] = ['create', 'edit', 'panel', 'page'];
  const OVER_STORED_LINES: Surface[] = ['edit', 'panel', 'page'];

  describe.each(ALL)('a pick over a price the person may not edit and that is not drawn: %s', (surface) => {
    const PRICELESS = permissions({ 'order_line.unit_price': READ_ONLY });
    // `product` leaves its type to the child field, so every surface reads the field's declared pair.
    const hidden = (unitPrice: any[]) => [
      { name: 'product', label: 'Product' },
      { name: 'quantity', label: 'Quantity', type: 'number' },
      ...unitPrice,
      { name: 'amount', label: 'Amount', type: 'number', computed: true, expr: 'quantity * unit_price' },
    ];
    async function pick(perms: any, columns: any[]) {
      const lines = await mountLines(surface, { perms, columns });
      fireEvent.click(screen.getByTestId('line-items-add'));
      fireEvent.click(await screen.findByTestId('lookup-trigger'));
      fireEvent.click((await screen.findAllByRole('option')).find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes('Desk'))!);
      await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(0));
      await lines.type('0-1', '2');
      return { footer: lines.footer(), ...(await lines.save()) };
    }

    it.each([
      ['in no column', []],
      ['behind the column chooser', [{ name: 'unit_price', label: 'Unit price', type: 'number', defaultHidden: true }]],
    ])('%s: the amount, the total and the line have no price', async (_what, unitPrice) => {
      const { footer, lines, total } = await pick(PRICELESS, hidden(unitPrice));
      expect(footer).toBe('0');
      expect(lines).toEqual([{ product: 'p1', quantity: 2, amount: null, order: parentOf(surface) }]);
      expect(total ?? 0).toBe(0);
    });

    it('CONTROL: a person with all rights stores the price the total adds', async () => {
      const { footer, lines, total } = await pick(UNRESTRICTED, hidden([]));
      expect(footer).toBe('50');
      expect(lines).toEqual([{ product: 'p1', quantity: 2, unit_price: 25, amount: 50, order: parentOf(surface) }]);
      if (surface === 'create') expect(total).toBe(50);
    });
  });

  describe.each(OVER_STORED_LINES)('an amount the person may not edit, worked out over an edited line: %s', (surface) => {
    const AMOUNT_REFUSED = permissions({ 'order_line.amount': READ_ONLY });
    async function threeOf(perms: any, amount: any) {
      const lines = await mountLines(surface, { perms, amount, rows: [STORED, { ...STORED, id: 'l2', quantity: 1, amount: 25 }] });
      await lines.type('0-1', '3');
      return { footer: lines.footer(), ...(await lines.save()) };
    }

    it('a plain field keeps the stored amount, on the line and in the total', async () => {
      const { footer, lines, total } = await threeOf(AMOUNT_REFUSED, AMOUNT);
      expect(footer).toBe('75');
      expect(lines).toEqual([{ quantity: 3 }]);
      expect(total).toBe(totalOf(surface, 75));
    });

    it('one the server works out itself follows the line', async () => {
      const { footer, lines, total } = await threeOf(AMOUNT_REFUSED, SERVER_AMOUNT);
      expect(footer).toBe('100');
      expect(lines).toEqual([{ quantity: 3 }]);
      expect(total).toBe(totalOf(surface, 100));
    });

    it('CONTROL: a person with all rights stores the worked-out amount', async () => {
      const { footer, lines, total } = await threeOf(UNRESTRICTED, AMOUNT);
      expect(footer).toBe('100');
      expect(lines).toEqual([{ quantity: 3, amount: 75 }]);
      expect(total).toBe(totalOf(surface, 100));
    });
  });

  it('a new line of the create form has no amount where the person may not write it', async () => {
    const lines = await mountLines('create', { perms: permissions({ 'order_line.amount': READ_ONLY }), amount: AMOUNT });
    fireEvent.click(screen.getByTestId('line-items-add'));
    await lines.type('0-1', '2');
    await lines.type('0-2', '25');
    expect(lines.footer()).toBe('0');
    expect(await lines.save()).toEqual({ lines: [{ product: null, quantity: 2, unit_price: 25, order: { $ref: 0 } }], total: 0 });
  });

  describe.each(OVER_STORED_LINES)('Duplicate for a person who may add lines and not edit them: %s', (surface) => {
    const grant = (bits: Record<string, boolean>) => {
      const perms = permissions({});
      return { ...perms, objects: { ...perms.objects, order_line: { ...GRANT, ...bits } } };
    };
    const COPY = { product: 'p1', quantity: 2, unit_price: 25, amount: 50, order: 'o1' };

    it('the copy holds the whole line, takes values, and is saved as shown', async () => {
      const lines = await mountLines(surface, { perms: grant({ allowEdit: false }), rows: [STORED] });
      fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
      expect(['0-1', '1-1', '1-2'].map((at) => [lines.cell(at).value, lines.cell(at).disabled])).toEqual([['2', true], ['2', false], ['25', false]]);
      expect(lines.footer()).toBe('100');
      await lines.type('1-1', '3');
      expect(lines.footer()).toBe('125');
      expect(await lines.save()).toEqual({ lines: [{ ...COPY, quantity: 3, amount: 75 }], total: totalOf(surface, 125) });
    });

    it('CONTROL: a person with all rights gets the same copy, over an open line', async () => {
      const lines = await mountLines(surface, { perms: UNRESTRICTED, rows: [STORED] });
      fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
      expect([lines.cell('0-1').disabled, lines.cell('1-1').disabled]).toEqual([false, false]);
      expect(await lines.save()).toEqual({ lines: [COPY], total: totalOf(surface, 100) });
    });
  });
});
