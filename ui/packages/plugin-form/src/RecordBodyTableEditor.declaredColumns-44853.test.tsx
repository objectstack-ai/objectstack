/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The record page's body-table editor draws the columns the placing field
 * group declares (`fieldGroups[].formColumns`), with everything an entry says,
 * as the entry form does (objectstack#44853, ADR-0035 Derivation rules): their
 * order, their choice, a label, a width and `autofill: false`. A declared
 * formula column is drawn, so the total stands under it and follows the edits.
 *
 * Measured through the real `RecordBodyTableEditor` and line grid.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecordContextProvider, SchemaRendererContext } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { deriveDetail } from './deriveMasterDetail';
import {
  RecordBodyTableEditor,
  RecordEditSessionContext,
  type BodyTableEditHandle,
  type RecordEditSession,
} from './RecordBodyTableEditor';

registerAllFields();
afterEach(() => cleanup());

const PARENT = 'sales_order';
const CHILD = 'sales_order_line';

const LINE_SCHEMA = {
  name: CHILD,
  fields: {
    order: { type: 'master_detail', reference: PARENT, label: 'Order' },
    part: { type: 'lookup', reference: 'part', label: 'Part' },
    code: { type: 'text', label: 'Code' },
    note: { type: 'text', label: 'Note' },
    quantity: { type: 'number', label: 'Quantity' },
    unit_price: { type: 'currency', label: 'Unit Price' },
    total_price: {
      type: 'formula',
      returnType: 'currency',
      label: 'Total',
      expression: { dialect: 'cel', source: 'record.quantity * record.unit_price' },
    },
  },
};
const PART_SCHEMA = {
  name: 'part',
  fields: { name: { type: 'text', label: 'Name' }, code: { type: 'text', label: 'Code' } },
};
const PARTS = [{ id: 'p1', name: 'Bolt', code: 'PART-CODE' }];
const LINES = [
  { id: 'L1', order: 'SO1', part: null, code: null, quantity: 100, unit_price: 5, total_price: 500 },
  { id: 'L2', order: 'SO1', part: null, code: null, quantity: 2, unit_price: 10, total_price: 20 },
];
const DECLARED = [
  { name: 'quantity', width: 90 },
  { name: 'part', label: 'Article', autofill: false },
  { name: 'code' },
  { name: 'unit_price' },
  { name: 'total_price' },
];
const placing = (keys: Record<string, unknown>) => [{ key: 'lines', label: 'Lines', relatedList: CHILD, ...keys }];

async function mount(keys: Record<string, unknown>) {
  const ds = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'part' ? PART_SCHEMA : LINE_SCHEMA)),
    find: vi.fn(async (name: string) => ({ data: (name === 'part' ? PARTS : LINES).map((r) => ({ ...r })), total: 2 })),
    findOne: vi.fn(async (_o: string, id: string) => PARTS.find((r) => r.id === id) ?? null),
    onMutation: () => () => {},
  };
  let handle: BodyTableEditHandle | null = null;
  const session: RecordEditSession = {
    register: (h) => {
      handle = h;
      return () => { handle = null; };
    },
    reportDirty: () => {},
    saving: false,
  };
  const view = render(
    <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
      <RecordContextProvider
        objectName={PARENT}
        recordId="SO1"
        data={{ id: 'SO1' }}
        objectSchema={{ name: PARENT, fields: {}, fieldGroups: placing(keys) }}
        dataSource={ds as never}
      >
        <RecordEditSessionContext.Provider value={session}>
          <RecordBodyTableEditor objectName={CHILD} relationshipField="order" />
        </RecordEditSessionContext.Provider>
      </RecordContextProvider>
    </SchemaRendererContext.Provider>,
  );
  await waitFor(() => expect(screen.getAllByLabelText('Quantity')).toHaveLength(2));
  return { ds, view, rows: () => (handle as BodyTableEditHandle | null)?.snapshot()?.rows ?? [] };
}

/** The data columns' headers: between the line number and the row actions. */
const headers = (view: { container: HTMLElement }) =>
  [...view.container.querySelectorAll('thead th')].slice(1).filter((th) => th.textContent) as HTMLElement[];
const headerNames = (view: { container: HTMLElement }) => headers(view).map((th) => th.textContent);

async function pickBolt(ds: { getObjectSchema: ReturnType<typeof vi.fn> }): Promise<void> {
  const trigger = screen.getAllByTestId('lookup-trigger')[0];
  await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('part'));
  await act(async () => { fireEvent.click(trigger); });
  const option = await waitFor(() => {
    const el = screen.getAllByRole('option').find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes('Bolt'));
    if (!el) throw new Error('Bolt not offered');
    return el;
  }, { timeout: 3000 });
  await act(async () => { fireEvent.click(option); });
}

