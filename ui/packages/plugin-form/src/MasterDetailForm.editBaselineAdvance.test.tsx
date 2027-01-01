/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A master-detail EDIT form that stays mounted after a save diffs its next
 * save against the child rows as they now stand on the server, not as first
 * read (objectui#10564).
 *
 * The child-row twin of the parent-record baseline advance (objectui#10156,
 * `advanceLoadedRecord`). Every row drives the real `MasterDetailForm` with the
 * real line-item grid, and a host `onSuccess` that stays on the form — the
 * only kind of host for which a second save from the same mounted form exists.
 *
 * The batch double answers the way the `batchTransaction` contract says a
 * server does: `results` index-aligned with the operations, a create echoing
 * the written record with the id the server minted.
 *
 * Two of these rows cannot go red on the pre-fix component, and are here for
 * the fix, not for the defect: a FAILED save must leave both baselines where
 * they were (a baseline that advanced on a write that did not land would drop
 * that write from the retry), and create mode's reset is the control.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor, fireEvent, screen, act } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { subscribeDataChanges } from '@object-ui/react';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();

const PO_SCHEMA = { name: 'po', fields: { ref: { type: 'text', label: 'Ref' } } };
const LINE_SCHEMA = {
  name: 'po_line',
  fields: {
    qty: { type: 'number', label: 'Qty' },
    slip: { type: 'file', label: 'Slip' },
    photos: { type: 'image', label: 'Photos', multiple: true },
    po: { type: 'master_detail', label: 'PO', reference: 'po' },
  },
};

type Op = { object: string; action?: string; id?: string; data?: Record<string, any> };

/**
 * A batch that answers per the contract: creates echo the written record under
 * a freshly minted id, updates echo the record, deletes echo `true`.
 */
function echoBatch() {
  let minted = 0;
  return vi.fn(async (ops: Op[]) => ({
    results: ops.map((op) => {
      if (op.action === 'create') return { id: `new${++minted}`, ...op.data };
      if (op.action === 'delete') return true;
      return { id: op.id, ...op.data };
    }),
  }));
}

function renderForm(opts: {
  mode?: 'create' | 'edit';
  lines?: Record<string, any>[];
  batchTransaction?: any;
  ds?: Record<string, any>;
}) {
  const mode = opts.mode ?? 'edit';
  const lines = opts.lines ?? [];
  // A host that keeps the form mounted after the save (no navigation).
  const onSuccess = vi.fn();
  const onError = vi.fn();
  const ds: any = {
    getObjectSchema: vi.fn(async (o: string) => (o === 'po_line' ? LINE_SCHEMA : PO_SCHEMA)),
    findOne: vi.fn().mockResolvedValue({ id: 'po1', ref: 'PO-1' }),
    find: vi.fn(async (o: string) => ({ data: o === 'po_line' ? lines.map((l) => ({ ...l })) : [] })),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    ...(opts.batchTransaction ? { batchTransaction: opts.batchTransaction } : {}),
    ...opts.ds,
  };
  const view = render(
    <MasterDetailForm
      schema={{
        objectName: 'po',
        mode,
        ...(mode === 'edit' ? { recordId: 'po1' } : {}),
        fields: ['ref'],
        onSuccess,
        onError,
        details: [
          {
            childObject: 'po_line',
            relationshipField: 'po',
            columns: [{ name: 'qty', label: 'Qty', type: 'number' } as any],
          },
        ],
      } as any}
      dataSource={ds}
    />,
  );
  return { ...view, ds, onSuccess, onError };
}

const saveButton = () => screen.getByTestId('md-form-submit') as HTMLButtonElement;
const qtyInputs = () => screen.queryAllByLabelText('Qty') as HTMLInputElement[];
/** Press the grid's Add: the grid draws no trailing entry row (objectstack#35507). */
const addLine = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('line-items-add'));
  });
};

/** The parent form has its values and the stored lines have landed. */
async function ready(container: HTMLElement, mode: 'create' | 'edit', storedLines: number) {
  await waitFor(() => {
    const ref = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
    if (!ref) throw new Error('parent form not ready');
    if (mode === 'edit' && ref.value !== 'PO-1') throw new Error('parent record not loaded');
  });
  // The grid is drawn, with every stored line (and no entry row below them).
  await waitFor(() => expect(screen.getByTestId('line-items-add')).toBeTruthy());
  await waitFor(() => expect(qtyInputs()).toHaveLength(storedLines));
  await waitFor(() => expect(saveButton().disabled).toBe(false));
}

