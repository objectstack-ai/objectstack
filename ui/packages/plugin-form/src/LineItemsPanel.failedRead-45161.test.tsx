/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45161 — `record:line_items` takes no line, and writes no total,
 * over lines it has not read. Before, a failed first read left an empty table
 * that could be edited: a line added to it was saved with a total that summed
 * that line alone, over the stored one.
 *
 * Every read of the lines is held by the case; the real panel and line grid are
 * drawn.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, waitFor, fireEvent, screen } from '@testing-library/react';
import { notifyDataChanged, SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import './index';

registerAllFields();

type Row = Record<string, unknown>;

interface HeldRead {
  parentId: string;
  answer: (rows: Row[]) => Promise<void>;
  fail: (error?: unknown) => Promise<void>;
}

function makeDataSource() {
  const reads: HeldRead[] = [];
  const dataSource = {
    getObjectSchema: vi.fn(async () => null),
    find: vi.fn((_objectName: string, query: { $filter: Record<string, string> }) =>
      new Promise((resolve, reject) => {
        const settle = (fn: () => void) => act(async () => { fn(); await Promise.resolve(); });
        reads.push({
          parentId: query.$filter.order,
          answer: (rows) => settle(() => resolve({ data: rows })),
          fail: (error = Object.assign(new Error('Service unavailable'), { httpStatus: 503 })) => settle(() => reject(error)),
        });
      })),
    batchTransaction: vi.fn(async (ops: Array<{ id?: string; data?: Row }>) => ({
      results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })),
    })),
  };
  return { dataSource, reads };
}

const block = (over: Record<string, unknown> = {}) => ({
  type: 'record:line_items',
  parentObject: 'order',
  parentId: 'o1',
  childObject: 'order_line',
  relationshipField: 'order',
  columns: [{ name: 'amount', label: 'Amount', type: 'number' }],
  amountField: 'amount',
  totalField: 'total',
  ...over,
});

function mount(over: Record<string, unknown> = {}) {
  const ds = makeDataSource();
  const tree = (o: Record<string, unknown>) => (
    <SchemaRendererProvider dataSource={ds.dataSource as never}>
      <SchemaRenderer schema={block(o) as never} />
    </SchemaRendererProvider>
  );
  const view = render(tree(over));
  return { ...ds, rerender: (o: Record<string, unknown>) => view.rerender(tree(o)) };
}

async function nth(reads: HeldRead[], n: number): Promise<HeldRead> {
  await waitFor(() => expect(reads.length).toBeGreaterThanOrEqual(n));
  return reads[n - 1];
}

const add = () => screen.queryByTestId('line-items-add') as HTMLButtonElement | null;
const amounts = () => (screen.queryAllByLabelText('Amount') as HTMLInputElement[]).map((i) => i.value);
const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
const notice = () => screen.queryByTestId('md-lines-load-failed');
const press = (el: Element) => act(async () => { fireEvent.click(el); });
const type = (el: Element, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });

/** The first read failed: the notice stands alone, and nothing can be added or saved. */
async function expectNothingToEdit(dataSource: { batchTransaction: unknown }) {
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(add(), 'a line could be added over lines that were not read').toBeNull();
  expect(notice()).not.toBeNull();
  expect(document.querySelector('table')).toBeNull();
  expect(save().disabled).toBe(true);
  await press(save());
  expect(dataSource.batchTransaction).not.toHaveBeenCalled();
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); cleanup(); });

describe('record:line_items over lines that were not read (objectstack#45161)', () => {
  it('a failed first read takes no line and writes no total; Retry reads the lines, and a save then sums all of them', async () => {
    const { dataSource, reads } = mount();
    await (await nth(reads, 1)).fail();
    await expectNothingToEdit(dataSource);
    // One message: the notice holds the server's words, and no banner repeats them.
    expect(screen.getAllByText('Service unavailable')).toHaveLength(1);
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    await press(screen.getByTestId('md-lines-retry'));
    expect(notice(), 'the failure stayed on screen while the lines are read again').toBeNull();
    await (await nth(reads, 2)).answer([{ id: 'l1', amount: 100 }]);
    await waitFor(() => expect(amounts()).toEqual(['100']));
    expect(notice()).toBeNull();

    await press(add()!);
    await waitFor(() => expect(amounts()).toHaveLength(2));
    await type(screen.getAllByLabelText('Amount')[1], '7');
    await press(save());
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    const ops = dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops.find((op) => op.object === 'order')?.data).toEqual({ total: 107 });
    expect(ops.filter((op) => op.action === 'create').map((op) => op.data.amount)).toEqual([7]);
  });

  it('a second failure after Retry stands in the same place, and a write to the lines elsewhere reads them again', async () => {
    const { dataSource, reads } = mount();
    await (await nth(reads, 1)).fail();
    await press(await screen.findByTestId('md-lines-retry'));
    await (await nth(reads, 2)).fail();
    await expectNothingToEdit(dataSource);

    await act(async () => { notifyDataChanged({ objectName: 'order_line' }); });
    await (await nth(reads, 3)).answer([{ id: 'l1', amount: 100 }]);
    await waitFor(() => expect(amounts()).toEqual(['100']));
  });

  it('a request that got no answer shows the panel’s sentence without the browser’s', async () => {
    const { reads } = mount();
    await (await nth(reads, 1)).fail(new TypeError('Failed to fetch'));
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(document.body.textContent).not.toContain('Failed to fetch');
  });

  it('a panel moved to another record whose read fails offers Retry for that record', async () => {
    const { dataSource, reads, rerender } = mount();
    await (await nth(reads, 1)).answer([{ id: 'l1', amount: 100 }]);
    await waitFor(() => expect(amounts()).toEqual(['100']));
    await type(screen.getByLabelText('Amount'), '120');

    rerender({ parentId: 'o2' });
    await (await nth(reads, 2)).fail();
    await expectNothingToEdit(dataSource);

    await press(screen.getByTestId('md-lines-retry'));
    const again = await nth(reads, 3);
    expect(again.parentId).toBe('o2');
    await again.answer([{ id: 'l2', amount: 30 }]);
    await waitFor(() => expect(amounts()).toEqual(['30']));
  });

  it('a read-only panel says the same, and offers no Save', async () => {
    const { reads } = mount({ readonly: true });
    await (await nth(reads, 1)).fail();
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(screen.getByTestId('md-lines-retry')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('what stays as it was (objectstack#45161 controls)', () => {
  it('a record without lines takes its first line, and the save writes its total', async () => {
    const { dataSource, reads } = mount();
    await (await nth(reads, 1)).answer([]);
    await press(await screen.findByTestId('line-items-add'));
    await waitFor(() => expect(amounts()).toHaveLength(1));
    await type(screen.getByLabelText('Amount'), '7');
    await press(save());
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    const ops = dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops.find((op) => op.object === 'order')?.data).toEqual({ total: 7 });
  });

  it('a failed RE-read keeps the lines that were read, editable, under its banner', async () => {
    const { dataSource, reads } = mount();
    await (await nth(reads, 1)).answer([{ id: 'l1', amount: 100 }]);
    await waitFor(() => expect(amounts()).toEqual(['100']));
    await act(async () => { notifyDataChanged({ objectName: 'order_line' }); });
    await (await nth(reads, 2)).fail();
    await screen.findByText('Service unavailable');
    expect(notice()).toBeNull();
    expect(amounts()).toEqual(['100']);

    await type(screen.getByLabelText('Amount'), '120');
    await press(save());
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    const ops = dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops.find((op) => op.object === 'order')?.data).toEqual({ total: 120 });
  });
});
