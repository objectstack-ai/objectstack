/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Overwrite in the save-conflict dialog over the client's batch EMULATION
 * (a data source without `batchTransaction`, so `runBatchTransaction` runs
 * the operations one by one).
 *
 * The emulation is not atomic: the writes before a refused one have landed.
 * Overwrite used to find no operation index on its refusal and re-send the
 * whole batch with every version token dropped, so the writes that had landed
 * ran a second time and a second stale record was overwritten without a
 * dialog. Now the refusal names its operation, Overwrite re-keys only that one,
 * and what already landed is not sent again.
 *
 * The double is a store with a version per record that answers a stale
 * `ifMatch` the way the platform does: `409 CONCURRENT_UPDATE` naming the
 * record's `currentVersion`.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import type { BatchTransactionOperation } from '@object-ui/types';

import { useOccSave, type OccBatchArgs, type OccBatchOutcome } from './occSave';

type Write = { op: 'update' | 'delete' | 'create'; object: string; id?: string; ifMatch?: string };

/** A per-record versioned store, with no `batchTransaction` of its own. */
function versionedStore(versions: Record<string, string>) {
  const writes: Write[] = [];
  let tick = 0;
  const bump = (id: string) => {
    versions[id] = `2026-03-01T00:00:0${++tick}.000Z`;
    return versions[id];
  };
  const check = (id: string, opts?: { ifMatch?: string }) => {
    if (opts?.ifMatch !== undefined && opts.ifMatch !== versions[id]) {
      throw Object.assign(new Error('Record was modified by another user'), {
        name: 'ConcurrentUpdateError',
        code: 'CONCURRENT_UPDATE',
        currentVersion: versions[id],
      });
    }
  };
  const ds = {
    find: vi.fn(),
    findOne: vi.fn(),
    getObjectSchema: vi.fn(),
    create: vi.fn(async (object: string, data: Record<string, any>) => {
      const id = `${object}-new${writes.length}`;
      writes.push({ op: 'create', object, id });
      return { id, ...data, updated_at: bump(id) };
    }),
    update: vi.fn(async (object: string, id: string, data: Record<string, any>, opts?: { ifMatch?: string }) => {
      writes.push({ op: 'update', object, id, ifMatch: opts?.ifMatch });
      check(id, opts);
      return { id, ...data, updated_at: bump(id) };
    }),
    delete: vi.fn(async (object: string, id: string, opts?: { ifMatch?: string }) => {
      writes.push({ op: 'delete', object, id, ifMatch: opts?.ifMatch });
      check(id, opts);
      return true;
    }),
  };
  return { ds, writes };
}

/** Mount the hook and its dialog; hand back the batch save. */
function mountHook() {
  const ref: { current?: (args: OccBatchArgs) => Promise<OccBatchOutcome> } = {};
  function Host() {
    const { saveBatchWithOcc, conflictDialog } = useOccSave();
    ref.current = saveBatchWithOcc;
    return <>{conflictDialog}</>;
  }
  render(<Host />);
  return ref;
}

const overwriteButton = () => screen.queryByRole('button', { name: 'Overwrite' });
async function chooseOverwrite() {
  await waitFor(() => expect(overwriteButton()).toBeTruthy());
  await act(async () => { fireEvent.click(overwriteButton()!); });
}

const READ = '2026-01-01T00:00:00.000Z';
const THEIRS_L1 = '2026-02-01T00:00:00.000Z';
const THEIRS_L2 = '2026-02-02T00:00:00.000Z';