const change = async (el: HTMLElement, value: string) => {
  await act(async () => {
    fireEvent.change(el, { target: { value } });
  });
};

/** Press Save and wait until the attempt has settled, whatever its outcome. */
async function save(calls: () => number) {
  const before = calls();
  await act(async () => {
    fireEvent.click(saveButton());
  });
  await waitFor(() => expect(calls()).toBeGreaterThan(before));
  await waitFor(() => expect(saveButton().disabled).toBe(false));
}

/** The child operations of the batch sent on save number `n` (0-based). */
const childOps = (batch: any, n: number): Op[] => (batch.mock.calls[n][0] as Op[]).filter((op) => op.object === 'po_line');

describe('a mounted master-detail edit form: the next save diffs against what the last save wrote', () => {
  it('a row the first save created is not created again, and a later edit updates it by its new id', async () => {
    const batch = echoBatch();
    const { container, onSuccess } = renderForm({ batchTransaction: batch });
    await ready(container, 'edit', 0);

    await addLine();
    await change(qtyInputs()[0], '5');
    await save(() => batch.mock.calls.length);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(childOps(batch, 0)).toEqual([
      { object: 'po_line', action: 'create', data: { qty: 5, po: 'po1' } },
    ]);

    // Nothing changed: nothing is sent at all — not a second create.
    await save(() => onSuccess.mock.calls.length);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(qtyInputs()).toHaveLength(1); // the one line

    // The created row carries the server's id now: editing it is an update.
    await change(qtyInputs()[0], '6');
    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 1)).toEqual([
      { object: 'po_line', action: 'update', id: 'new1', data: { qty: 6 } },
    ]);
  });

  it('a cell changed and then changed back to its first-read value is written, not dropped', async () => {
    const batch = echoBatch();
    const { container } = renderForm({
      batchTransaction: batch,
      lines: [{ id: 'L1', qty: 1, po: 'po1' }],
    });
    await ready(container, 'edit', 1);
    expect(qtyInputs()[0].value).toBe('1');

    await change(qtyInputs()[0], '2');
    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 0)).toEqual([
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 2 } },
    ]);

    await change(qtyInputs()[0], '1');
    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 1)).toEqual([
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 1 } },
    ]);
  });

  it('a line copied with its files writes their ids, once (objectstack#47935)', async () => {
    const served = (id: string) => ({ id, name: `${id}.pdf`, size: 5, mimeType: 'application/pdf', url: `/files/${id}` });
    const batch = echoBatch();
    const { container, onSuccess } = renderForm({
      batchTransaction: batch,
      lines: [{ id: 'L1', qty: 1, po: 'po1', slip: served('f1'), photos: [served('p1'), { id: 'p2', metadataRefused: true }] }],
    });
    await ready(container, 'edit', 1);

    await act(async () => {
      fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    });
    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 0)).toEqual([
      { object: 'po_line', action: 'create', data: { qty: 1, slip: 'f1', photos: ['p1', 'p2'], po: 'po1' } },
    ]);

    // Nothing changed: no second copy.
    await save(() => onSuccess.mock.calls.length);
    expect(batch).toHaveBeenCalledTimes(1);

    // And the copy is the row it became: an edit of it leaves its files out.
    await change(qtyInputs()[1], '6');
    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 1)).toEqual([
      { object: 'po_line', action: 'update', id: 'new1', data: { qty: 6 } },
    ]);
  });

  it('a created row edited while its save was in flight is not duplicated: the next save replaces the created record', async () => {
    const echo = echoBatch();
    let land: () => void = () => {};
    const batch = vi.fn(async (ops: Op[]) => {
      if (batch.mock.calls.length === 1) await new Promise<void>((r) => { land = r; });
      return echo(ops);
    });
    const { container, onSuccess } = renderForm({ batchTransaction: batch });
    await ready(container, 'edit', 0);

    await addLine();
    await change(qtyInputs()[0], '5');
    await act(async () => {
      fireEvent.click(saveButton());
    });
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(1));
    await change(qtyInputs()[0], '8'); // the batch has not answered yet
    await act(async () => {
      land();
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().disabled).toBe(false));

    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 1)).toEqual([
      { object: 'po_line', action: 'create', data: { qty: 8, po: 'po1' } },
      { object: 'po_line', action: 'delete', id: 'new1' },
    ]);
  });

  it('a row the first save deleted is not deleted again', async () => {
    const batch = echoBatch();
    const { container, onSuccess } = renderForm({
      batchTransaction: batch,
      lines: [
        { id: 'L1', qty: 1, po: 'po1' },
        { id: 'L2', qty: 2, po: 'po1' },
      ],
    });
    await ready(container, 'edit', 2);

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Remove row' })[1]);
    });
    await save(() => batch.mock.calls.length);
    expect(childOps(batch, 0)).toEqual([{ object: 'po_line', action: 'delete', id: 'L2' }]);

    await save(() => onSuccess.mock.calls.length);
    expect(batch).toHaveBeenCalledTimes(1);
  });
});

