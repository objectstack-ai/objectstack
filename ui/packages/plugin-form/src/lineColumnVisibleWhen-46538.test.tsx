/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The header a line grid column's `visibleWhen` reads (objectstack#46538), in
 * each place that edits a document's lines: the create and edit form, the
 * record page's edit state and its `record:line_items` panel. Each reads the
 * header as the person has it now, unsaved changes included. The child field's
 * own `visibleWhen` never decides about the column.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAllFields } from '@object-ui/fields';
import { InlineEditProvider, RecordContextProvider, SchemaRendererProvider, useInlineEdit } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();
afterEach(cleanup);

type Row = Record<string, any>;

const HEADER = {
  name: 'receipt',
  fields: { title: { type: 'text', label: 'Title' }, has_shelves: { type: 'boolean', label: 'Has shelves' } },
};
const LINE = {
  name: 'receipt_line',
  fields: {
    receipt: { type: 'master_detail', label: 'Receipt', reference: 'receipt' },
    item: { type: 'lookup', label: 'Item', reference: 'item' },
    qty: { type: 'number', label: 'Qty' },
    // In the line's full form only.
    memo: { type: 'text', label: 'Memo' },
    // The rule of the field is about its own form, not about the grid.
    shelf: { type: 'text', label: 'Shelf', required: true, visibleWhen: { dialect: 'cel', source: 'false' } },
  },
};
const ITEM = { name: 'item', nameField: 'name', fields: { name: { type: 'text', label: 'Name' }, shelf: { type: 'text', label: 'Shelf' } } };
const ITEMS: Row[] = [{ id: 'i1', name: 'Bolt M8', shelf: 'A-01' }];
const SCHEMAS: Record<string, unknown> = { receipt: HEADER, receipt_line: LINE, item: ITEM };
const COLUMNS = [
  { name: 'item' },
  { name: 'qty', readonlyWhen: { dialect: 'cel', source: 'parent.has_shelves == true' } },
  { name: 'shelf', visibleWhen: { dialect: 'cel', source: 'parent.has_shelves == true' } },
];

function source(header: Row, lines: Row[]) {
  return {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name] ?? null),
    find: vi.fn(async (name: string) => {
      const data = (name === 'item' ? ITEMS : lines).map((r) => ({ ...r }));
      return { data, total: data.length };
    }),
    findOne: vi.fn(async (name: string) => (name === 'item' ? { ...ITEMS[0] } : { ...header })),
    batchTransaction: vi.fn(async (ops: Row[]) => ({ results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })) })),
    onMutation: () => () => {},
  } as any;
}
const headers = () => [...document.querySelectorAll('thead th')].map((th) => th.textContent?.replace('*', '').trim());
const stored = (over: Row = {}): Row => ({ id: 'l1', receipt: 'r1', item: 'i1', qty: 3, shelf: null, ...over });

function mountForm(header: Row | undefined, lines: Row[] = []) {
  const ds = source(header ?? {}, lines);
  const view = render(
    <SchemaRendererProvider dataSource={ds}>
      <MasterDetailForm
        dataSource={ds}
        schema={{
          type: 'object-master-detail-form', objectName: 'receipt', fields: ['title', 'has_shelves'],
          ...(header ? { mode: 'edit', recordId: 'r1' } : { mode: 'create' }),
          details: [{ childObject: 'receipt_line', relationshipField: 'receipt', columns: COLUMNS, formFields: ['item', 'qty', 'memo'] }],
        } as any}
      />
    </SchemaRendererProvider>,
  );
  return { ds, view };
}
const toggle = async () => { await act(async () => { fireEvent.click(screen.getByLabelText(/Has shelves/)); }); };

