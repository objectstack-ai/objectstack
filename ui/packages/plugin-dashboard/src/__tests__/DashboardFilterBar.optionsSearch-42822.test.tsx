/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42822 — an `optionsFrom` filter whose source holds more distinct
 * values than one read brings back.
 *
 * The option read asks for at most 1000 groups, and the list used to end there
 * with nothing said: value 1001 could not be picked. A full page now gets a
 * search box that asks the server, and a list that fits in one read keeps the
 * plain select and its one request.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import type { DashboardFilterDef } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';
import { DashboardFilterBar } from '../DashboardFilterBar';
import { filterOptionSearch } from '../filterOptionQuery';

// Radix Select opens on pointer events the DOM environment does not implement;
// the same shim `DashboardFilterBar.options.test.tsx` uses.
beforeAll(() => {
  class MockPointerEvent extends Event {
    button: number;
    ctrlKey: boolean;
    pointerType: string;
    constructor(type: string, props: PointerEventInit = {}) {
      super(type, props);
      this.button = props.button ?? 0;
      this.ctrlKey = props.ctrlKey ?? false;
      this.pointerType = props.pointerType ?? 'mouse';
    }
  }
  Object.assign(window, { PointerEvent: MockPointerEvent });
  Object.assign(HTMLElement.prototype, {
    hasPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    scrollIntoView: vi.fn(),
  });
});

afterEach(cleanup);

const code = (n: number) => `C-${String(n).padStart(5, '0')}`;
const page = (count: number) => ({
  rows: Array.from({ length: count }, (_, i) => ({ code: code(i + 1), option_count: 1 })),
});

const defOf = (optionsFrom: Record<string, unknown> = {}): DashboardFilterDef => ({
  name: 'code',
  field: 'code',
  label: 'Code',
  type: 'select',
  optionsFrom: { object: 'item', valueField: 'code', labelField: 'code', ...optionsFrom },
} as DashboardFilterDef);

function Bar({ def, dataSource, onCommit, initial }: {
  def: DashboardFilterDef;
  dataSource: unknown;
  onCommit?: (value: unknown) => void;
  initial?: string;
}) {
  const [values, setValues] = React.useState<Record<string, unknown>>(initial ? { code: initial } : {});
  return (
    <DashboardFilterBar
      defs={[def]}
      values={values}
      dataSource={dataSource}
      onChange={(name, value) => {
        onCommit?.(value);
        setValues((s) => ({ ...s, [name]: value }));
      }}
    />
  );
}

const trigger = () => screen.getByTestId('dashboard-filter-code');
/** The narrowing leg of a query: everything after the source's own filter. */
const filterOf = (call: unknown[]) => (call[1] as { runtimeFilter?: unknown }).runtimeFilter;

async function openSearch() {
  await waitFor(() => expect(trigger().tagName === 'BUTTON' && trigger().getAttribute('aria-haspopup')).toBe('dialog'));
  fireEvent.click(trigger());
  return screen.findByPlaceholderText('Search…');
}