describe('saveBatchWithOcc over the batch emulation: Overwrite keeps every other token (objectstack#43204)', () => {
  it('two stale lines: a second dialog for the second, each re-keyed alone, and the parent written once', async () => {
    // The parent is current; both lines were changed by someone else.
    const { ds, writes } = versionedStore({ po1: READ, L1: THEIRS_L1, L2: THEIRS_L2 });
    const save = mountHook();
    const operations: BatchTransactionOperation[] = [
      { object: 'po', action: 'update', id: 'po1', data: { ref: 'PO-2' } },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 1 } },
      { object: 'po_line', action: 'update', id: 'L2', data: { qty: 2 } },
    ];
    const base = [{ updated_at: READ }, { updated_at: READ }, { updated_at: READ }];

    let outcome: Promise<OccBatchOutcome> | undefined;
    await act(async () => { outcome = save.current!({ dataSource: ds, operations, baseRecords: base }); });

    // First dialog: L1 is stale. The parent before it has landed.
    await chooseOverwrite();
    // Second dialog: L2 is stale too, and is asked about, not overwritten.
    await waitFor(() => expect(writes.filter((w) => w.id === 'L2')).toHaveLength(1));
    await chooseOverwrite();

    const result = await outcome!;
    expect(result.status).toBe('saved');
    expect(writes.map((w) => [w.id, w.ifMatch])).toEqual([
      ['po1', READ], // landed on the first pass, never sent again
      ['L1', READ], // refused: dialog 1
      ['L1', THEIRS_L1], // re-keyed to the version the 409 named
      ['L2', READ], // still its own token: refused, dialog 2
      ['L2', THEIRS_L2], // re-keyed alone
    ]);
    // The caller's result is still index-aligned with the operations it sent.
    expect((result as { result: { results: any[] } }).result.results.map((r) => r.id)).toEqual(['po1', 'L1', 'L2']);
  });

  it('Keep editing after a partial write: the next save sends the parent the version its landed write returned', async () => {
    const { ds, writes } = versionedStore({ po1: READ, L1: THEIRS_L1 });
    const save = mountHook();
    const operations: BatchTransactionOperation[] = [
      { object: 'po', action: 'update', id: 'po1', data: { ref: 'PO-2' } },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 1 } },
    ];
    const base = [{ updated_at: READ }, { updated_at: READ }];

    let outcome: Promise<OccBatchOutcome> | undefined;
    await act(async () => { outcome = save.current!({ dataSource: ds, operations, baseRecords: base }); });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Keep editing' })).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep editing' })); });
    expect((await outcome!).status).toBe('cancelled');
    const parentNow = writes.length; // po1 landed once

    // Same form, same read: the parent is not a conflict with its own write.
    let second: Promise<OccBatchOutcome> | undefined;
    await act(async () => { second = save.current!({ dataSource: ds, operations, baseRecords: base }); });
    await chooseOverwrite(); // L1 is still stale
    expect((await second!).status).toBe('saved');
    const after = writes.slice(parentNow);
    expect(after[0]).toMatchObject({ id: 'po1' });
    expect(after[0].ifMatch).not.toBe(READ);
    expect(after.map((w) => w.id)).toEqual(['po1', 'L1', 'L1']);
  });

  it('a create before the refusal is rolled back, so Overwrite sends it again and its child still points at it', async () => {
    const { ds, writes } = versionedStore({ L1: THEIRS_L1 });
    const save = mountHook();
    const operations: BatchTransactionOperation[] = [
      { object: 'po_line', action: 'create', data: { qty: 5 } },
      { object: 'po_line', action: 'update', id: 'L1', data: { qty: 1 } },
      { object: 'po_note', action: 'create', data: { line: { $ref: 0 } } },
    ];
    const base = [undefined, { updated_at: READ }, undefined];

    let outcome: Promise<OccBatchOutcome> | undefined;
    await act(async () => { outcome = save.current!({ dataSource: ds, operations, baseRecords: base }); });
    await chooseOverwrite();
    expect((await outcome!).status).toBe('saved');
    expect(writes.map((w) => [w.op, w.id])).toEqual([
      ['create', 'po_line-new0'],
      ['update', 'L1'], // refused; the create above is compensated
      ['delete', 'po_line-new0'],
      ['create', 'po_line-new3'], // the rolled-back create, sent again
      ['update', 'L1'],
      ['create', 'po_note-new5'],
    ]);
    expect(ds.create).toHaveBeenLastCalledWith('po_note', { line: 'po_line-new3' });
  });
});
