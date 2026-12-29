/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter, WriteCancelledError, type PendingWrite, type WriteGuard } from './index';

/** A connected adapter over a stubbed `client.data`. */
function makeDS(stub: Record<string, unknown> = {}) {
  const ds: any = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: vi.fn() as never });
  ds.connected = true;
  ds.connectionState = 'connected';
  const data = {
    create: vi.fn(async (_r: string, record: object) => ({ record: { id: 'new1', ...record } })),
    update: vi.fn(async (_r: string, id: string, record: object) => ({ record: { id, ...record } })),
    updateMany: vi.fn(async (_r: string, records: Array<{ id: string }>) => ({
      succeeded: records.length - 1, failed: 1,
      results: records.map(({ id }, index) => (index === 0 ? { id, success: false, errors: [{ code: 'X', message: 'no' }] } : { id, success: true })),
    })),
    batchTransaction: vi.fn(async (ops: Array<{ id?: string }>) => ({ results: ops.map((op, i) => ({ id: op.id ?? `made${i}` })) })),
    ...stub,
  };
  ds.client = { data };
  return { ds: ds as ObjectStackAdapter & Record<string, any>, data };
}

/** A guard that lets every write pass, and what it was asked and told. */
function recorder() {
  const asked: PendingWrite[] = [];
  const settled: boolean[][] = [];
  const guard: WriteGuard = async (write) => {
    asked.push(write);
    return (stored) => { settled.push(stored); };
  };
  return { asked, settled, guard };
}

describe('a guard asked before a write is sent (objectstack#44086)', () => {
  it('sees the records of an update, and is told that they are stored; a create is no question', async () => {
    const { ds } = makeDS();
    const { asked, settled, guard } = recorder();
    ds.guardWrites(guard);
    await ds.create('unit', { kind: 'company' });
    await ds.update('unit', 7, { kind: 'team' });
    expect(asked).toEqual([{ resource: 'unit', records: [{ id: '7', data: { kind: 'team' } }] }]);
    expect(settled).toEqual([[true]]);
  });

  it('that refuses keeps the write from being sent, and the caller sees the refusal', async () => {
    const { ds, data } = makeDS();
    ds.guardWrites(async () => { throw new WriteCancelledError('Not saved.'); });
    await expect(ds.update('unit', 'a', { kind: 'team' })).rejects.toMatchObject({ code: 'WRITE_CANCELLED', message: 'Not saved.' });
    await expect(ds.bulkUpdate('unit', ['a'], {})).rejects.toBeInstanceOf(WriteCancelledError);
    await expect(ds.updateRecords('unit', [{ id: 'a', data: {} }])).rejects.toBeInstanceOf(WriteCancelledError);
    await expect(ds.batchTransaction([{ object: 'unit', action: 'update', id: 'a', data: {} }])).rejects.toBeInstanceOf(WriteCancelledError);
    await expect(ds.bulk('unit', 'update', [{ id: 'a' }])).rejects.toBeInstanceOf(WriteCancelledError);
    for (const call of Object.values(data)) expect(call).not.toHaveBeenCalled();
  });

  it('that breaks does not keep a write from being sent: only a person takes a save back', async () => {
    const { ds, data } = makeDS();
    const { asked, settled, guard } = recorder();
    ds.guardWrites(async () => { throw new TypeError('broken'); });
    ds.guardWrites(guard);
    await ds.update('other', 'a', { name: 'x' });
    expect(data.update).toHaveBeenCalledTimes(1);
    expect(asked).toHaveLength(1);
    expect(settled).toEqual([[true]]);
  });

  it('is told that nothing was stored when the server refuses the write', async () => {
    const { ds } = makeDS({ update: vi.fn(async () => { throw new Error('refused'); }) });
    const { settled, guard } = recorder();
    ds.guardWrites(guard);
    await expect(ds.update('unit', 'a', {})).rejects.toThrow('refused');
    expect(settled).toEqual([[false]]);
  });

  it('is asked once for a write of several records, and told which of them were stored', async () => {
    const { ds } = makeDS();
    const { asked, settled, guard } = recorder();
    ds.guardWrites(guard);
    await ds.bulkUpdate('unit', ['a', 'b'], { kind: 'team' });
    await ds.updateRecords('unit', [{ id: 'a', data: { kind: 'x' } }, { id: 'b', data: { kind: 'y' } }]);
    expect(asked.map((write) => write.records)).toEqual([
      [{ id: 'a', data: { kind: 'team' } }, { id: 'b', data: { kind: 'team' } }],
      [{ id: 'a', data: { kind: 'x' } }, { id: 'b', data: { kind: 'y' } }],
    ]);
    expect(settled).toEqual([[false, true], [false, true]]);
  });

  it('is asked once per object a batch updates, creates and deletes left out, also where the batch is emulated', async () => {
    const operations = [
      { object: 'unit', action: 'create' as const, data: { kind: 'company' } },
      { object: 'line', action: 'delete' as const, id: 'l1' },
      { object: 'unit', action: 'update' as const, id: 'u2', data: { kind: 'team' } },
    ];
    const records = [{ id: 'u2', data: { kind: 'team' } }];
    const { ds } = makeDS();
    const direct = recorder();
    ds.guardWrites(direct.guard);
    await ds.batchTransaction(operations);
    expect(direct.asked).toEqual([{ resource: 'unit', records }]);
    expect(direct.settled).toEqual([[true]]);

    const { ds: old, data } = makeDS({
      batchTransaction: vi.fn(async () => { throw Object.assign(new Error('none'), { httpStatus: 501, status: 501, statusCode: 501 }); }),
      delete: vi.fn(async () => ({ success: true })),
    });
    const emulated = recorder();
    old.guardWrites(emulated.guard);
    await old.batchTransaction(operations);
    expect(data.create).toHaveBeenCalledTimes(1);
    expect(emulated.asked).toEqual([{ resource: 'unit', records }]);
    expect(emulated.settled).toEqual([[true]]);
  });

  it('is not asked after it was taken away', async () => {
    const { ds } = makeDS();
    const { asked, guard } = recorder();
    ds.guardWrites(guard)();
    await ds.update('unit', 'a', {});
    expect(asked).toEqual([]);
  });
});
