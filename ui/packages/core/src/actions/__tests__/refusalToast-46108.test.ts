/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46108 — a refused delete or restore stays on screen until the
 * person closes it, the same thing runs again, or the person signs out, as a
 * refused action does (objectstack#46050). `open` is what is on screen.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeStandingRefusals, refusalToast } from '../standingRefusals';
import { recordDelete } from '../recordDelete';

let open: Array<{ id: number; message: string; description?: string; duration?: number }>;
let seq = 0;
const toast = {
  success: vi.fn(),
  error: (message: string, data?: { description?: string; duration?: number }) => {
    open.push({ id: ++seq, message, ...data });
    return seq;
  },
  dismiss: (id?: string | number) => { open = open.filter((entry) => entry.id !== id); },
};
const shown = () => open.map((entry) => entry.description);

let refused: Set<string>;
const deps = () => ({
  objectName: 'crm_lead',
  label: 'Lead',
  t: (key: string) => key,
  dataSource: {
    delete: async (_object: string, id: string) => {
      if (refused.has(id)) throw new Error(`${id} is locked.`);
      return true;
    },
  },
  toast,
});
const remove = (...ids: string[]) => recordDelete.run(deps(), {
  params: ids.length > 1 ? { records: ids.map((id) => ({ id })) } : { recordId: ids[0] },
});

beforeEach(() => {
  closeStandingRefusals();
  open = [];
  refused = new Set();
  toast.success.mockClear();
});

describe('a refused delete stays on screen (objectstack#46108)', () => {
  it('has no end of its own; the success toast keeps the host`s time', async () => {
    refused.add('a');
    await remove('a');
    expect(open).toMatchObject([{ message: 'objectActions.deleteFailed', description: 'a is locked.', duration: Infinity }]);
    await remove('b');
    expect(toast.success).toHaveBeenCalledWith(expect.any(String));
  });

  it('leaves when the same record is deleted again, refused or not', async () => {
    refused.add('a');
    await remove('a');
    await remove('a');
    expect(open).toHaveLength(1);
    refused.clear();
    await remove('a');
    expect(open).toEqual([]);
  });

  it('stays while another record is deleted', async () => {
    refused.add('a').add('b');
    await remove('a');
    await remove('b');
    expect(shown()).toEqual(['a is locked.', 'b is locked.']);
  });

  it('several records: one summary that stays, replaced by the next batch', async () => {
    refused.add('a');
    await remove('a', 'b');
    expect(open).toMatchObject([{ message: 'objectActions.bulkDeletePartial', duration: Infinity }]);
    await remove('a', 'c');
    expect(open).toHaveLength(1);
    refused.clear();
    await remove('a', 'd');
    expect(open).toEqual([]);
  });

  it('a batch takes away the refusal of a record it deletes again, and no other', async () => {
    refused.add('a').add('z');
    await remove('a');
    await remove('z');
    refused.clear();
    await remove('a', 'b');
    expect(shown()).toEqual(['z is locked.']);
  });
});

describe('a refused restore stays on screen (objectstack#46108)', () => {
  it('until the same entry is restored', async () => {
    const restore = vi.fn(async () => {}).mockRejectedValueOnce(new Error('The parent is gone.'));
    await recordDelete.undo({ ...deps(), restore }, { id: 'a' }, 'entry-1');
    expect(open).toMatchObject([{ message: 'objectActions.restoreFailed', description: 'The parent is gone.', duration: Infinity }]);
    await recordDelete.undo({ ...deps(), restore }, { id: 'b' }, 'entry-2');
    expect(open).toHaveLength(1);
    await recordDelete.undo({ ...deps(), restore }, { id: 'a' }, 'entry-1');
    expect(open).toEqual([]);
  });
});

describe('refusalToast (objectstack#46108)', () => {
  it('signing out closes every refusal, whichever surface raised it', () => {
    refusalToast(toast, { name: 'delete', objectName: 'crm_lead', recordId: 'a' }).raise('Locked.');
    refusalToast(toast, { name: 'quote', recordId: 'run-1' }).raise('Step refused.');
    closeStandingRefusals();
    expect(open).toEqual([]);
  });

  it('a record is the same record by the number or by the text of its id', () => {
    const run = { name: 'delete', objectName: 'crm_lead' };
    refusalToast(toast, { ...run, recordId: 7 }).raise('Locked.');
    refusalToast(toast, { ...run, recordId: '70' }).close();
    refusalToast(toast, run).close();
    expect(open).toHaveLength(1);
    refusalToast(toast, { ...run, recordId: '7' }).close();
    expect(open).toEqual([]);
  });

  it('a host that cannot dismiss a toast keeps its own time', () => {
    const error = vi.fn();
    const refusal = refusalToast({ error }, { name: 'delete', objectName: 'crm_lead', recordId: 'a' });
    refusal.raise('Locked.');
    refusal.raise('Locked.', { description: 'By Ada.' });
    refusal.close();
    expect(error.mock.calls).toEqual([['Locked.'], ['Locked.', { description: 'By Ada.' }]]);
  });
});