describe('a FAILED save advances neither baseline: the retry carries every operation again', () => {
  it('a refused batch: the retry sends the same parent and child operations', async () => {
    const echo = echoBatch();
    const batch = vi.fn(async (ops: Op[]) => {
      if (batch.mock.calls.length === 1) throw new Error('BATCH_ERROR: rolled back');
      return echo(ops);
    });
    const { container, onSuccess, onError } = renderForm({
      batchTransaction: batch,
      lines: [{ id: 'L1', qty: 1, po: 'po1' }],
    });
    await ready(container, 'edit', 1);

    await change(container.querySelector('input[name="ref"]') as HTMLElement, 'PO-2');
    await change(qtyInputs()[0], '2');
    await addLine();
    await change(qtyInputs()[1], '7');
    await save(() => batch.mock.calls.length);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    const first = batch.mock.calls[0][0];
    expect(first).toEqual([
      { object: 'po', action: 'update', id: 'po1', data: { ref: 'PO-2' } },
      { object: 'po_line', action: 'create', data: { qty: 7, po: 'po1' } },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 2 } },
    ]);

    // The retry is the same batch: nothing was taken as written.
    await save(() => batch.mock.calls.length);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[1][0]).toEqual(first);

    // And once the retry has landed, a third save has nothing left to write.
    await save(() => onSuccess.mock.calls.length);
    expect(batch).toHaveBeenCalledTimes(2);
  });

  it('a partially applied save (no atomic endpoint: the parent write landed, a child write failed) advances neither', async () => {
    let failChildCreate = true;
    let minted = 0;
    const create = vi.fn(async (object: string, data: any) => {
      if (object === 'po_line' && failChildCreate) {
        failChildCreate = false;
        throw new Error('child create failed');
      }
      return { id: `new${++minted}`, ...data };
    });
    const update = vi.fn(async (_o: string, id: string, data: any) => ({ id, ...data }));
    const del = vi.fn(async () => true);
    // No `batchTransaction`: the emulation runs the operations one by one.
    const { container, onSuccess, onError } = renderForm({
      lines: [{ id: 'L1', qty: 1, po: 'po1' }],
      ds: { create, update, delete: del },
    });
    await ready(container, 'edit', 1);

    await change(container.querySelector('input[name="ref"]') as HTMLElement, 'PO-2');
    await change(qtyInputs()[0], '2');
    await addLine();
    await change(qtyInputs()[1], '7');
    await save(() => create.mock.calls.length);
    expect(onError).toHaveBeenCalledTimes(1);
    // The parent write went through before the child create failed.
    expect(update.mock.calls).toEqual([['po', 'po1', { ref: 'PO-2' }]]);

    await save(() => create.mock.calls.length);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    // The retry re-sends the parent write AND both child writes.
    expect(update.mock.calls.slice(1)).toEqual([
      ['po', 'po1', { ref: 'PO-2' }],
      ['po_line', 'L1', { qty: 2 }],
    ]);
    expect(create.mock.calls[1]).toEqual(['po_line', { qty: 7, po: 'po1' }]);
  });
});

