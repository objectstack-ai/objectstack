/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45443 — Undo after a bulk update puts back what the records held.
 *
 * Undo used to take the old values from the list's rows. A field no column
 * shows is missing from those rows, so Undo sent an empty update and reported
 * "Succeeded 3 / 3"; a lookup column arrives as the whole related record, so
 * Undo sent that record and every row was refused.
 *
 * The run now reads the prior values from the server before it writes. The
 * double below is a small server: it projects by `$select`, stores ids in a
 * lookup and refuses anything else there, and serves a file as its details.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { BulkActionDef } from '@object-ui/types';
import { BulkActionDialog } from '../components/BulkActionDialog';
import { useBulkExecutor } from '../hooks/useBulkExecutor';

afterEach(() => cleanup());

type Row = Record<string, unknown>;

const FIELDS = {
  title: { type: 'text' },
  priority: { type: 'select' },
  hours: { type: 'number' },
  account: { type: 'lookup', reference: 'account' },
  team: { type: 'user', multiple: true },
  brief: { type: 'file' },
  pin: { type: 'secret' },
  phone: { type: 'text', maskingRule: { type: 'phone' } },
};

const STORED: Row[] = [
  { id: 't1', title: 'One', priority: 'low', hours: 3, account: 'a1', team: ['u1', 'u2'], brief: 'file_1', pin: '******', phone: '138****5678' },
  { id: 't2', title: 'Two', priority: 'high', hours: null, account: 'a2', team: [], brief: null, pin: '******', phone: '139****0000' },
];

/** The list's rows: the columns are the title and the account, expanded. */
const LIST_ROWS: Row[] = [
  { id: 't1', title: 'One', account: { id: 'a1', name: 'Acme' }, team: [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Bo' }] },
  { id: 't2', title: 'Two', account: { id: 'a2', name: 'Globex' }, team: [] },
];

function makeServer() {
  const store = new Map(STORED.map((row) => [String(row.id), { ...row }]));
  const refuse = new Set<string>();
  const find = vi.fn(async (_resource: string, query?: Row) => {
    const ids = (query?.$filter as { id: { $in: string[] } }).id.$in;
    const select = query?.$select as string[];
    return {
      data: ids.filter((id) => store.has(id)).map((id) => {
        const row = Object.fromEntries(select.map((key) => [key, store.get(id)![key]]));
        if (typeof row.brief === 'string') row.brief = { id: row.brief, name: 'brief.pdf', url: `/files/${row.brief}` };
        return row;
      }),
    };
  });
  const update = vi.fn(async (_resource: string, id: string, patch: Row) => {
    if (refuse.has(id)) throw new Error(`${id} is locked`);
    for (const key of ['account', 'brief']) {
      if (patch[key] && typeof patch[key] !== 'string') throw new Error(`${key} has an invalid value`);
    }
    Object.assign(store.get(id)!, patch);
    return {};
  });
  const read = (field: string) => [...store.values()].map((row) => row[field]);
  return { store, refuse, find, update, read, dataSource: { find, update, delete: vi.fn() } };
}

const change = (patch: Row): BulkActionDef => ({ name: 'change', operation: 'update', patch }) as BulkActionDef;

function executor(dataSource: Parameters<typeof useBulkExecutor>[0]['dataSource']) {
  const { result } = renderHook(() => useBulkExecutor({ resource: 'task', dataSource, objectFields: FIELDS as never }));
  return {
    get current() { return result.current; },
    run: (patch: Row, rows: Row[] = LIST_ROWS) => act(async () => { await result.current.run(change(patch), rows, {}); }),
    undo: () => act(async () => { await result.current.undo(); }),
    retry: (id: string) => act(async () => { await result.current.retry(id); }),
  };
}

describe('Undo restores what the records held before a bulk update (objectstack#45443)', () => {
  it.each([
    ['a field the list did not load', { priority: 'urgent' }, 'priority'],
    ['a lookup the list shows as the related record', { account: 'a9' }, 'account'],
    ['a multi-value lookup', { team: ['u9'] }, 'team'],
    ['a plain column', { title: 'Same title' }, 'title'],
    ['a file', { brief: 'file_9' }, 'brief'],
  ])('%s', async (_name, patch, field) => {
    const server = makeServer();
    const before = server.read(field);
    const exec = executor(server.dataSource);

    await exec.run(patch);
    expect(server.read(field)).not.toEqual(before);
    expect(exec.current.undoable).toBe(true);

    await exec.undo();
    expect(server.read(field)).toEqual(before);
    expect(exec.current.result).toMatchObject({ total: 2, succeeded: 2, failed: 0 });
    expect(exec.current.undoable).toBe(false);
  });

  it('restores every field of a change when the list loaded only one of them, an empty one included', async () => {
    const server = makeServer();
    const exec = executor(server.dataSource);

    await exec.run({ title: 'Same title', hours: 8 });
    await exec.undo();

    expect(server.update).toHaveBeenCalledWith('task', 't2', { title: 'Two', hours: null });
    expect(server.read('hours')).toEqual([3, null]);
  });

  it('reads the selected records once, unexpanded, before the first write', async () => {
    const server = makeServer();
    const exec = executor(server.dataSource);
    await exec.run({ account: 'a9' });

    expect(server.find).toHaveBeenCalledTimes(1);
    expect(server.find).toHaveBeenCalledWith('task', {
      $select: ['id', 'account'],
      $filter: { id: { $in: ['t1', 't2'] } },
      $top: 2,
      $count: false,
    });
    expect(server.find.mock.invocationCallOrder[0]).toBeLessThan(server.update.mock.invocationCallOrder[0]);
  });

  it('a run over more records than one read names reads them all', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({ id: `r${i}` }));
    const find = vi.fn(async (_resource: string, query?: Row) =>
      (query?.$filter as { id: { $in: string[] } }).id.$in.map((id) => ({ id, priority: `was-${id}` })));
    const update = vi.fn(async () => ({}));
    const exec = executor({ find, update, delete: vi.fn() });

    await exec.run({ priority: 'urgent' }, rows);
    expect(find).toHaveBeenCalledTimes(3);
    update.mockClear();
    await exec.undo();
    expect(update).toHaveBeenCalledTimes(450);
    expect(update).toHaveBeenCalledWith('task', 'r449', { priority: 'was-r449' });
  });

  it('a delete reads nothing', async () => {
    const server = makeServer();
    const { result } = renderHook(() => useBulkExecutor({ resource: 'task', dataSource: server.dataSource }));
    await act(async () => { await result.current.run({ name: 'rm', operation: 'delete' } as BulkActionDef, LIST_ROWS, {}); });
    expect(server.find).not.toHaveBeenCalled();
    expect(result.current.undoable).toBe(false);
  });
});

