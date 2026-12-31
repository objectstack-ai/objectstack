/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35892 — the record page's related tab is the child object's
 * full list: the list page's condition row (the host's, through
 * `RelatedListConditionsSlotContext`), its grid with the column menu, cell editing, selection and the
 * footer row, rows that load as the page scrolls, and 「Discard」 while the
 * reader changed anything. What they change holds for this visit to the
 * record: across a remount (another tab and back), not on another record.
 * The tab title's count is every child; a filter never changes it.
 */

import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { FilterScopeProvider } from '@object-ui/react';
import { attachCascadeDeleteObjects, attachClearedReferences } from '@object-ui/core';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RelatedList } from '../RelatedList';
import {
  RelatedListConditionsSlotContext,
  RelatedListEnlargedContext,
  RelatedListTotalReportContext,
  type RelatedListConditionsProps,
} from '../relatedListCompact';
import { resetRelatedTabConditionsForTests } from '../relatedTabConditions';

/** What `RelatedList` hands each `SchemaRenderer` by node type, and the host's condition row its props. */
const h = vi.hoisted(() => ({ byType: {} as Record<string, { schema: any; props: any }> }));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  function CapturingRenderer({ schema, ...props }: any) {
    h.byType[schema?.type] = { schema, props };
    return null;
  }
  return { ...actual, SchemaRenderer: CapturingRenderer };
});

/** The host's condition row (the record page passes `plugin-list`'s block). */
function CapturingConditions(props: RelatedListConditionsProps) {
  h.byType.conditions = { schema: undefined, props };
  return props.onDiscard
    ? <button type="button" data-testid="condition-discard" onClick={props.onDiscard}>Discard</button>
    : null;
}

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 });
});

afterEach(() => {
  cleanup();
  h.byType = {};
  resetRelatedTabConditionsForTests();
});

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  amount: { type: 'currency', label: 'Amount' },
  opportunity: { type: 'lookup', reference: 'opportunity', label: 'Opportunity' },
};
const ROWS = Array.from({ length: 12 }, (_, i) => ({ id: `q${i + 1}`, name: `Quote ${i + 1}`, amount: (i + 1) * 100, opportunity: 'O-1' }));

function dataSourceFor() {
  return {
    find: vi.fn(async (_object: string, params: any) => {
      const narrowed = JSON.stringify(params?.$filter ?? null).includes('amount');
      const rows = narrowed ? ROWS.filter((row) => row.amount > 600) : ROWS;
      return { data: rows.slice(params?.$skip ?? 0, (params?.$skip ?? 0) + (params?.$top ?? rows.length)), total: rows.length };
    }),
    getObjectSchema: vi.fn(async () => ({ name: 'quote', fields: FIELDS })),
  };
}

const renderCapturing = (props: RelatedListConditionsProps) => <CapturingConditions {...props} />;

function Tab({ parentId = 'O-1', object = 'quote', dataSource, onTotal, onRowDelete, slot = renderCapturing, reader = 'u-1' }: {
  parentId?: string;
  object?: string;
  reader?: string;
  dataSource: ReturnType<typeof dataSourceFor>;
  onTotal?: (n: number) => void;
  onRowDelete?: (row: any) => Promise<void> | void;
  slot?: ((props: RelatedListConditionsProps) => React.ReactNode) | null;
}) {
  return (
    <FilterScopeProvider currentUserId={reader}>
    <RelatedListConditionsSlotContext.Provider value={slot}>
    <RelatedListTotalReportContext.Provider value={onTotal}>
      <RelatedListEnlargedContext.Provider value>
        <RelatedList
          title="Quotes"
          type="table"
          api={object}
          objectName={object}
          referenceField="opportunity"
          parentId={parentId}
          pageSize={5}
          columns={[{ field: 'name', label: 'Name' }, { field: 'amount', label: 'Amount' }]}
          onRowDelete={onRowDelete}
          dataSource={dataSource as never}
        />
      </RelatedListEnlargedContext.Provider>
    </RelatedListTotalReportContext.Provider>
    </RelatedListConditionsSlotContext.Provider>
    </FilterScopeProvider>
  );
}

