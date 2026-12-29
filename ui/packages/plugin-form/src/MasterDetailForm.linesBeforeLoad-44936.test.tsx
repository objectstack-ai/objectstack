/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44936 — an edit form's lines take no input until the stored ones
 * have been read. Before, the grid was drawn empty with "Add line" active, the
 * first read replaced whatever had been typed in it, and a save made meanwhile
 * (or after a failed read) wrote 0 over the stored total.
 *
 * Every read of the lines is held by the case; the real line grid is drawn.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, waitFor, fireEvent, screen } from '@testing-library/react';
import { notifyDataChanged, SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import './index';

registerAllFields();

type Row = Record<string, any>;

const SCHEMAS: Record<string, unknown> = {
  move: { name: 'move', fields: { ref: { type: 'text', label: 'Ref' }, total: { type: 'number', label: 'Total', readonly: true } } },
  move_line: {
    name: 'move_line',
    fields: {
      qty: { type: 'number', label: 'Quantity' },
      memo: { type: 'text', label: 'Memo' },
      move: { type: 'master_detail', label: 'Move', reference: 'move' },
    },
  },
};

interface HeldRead {
  recordId: string;
  answer: (rows: Row[]) => Promise<void>;
  fail: () => Promise<void>;
}

function makeDataSource() {
  const reads: HeldRead[] = [];
  const dataSource = {
    getObjectSchema: vi.fn(async (objectName: string) => SCHEMAS[objectName] ?? null),
    findOne: vi.fn(async (_objectName: string, id: string) => ({ id, ref: `REF-${id}`, total: 5 })),
    find: vi.fn((objectName: string, query: any) => {
      if (objectName !== 'move_line') return Promise.resolve({ data: [] });
      return new Promise((resolve, reject) => {
        const settle = (fn: () => void) => act(async () => { fn(); await Promise.resolve(); });
        reads.push({
          recordId: query.$filter.move,
          answer: (rows) => settle(() => resolve({ data: rows })),
          fail: () => settle(() => reject(new Error('offline'))),
        });
      });
    }),
    batchTransaction: vi.fn(async (ops: Array<{ id?: string; data?: Row }>) => ({
      results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })),
    })),
  };
  return { dataSource, reads };
}

const DETAIL = {
  childObject: 'move_line',
  relationshipField: 'move',
  title: 'Lines',
  columns: [{ name: 'qty', label: 'Quantity', type: 'number' }],
  amountField: 'qty',
  totalField: 'total',
};

const node = (over: Record<string, unknown> = {}) => ({
  type: 'object-master-detail-form',
  objectName: 'move',
  mode: 'edit',
  recordId: 'm1',
  fields: ['ref'],
  details: [DETAIL],
  ...over,
});
const tree = (schema: unknown, ds: unknown) => (
  <SchemaRendererProvider dataSource={ds as any}>
    <SchemaRenderer schema={schema as any} />
  </SchemaRendererProvider>
);

const quantities = () =>
  (screen.queryAllByLabelText('Quantity') as HTMLInputElement[])
    .filter((el) => !el.closest('[data-testid="md-row-form"]'))
    .map((el) => el.value);
const addLine = () => screen.queryByRole('button', { name: 'Add line' }) as HTMLButtonElement | null;
const emptyHint = () => screen.queryByText(/No items/);
const submit = () => screen.getByTestId('md-form-submit') as HTMLButtonElement;
/** Lets the effects a render queued run, and the reads they issue go out. */
const flush = () => act(async () => {});

/** Mounted with the header's record in, and the lines' read out and held. */
async function mount(schema: Record<string, unknown> = node()) {
  const ds = makeDataSource();
  const view = render(tree(schema, ds.dataSource));
  await waitFor(() => expect(view.container.querySelector<HTMLInputElement>('input[name="ref"]')?.value).toBe('REF-m1'));
  await waitFor(() => expect(ds.reads.length).toBeGreaterThan(0));
  // The line grid's body loads on first use; its place is drawn once it is here.
  await waitFor(() => expect(addLine()).not.toBeNull());
  await flush();
  const last = () => ds.reads[ds.reads.length - 1];
  return { ...ds, view, last };
}