describe('create mode is unchanged (control)', () => {
  it('a successful create still empties the lines and the header for the next entry', async () => {
    const batch = echoBatch();
    const { container, onSuccess } = renderForm({ mode: 'create', batchTransaction: batch });
    await ready(container, 'create', 0);
    await addLine();

    await change(container.querySelector('input[name="ref"]') as HTMLElement, 'PO-9');
    await change(qtyInputs()[0], '5');
    await save(() => batch.mock.calls.length);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toEqual([
      { object: 'po', action: 'create', data: { ref: 'PO-9' } },
      { object: 'po_line', action: 'create', data: { qty: 5, po: { $ref: 0 } } },
    ]);

    // Lines back to none, header cleared.
    await waitFor(() => expect(qtyInputs()).toHaveLength(0));
    await waitFor(() =>
      expect((container.querySelector('input[name="ref"]') as HTMLInputElement).value).toBe(''),
    );

    // The next entry is a new document: its create carries no line.
    await change(container.querySelector('input[name="ref"]') as HTMLElement, 'PO-10');
    await save(() => batch.mock.calls.length);
    expect(batch.mock.calls[1][0]).toEqual([
      { object: 'po', action: 'create', data: { ref: 'PO-10' } },
    ]);
  });
});

/**
 * objectstack#42729 — the batch carries each record's version, so a stale save
 * of a form with child rows is refused instead of overwriting a newer one.
 * The double refuses the way the server's `/batch` does: one 409
 * CONCURRENT_UPDATE for the whole batch, its body (the client's `details`)
 * naming the refused operation and the record's current version.
 */
describe('a master-detail edit save carries each record\'s version, and a stale one opens the conflict dialog (objectstack#42729)', () => {
  const PARENT_READ = '2026-01-01T00:00:00.000Z';
  const LINE_READ = '2026-01-01T00:00:01.000Z';
  const THEIRS = '2026-01-02T00:00:00.000Z';

  const conflict = (index: number, object: string) => Object.assign(new Error('Record was modified by another user'), {
    code: 'CONCURRENT_UPDATE',
    httpStatus: 409,
    details: { code: 'CONCURRENT_UPDATE', currentVersion: THEIRS, failedOperation: { index, object } },
  });

  function renderVersioned(batchTransaction: any) {
    return renderForm({
      batchTransaction,
      lines: [{ id: 'L1', qty: 1, po: 'po1', updated_at: LINE_READ }],
      ds: { findOne: vi.fn().mockResolvedValue({ id: 'po1', ref: 'PO-1', updated_at: PARENT_READ }) },
    });
  }

  const refInput = (container: HTMLElement) => container.querySelector('input[name="ref"]') as HTMLInputElement;
  const opsOf = (batch: any, n: number): Op[] => batch.mock.calls[n][0];

  it('the parent is stale: the dialog opens, nothing is reported saved, and Overwrite resends with the version the 409 named', async () => {
    const echo = echoBatch();
    const batch = vi.fn(async (ops: Op[]) => {
      if (batch.mock.calls.length === 1) throw conflict(0, 'po');
      return echo(ops);
    });
    const { container, onSuccess, onError } = renderVersioned(batch);
    await ready(container, 'edit', 1);

    await change(refInput(container), 'PO-2');
    await change(qtyInputs()[0], '9');
    await act(async () => { fireEvent.click(saveButton()); });
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(1));
    expect(opsOf(batch, 0)).toEqual([
      { object: 'po', action: 'update', id: 'po1', data: { ref: 'PO-2' }, expectedVersion: PARENT_READ },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 9 }, expectedVersion: LINE_READ },
    ]);

    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Overwrite' })); });
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
    expect(opsOf(batch, 1)).toEqual([
      { object: 'po', action: 'update', id: 'po1', data: { ref: 'PO-2' }, expectedVersion: THEIRS },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 9 }, expectedVersion: LINE_READ },
    ]);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it('a child row is stale: Keep editing writes nothing more, keeps the draft, and re-arms Save', async () => {
    const batch = vi.fn(async () => { throw conflict(0, 'po_line'); });
    const { container, onSuccess, onError } = renderVersioned(batch);
    await ready(container, 'edit', 1);

    await change(qtyInputs()[0], '9');
    await act(async () => { fireEvent.click(saveButton()); });
    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    expect(opsOf(batch, 0)[0]).toEqual(
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 9 }, expectedVersion: LINE_READ },
    );

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep editing' })); });
    await waitFor(() => expect(screen.queryByText('Save conflict')).toBeNull());
    expect(batch).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(qtyInputs()[0].value).toBe('9');
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });

  it('a form that stays open sends the version its own last save returned, not the first read', async () => {
    let n = 0;
    const batch = vi.fn(async (ops: Op[]) => ({
      results: ops.map((op) => ({ id: op.id, ...op.data, updated_at: `2026-03-0${++n}T00:00:00.000Z` })),
    }));
    const { container, onSuccess } = renderVersioned(batch);
    await ready(container, 'edit', 1);

    await change(refInput(container), 'PO-2');
    await change(qtyInputs()[0], '2');
    await save(() => batch.mock.calls.length);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    const firstEcho = await batch.mock.results[0].value;

    await change(refInput(container), 'PO-3');
    await change(qtyInputs()[0], '3');
    await save(() => batch.mock.calls.length);
    const second = opsOf(batch, 1);
    expect(second[0]).toMatchObject({ object: 'po', expectedVersion: firstEcho.results[0].updated_at });
    expect(second[1]).toEqual(
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 3 }, expectedVersion: firstEcho.results[1].updated_at },
    );
  });
});

