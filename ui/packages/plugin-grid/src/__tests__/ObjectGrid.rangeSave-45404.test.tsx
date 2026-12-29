/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A block pasted into the list, saved (objectstack#45404): what `ObjectGrid`
 * sends for it, the one question a state field asks, the one message, and Undo.
 * How a range is selected and gathered is pinned in `@object-ui/components`
 * (`data-table-range-45404.test.tsx`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, toast: Object.assign(vi.fn(), toasts) };
});

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';
import type { RecordUpdate, RecordUpdateOutcome } from '@object-ui/types';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { __resetApprovalsServiceLatch } from '../hooks/useRowApprovalLocks';
import { installExplainDouble } from './explainDouble';

registerAllFields();

beforeEach(() => {
  __clearRecordCrudVerdictCache();
  __resetApprovalsServiceLatch();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const fn of Object.values(toasts)) fn.mockClear();
});

const OBJECT = 'deal';
const READ_AT = '2026-12-20T10:00:00.000Z';

/** A server that refuses a write on a version older than the record's. */
function makeDataSource() {
  const store: Record<string, any> = Object.fromEntries(['alpha', 'beta', 'gamma'].map((name, i) => [
    `d${i + 1}`,
    { id: `d${i + 1}`, name, amount: (i + 1) * 10, stage: 'open', reason: null, code: `C-${i + 1}`, updated_at: READ_AT },
  ]));
  let clock = 0;
  const updateRecords = vi.fn(async (_object: string, records: RecordUpdate[]): Promise<RecordUpdateOutcome[]> => records.map(({ id, data, ifMatch }) => {
    if (ifMatch && ifMatch !== store[id].updated_at) {
      return { id, ok: false, code: 'CONCURRENT_UPDATE', error: 'CONCURRENT_UPDATE: stale version', written: 'no' };
    }
    if (data.amount === 666) return { id, ok: false, code: 'VALIDATION_FAILED', error: 'VALIDATION_FAILED: amount', userMessage: 'Amount is over the limit.', written: 'no' };
    store[id] = { ...store[id], ...data, updated_at: `2026-12-20T11:00:0${++clock}.000Z` };
    return { id, ok: true, record: { ...store[id] } };
  }));
  const update = vi.fn();
  return {
    store,
    update,
    updateRecords,
    find: vi.fn(async () => {
      const data = Object.values(store).map((row) => ({ ...row }));
      return { data, total: data.length, hasMore: false, pageSize: 50 };
    }),
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        name: { type: 'text', label: 'Name', required: true },
        amount: { type: 'number', label: 'Amount' },
        stage: {
          type: 'select', label: 'Stage',
          options: [{ value: 'open', label: 'Open' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }],
        },
        reason: { type: 'text', label: 'Loss Reason', requiredWhen: { dialect: 'cel', source: "record.stage == 'lost'" } },
        code: { type: 'text', label: 'Code', readonly: true },
        updated_at: { type: 'datetime' },
      },
      validations: [{
        type: 'state_machine', name: 'deal_stage', field: 'stage', message: 'Not allowed from here.',
        transitions: { open: ['won', 'lost'], won: ['open'], lost: ['open'] },
      }],
    }),
  } as any;
}

async function renderGrid(dataSource: any, fields = ['name', 'amount', 'stage', 'code']) {
  const columns = fields.map((field) => ({ field }));
  const gridOf = (objectName: string) => (
    <ActionProvider>
      <ObjectGrid
        schema={{ type: 'object-grid', objectName, editable: true, columns, pagination: { pageSize: 50 } } as any}
        dataSource={dataSource}
        cellSelection
      />
    </ActionProvider>
  );
  const { container, rerender } = render(gridOf(OBJECT));
  await screen.findByText('gamma');
  const cell = (row: number, field: string) =>
    container.querySelectorAll('tbody tr')[row].querySelector<HTMLElement>(`[data-cell-column="${field}"]`)!;
  return {
    container,
    cell,
    /** Point the same grid at another object. */
    showObject: (objectName: string) => rerender(gridOf(objectName)),
    /** Paste `text` with its first cell on `field` of `row`. */
    paste: async (row: number, field: string, text: string) => {
      fireEvent.click(cell(row, field));
      const catcher = container.querySelector<HTMLInputElement>('[data-slot="cell-type-catcher"]')!;
      await act(async () => {
        fireEvent.paste(catcher, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : ''), types: ['text/plain'] } });
      });
    },
  };
}
const sent = (dataSource: any, call = 0) =>
  dataSource.updateRecords.mock.calls[call][1].map(({ id, data }: RecordUpdate) => [id, data]);
