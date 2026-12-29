/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's line grid saves with the versions it read
 * (objectstack#43203).
 *
 * Its batch carried no version, so of two people editing the same line the
 * second save answered 200 and the first person's value was gone. The double
 * is a stored parent and stored lines behind the server's `/batch` rules:
 * every versioned operation is judged before the first one writes, one stale
 * version refuses the whole batch with a 409 naming the operation and the
 * record's current version, and a write moves its record's version.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();

type Row = Record<string, any>;
interface Op { object: string; action: string; id?: string; data?: Row; expectedVersion?: string }

const schema = {
  childObject: 'po_line',
  relationshipField: 'po',
  parentObject: 'po',
  parentId: 'p1',
  columns: [{ name: 'amount', label: 'Amount', type: 'number' }],
} as any;
const withTotal = { ...schema, amountField: 'amount', totalField: 'total' };

function store() {
  let tick = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();
  const rows = new Map<string, Row>();
  const put = (object: string, row: Row) => rows.set(`${object}/${row.id}`, { ...row, updated_at: stamp() });
  const get = (object: string, id: string) => rows.get(`${object}/${id}`);
  const batchTransaction = vi.fn(async (ops: Op[]) => {
    ops.forEach((op, index) => {
      const current = op.id === undefined ? undefined : get(op.object, op.id)?.updated_at;
      if (op.expectedVersion !== undefined && op.expectedVersion !== current) {
        throw Object.assign(new Error('Record was modified by another user'), {
          code: 'CONCURRENT_UPDATE',
          httpStatus: 409,
          details: { code: 'CONCURRENT_UPDATE', currentVersion: current, failedOperation: { index, object: op.object } },
        });
      }
    });
    return {
      results: ops.map((op, index) => {
        if (op.action === 'delete') {
          rows.delete(`${op.object}/${op.id}`);
          return { id: op.id };
        }
        const id = op.id ?? `new${index}`;
        put(op.object, { ...get(op.object, id), ...op.data, id });
        return { ...get(op.object, id) };
      }),
    };
  });
  put('po', { id: 'p1', total: 30 });
  put('po_line', { id: 'l1', amount: 10, po: 'p1' });
  put('po_line', { id: 'l2', amount: 20, po: 'p1' });
  const lines = () => [...rows].filter(([k]) => k.startsWith('po_line/')).map(([, r]) => ({ ...r }));
  const dataSource: any = {
    getObjectSchema: vi.fn().mockResolvedValue(null),
    find: vi.fn(async () => ({ data: lines() })),
    batchTransaction,
  };
  return { dataSource, batchTransaction, put, get, opsOf: (n: number) => batchTransaction.mock.calls[n][0] };
}

function open(s: ReturnType<typeof store>, node: any = schema, page?: { recordId: string }) {
  const panel = <LineItemsPanel schema={node} />;
  return render(
    <SchemaRendererProvider dataSource={s.dataSource}>
      {page ? (
        <RecordContextProvider
          objectName="po"
          recordId={page.recordId}
          data={{ ...s.get('po', 'p1'), id: page.recordId }}
          dataSource={s.dataSource}
        >
          {panel}
        </RecordContextProvider>
      ) : panel}
    </SchemaRendererProvider>,
  );
}

const amounts = (el: HTMLElement) => within(el).getAllByLabelText('Amount') as HTMLInputElement[];
const saveIn = (el: HTMLElement) => within(el).getByRole('button', { name: /^(Save|Saving…)$/, hidden: true }) as HTMLButtonElement;
const ready = (el: HTMLElement) => waitFor(() => expect(amounts(el)[0].value).toBe('10'));
const edit = (el: HTMLElement, row: number, value: string) =>
  act(async () => { fireEvent.change(amounts(el)[row], { target: { value } }); });
const click = (button: HTMLElement) => act(async () => { fireEvent.click(button); });

describe('the line grid saves with the versions it read (objectstack#43203)', () => {
  it('two sessions edit one line: the second save opens the conflict dialog, and the first value stays until Overwrite', async () => {
    const s = store();
    const a = open(s);
    const b = open(s);
    await ready(a.container);
    await ready(b.container);
    const read = s.get('po_line', 'l1')!.updated_at;

    await edit(b.container, 0, '77');
    await click(saveIn(b.container));
    await waitFor(() => expect(s.get('po_line', 'l1')!.amount).toBe(77));
    const theirs = s.get('po_line', 'l1')!.updated_at;

    await edit(a.container, 0, '15');
    await click(saveIn(a.container));
    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    expect(s.opsOf(1)).toEqual([
      { object: 'po_line', action: 'update', id: 'l1', data: { amount: 15 }, expectedVersion: read },
    ]);
    expect(s.get('po_line', 'l1')!.amount).toBe(77);

    await click(screen.getByRole('button', { name: 'Overwrite' }));
    await waitFor(() => expect(s.get('po_line', 'l1')!.amount).toBe(15));
    expect(s.opsOf(2)[0].expectedVersion).toBe(theirs);
    await waitFor(() => expect(saveIn(a.container).disabled).toBe(true));
    expect(screen.queryByText('Save conflict')).toBeNull();
  });

  it('Keep editing writes nothing, reloads nothing and keeps the edited line', async () => {
    const s = store();
    const { container } = open(s);
    await ready(container);
    s.put('po_line', { id: 'l1', amount: 77, po: 'p1' });

    await edit(container, 0, '15');
    await click(saveIn(container));
    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    await click(screen.getByRole('button', { name: 'Keep editing' }));

    await waitFor(() => expect(saveIn(container).disabled).toBe(false));
    expect(s.batchTransaction).toHaveBeenCalledTimes(1);
    expect(s.dataSource.find).toHaveBeenCalledTimes(1);
    expect(amounts(container)[0].value).toBe('15');
    expect(s.get('po_line', 'l1')!.amount).toBe(77);
  });

  it('a removed line another session changed opens the dialog instead of being deleted', async () => {
    const s = store();
    const { container } = open(s);
    await ready(container);
    const read = s.get('po_line', 'l1')!.updated_at;
    s.put('po_line', { id: 'l1', amount: 77, po: 'p1' });

    await click(within(container).getAllByRole('button', { name: /remove|delete/i })[0]);
    await click(saveIn(container));
    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    expect(s.opsOf(0)).toEqual([{ object: 'po_line', action: 'delete', id: 'l1', expectedVersion: read }]);
    expect(s.get('po_line', 'l1')!.amount).toBe(77);
  });

  it('a second save after a failed reload sends the version the first save returned', async () => {
    const s = store();
    const { container } = open(s);
    await ready(container);

    s.dataSource.find.mockRejectedValueOnce(new Error('offline'));
    await edit(container, 0, '15');
    await click(saveIn(container));
    await waitFor(() => expect(within(container).getByText('offline')).toBeTruthy());
    const written = s.get('po_line', 'l1')!.updated_at;

    await edit(container, 0, '16');
    await click(saveIn(container));
    await waitFor(() => expect(s.get('po_line', 'l1')!.amount).toBe(16));
    expect(s.opsOf(1)[0].expectedVersion).toBe(written);
    expect(screen.queryByText('Save conflict')).toBeNull();
  });

  it('the parent total carries the version of the page\'s record', async () => {
    const s = store();
    const { container } = open(s, withTotal, { recordId: 'p1' });
    await ready(container);
    const read = s.get('po', 'p1')!.updated_at;
    s.put('po', { id: 'p1', total: 99 });

    await edit(container, 0, '15');
    await click(saveIn(container));
    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    expect(s.opsOf(0)[0]).toEqual({ object: 'po', action: 'update', id: 'p1', data: { total: 35 }, expectedVersion: read });
    expect(s.get('po', 'p1')!.total).toBe(99);
    expect(s.get('po_line', 'l1')!.amount).toBe(10);
  });

  it('a page record that is not the parent lends the total no version', async () => {
    const s = store();
    const { container } = open(s, withTotal, { recordId: 'other' });
    await ready(container);

    await edit(container, 0, '15');
    await click(saveIn(container));
    await waitFor(() => expect(s.get('po', 'p1')!.total).toBe(35));
    expect(s.opsOf(0)[0]).toEqual({ object: 'po', action: 'update', id: 'p1', data: { total: 35 } });
  });
});