const savedOps = async (ds: { batchTransaction: ReturnType<typeof vi.fn> }) => {
  await act(async () => { fireEvent.click(submit()); });
  await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
  return ds.batchTransaction.mock.calls[0][0] as Array<{ object: string; id?: string; data?: Row }>;
};
const typeRef = (view: { container: HTMLElement }, value: string) =>
  act(async () => { fireEvent.change(view.container.querySelector('input[name="ref"]')!, { target: { value } }); });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('object-master-detail-form (edit): no line is taken before the stored lines are read (objectstack#44936)', () => {
  it('while the read is out, a line cannot be added and the grid says that it is loading, then the stored line opens', async () => {
    const { last } = await mount();

    expect(addLine()?.disabled, 'a line could be added that the read then replaces').toBe(true);
    expect(quantities()).toEqual([]);
    expect(emptyHint(), 'lines that were not read were called absent').toBeNull();
    // Said to a person who waits, not over a read that answers at once.
    const word = screen.getByText('Loading…');
    await waitFor(() => expect(word.className).not.toContain('invisible'));

    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));
    expect(screen.queryByText('Loading…')).toBeNull();

    // Open now: what is typed stays beside the stored line.
    await act(async () => { fireEvent.click(addLine()!); });
    await act(async () => { fireEvent.change(screen.getAllByLabelText('Quantity')[1], { target: { value: '7' } }); });
    expect(quantities()).toEqual(['1', '7']);
  });

  it('a record without lines says so, and opens, once the read has answered', async () => {
    const { last } = await mount();
    expect(emptyHint()).toBeNull();

    await last().answer([]);
    await waitFor(() => expect(emptyHint()).not.toBeNull());
    expect(addLine()?.disabled).toBe(false);
  });

  it('a failed read is said, keeps the grid closed, and can be tried again', async () => {
    const { last, reads } = await mount();
    const before = reads.length;
    await last().fail();

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Failed to load line items'));
    expect(addLine(), 'a line could be added to lines that were not read').toBeNull();
    expect(emptyHint()).toBeNull();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    expect(reads.length).toBe(before + 1);
    expect(addLine()?.disabled).toBe(true);
    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));
  });

  it('a change the bus reports before the first read answered does not leave the grid closed', async () => {
    const { last, reads } = await mount();
    const before = reads.length;
    await act(async () => { notifyDataChanged({ objectName: 'move_line' }); });
    await waitFor(() => expect(reads.length).toBe(before + 1));
    await last().fail();
    expect(await screen.findByRole('alert')).toBeTruthy();

    await act(async () => { notifyDataChanged({ objectName: 'move_line' }); });
    await waitFor(() => expect(reads.length).toBe(before + 2));
    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));
  });

  it.each(['is out', 'has failed'])('a save while the read %s writes the header alone: no line, and no total over the stored one', async (state) => {
    const { dataSource, last, view } = await mount();
    if (state === 'has failed') await last().fail();
    await typeRef(view, 'changed');

    expect(await savedOps(dataSource)).toEqual([{ object: 'move', action: 'update', id: 'm1', data: { ref: 'changed' } }]);
  });

  it('another record: the lines of the one before are neither drawn nor saved under it', async () => {
    const { dataSource, last, reads, view } = await mount();
    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));

    view.rerender(tree(node({ recordId: 'm2' }), dataSource));
    expect(quantities(), 'the first record’s line was drawn as the second’s').toEqual([]);
    expect(addLine()?.disabled).toBe(true);
    await waitFor(() => expect(last().recordId).toBe('m2'));
    await waitFor(() => expect(view.container.querySelector<HTMLInputElement>('input[name="ref"]')?.value).toBe('REF-m2'));
    await typeRef(view, 'changed');
    expect(await savedOps(dataSource)).toEqual([{ object: 'move', action: 'update', id: 'm2', data: { ref: 'changed' } }]);

    await reads[reads.length - 1].answer([{ id: 'l2', qty: 2, move: 'm2' }]);
    await waitFor(() => expect(quantities()).toEqual(['2']));
  });

  it('a row editor open on one record’s line closes with that record', async () => {
    const { dataSource, last, view } = await mount(node({ details: [{ ...DETAIL, formFields: ['qty', 'memo'] }] }));
    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));
    await act(async () => { fireEvent.click(screen.getByLabelText('Open row')); });
    expect(screen.getByTestId('md-row-form')).toBeTruthy();

    view.rerender(tree(node({ recordId: 'm2', details: [{ ...DETAIL, formFields: ['qty', 'memo'] }] }), dataSource));
    await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
  });

  it('a collection still deriving its columns stays closed, and is read once it can be', async () => {
    // Untyped columns: their widget types, and the sort field, come from the child schema.
    const { last, reads } = await mount(node({ details: [{ ...DETAIL, columns: [{ name: 'qty', label: 'Quantity' }] }] }));
    expect(addLine()?.disabled).toBe(true);
    expect(reads.length, 'the lines were read before what they are read by was known').toBe(1);
    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));
  });

  it('new details for the same record do not drop a line that was typed', async () => {
    const { dataSource, last, reads, view } = await mount();
    await last().answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    await waitFor(() => expect(quantities()).toEqual(['1']));
    await act(async () => { fireEvent.click(addLine()!); });
    await act(async () => { fireEvent.change(screen.getAllByLabelText('Quantity')[1], { target: { value: '7' } }); });

    view.rerender(tree(node({ details: [{ ...DETAIL }] }), dataSource));
    await flush();
    for (const read of reads) await read.answer([{ id: 'l1', qty: 1, move: 'm1' }]);
    expect(quantities()).toEqual(['1', '7']);
  });

  it('control: a create form reads nothing and takes lines at once', async () => {
    const ds = makeDataSource();
    render(tree(node({ mode: 'create', recordId: undefined }), ds.dataSource));
    await waitFor(() => expect(addLine()?.disabled).toBe(false));
    expect(ds.reads).toEqual([]);
    await act(async () => { fireEvent.click(addLine()!); });
    expect(quantities()).toEqual(['']);
  });
});
