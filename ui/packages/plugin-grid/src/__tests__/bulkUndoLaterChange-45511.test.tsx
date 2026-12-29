/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45511 — Undo after a bulk update leaves a record someone changed
 * since the run alone.
 *
 * Undo wrote the old values with no version, so a value another person had
 * entered after the run was replaced and the record was counted as undone. It
 * now names the version the run left each record at, and the double below
 * refuses a stale one the way the server does.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { BulkActionDef } from '@object-ui/types';
import { BulkActionDialog } from '../components/BulkActionDialog';
import { useBulkExecutor } from '../hooks/useBulkExecutor';

afterEach(() => cleanup());

type Row = Record<string, unknown>;

const RAISE = { name: 'raise', label: 'Raise', operation: 'update', patch: { priority: 'urgent' } } as BulkActionDef;
const ROWS: Row[] = [{ id: 't1', title: 'One' }, { id: 't2', title: 'Two' }, { id: 't3', title: 'Three' }];

/** `versioned: false` is an object without timestamps: no answer carries a version. */
function makeServer({ versioned = true, bulk = true } = {}) {
  let clock = 0;
  const stamp = () => (versioned ? { updated_at: `v${(clock += 1)}` } : {});
  const store = new Map<string, Row>(ROWS.map((row) => [String(row.id), { ...row, priority: `was-${row.id}`, ...stamp() }]));
  const refuse = new Map<string, string>();
  const write = (id: string, patch: Row): Row => {
    const record = { ...store.get(id)!, ...patch, ...stamp() };
    store.set(id, record);
    return { ...record };
  };
  const update = vi.fn(async (_resource: string, id: string, patch: Row, opts?: { ifMatch?: string }) => {
    if (refuse.has(id)) throw new Error(refuse.get(id));
    if (opts?.ifMatch && opts.ifMatch !== store.get(id)!.updated_at) {
      throw Object.assign(new Error(`Record task/${id} was modified by another user`), { code: 'CONCURRENT_UPDATE' });
    }
    return write(id, patch);
  });
  const bulkUpdate = vi.fn(async (_resource: string, ids: ReadonlyArray<string>, patch: Row) => {
    const written = ids.filter((id) => !refuse.has(id)).map((id) => write(id, patch));
    return {
      succeeded: written.length,
      errors: ids.filter((id) => refuse.has(id)).map((id) => ({ id, error: refuse.get(id)! })),
      ...(versioned ? { versions: Object.fromEntries(written.map((row) => [String(row.id), String(row.updated_at)])) } : {}),
    };
  });
  const find = vi.fn(async () => ({ data: [...store.values()].map((row) => ({ id: row.id, priority: row.priority })) }));
  return {
    refuse, update, write,
    priorities: () => [...store.values()].map((row) => row.priority),
    dataSource: { find, update, delete: vi.fn(), ...(bulk ? { bulkUpdate } : {}) },
  };
}

function executor(server: ReturnType<typeof makeServer>) {
  const { result } = renderHook(() => useBulkExecutor({ resource: 'task', dataSource: server.dataSource }));
  return {
    get result() { return result.current.result; },
    run: () => act(async () => { await result.current.run(RAISE, ROWS, {}); }),
    undo: () => act(async () => { await result.current.undo(); }),
    retry: (id: string) => act(async () => { await result.current.retry(id); }),
  };
}

describe('bulk Undo and a later change by someone else (objectstack#45511)', () => {
  it.each([['one request for all records', true], ['one request per record', false]])(
    'keeps the later value and restores the others: %s',
    async (_name, bulk) => {
      const server = makeServer({ bulk });
      const exec = executor(server);
      await exec.run();
      server.write('t2', { priority: 'someone-else' });

      await exec.undo();
      expect(server.priorities()).toEqual(['was-t1', 'someone-else', 'was-t3']);
      expect(exec.result).toMatchObject({ total: 3, succeeded: 2, failed: 1, errors: [{ id: 't2', changedSince: true }] });
    },
  );

  it('a change to another field of the record counts too', async () => {
    const server = makeServer();
    const exec = executor(server);
    await exec.run();
    server.write('t2', { title: 'Two, renamed' });
    await exec.undo();
    expect(exec.result?.errors).toMatchObject([{ id: 't2', changedSince: true }]);
  });

  it('a record written by a Retry is guarded by the version that Retry left it at', async () => {
    const server = makeServer();
    server.refuse.set('t2', 'Locked');
    const exec = executor(server);
    await exec.run();
    server.refuse.clear();
    await exec.retry('t2');
    await exec.undo();
    expect(exec.result).toMatchObject({ succeeded: 3, failed: 0 });
    expect(server.priorities()).toEqual(['was-t1', 'was-t2', 'was-t3']);
  });

  it('a restore that failed for another reason is still guarded when it is retried', async () => {
    const server = makeServer();
    const exec = executor(server);
    await exec.run();
    server.refuse.set('t2', 'Locked');
    await exec.undo();
    expect(exec.result?.errors).toEqual([{ id: 't2', error: 'Locked' }]);

    server.refuse.clear();
    server.write('t2', { priority: 'someone-else' });
    await exec.retry('t2');
    expect(server.priorities()[1]).toBe('someone-else');
    expect(exec.result).toMatchObject({ succeeded: 2, failed: 1, errors: [{ id: 't2', changedSince: true }] });
  });

  it('a record with no known version is restored without one', async () => {
    const server = makeServer({ versioned: false });
    const exec = executor(server);
    await exec.run();
    await exec.undo();
    expect(server.update.mock.calls).toEqual(ROWS.map(({ id }) => ['task', id, { priority: `was-${id}` }]));
    expect(exec.result).toMatchObject({ succeeded: 3, failed: 0 });
  });

  it('the dialog says the record kept its latest values, and offers no Retry for it', async () => {
    const server = makeServer();
    render(
      <BulkActionDialog
        def={RAISE}
        rows={ROWS}
        resource="task"
        dataSource={server.dataSource}
        objectDef={{ name: 'task', nameField: 'title', fields: { title: { type: 'text' } } }}
        open
        onClose={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }));
    const undo = await screen.findByTestId('bulk-undo-button');
    server.write('t2', { priority: 'someone-else' });
    fireEvent.click(undo);

    const row = await screen.findByTestId('bulk-error-row-t2');
    expect(row).toHaveTextContent('Two: This record was changed after that action, so its latest values were kept.');
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(/Succeeded 2 \/ 3/)).toBeInTheDocument();
  });
});
