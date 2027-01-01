/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47356 — a body table asks the server for its totals once per
 * question. The question went out as soon as the child definition settled, and
 * again when the rows landed, because their count "moved" from nothing to N.
 * A write, another record, another filter, and a count that a later read finds
 * changed are each a new question, asked once.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { RecordContextProvider, notifyDataChanged } from '@object-ui/react';
import { RelatedList } from '../RelatedList';
import { RecordBodyTablesContext } from '../relatedListCompact';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

interface Line { id: string; name: string; invoice: string; kind: string; amount: number }

const line = (id: string, amount: number, over: Partial<Line> = {}): Line =>
  ({ id, name: `Line ${id}`, invoice: 'i1', kind: 'goods', amount, ...over });

const fields = {
  name: { type: 'text', label: 'Product' },
  kind: { type: 'text', label: 'Kind' },
  amount: { type: 'number', label: 'Amount' },
};
const invoice = {
  name: 'invoice',
  fields: { net: { type: 'summary', summaryOperations: { object: 'invoice_line', field: 'amount', function: 'sum' } } },
};
const columns = [{ field: 'name', label: 'Product' }, { field: 'amount', label: 'Amount' }];

/** The two doors over one store. Rows are held until `answer()`, as on a network where the totals leave first. */
function server(lines: Line[]) {
  const store = { lines };
  const held: Array<() => void> = [];
  // Whatever shape the condition takes, the store reads the two things these lists narrow by.
  const matching = (where: unknown) => {
    const asked = JSON.stringify(where);
    return store.lines.filter((l) => asked.includes(`"${l.invoice}"`) && (!asked.includes('"kind"') || asked.includes(`"${l.kind}"`)));
  };
  const find = vi.fn((_object: string, params: any) => new Promise((resolve) => {
    held.push(() => {
      const all = matching(params.$filter);
      resolve({ data: params.$top ? all.slice(params.$skip ?? 0, (params.$skip ?? 0) + params.$top) : all, total: all.length });
    });
  }));
  const aggregate = vi.fn(async (_object: string, params: any) => [{ amount: matching(params.where).reduce((n, l) => n + l.amount, 0) }]);
  const dataSource = { find, aggregate, getObjectSchema: vi.fn(async () => ({ name: 'invoice_line', fields })) };
  const answer = async () => {
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    await act(async () => { held.splice(0).forEach((go) => go()); });
  };
  return { store, find, aggregate, dataSource, answer };
}

const total = () => document.querySelector('[data-testid="data-table-summary-amount"]')?.textContent ?? null;

const page = (dataSource: unknown, over: { parentId?: string; filter?: unknown; pageSize?: number } = {}) => {
  const parentId = over.parentId ?? 'i1';
  return (
    <RecordContextProvider objectName="invoice" recordId={parentId} objectSchema={invoice} data={{ id: parentId }}>
      <RecordBodyTablesContext.Provider value={new Set(['invoice_line.invoice'])}>
        <RelatedList
          title="Lines"
          type="table"
          api="invoice_line"
          objectName="invoice_line"
          referenceField="invoice"
          parentId={parentId}
          columns={columns}
          pageSize={'pageSize' in over ? over.pageSize : 10}
          filter={over.filter as any}
          dataSource={dataSource as any}
        />
      </RecordBodyTablesContext.Provider>
    </RecordContextProvider>
  );
};

/** The list open, its rows and its total drawn. */
async function open(lines: Line[], over: Parameters<typeof page>[1] = {}) {
  const s = server(lines);
  const view = render(page(s.dataSource, over));
  // The total is asked beside the rows, not after them.
  await waitFor(() => expect(s.aggregate).toHaveBeenCalledTimes(1));
  await s.answer();
  await screen.findByText(`Line ${lines[0].id}`);
  return { ...s, rerender: (next: Parameters<typeof page>[1]) => view.rerender(page(s.dataSource, next)) };
}

describe('RelatedList — a body table asks for its totals once (objectstack#47356)', () => {
  it.each([['window by window', 10], ['all rows in one read', undefined]])('opening the record asks once, rows read %s', async (_how, pageSize) => {
    const { aggregate } = await open([line('a', 20), line('b', 45)], { pageSize });
    await waitFor(() => expect(total()).toBe('65'));
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (lines: Line[]) => Line[], string]>([
    ['added', (lines) => [...lines, line('c', 100)], '165'],
    ['changed', (lines) => [lines[0], { ...lines[1], amount: 5 }], '25'],
    ['deleted', (lines) => [lines[0]], '20'],
  ])('a line %s: the total is asked again, once', async (_what, write, expected) => {
    const { store, aggregate, answer } = await open([line('a', 20), line('b', 45)]);
    store.lines = write(store.lines);
    act(() => notifyDataChanged({ objectName: 'invoice_line' }));
    await answer();
    await waitFor(() => expect(total()).toBe(expected));
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it('another record: its own total, asked once', async () => {
    const { aggregate, answer, rerender } = await open([line('a', 20), line('b', 45), line('x', 7, { invoice: 'i2' })]);
    rerender({ parentId: 'i2' });
    await answer();
    await screen.findByText('Line x');
    await waitFor(() => expect(total()).toBe('7'));
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it('another filter on the list: the total under it, asked once', async () => {
    const { aggregate, answer, rerender } = await open([line('a', 20), line('b', 45, { kind: 'freight' })]);
    rerender({ filter: [{ field: 'kind', operator: 'equals', value: 'freight' }] });
    await answer();
    await waitFor(() => expect(screen.queryByText('Line a')).not.toBeInTheDocument());
    await waitFor(() => expect(total()).toBe('45'));
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Line[], string, number]>([
    ['finds the same count: the total stands', [], '65', 1],
    ["finds somebody else's new line: the total is asked again, once", [line('c', 100)], '165', 2],
  ])('「show all」 %s', async (_what, landed, expected, asked) => {
    const { store, aggregate, answer } = await open([line('a', 20), line('b', 45)], { pageSize: 1 });
    await waitFor(() => expect(total()).toBe('65'));
    store.lines = [...store.lines, ...landed];
    fireEvent.click(screen.getByText(/show all/i));
    await answer();
    await screen.findByText('Line b');
    await waitFor(() => expect(total()).toBe(expected));
    expect(aggregate).toHaveBeenCalledTimes(asked);
  });
});