/** The one message the write was told in. */
const told = async (kind: 'success' | 'warning') => {
  await waitFor(() => expect(toasts[kind]).toHaveBeenCalledTimes(1));
  const [title, options] = toasts[kind].mock.calls[0];
  return { title, lines: options?.description?.split('\n') ?? [], undo: options?.action?.onClick, view: options?.cancel?.onClick };
};

describe('ObjectGrid saves a pasted block', () => {
  it('in one request, each record with its own values and the version it was read at', async () => {
    const ds = makeDataSource();
    const { paste, cell } = await renderGrid(ds);
    await paste(0, 'name', 'one\t1\ntwo\t2');
    expect(await told('success')).toMatchObject({ title: '2 records changed', lines: [] });
    expect(ds.updateRecords).toHaveBeenCalledTimes(1);
    expect(ds.updateRecords.mock.calls[0][1]).toEqual([
      { id: 'd1', data: { name: 'one', amount: 1 }, ifMatch: READ_AT },
      { id: 'd2', data: { name: 'two', amount: 2 }, ifMatch: READ_AT },
    ]);
    expect(ds.update).not.toHaveBeenCalled();
    expect(cell(1, 'name')).toHaveTextContent('two');
  });

  it('and one step of Undo takes all of it back', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    await paste(0, 'amount', '1\n2\n3');
    const { undo } = await told('success');
    await act(async () => { undo(); });
    expect(sent(ds, 1)).toEqual([['d1', { amount: 10 }], ['d2', { amount: 20 }], ['d3', { amount: 30 }]]);
    // The versions this grid's own write answered, not the ones first read.
    expect(ds.updateRecords.mock.calls[1][1][0].ifMatch).toBe('2026-12-20T11:00:01.000Z');
    // Taken back once: a second press sends nothing.
    await act(async () => { undo(); });
    expect(ds.updateRecords).toHaveBeenCalledTimes(2);
  });

  it('a paste made while the last one is saving goes with the version that one ends at', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    const answer = ds.updateRecords.getMockImplementation()!;
    let land = () => {};
    ds.updateRecords.mockImplementationOnce((object: string, records: RecordUpdate[]) => new Promise((resolve) => { land = () => resolve(answer(object, records)); }));
    await paste(0, 'amount', '1\n2');
    await paste(0, 'name', 'one\ntwo');
    expect(ds.updateRecords).toHaveBeenCalledTimes(1);
    await act(async () => { land(); });
    await waitFor(() => expect(ds.updateRecords).toHaveBeenCalledTimes(2));
    expect(ds.updateRecords.mock.calls[1][1][0].ifMatch).toBe('2026-12-20T11:00:01.000Z');
    expect(ds.store.d1).toMatchObject({ amount: 1, name: 'one' });
  });

  it('Undo gives back what a cell\'s own save put there while the paste waited for it', async () => {
    const ds = makeDataSource();
    let land = () => {};
    ds.update.mockImplementation((_object: string, id: string, data: object) => new Promise((resolve) => {
      land = () => { ds.store[id] = { ...ds.store[id], ...data, updated_at: '2026-12-20T10:30:00.000Z' }; resolve({ ...ds.store[id] }); };
    }));
    const { paste } = await renderGrid(ds);
    await paste(0, 'amount', '20');
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    await paste(0, 'amount', '7\n8');
    expect(ds.updateRecords).not.toHaveBeenCalled();
    toasts.success.mockClear();
    await act(async () => { land(); });
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('2 records changed', expect.anything()));
    await act(async () => { toasts.success.mock.calls.at(-1)![1].action.onClick(); });
    expect(sent(ds, 1)).toEqual([['d1', { amount: 20 }], ['d2', { amount: 20 }]]);
  });

  it('Undo waits for a paste still saving on the same records', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    const answer = ds.updateRecords.getMockImplementation()!;
    await paste(0, 'amount', '1\n2');
    const { undo } = await told('success');
    let land = () => {};
    ds.updateRecords.mockImplementationOnce((object: string, records: RecordUpdate[]) => new Promise((resolve) => { land = () => resolve(answer(object, records)); }));
    await paste(0, 'name', 'one\ntwo');
    await act(async () => { undo(); });
    expect(ds.updateRecords).toHaveBeenCalledTimes(2);
    await act(async () => { land(); });
    await waitFor(() => expect(ds.updateRecords).toHaveBeenCalledTimes(3));
    expect(ds.store.d1).toMatchObject({ amount: 10, name: 'one' });
    expect(toasts.warning).not.toHaveBeenCalled();
  });

  it('Undo writes nothing, and says so, when the grid shows another object by its turn', async () => {
    const ds = makeDataSource();
    const { paste, showObject } = await renderGrid(ds);
    const answer = ds.updateRecords.getMockImplementation()!;
    await paste(0, 'amount', '1\n2');
    const { undo } = await told('success');
    let land = () => {};
    ds.updateRecords.mockImplementationOnce((object: string, records: RecordUpdate[]) => new Promise((resolve) => { land = () => resolve(answer(object, records)); }));
    await paste(0, 'name', 'one\ntwo');
    await act(async () => { undo(); });
    await act(async () => { showObject('another'); });
    await act(async () => { land(); });
    expect((await told('warning')).title).toBe('Nothing was changed');
    expect(ds.updateRecords).toHaveBeenCalledTimes(2);
    expect(ds.store.d1).toMatchObject({ amount: 1, name: 'one' });
  });

  it('a paste still waiting is not sent to another object the grid shows by its turn', async () => {
    const ds = makeDataSource();
    const { paste, showObject } = await renderGrid(ds);
    const answer = ds.updateRecords.getMockImplementation()!;
    let land = () => {};
    ds.updateRecords.mockImplementationOnce((object: string, records: RecordUpdate[]) => new Promise((resolve) => { land = () => resolve(answer(object, records)); }));
    await paste(0, 'amount', '1\n2');
    await paste(0, 'name', 'one\ntwo');
    await act(async () => { showObject('another'); });
    await act(async () => { land(); });
    expect((await told('warning')).title).toBe('Nothing was changed');
    expect(ds.updateRecords).toHaveBeenCalledTimes(1);
    expect(ds.store.d1).toMatchObject({ amount: 1, name: 'alpha' });
  });

  it('two pastes over a state field ask one after the other', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    const answer = ds.updateRecords.getMockImplementation()!;
    let land = () => {};
    ds.updateRecords.mockImplementationOnce((object: string, records: RecordUpdate[]) => new Promise((resolve) => { land = () => resolve(answer(object, records)); }));
    await paste(0, 'name', 'one\ntwo');
    await paste(0, 'stage', 'Won\nWon');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await paste(2, 'amount', '5\tWon');
    expect(await screen.findByText('Change Stage on 1 record?')).toBeInTheDocument();
    await act(async () => { land(); });
    expect(screen.queryByText('Change Stage on 2 records?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(await screen.findByText('Change Stage on 2 records?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(ds.store).toMatchObject({ d1: { stage: 'won' }, d2: { stage: 'won' }, d3: { stage: 'won', amount: 5 } }));
  });

  it('a question nobody is there to answer writes nothing and says so', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    const answer = ds.updateRecords.getMockImplementation()!;
    let land = () => {};
    ds.updateRecords.mockImplementationOnce((object: string, records: RecordUpdate[]) => new Promise((resolve) => { land = () => resolve(answer(object, records)); }));
    await paste(0, 'name', 'one\ntwo');
    await paste(0, 'stage', 'Won\nWon');
    cleanup();
    await act(async () => { land(); });
    await waitFor(() => expect(toasts.warning).toHaveBeenCalledWith('Nothing was changed'));
    expect(ds.updateRecords).toHaveBeenCalledTimes(1);
  });

  it('Undo counts a record whose field the server kept', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    await paste(0, 'amount', '1\n2');
    const { undo } = await told('success');
    ds.updateRecords.mockImplementationOnce(async (_object: string, records: RecordUpdate[]) =>
      records.map(({ id }, i) => ({ id, ok: true, record: { ...ds.store[id] }, ...(i === 0 ? { dropped: ['amount'] } : {}) })));
    await act(async () => { undo(); });
    expect((await told('warning')).title).toBe('Records undone: 1. Not undone: 1.');
  });

  it('leaves a related record\'s column as it was, and names it', async () => {
    const ds = makeDataSource();
    const { getObjectSchema } = ds;
    ds.getObjectSchema = async (name: string) => {
      if (name === 'account') return { name, fields: { id: { type: 'text' }, city: { type: 'text', label: 'City' } } };
      const deal = await getObjectSchema(name);
      return { ...deal, fields: { ...deal.fields, account: { type: 'lookup', label: 'Account', reference: 'account' } } };
    };
    for (const row of Object.values<any>(ds.store)) row.account = { id: 'a1', city: 'Oslo' };
    const { paste } = await renderGrid(ds, ['name', 'amount', 'account.city']);
    await screen.findAllByText('Oslo');
    await paste(0, 'amount', '1\tBergen\n2\tTromso');
    const { lines } = await told('warning');
    expect(sent(ds)).toEqual([['d1', { amount: 1 }], ['d2', { amount: 2 }]]);
    expect(lines).toContain('Read-only columns, skipped: Account › City');
  });

  it('says once what was left as it was and why, and names a read-only column', async () => {
    const ds = makeDataSource();
    const { paste, cell } = await renderGrid(ds);
    await paste(0, 'amount', '1\topen\tX\nabc\topen\tX\n666\topen\tX');
    const { title, lines } = await told('warning');
    expect(sent(ds)).toEqual([['d1', { amount: 1 }], ['d3', { amount: 666 }]]);
    expect(title).toBe('Records changed: 1. Cells left as they were: 2.');
    expect(lines).toContain('Amount is over the limit (cells: 1)');
    expect(lines).toContain('Read-only columns, skipped: Code');
    expect(lines.join(' ')).not.toMatch(/VALIDATION_FAILED/);
    expect(cell(1, 'amount')).toHaveTextContent('20');
    expect(cell(2, 'amount')).toHaveTextContent('30');
  });

  it('leaves a record someone else changed alone, and Undo leaves one changed since', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    ds.store.d2 = { ...ds.store.d2, amount: 777, updated_at: '2026-12-20T10:30:00.000Z' };
    await paste(0, 'amount', '1\n2\n3');
    const { lines, undo } = await told('warning');
    expect(ds.store.d2.amount).toBe(777);
    expect(lines).toEqual(['Someone else has just changed this record, so it was not overwritten (cells: 1)']);
    toasts.warning.mockClear();
    ds.store.d3 = { ...ds.store.d3, amount: 888, updated_at: '2026-12-20T12:00:00.000Z' };
    await act(async () => { undo(); });
    expect((await told('warning')).title).toBe('Records undone: 1. Not undone: 1.');
    expect([ds.store.d1.amount, ds.store.d2.amount, ds.store.d3.amount]).toEqual([10, 777, 888]);
  });

  it('asks about a state field once, and no cancels the other columns too', async () => {
    const ds = makeDataSource();
    const { paste } = await renderGrid(ds);
    await paste(0, 'amount', '1\tWon\n2\tWon\n3\tWon');
    expect(await screen.findByText('Change Stage on 3 records?')).toBeInTheDocument();
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(ds.updateRecords).not.toHaveBeenCalled();
    expect(toasts.warning).not.toHaveBeenCalled();

    await paste(0, 'amount', '1\tWon\n2\tWon\n3\tWon');
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    await told('success');
    expect(sent(ds)).toEqual([['d1', { amount: 1, stage: 'won' }], ['d2', { amount: 2, stage: 'won' }], ['d3', { amount: 3, stage: 'won' }]]);
  });

  it('skips a value that needs another field filled first and names that field', async () => {
    const ds = makeDataSource();
    ds.store.d2.reason = 'Price';
    const { paste } = await renderGrid(ds);
    await paste(0, 'amount', '1\tLost\n2\tLost');
    // Only the record that has its reason moves; the other keeps its stage and takes its amount.
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const { lines } = await told('warning');
    expect(sent(ds)).toEqual([['d1', { amount: 1 }], ['d2', { amount: 2, stage: 'lost' }]]);
    expect(lines).toEqual(['Fill in Loss Reason first (cells: 1)']);
  });
});