/**
 * objectstack#43205 — a save that touches only the lines writes only the
 * lines. The double is a stored header and stored lines behind the server's
 * `/batch` rules: every versioned operation is judged before the first one
 * writes, and a write moves its record's version.
 */
describe('a save of only the lines leaves the header as another session stored it (objectstack#43205)', () => {
  const READ_AT = '2026-01-01T00:00:00.000Z';

  /** The server two sessions share: `po1` with two lines, and its `/batch`. */
  function server() {
    let tick = 0;
    const stamp = () => `2026-02-01T00:00:${String(++tick).padStart(2, '0')}.000Z`;
    const store: Record<string, Record<string, any>> = {
      'po/po1': { id: 'po1', ref: 'PO-1', tax_rate: 5, total: 3, updated_at: READ_AT },
      'po_line/L1': { id: 'L1', qty: 1, po: 'po1', updated_at: READ_AT },
      'po_line/L2': { id: 'L2', qty: 2, po: 'po1', updated_at: READ_AT },
    };
    const write = (key: string, data: Record<string, any>) =>
      (store[key] = { ...store[key], ...data, updated_at: stamp() });
    const batch = vi.fn(async (ops: Array<Op & { expectedVersion?: string }>) => {
      ops.forEach((op, index) => {
        const stored = store[`${op.object}/${op.id}`];
        if (op.expectedVersion === undefined || stored?.updated_at === op.expectedVersion) return;
        throw Object.assign(new Error('Record was modified by another user'), {
          code: 'CONCURRENT_UPDATE',
          httpStatus: 409,
          details: { code: 'CONCURRENT_UPDATE', currentVersion: stored?.updated_at, failedOperation: { index, object: op.object } },
        });
      });
      return { results: ops.map((op) => ({ ...write(`${op.object}/${op.id}`, op.data ?? {}) })) };
    });
    return { store, write, batch };
  }

  const PO_WITH_TAX = {
    name: 'po',
    fields: {
      ref: { type: 'text', label: 'Ref' },
      tax_rate: { type: 'number', label: 'Tax rate' },
      total: { type: 'number', label: 'Total' },
    },
  };

  /** Session A: opens the form over what the server stores now. */
  async function openForm(srv: ReturnType<typeof server>, detail: Record<string, unknown> = {}) {
    const onSuccess = vi.fn();
    const ds: any = {
      getObjectSchema: vi.fn(async (o: string) => (o === 'po_line' ? LINE_SCHEMA : PO_WITH_TAX)),
      findOne: vi.fn(async () => ({ ...srv.store['po/po1'] })),
      find: vi.fn(async (o: string) => ({
        data: o === 'po_line' ? [{ ...srv.store['po_line/L1'] }, { ...srv.store['po_line/L2'] }] : [],
      })),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      batchTransaction: srv.batch,
    };
    const { container } = render(
      <MasterDetailForm
        schema={{
          objectName: 'po',
          mode: 'edit',
          recordId: 'po1',
          fields: ['ref', 'tax_rate'],
          onSuccess,
          details: [
            {
              childObject: 'po_line',
              relationshipField: 'po',
              columns: [{ name: 'qty', label: 'Qty', type: 'number' } as any],
              ...detail,
            },
          ],
        } as any}
        dataSource={ds}
      />,
    );
    await ready(container, 'edit', 2);
    return { container, onSuccess, input: (name: string) => container.querySelector(`input[name="${name}"]`) as HTMLInputElement };
  }

  const pressSave = () => act(async () => { fireEvent.click(saveButton()); });

  it('session B sets the tax rate to 9, session A saves only a line: the tax rate stays 9', async () => {
    const srv = server();
    const { onSuccess } = await openForm(srv);
    srv.write('po/po1', { tax_rate: 9 });

    await change(qtyInputs()[0], '7');
    await pressSave();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

    expect(srv.batch.mock.calls[0][0]).toEqual([
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 7 }, expectedVersion: READ_AT },
    ]);
    expect(srv.store['po/po1'].tax_rate).toBe(9);
    expect(srv.store['po_line/L1'].qty).toBe(7);
    expect(screen.queryByText('Save conflict')).toBeNull();
    // The host is handed the header, not the line the batch answered with.
    expect(onSuccess.mock.calls[0][0]).toMatchObject({ id: 'po1', ref: 'PO-1' });
  });

  it('a stale save that did change the header gets the conflict dialog, and Overwrite writes the changed field alone', async () => {
    const srv = server();
    const { onSuccess, input } = await openForm(srv);
    srv.write('po/po1', { tax_rate: 9 });

    await change(input('ref'), 'PO-2');
    await change(qtyInputs()[0], '7');
    await pressSave();
    await waitFor(() => expect(screen.getByText('Save conflict')).toBeTruthy());
    expect(srv.store['po_line/L1'].qty).toBe(1);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Overwrite' })); });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(srv.store['po/po1']).toMatchObject({ ref: 'PO-2', tax_rate: 9 });
    expect(srv.store['po_line/L1'].qty).toBe(7);
  });

  it('a line change that moves the roll-up writes the total and nothing else of the header', async () => {
    const srv = server();
    const { onSuccess } = await openForm(srv, { amountField: 'qty', totalField: 'total' });

    await change(qtyInputs()[0], '7');
    await pressSave();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(srv.batch.mock.calls[0][0]).toEqual([
      { object: 'po', action: 'update', id: 'po1', data: { total: 9 }, expectedVersion: READ_AT },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 7 }, expectedVersion: READ_AT },
    ]);

    // Back to the first-read sum: the stored total is the 9 just written, so
    // the total is written again, not taken for unchanged.
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await change(qtyInputs()[0], '1');
    await pressSave();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
    expect(srv.store['po/po1'].total).toBe(3);
  });

  it('a line change that leaves the roll-up as stored carries no header operation', async () => {
    const srv = server();
    const { onSuccess } = await openForm(srv, { amountField: 'qty', totalField: 'total' });
    srv.write('po/po1', { tax_rate: 9 });

    // 1 + 2 becomes 2 + 1: both lines change, the total does not.
    await change(qtyInputs()[0], '2');
    await change(qtyInputs()[1], '1');
    await pressSave();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect((srv.batch.mock.calls[0][0] as Op[]).map((op) => op.object)).toEqual(['po_line', 'po_line']);
    expect(srv.store['po/po1'].tax_rate).toBe(9);
  });

  it('a line-only save tells the header\'s readers, whose roll-ups the server may have moved', async () => {
    const srv = server();
    const { onSuccess } = await openForm(srv);
    const seen: unknown[] = [];
    const stop = subscribeDataChanges((change) => seen.push(change));
    try {
      await change(qtyInputs()[0], '7');
      await pressSave();
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    } finally {
      stop();
    }
    expect(seen).toContainEqual({ objectName: 'po', recordId: 'po1' });
  });
});