describe('no Undo when a prior value is not known (objectstack#45443)', () => {
  it.each([
    ['a secret, read back as a placeholder', { pin: '1234' }],
    ['a masked value', { phone: '13700000000' }],
  ])('%s', async (_name, patch) => {
    const server = makeServer();
    const exec = executor(server.dataSource);
    await exec.run(patch);
    expect(exec.current.result?.succeeded).toBe(2);
    expect(exec.current.undoable).toBe(false);

    server.update.mockClear();
    await exec.undo();
    expect(server.update).not.toHaveBeenCalled();
  });

  it('one record the read did not answer', async () => {
    const server = makeServer();
    server.find.mockResolvedValueOnce({ data: [{ id: 't1', priority: 'low' }] });
    const exec = executor(server.dataSource);
    await exec.run({ priority: 'urgent' });
    expect(exec.current.undoable).toBe(false);
  });

  it('a failed read never blocks the update, and the list row stands in only for what it holds', async () => {
    const server = makeServer();
    server.find.mockRejectedValue(new Error('offline'));
    const exec = executor(server.dataSource);

    await exec.run({ priority: 'urgent' });
    expect(exec.current.result?.succeeded).toBe(2);
    expect(exec.current.undoable).toBe(false);

    await exec.run({ account: 'a9' });
    expect(exec.current.undoable).toBe(true);
    await exec.undo();
    expect(server.read('account')).toEqual(['a1', 'a2']);
  });
});

describe('Retry around an Undo (objectstack#45443)', () => {
  it('after an undo, Retry restores the record and never repeats the change', async () => {
    const server = makeServer();
    const exec = executor(server.dataSource);
    await exec.run({ priority: 'urgent' });

    server.refuse.add('t2');
    await exec.undo();
    expect(exec.current.result).toMatchObject({ succeeded: 1, failed: 1, errors: [{ id: 't2', error: 't2 is locked' }] });

    server.refuse.clear();
    await exec.retry('t2');
    expect(server.read('priority')).toEqual(['low', 'high']);
    expect(exec.current.result).toMatchObject({ succeeded: 2, failed: 0, errors: [] });
    expect(exec.current.undoable).toBe(false);
  });

  it('a record written by a Retry after the run is undone with the others', async () => {
    const server = makeServer();
    server.refuse.add('t2');
    const exec = executor(server.dataSource);
    await exec.run({ priority: 'urgent' });
    server.refuse.clear();
    await exec.retry('t2');
    expect(server.read('priority')).toEqual(['urgent', 'urgent']);

    await exec.undo();
    expect(server.read('priority')).toEqual(['low', 'high']);
  });
});

describe('the Undo button (objectstack#45443)', () => {
  async function runDialog(patch: Row) {
    const server = makeServer();
    render(
      <BulkActionDialog
        def={{ ...change(patch), label: 'Change' }}
        rows={LIST_ROWS}
        resource="task"
        dataSource={server.dataSource}
        objectDef={{ name: 'task', nameField: 'title', fields: FIELDS }}
        objectFields={FIELDS as never}
        open
        onClose={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }));
    expect(await screen.findByText(/Succeeded 2 \/ 2/)).toBeInTheDocument();
    return server;
  }

  it('is offered for a field the list did not load, and restores it', async () => {
    const server = await runDialog({ priority: 'urgent' });
    fireEvent.click(screen.getByTestId('bulk-undo-button'));
    expect(await screen.findByText(/Undone — .*Succeeded 2 \/ 2/)).toBeInTheDocument();
    expect(server.read('priority')).toEqual(['low', 'high']);
    await waitFor(() => expect(screen.queryByTestId('bulk-undo-button')).not.toBeInTheDocument());
  });

  it('is not offered when the old values cannot be read', async () => {
    await runDialog({ pin: '1234' });
    expect(screen.queryByTestId('bulk-undo-button')).not.toBeInTheDocument();
  });
});
