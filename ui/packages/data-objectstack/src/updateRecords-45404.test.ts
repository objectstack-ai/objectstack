/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** `updateRecords` (objectstack#45404): many records, each with its own patch and version. */
import { describe, expect, it, vi } from 'vitest';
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
      { id: 'a', ok: false, error: '', written: 'unknown' },
      { id: 'b', ok: false, code: 'CONCURRENT_UPDATE', error: 'moved on', written: 'no' },
    ]);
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
    expect((await failing(new Error('connection lost'))).map((o) => !o.ok && o.written)).toEqual(['unknown', 'unknown']);
  });
});