describe("RecordBodyTableEditor — the placing group's formColumns are the grid (objectstack#44853)", () => {
  it('draws the declared columns, in the declared order, with their label and width', async () => {
    const { view } = await mount({ formColumns: DECLARED });
    expect(headerNames(view)).toEqual(['Quantity', 'Article', 'Code', 'Unit Price', 'Total']);
    expect(headers(view)[0].style.width).toBe('90px');
  });

  it('a pick on a column declaring autofill: false copies nothing into the line', async () => {
    const { ds, rows } = await mount({ formColumns: DECLARED });
    await pickBolt(ds);
    await waitFor(() => expect(rows()[0]?.part).toBe('p1'));
    expect(rows()[0].code ?? null).toBeNull();
  });

  it('CONTROL: the same pick on a column that leaves autofill out copies the code', async () => {
    const { ds, rows } = await mount({ formColumns: [{ name: 'quantity' }, { name: 'part' }, { name: 'code' }] });
    await pickBolt(ds);
    await waitFor(() => expect(rows()[0]).toMatchObject({ part: 'p1', code: 'PART-CODE' }));
  });

  it('the total stands under a declared formula column, follows an edit and counts a new line', async () => {
    const { view, rows } = await mount({ formColumns: DECLARED, amountField: 'total_price' });
    const total = await screen.findByTestId('line-items-total');
    // Its label spans the line number and the columns before it.
    const columnBefore = (total.previousElementSibling as HTMLTableCellElement).colSpan - 1;
    expect(headerNames(view)[columnBefore]).toBe('Total');
    expect(total.textContent).toBe('520');

    fireEvent.change(screen.getAllByLabelText('Quantity')[0], { target: { value: '10' } });
    await waitFor(() => expect(screen.getByTestId('line-items-total').textContent).toBe('70'));

    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(screen.getAllByLabelText('Quantity')).toHaveLength(3));
    fireEvent.change(screen.getAllByLabelText('Quantity')[2], { target: { value: '3' } });
    fireEvent.change(screen.getAllByLabelText('Unit Price')[2], { target: { value: '4' } });
    await waitFor(() => expect(screen.getByTestId('line-items-total').textContent).toBe('82'));
    expect(rows()[2]).toMatchObject({ quantity: 3, unit_price: 4, total_price: 12 });
  });

  it('a group that declares no formColumns keeps the columns derived from the child', async () => {
    const { view } = await mount({});
    expect(headerNames(view)).toEqual(['Part', 'Code', 'Note', 'Quantity', 'Unit Price']);
    expect(within(view.container).queryByTestId('line-items-total')).toBeNull();
  });
});

describe("deriveDetail — whose columns win (objectstack#44853)", () => {
  const booleanLabel = (v: boolean) => (v ? 'Yes' : 'No');
  const namesOf = (columns: ReadonlyArray<{ name: string }>) => columns.map((c) => c.name);

  it("the caller's explicit columns, over the group's formColumns", () => {
    const d = deriveDetail(CHILD, LINE_SCHEMA, PARENT, {
      booleanLabel,
      columns: [{ name: 'note' }, { name: 'part' }],
      parentFieldGroups: placing({ formColumns: DECLARED }),
    });
    expect(namesOf(d.columns)).toEqual(['note', 'part']);
    expect(d.columns[1].autofill).toBeUndefined();
  });

  it("the group's formColumns equal the same columns handed in by the entry form", () => {
    const placed = deriveDetail(CHILD, LINE_SCHEMA, PARENT, { booleanLabel, parentFieldGroups: placing({ formColumns: DECLARED }) });
    const handed = deriveDetail(CHILD, LINE_SCHEMA, PARENT, { booleanLabel, columns: DECLARED });
    expect(placed).toEqual(handed);
  });

  it("another group's formColumns do not reach this child", () => {
    const d = deriveDetail(CHILD, LINE_SCHEMA, PARENT, {
      booleanLabel,
      parentFieldGroups: [{ key: 'other', relatedList: 'other_child', formColumns: [{ name: 'note' }] }],
    });
    expect(namesOf(d.columns)).toEqual(['part', 'code', 'note', 'quantity', 'unit_price']);
  });
});

/** objectstack#45096: the group's `amountField` is a formula its `formColumns` leave out. */
describe('RecordBodyTableEditor totals an amount its declared columns leave out (objectstack#45096)', () => {
  const amountNotDeclared = { amountField: 'total_price', formColumns: [{ name: 'code' }, { name: 'quantity' }, { name: 'unit_price' }] };
  const total = () => screen.getByTestId('line-items-total').textContent;

  it('follows an edit and a new line, and names the amount it adds', async () => {
    const { view, rows } = await mount(amountNotDeclared);
    expect(headerNames(view)).toEqual(['Code', 'Quantity', 'Unit Price']);
    expect(total()).toBe('520');
    fireEvent.change(screen.getAllByLabelText('Quantity')[0], { target: { value: '10' } });
    expect(total()).toBe('70');
    fireEvent.click(screen.getByTestId('line-items-add'));
    fireEvent.change(screen.getAllByLabelText('Quantity')[2], { target: { value: '6' } });
    fireEvent.change(screen.getAllByLabelText('Unit Price')[2], { target: { value: '10' } });
    expect(total()).toBe('130');
    expect(rows().map((r) => r.total_price)).toEqual([50, 20, 60]);
    expect(view.container.querySelectorAll('tfoot td')).toHaveLength(1);
  });
});