describe('optionsFrom — a list that fits in one read', () => {
  it('keeps the plain select and its one request', async () => {
    const queryDataset = vi.fn(async (_draft: unknown, _selection: unknown) => page(999));
    render(<Bar def={defOf()} dataSource={{ queryDataset }} initial="not-listed" />);
    await act(async () => {});

    fireEvent.pointerDown(trigger(), { button: 0 });
    expect(await screen.findByRole('option', { name: code(999) })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search…')).toBeNull();
    expect(queryDataset).toHaveBeenCalledTimes(1);
    expect(trigger()).toHaveTextContent('not-listed');
  });
});

describe('optionsFrom — a full page is searched on the server', () => {
  it('finds, commits and labels a value past the first page, keeping the source filter', async () => {
    const onCommit = vi.fn();
    const queryDataset = vi.fn(async (_draft: unknown, selection: { runtimeFilter?: { $and?: unknown[] } }) =>
      selection.runtimeFilter?.$and
        ? { rows: [{ owner: 'Zoe Young', owner_name: 'Zoe Young' }], drillRawRows: [{ owner: 'u_1200', owner_name: 'Zoe Young' }] }
        : { rows: Array.from({ length: 1000 }, (_, i) => ({ owner: `u_${i}`, owner_name: `Person ${i}` })) });
    render(
      <Bar
        def={defOf({ valueField: 'owner', labelField: 'owner_name', filter: { active: true } })}
        dataSource={{ queryDataset }}
        onCommit={onCommit}
      />,
    );

    const input = await openSearch();
    expect(queryDataset).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: ' zoe ' } });
    fireEvent.click(await screen.findByRole('option', { name: 'Zoe Young' }));

    expect(filterOf(queryDataset.mock.calls[1])).toEqual({ $and: [{ active: true }, { owner_name: { $icontains: 'zoe' } }] });
    expect(onCommit).toHaveBeenCalledWith('u_1200');
    expect(trigger()).toHaveTextContent('Zoe Young');
    // The pick already carried its label: no read asks for it.
    expect(queryDataset).toHaveBeenCalledTimes(2);

    fireEvent.click(trigger());
    fireEvent.click(await screen.findByRole('option', { name: 'All' }));
    expect(onCommit).toHaveBeenLastCalledWith(undefined);
  });

  it('never shows an older answer over a newer one, nor offers a row of the term before', async () => {
    const answers = new Map<string, (rows: unknown) => void>();
    const queryDataset = vi.fn((_draft: unknown, selection: { runtimeFilter?: { code: { $icontains: string } } }) => {
      const term = selection.runtimeFilter?.code.$icontains;
      return term === undefined
        ? Promise.resolve<unknown>(page(1000))
        : new Promise<unknown>((resolve) => { answers.set(term, resolve); });
    });
    render(<Bar def={defOf()} dataSource={{ queryDataset }} />);

    const input = await openSearch();
    fireEvent.change(input, { target: { value: '2' } });
    await waitFor(() => expect(answers.has('2')).toBe(true));
    await act(async () => answers.get('2')!({ rows: [{ code: 'C-00002' }] }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['C-00002']);

    fireEvent.change(input, { target: { value: '20' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    await waitFor(() => expect(answers.has('20')).toBe(true));
    fireEvent.change(input, { target: { value: '2050' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    await waitFor(() => expect(answers.has('2050')).toBe(true));

    await act(async () => answers.get('2050')!({ rows: [{ code: 'C-02050' }] }));
    await act(async () => answers.get('20')!({ rows: [{ code: 'C-00020' }] }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['C-02050']);
  });

  it('asks once for a term typed fast', async () => {
    const queryDataset = vi.fn(async (_draft: unknown, selection: { runtimeFilter?: unknown }) =>
      selection.runtimeFilter ? { rows: [{ code: code(1200) }] } : page(1000));
    render(<Bar def={defOf()} dataSource={{ queryDataset }} />);

    const input = await openSearch();
    for (const value of ['1', '12', '120', '1200']) {
      fireEvent.change(input, { target: { value } });
      await act(() => new Promise((resolve) => { setTimeout(resolve, 30); }));
    }
    expect(await screen.findByRole('option', { name: code(1200) })).toBeInTheDocument();
    expect(queryDataset.mock.calls.slice(1).map(filterOf)).toEqual([{ code: { $icontains: '1200' } }]);
  });

  it('labels a value from a default or the address that the first page does not hold', async () => {
    const queryDataset = vi.fn(async (_draft: unknown, selection: { runtimeFilter?: unknown }) =>
      selection.runtimeFilter
        ? { rows: [{ owner: 'Zoe Young' }], drillRawRows: [{ owner: 'u_1200' }] }
        : { rows: Array.from({ length: 1000 }, (_, i) => ({ owner: `u_${i}` })) });
    render(<Bar def={defOf({ valueField: 'owner', labelField: 'owner' })} dataSource={{ queryDataset }} initial="u_1200" />);

    await waitFor(() => expect(trigger()).toHaveTextContent('Zoe Young'));
    expect(queryDataset.mock.calls.slice(1).map(filterOf)).toEqual([{ owner: 'u_1200' }]);
  });

  it('offers to ask again when the search failed, instead of saying nothing matched', async () => {
    let down = true;
    const queryDataset = vi.fn(async (_draft: unknown, selection: { runtimeFilter?: unknown }) => {
      if (!selection.runtimeFilter) return page(1000);
      if (down) throw new Error('unavailable');
      return { rows: [{ code: code(1200) }] };
    });
    render(<Bar def={defOf()} dataSource={{ queryDataset }} />);

    fireEvent.change(await openSearch(), { target: { value: '1200' } });
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByText('No results found')).toBeNull();
    down = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('option', { name: code(1200) })).toBeInTheDocument();
  });

  it('stays open when the list was opened before its options arrived', async () => {
    let answer!: (rows: unknown) => void;
    const queryDataset = vi.fn(() => new Promise<unknown>((resolve) => { answer = resolve; }));
    render(<Bar def={defOf()} dataSource={{ queryDataset }} />);

    fireEvent.pointerDown(trigger(), { button: 0 });
    expect(await screen.findByRole('option', { name: 'All' })).toBeInTheDocument();
    await act(async () => answer(page(1000)));
    expect(await screen.findByPlaceholderText('Search…')).toBeInTheDocument();
  });

  it('searches the records when the data source answers no dataset query', async () => {
    const find = vi.fn(async (_object: string, query: { $filter?: unknown }) =>
      query.$filter ? { data: [{ code: code(1200) }] } : { data: page(200).rows });
    render(<Bar def={defOf()} dataSource={{ find }} />);

    fireEvent.change(await openSearch(), { target: { value: '1200' } });
    expect(await screen.findByRole('option', { name: code(1200) })).toBeInTheDocument();
    expect(find.mock.calls[1]).toEqual(['item', { $select: ['code'], $filter: { code: { $icontains: '1200' } }, $top: 200 }]);
  });
});

describe('filterOptionSearch — the condition follows how the field is shown', () => {
  const schemas: Record<string, unknown> = {
    order: {
      fields: {
        account: { type: 'lookup', reference: 'account' },
        ticket: { type: 'lookup', reference: 'ticket' },
        stage: { type: 'select', options: [{ value: 'in_review', label: 'Being checked' }, { value: 'done', label: 'Closed' }] },
        amount: { type: 'currency' },
        due: { type: 'date' },
        code: { type: 'text' },
      },
    },
    account: { nameField: 'company', fields: { company: { type: 'text' }, name: { type: 'text' } } },
    // A formula title has no column to match, so the convention name is the one shown.
    ticket: { nameField: 'heading', fields: { heading: { type: 'formula' }, title: { type: 'text' } } },
  };
  const dataSource = { getObjectSchema: async (name: string) => schemas[name] } as unknown as DataSource;
  const search = (field: string, term: string) =>
    filterOptionSearch(dataSource, { object: 'order', valueField: field, labelField: field }, term);

  it('matches a reference by the related record\'s stored name', async () => {
    expect(await search('account', 'acme')).toEqual({ account: { company: { $icontains: 'acme' } } });
    expect(await search('ticket', 'acme')).toEqual({ ticket: { title: { $icontains: 'acme' } } });
  });

  it('matches a select by its options\' labels', async () => {
    expect(await search('stage', 'CHECK')).toEqual({
      $or: [{ stage: { $in: ['in_review'] } }, { stage: { $icontains: 'CHECK' } }],
    });
  });

  it('compares a number for equality, and asks nothing for a term that is no number', async () => {
    expect(await search('amount', '1200.5')).toEqual({ amount: 1200.5 });
    expect(await search('amount', 'abc')).toBeNull();
  });

  it('reads a year, a month and a day as the period they name', async () => {
    expect(await search('due', '2026')).toEqual({ due: { $gte: '2026-01-01', $lt: '2027-01-01' } });
    expect(await search('due', '2026-12')).toEqual({ due: { $gte: '2026-12-01', $lt: '2027-01-01' } });
    expect(await search('due', '2026-02-28')).toEqual({ due: { $gte: '2026-02-28', $lt: '2026-03-01' } });
    expect(await search('due', '2026-02-30')).toBeNull();
  });

  it('matches as text when the object\'s definition cannot be read', async () => {
    const unreadable = { getObjectSchema: async () => { throw new Error('403'); } } as unknown as DataSource;
    expect(await filterOptionSearch(unreadable, { object: 'order', valueField: 'code' }, 'x')).toEqual({ code: { $icontains: 'x' } });
  });
});