describe('the create and edit form', () => {
  it('follows the header field as the person changes it', async () => {
    mountForm(undefined);
    await waitFor(() => expect(headers()).toContain('Item'));
    await waitFor(() => expect(headers()).not.toContain('Shelf'));
    await toggle();
    await waitFor(() => expect(headers()).toContain('Shelf'));
    await toggle();
    await waitFor(() => expect(headers()).not.toContain('Shelf'));
  });

  it('keeps the column of a stored line that holds a value', async () => {
    mountForm({ id: 'r1', title: 'R-1', has_shelves: false }, [stored({ shelf: 'B-02' })]);
    expect(await screen.findByDisplayValue('B-02')).toBeTruthy();
    expect(headers()).toContain('Shelf');
  });

  it.each([
    ['grid', false, null, []],
    ['full form', false, null, []],
    ['grid', false, 'B-02', ['A-01', 'B-02']],
    ['full form', false, 'B-02', ['A-01', 'B-02']],
    ['grid', true, null, ['A-01', '']],
    ['full form', true, null, ['A-01', '']],
  ] as const)('a pick in the %s of a line, the header at %s, the next line on shelf %j, leaves the shelves %j', async (place, hasShelves, next, filled) => {
    const { ds, view } = mountForm(
      { id: 'r1', title: 'R-1', has_shelves: hasShelves },
      [stored({ item: null }), stored({ id: 'l2', item: null, qty: 4, shelf: next })],
    );
    await screen.findByDisplayValue('3');
    await waitFor(() => expect(headers().includes('Shelf')).toBe(hasShelves || next != null));
    if (place === 'full form') await act(async () => { fireEvent.click(screen.getByTestId('line-items-expand-0')); });
    const trigger = () => within(screen.queryByTestId('md-row-form') ?? view.container).getAllByTestId(/^lookup-trigger/)[0]!;
    await waitFor(() => expect(trigger()).toBeTruthy());
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('item'));
    await act(async () => {});
    await act(async () => { fireEvent.click(trigger()); });
    const option = await waitFor(() => {
      const found = screen.getAllByRole('option', { hidden: true }).find((o) => o.textContent?.includes('Bolt M8'));
      if (!found) throw new Error('Bolt M8 not offered');
      return found;
    });
    await act(async () => { fireEvent.click(option); });
    await waitFor(() => expect(trigger().textContent).toContain('Bolt M8'));
    if (place === 'full form') {
      await act(async () => { fireEvent.click(within(screen.getByTestId('md-row-form')).getByTestId('md-row-apply')); });
      await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    }
    await waitFor(() => expect(screen.queryAllByLabelText('Shelf').map((c) => (c as HTMLInputElement).value)).toEqual(filled));
  });
});

/** Stages one header field in the record page's inline draft, as its edit does. */
function Stage({ value }: { value: boolean }) {
  const setField = useInlineEdit()?.setField;
  React.useEffect(() => { setField?.('has_shelves', value); }, [setField, value]);
  return null;
}
function onRecordPage(header: Row, lines: Row[], staged: boolean | undefined, body: React.ReactNode) {
  const ds = source(header, lines);
  render(
    <SchemaRendererProvider dataSource={ds}>
      <RecordContextProvider
        objectName="receipt"
        recordId="r1"
        data={header}
        objectSchema={{ ...HEADER, fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'receipt_line', formColumns: COLUMNS }] }}
        dataSource={ds}
      >
        <InlineEditProvider>
          {staged === undefined ? null : <Stage value={staged} />}
          {body}
        </InlineEditProvider>
      </RecordContextProvider>
    </SchemaRendererProvider>,
  );
}
const SESSION: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };
const BODIES: [string, React.ReactNode][] = [
  ['the record page\'s edit state', (
    <RecordEditSessionContext.Provider value={SESSION}>
      <RecordBodyTableEditor objectName="receipt_line" relationshipField="receipt" />
    </RecordEditSessionContext.Provider>
  )],
  ['the line items panel', <LineItemsPanel schema={{ childObject: 'receipt_line', relationshipField: 'receipt', columns: COLUMNS } as any} />],
];

describe.each(BODIES)('%s', (_name, body) => {
  it.each([
    ['stored FALSE', false, undefined, false],
    ['stored TRUE', true, undefined, true],
    ['stored FALSE, changed to TRUE and not saved', false, true, true],
    ['stored TRUE, changed to FALSE and not saved', true, false, false],
  ])('reads the header: %s', async (_case, held, staged, shown) => {
    onRecordPage({ id: 'r1', title: 'R-1', has_shelves: held }, [stored()], staged, body);
    await screen.findByDisplayValue('3');
    await waitFor(() => expect(headers().includes('Shelf')).toBe(shown));
  });

  it.each([
    ['stored TRUE', true, undefined, true],
    ['stored FALSE, changed to TRUE and not saved', false, true, true],
    ['stored TRUE, changed to FALSE and not saved', true, false, false],
  ])('a cell\'s readonlyWhen reads the same header: %s', async (_case, held, staged, holds) => {
    onRecordPage({ id: 'r1', title: 'R-1', has_shelves: held }, [stored(), stored({ id: 'l2', qty: null })], staged, body);
    await waitFor(() => expect(headers()).toContain('Item'));
    // The rule holds: a stored line's quantity is text. It does not: both are inputs.
    await waitFor(() => expect(screen.queryAllByLabelText('Qty').filter((el) => el instanceof HTMLInputElement && !el.readOnly && !el.disabled)).toHaveLength(holds ? 0 : 2));
  });
});
