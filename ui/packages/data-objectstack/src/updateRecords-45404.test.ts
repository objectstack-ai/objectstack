/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** `updateRecords` (objectstack#45404): many records, each with its own patch and version. */
import { describe, expect, it, vi } from 'vitest';
import { ObjectStackAdapter } from './index';
import { RECORDS_PER_UPDATE, outcomesOf, sendRecordUpdates } from './recordUpdates';

const asked = [
  { id: 'a', data: { name: 'A' }, ifMatch: 'v1' },
  { id: 'b', data: { name: 'B' } },
];

describe('outcomesOf', () => {
  it('reads each record of the answer, and a record the answer leaves out as not known', () => {
    const answer = {
      results: [
        { index: 1, id: 'b', success: false, errors: [{ code: 'CONCURRENT_UPDATE', message: 'moved on' }] },
      ],
    };
    expect(outcomesOf(answer, asked)).toEqual([
      { id: 'a', ok: false, error: 'No answer says whether the record was updated', written: 'unknown' },
      { id: 'b', ok: false, code: 'CONCURRENT_UPDATE', error: 'moved on', written: 'no' },
    ]);
  });
  it('keeps the whole message of a refusal beside the words marked for the user', () => {
    const answer = { results: [{ index: 0, success: false, errors: [{ code: 'RULE', message: 'RULE: stage', userMessage: 'Pick a stage first' }] }] };
    expect(outcomesOf(answer, asked.slice(0, 1))).toEqual([
      { id: 'a', ok: false, code: 'RULE', error: 'RULE: stage', userMessage: 'Pick a stage first', written: 'no' },
    ]);
  });
  it('gives a reason of its own where the refusal carries none', () => {
    expect(outcomesOf({ results: [{ index: 0, success: false }] }, asked.slice(0, 1))).toEqual([
      { id: 'a', ok: false, error: 'Record was not updated', written: 'no' },
    ]);
  });
  it('does not name a field that holds what was sent', () => {
    const answer = { results: [{ index: 0, success: true, data: { id: 'a', name: 'A' }, droppedFields: [{ fields: ['name'], reason: 'readonly' }] }] };
    expect(outcomesOf(answer, asked.slice(0, 1))).toEqual([{ id: 'a', ok: true, record: { id: 'a', name: 'A' } }]);
  });
  it('names the fields the server left as they were', () => {
    const answer = { results: [{ index: 0, success: true, data: { id: 'a', name: 'old' }, droppedFields: [{ fields: ['name'], reason: 'readonly_when' }] }] };
    expect(outcomesOf(answer, asked.slice(0, 1))).toEqual([{ id: 'a', ok: true, record: { id: 'a', name: 'old' }, dropped: ['name'] }]);
  });
});

describe('sendRecordUpdates', () => {
  it('sends each version, lets every record stand alone, and splits what is over the limit', async () => {
    const records = Array.from({ length: RECORDS_PER_UPDATE + 1 }, (_, i) => ({ id: `r${i}`, data: { n: i }, ifMatch: `v${i}` }));
    const updateMany = vi.fn(async (_resource: string, batch: Array<{ id: string }>, _options: unknown) => (
      { results: batch.map(({ id }, index) => ({ index, id, success: true, data: { id } })) }
    ));
    const outcomes = await sendRecordUpdates(updateMany, 'task', records, (e) => e);
    expect(updateMany.mock.calls.map(([, batch]) => batch.length)).toEqual([RECORDS_PER_UPDATE, 1]);
    expect(updateMany.mock.calls[0][1][0]).toEqual({ id: 'r0', data: { n: 0 }, expectedVersion: 'v0' });
    expect(updateMany.mock.calls[0][2]).toEqual({ continueOnError: true, returnRecords: true });
    expect(outcomes).toHaveLength(records.length);
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
  });
  it('says of a failed request whether its records can have been written', async () => {
    const failing = (error: unknown) => sendRecordUpdates(async () => { throw error; }, 'task', asked, (e) => e);
    expect((await failing(Object.assign(new Error('no'), { httpStatus: 403 }))).map((o) => !o.ok && o.written)).toEqual(['no', 'no']);
    expect((await failing(Object.assign(new Error(''), { httpStatus: 502 }))).map((o) => !o.ok && [o.written, o.error])).toEqual([
      ['unknown', 'No answer says whether the record was updated'],
      ['unknown', 'No answer says whether the record was updated'],
    ]);
    expect((await failing(new Error('connection lost'))).map((o) => !o.ok && o.written)).toEqual(['unknown', 'unknown']);
  });
});

describe('ObjectStackAdapter.updateRecords', () => {
  /** An adapter that is already connected, over a client with only these calls. */
  function adapterOver(data: Record<string, unknown>) {
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://test.local' });
    Object.assign(adapter as object, { connected: true, client: { data } });
    const events: unknown[] = [];
    adapter.onMutation((event) => events.push(event));
    return { adapter, events };
  }

  it('tells one update for each written record, and none for a refused one', async () => {
    const updateMany = vi.fn(async () => ({
      results: [
        { index: 0, success: true, data: { id: 'a', name: 'A' } },
        { index: 1, success: false, errors: [{ code: 'PERMISSION_DENIED', message: 'no' }] },
      ],
    }));
    const { adapter, events } = adapterOver({ updateMany });
    const outcomes = await adapter.updateRecords('task', asked);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(outcomes.map(({ id, ok }) => [id, ok])).toEqual([['a', true], ['b', false]]);
    expect(events).toEqual([{ type: 'update', resource: 'task', id: 'a', record: { id: 'a', name: 'A' } }]);
  });

  it('updates record by record, each with its version, over a client with no updateMany', async () => {
    const update = vi.fn(async (_resource: string, id: string, data: object, _options?: unknown) => {
      if (id === 'a') throw Object.assign(new Error('moved on'), { httpStatus: 409, code: 'CONCURRENT_UPDATE' });
      return { record: { id, ...data, name: 'kept' }, droppedFields: [{ fields: ['name'], reason: 'readonly_when' }] };
    });
    const { adapter, events } = adapterOver({ update });
    const outcomes = await adapter.updateRecords('task', asked);
    expect(update.mock.calls).toEqual([['task', 'a', { name: 'A' }, { ifMatch: 'v1' }], ['task', 'b', { name: 'B' }, undefined]]);
    expect(outcomes).toEqual([
      expect.objectContaining({ id: 'a', ok: false, code: 'CONCURRENT_UPDATE', written: 'no' }),
      { id: 'b', ok: true, record: { id: 'b', name: 'kept' }, dropped: ['name'] },
    ]);
    expect(events).toEqual([{ type: 'update', resource: 'task', id: 'b', record: { id: 'b', name: 'kept' } }]);
  });

  it('sends every id as text, and nothing at all for no records', async () => {
    const updateMany = vi.fn(async (_resource: string, _records: unknown, _options: unknown) => ({ results: [{ index: 0, success: true }] }));
    const { adapter } = adapterOver({ updateMany });
    expect(await adapter.updateRecords('task', [])).toEqual([]);
    expect(updateMany).not.toHaveBeenCalled();
    await adapter.updateRecords('task', [{ id: 7 as unknown as string, data: { n: 1 } }]);
    expect(updateMany.mock.calls[0][1]).toEqual([{ id: '7', data: { n: 1 } }]);
  });

  it('holds no list answer once a record may have been written', async () => {
    const { adapter, events } = adapterOver({ updateMany: vi.fn(async () => { throw new Error('connection lost'); }) });
    const clear = vi.spyOn(adapter.heldListReads, 'clear');
    await adapter.updateRecords('task', asked);
    expect(events).toEqual([]);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