const lastFind = (find: ReturnType<typeof vi.fn>) => find.mock.calls[find.mock.calls.length - 1][1];
const conditions = () => h.byType.conditions;
const grid = () => h.byType['object-grid'];
const AMOUNT_OVER_600 = ['amount', '>', 600];
const AMOUNT_GROUP = { id: 'root', logic: 'and' as const, conditions: [{ id: 'r1', field: 'amount', operator: '>', value: 600 }] };

describe('the related tab is the child object\'s full list (objectstack#35892)', () => {
  it('draws the list page\'s condition row with the child object and the table\'s columns, and no Discard yet', async () => {
    render(<Tab dataSource={dataSourceFor()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    expect(conditions().props).toMatchObject({ objectName: 'quote', shownFields: ['name', 'amount'], sort: [] });
    expect(conditions().props.objectDef?.fields).toEqual(FIELDS);
    expect(conditions().props).not.toHaveProperty('onDiscard');
    expect(h.byType['list-conditions'], 'a host element, never a node').toBeUndefined();
  });

  it('a host that supplies no condition row gets the table without one', async () => {
    render(<Tab dataSource={dataSourceFor()} slot={null} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    expect(conditions()).toBeUndefined();
    expect(document.querySelector('[data-related-enlarged-conditions]')).toBeNull();
  });

  it('hands the grid the list page\'s host keys: column menu, select-first cells, footer row, its query, selection', async () => {
    const onRowDelete = vi.fn();
    render(<Tab dataSource={dataSourceFor()} onRowDelete={onRowDelete} />);
    await waitFor(() => expect(grid()?.props.findParams).toBeDefined());
    expect(grid().props).toMatchObject({ headerMenu: true, cellSelection: true, residentSummaryRow: true, rowCount: 12 });
    expect(grid().props.findParams.$filter).toBeDefined();
    expect(typeof grid().props.onBulkDelete).toBe('function');
    expect(typeof grid().props.onColumnSummaryPick).toBe('function');
    expect(grid().schema).toHaveProperty('editable');
  });

  it('a filter reaches the query beside the parent scope; the tab title keeps every child, the footer the matches', async () => {
    const ds = dataSourceFor();
    const onTotal = vi.fn();
    render(<Tab dataSource={ds} onTotal={onTotal} />);
    await waitFor(() => expect(onTotal).toHaveBeenLastCalledWith(12));
    act(() => conditions().props.onFiltersChange(AMOUNT_GROUP, AMOUNT_OVER_600));
    await waitFor(() => expect(grid().schema.data.items).toHaveLength(6));
    const sent = JSON.stringify(lastFind(ds.find).$filter);
    expect(sent).toContain('opportunity');
    expect(sent).toContain('amount');
    expect(grid().props.rowCount).toBe(6);
    expect(onTotal).not.toHaveBeenCalledWith(6);
    expect(onTotal).toHaveBeenLastCalledWith(12);
  });

  it('a sort of several levels is one $orderby from the first row; a header pick leads it', async () => {
    const ds = dataSourceFor();
    render(<Tab dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => conditions().props.onSortChange([
      { id: 'a', field: 'amount', order: 'desc' },
      { id: 'b', field: 'name', order: 'asc' },
    ]));
    await waitFor(() => expect(lastFind(ds.find).$orderby).toEqual([
      { field: 'amount', order: 'desc' },
      { field: 'name', order: 'asc' },
    ]));
    expect(lastFind(ds.find).$skip).toBe(0);
    act(() => grid().props.onSortChange([{ field: 'name', order: 'desc' }]));
    await waitFor(() => expect(lastFind(ds.find).$orderby).toEqual([
      { field: 'name', order: 'desc' },
      { field: 'amount', order: 'desc' },
    ]));
  });

  it('「Discard」 appears once something changed and puts the tab back', async () => {
    const ds = dataSourceFor();
    render(<Tab dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => conditions().props.onFiltersChange(AMOUNT_GROUP, AMOUNT_OVER_600));
    fireEvent.click(await screen.findByTestId('condition-discard'));
    await waitFor(() => expect(grid().schema.data.items).toHaveLength(12));
    expect(screen.queryByTestId('condition-discard')).toBeNull();
    expect(JSON.stringify(lastFind(ds.find).$filter)).not.toContain('amount');
  });

  it('a footer calculation the reader picks rides back on its column, and counts as a change', async () => {
    render(<Tab dataSource={dataSourceFor()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onColumnSummaryPick('amount', 'sum'));
    await waitFor(() => expect(grid().schema.columns).toEqual([{ field: 'name' }, { field: 'amount', summary: 'sum' }]));
    expect(conditions().props.onDiscard).toBeDefined();
  });

  it('holds across a remount on the same record (another tab and back), and is gone on another record', async () => {
    const ds = dataSourceFor();
    const first = render(<Tab dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => conditions().props.onFiltersChange(AMOUNT_GROUP, AMOUNT_OVER_600));
    await waitFor(() => expect(grid().schema.data.items).toHaveLength(6));
    first.unmount();
    h.byType = {};
    const again = render(<Tab dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(6));
    expect(conditions().props.filters).toEqual(AMOUNT_GROUP);
    again.unmount();
    h.byType = {};
    render(<Tab dataSource={ds} parentId="O-2" />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    expect(conditions().props.filters.conditions).toEqual([]);
  });

  it('a filter that matches nothing says so, and the condition row stays to change it', async () => {
    const ds = dataSourceFor();
    ds.find.mockImplementation(async (_o: string, params: any) => (
      JSON.stringify(params?.$filter ?? null).includes('amount') ? { data: [], total: 0 } : { data: ROWS, total: ROWS.length }
    ));
    render(<Tab dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => conditions().props.onFiltersChange(AMOUNT_GROUP, AMOUNT_OVER_600));
    await waitFor(() => expect(document.querySelector('[data-related-enlarged-empty]')?.textContent).toBe('No records match the filter'));
    expect(document.querySelector('[data-related-enlarged-conditions]')).not.toBeNull();
  });

  it('the bulk bar\'s delete asks once, counting the rows; without a batch delete it deletes each row, then reads again', async () => {
    const ds = dataSourceFor();
    const onRowDelete = vi.fn(async () => undefined);
    render(<Tab dataSource={ds} onRowDelete={onRowDelete} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    const reads = ds.find.mock.calls.length;
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 3)));
    expect(await screen.findByText('Delete 3 selected records?')).toBeInTheDocument();
    expect(onRowDelete).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-related-bulk-delete-confirm]')!);
    await waitFor(() => expect(onRowDelete).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(ds.find.mock.calls.length).toBeGreaterThan(reads));
    expect((await screen.findByRole('status')).textContent).toBe('Deleted 3 quote records');
  });

  it('the bulk question says a delete is permanent only for a child that never enters the recycle bin (objectstack#42846)', async () => {
    const view = render(<Tab dataSource={dataSourceFor()} onRowDelete={vi.fn()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 2)));
    expect(await screen.findByText('Delete 2 selected records?')).toBeInTheDocument();
    expect(screen.queryByText(/cannot be undone/)).toBeNull();
    view.unmount();
    h.byType = {};
    // A platform object (`recordDelete.entersRecycleBin`) keeps the sentence.
    render(<Tab dataSource={dataSourceFor()} onRowDelete={vi.fn()} object="sys_quote" />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 2)));
    expect(await screen.findByText('Delete 2 selected records? This cannot be undone.')).toBeInTheDocument();
  });

  /**
   * objectstack#42846 — two projects deleted from an account took their five
   * tasks with them, and the question named none. The served list is what the
   * object list's question reads (objectstack#28472).
   */
  describe('the delete question names the objects whose records go too (objectstack#42846)', () => {
    const CHILD_LABELS: Record<string, string> = { quote_line: 'Quote Line', quote_note: 'Quote Note' };
    const servedDataSource = (served: unknown, labelReads?: Promise<void>) => ({
      ...dataSourceFor(),
      getObjectSchema: vi.fn(async (name: string) => {
        if (name === 'quote') return attachCascadeDeleteObjects({ name, label: 'Quote', fields: FIELDS }, served);
        await labelReads;
        if (!(name in CHILD_LABELS)) throw new Error('403');
        return { name, label: CHILD_LABELS[name], fields: {} };
      }),
    });
    const ask = {
      'the selected rows': { run: () => grid().props.onBulkDelete(ROWS.slice(0, 2)), title: 'Delete 2 Quote records?', body: 'Delete 2 selected records?' },
      'one row': { run: () => grid().props.onDelete(ROWS[0]), title: 'Delete Quote "Quote 1"?', body: 'Are you sure you want to delete this record?' },
    };
    const question = async () => {
      const dialog = await screen.findByRole('alertdialog');
      return { title: within(dialog).getByRole('heading').textContent, body: dialog.querySelector('p')?.textContent };
    };
    async function mount(ds: ReturnType<typeof servedDataSource>, onRowDelete: (row: any) => Promise<void> | void = vi.fn()) {
      const view = render(<Tab dataSource={ds as never} onRowDelete={onRowDelete} />);
      await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
      return view;
    }

    it.each(Object.entries(ask))('%s: by their labels, a name where no label can be read', async (_what, { run, title, body }) => {
      await mount(servedDataSource(['quote_line', 'quote_note', 'quote_secret']));
      act(run);
      expect(await question()).toEqual({
        title,
        body: `${body} This also deletes their related records in: Quote Line, Quote Note, quote_secret.`,
      });
    });

    it.each(Object.entries(ask))('%s: with none, or none served, the question alone', async (_what, { run, title, body }) => {
      for (const served of [[], undefined]) {
        const view = await mount(servedDataSource(served));
        act(run);
        expect(await question()).toEqual({ title, body });
        view.unmount();
        h.byType = {};
      }
    });

    it.each([
      ['one row', 'This also clears the link to it in: Quote Note (Quote): 5. Counts include only the records you can see.'],
      ['the selected rows', 'This also clears the links to them in: Quote Note.'],
    ] as const)('%s: and the references the delete clears (objectstack#47369)', async (what, sentence) => {
      const base = servedDataSource([]);
      const find = base.find as unknown as (name: string, ...rest: unknown[]) => Promise<unknown>;
      const ds = {
        ...base,
        find: vi.fn(async (name: string, ...rest: unknown[]) =>
          name === 'quote_note' ? { data: [{ id: 'n1' }], total: 5, hasMore: true } : find(name, ...rest)),
        getObjectSchema: vi.fn(async (name: string) =>
          name === 'quote_note'
            ? { name, label: 'Quote Note', fields: { quote: { type: 'lookup', label: 'Quote' } } }
            : attachClearedReferences(await base.getObjectSchema(name), [{ object: 'quote_note', field: 'quote' }])),
      };
      await mount(ds as never);
      act(ask[what].run);
      expect(await question()).toEqual({ title: ask[what].title, body: `${ask[what].body} ${sentence}` });
    });

    it('is not asked on another record when the reader moved on while the labels were read', async () => {
      let answer!: () => void;
      const ds = servedDataSource(['quote_line'], new Promise<void>((resolve) => { answer = resolve; }));
      const view = await mount(ds);
      act(ask['the selected rows'].run);
      await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('quote_line'));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      view.rerender(<Tab dataSource={ds as never} parentId="O-2" onRowDelete={vi.fn()} />);
      await act(async () => { answer(); });
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    /** Every open dialog, the ones a later one hides from assistive technology included. */
    const openDialogs = () => document.querySelectorAll('[role="alertdialog"]');

    it('only the last question opens when a second one is asked while the labels are read, and it deletes its own rows alone', async () => {
      let answer!: () => void;
      const ds = servedDataSource(['quote_line'], new Promise<void>((resolve) => { answer = resolve; }));
      const onRowDelete = vi.fn(async (_row: any) => undefined);
      await mount(ds, onRowDelete);
      act(() => grid().props.onDelete(ROWS[4]));
      act(ask['the selected rows'].run);
      await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('quote_line'));
      expect(openDialogs()).toHaveLength(0);
      await act(async () => { answer(); });
      expect(openDialogs()).toHaveLength(1);
      expect((await question()).title).toBe(ask['the selected rows'].title);
      await act(async () => { fireEvent.click(document.querySelector('[data-related-bulk-delete-confirm]')!); });
      await waitFor(() => expect(onRowDelete).toHaveBeenCalledTimes(2));
      expect(onRowDelete.mock.calls.map(([row]) => row.id)).toEqual(['q1', 'q2']);
      expect(openDialogs()).toHaveLength(0);
    });

    it('a question that opens at once, having no names to read, drops the one still waiting', async () => {
      let answer!: () => void;
      const waiting = servedDataSource(['quote_line'], new Promise<void>((resolve) => { answer = resolve; }));
      const onRowDelete = vi.fn();
      const view = await mount(waiting, onRowDelete);
      act(() => grid().props.onDelete(ROWS[4]));
      await waitFor(() => expect(waiting.getObjectSchema).toHaveBeenCalledWith('quote_line'));
      // The same list, its definition read again: no child object goes with a row any more.
      const none = {
        ...dataSourceFor(),
        getObjectSchema: vi.fn(async (name: string) => attachCascadeDeleteObjects({ name, label: 'Offer', fields: FIELDS }, [])),
      };
      view.rerender(<Tab dataSource={none as never} onRowDelete={onRowDelete} />);
      await waitFor(() => expect(none.getObjectSchema).toHaveBeenCalledWith('quote'));
      await act(async () => {});
      act(ask['the selected rows'].run);
      expect(openDialogs()).toHaveLength(1);
      await act(async () => { answer(); });
      expect(openDialogs()).toHaveLength(1);
      expect(await question()).toEqual({ title: 'Delete 2 Offer records?', body: 'Delete 2 selected records?' });
    });
  });

  it('with the data source\'s batch delete, the selection goes in ONE call, not row by row', async () => {
    const ds = Object.assign(dataSourceFor(), { bulkDelete: vi.fn(async () => 3) });
    const onRowDelete = vi.fn(async () => undefined);
    render(<Tab dataSource={ds} onRowDelete={onRowDelete} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 3)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    await waitFor(() => expect(ds.bulkDelete).toHaveBeenCalledTimes(1));
    expect(ds.bulkDelete).toHaveBeenCalledWith('quote', ['q1', 'q2', 'q3']);
    expect(onRowDelete).not.toHaveBeenCalled();
    expect((await screen.findByRole('status')).textContent).toBe('Deleted 3 quote records');
  });

  it('a partial failure says how many went and how many did not, on the batch path and row by row', async () => {
    const batch = Object.assign(dataSourceFor(), {
      bulkDelete: vi.fn(async () => ({ succeeded: 2, errors: [{ id: 'q3', error: 'refused' }] })),
    });
    const first = render(<Tab dataSource={batch} onRowDelete={vi.fn()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 3)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    expect((await screen.findByRole('status')).querySelector('p')?.textContent).toBe('2 deleted, 1 failed');
    first.unmount();
    h.byType = {};

    const rowByRow = dataSourceFor();
    const onRowDelete = vi.fn(async (row: any) => { if (row.id === 'q2') throw new Error('refused'); });
    render(<Tab dataSource={rowByRow} onRowDelete={onRowDelete} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 3)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    await waitFor(() => expect(onRowDelete).toHaveBeenCalledTimes(3));
    expect((await screen.findByRole('status')).querySelector('p')?.textContent).toBe('2 deleted, 1 failed');
  });

  // objectstack#37816 — the outcome says why, by the list page's rule (#37758):
  // one line per distinct reason, led by the names of the rows it refused.
  const reasonLines = async () =>
    Array.from((await screen.findByRole('status')).querySelectorAll('[data-related-bulk-delete-reasons] li')).map((li) => li.textContent);
  const RESTRICT = 'Cannot delete: referenced by 2 line items';

  it('a refused batch lists each reason under the names of the rows it refused', async () => {
    const ds = Object.assign(dataSourceFor(), {
      bulkDelete: vi.fn(async () => ({
        succeeded: 1,
        errors: [
          { id: 'q2', error: RESTRICT },
          { id: 'q3', error: 'Record is locked' },
          { id: 'q4', error: RESTRICT },
        ],
      })),
    });
    render(<Tab dataSource={ds} onRowDelete={vi.fn()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 4)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    expect((await screen.findByRole('status')).querySelector('p')?.textContent).toBe('1 deleted, 3 failed');
    expect(await reasonLines()).toEqual([`Quote 2, Quote 4: ${RESTRICT}`, 'Quote 3: Record is locked']);
  });

  it('row by row, each rejection is a reason; a batch call that throws gives its error for every row', async () => {
    const onRowDelete = vi.fn(async (row: any) => { if (row.id !== 'q1') throw new Error(RESTRICT); });
    const first = render(<Tab dataSource={dataSourceFor()} onRowDelete={onRowDelete} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 3)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    await waitFor(() => expect(onRowDelete).toHaveBeenCalledTimes(3));
    expect(await reasonLines()).toEqual([`Quote 2, Quote 3: ${RESTRICT}`]);
    first.unmount();
    h.byType = {};

    const thrown = Object.assign(dataSourceFor(), { bulkDelete: vi.fn(async () => { throw new Error('Service unavailable'); }) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Tab dataSource={thrown} onRowDelete={vi.fn()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 2)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    expect((await screen.findByRole('status')).querySelector('p')?.textContent).toBe('0 deleted, 2 failed');
    expect(await reasonLines()).toEqual(['Quote 1, Quote 2: Service unavailable']);
    spy.mockRestore();
  });

  it('CONTROL: a batch that names no reason keeps the bare count, with no reason list', async () => {
    const ds = Object.assign(dataSourceFor(), { bulkDelete: vi.fn(async () => 2) });
    render(<Tab dataSource={ds} onRowDelete={vi.fn()} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 3)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('2 deleted, 1 failed');
    expect(status.querySelector('[data-related-bulk-delete-reasons]')).toBeNull();
  });

  it('is held per reader: another account signed in on the same record starts from the default', async () => {
    const ds = dataSourceFor();
    const first = render(<Tab dataSource={ds} reader="u-1" />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    act(() => conditions().props.onFiltersChange(AMOUNT_GROUP, AMOUNT_OVER_600));
    await waitFor(() => expect(grid().schema.data.items).toHaveLength(6));
    first.unmount();
    h.byType = {};
    render(<Tab dataSource={ds} reader="u-2" />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
    expect(conditions().props.filters.conditions).toEqual([]);
  });
});

/**
 * objectstack#40447 — the bulk bar's delete is one batch call, which the server
 * serves only where the child's effective API operation set holds `bulk`. The
 * bar asks that set the way Add's `addBatchServed` does (`/me/permissions`
 * `apiOperations`): without `bulk` it offers no bulk delete, so a reader is
 * never sent to a confirm that ends in a 405.
 */
describe("the related tab's bulk delete asks the child's bulk operation (objectstack#40447)", () => {
  const WITHOUT_BULK = ['get', 'list', 'create', 'update', 'delete'];
  const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
  const answer = (apiOperations?: string[], bits: Record<string, boolean> = FULL) => ({
    authenticated: true,
    userId: 'u-1',
    tenantId: null,
    positions: ['member'],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: ['member'],
    objects: { quote: apiOperations ? { ...bits, apiOperations } : bits },
    fields: {},
  }) as MePermissionsAuthenticatedResponse;

  async function mountTab(apiOperations?: string[], bits?: Record<string, boolean>, ownerFields: Record<string, unknown> = {}) {
    const ds = Object.assign(dataSourceFor(), { bulkDelete: vi.fn(async () => 1) });
    ds.getObjectSchema = vi.fn(async () => ({ name: 'quote', fields: { ...FIELDS, ...ownerFields } }));
    render(
      <MePermissionsProvider initialPermissions={answer(apiOperations, bits)}>
        <Tab dataSource={ds} onRowDelete={vi.fn()} />
      </MePermissionsProvider>,
    );
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(12));
  }

  it('an operation set serving delete but not bulk on the child offers no bulk delete', async () => {
    await mountTab(WITHOUT_BULK);
    expect(grid().props.onBulkDelete).toBeUndefined();
  });

  it('CONTROL: an operation set that serves bulk keeps the bulk delete offered', async () => {
    await mountTab([...WITHOUT_BULK, 'bulk']);
    expect(typeof grid().props.onBulkDelete).toBe('function');
  });

  it('CONTROL: no operation set handed down (unrestricted object) keeps the bulk delete offered', async () => {
    await mountTab();
    expect(typeof grid().props.onBulkDelete).toBe('function');
  });

  // ADR-0148 D2: the grid that draws this tab leaves the rows of others out.
  it('a reader who may delete only the records they own is offered it on a child whose records have an owner', async () => {
    const own = { ...FULL, allowDelete: false, allowDeleteOwn: true };
    await mountTab(undefined, own);
    expect(grid().props.onBulkDelete).toBeUndefined();
    cleanup();
    h.byType = {};
    await mountTab(undefined, own, { owner_id: { type: 'lookup', reference: 'sys_user' } });
    await waitFor(() => expect(typeof grid().props.onBulkDelete).toBe('function'));
  });
});
