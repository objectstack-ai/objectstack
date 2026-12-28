// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] The explainer's record pass over a primary-record arm: the
 * arm's `ReadableIds` leaf is resolved at the judged record by one read of the
 * parent under the explained context, an arm that holds nothing is left out,
 * and a leaf the pass does not resolve is refused, never matched or published.
 */

import { describe, it, expect, vi } from 'vitest';
import { askedByAWrite } from '@objectstack/core';
import { ReadableIds } from '@objectstack/spec/data';
import {
  carriesReadableIdsLeaf,
  memoizedReadableParentRecordResolver,
  resolvePrimaryRecordArmsAtRecord,
  type ReadableParentRecordResolver,
} from './explain-primary-record-arm.js';

const arm = (object: string) => ({ object_name: object, record_id: { $in: ReadableIds.of(object) } });
const filterOf = () => ({ $or: [{ owner_id: 'u1' }, arm('crm_account'), arm('crm_project')] });
const CTX = { userId: 'u2' };
const reads = (visible: string[]): ReadableParentRecordResolver & ReturnType<typeof vi.fn> =>
  vi.fn(async (_object: string, ids: readonly string[]) => new Set(ids.filter((id) => visible.includes(id)))) as never;

describe('[ADR-0139 D7] the explainer resolves the primary-record arm at the record', () => {
  it('a filter with no leaf is returned by reference, and nothing is read', async () => {
    const filter = { $or: [{ owner_id: 'u1' }, { id: { $in: ['a'] } }] };
    const resolve = reads([]);
    expect(await resolvePrimaryRecordArmsAtRecord(filter, 'sys_task', { id: 't1' }, CTX, resolve, undefined)).toBe(filter);
    expect(resolve).not.toHaveBeenCalled();
    expect(carriesReadableIdsLeaf(filter)).toBe(false);
  });

  it('a row that points at a record the principal reads keeps that one arm, holding the record id', async () => {
    const resolve = reads(['acc_1']);
    const out = await resolvePrimaryRecordArmsAtRecord(
      filterOf(), 'sys_task', { id: 't1', object_name: 'crm_account', record_id: 'acc_1' }, CTX, resolve, undefined,
    );
    expect(out).toEqual({ $or: [{ owner_id: 'u1' }, { object_name: 'crm_account', record_id: { $in: ['acc_1'] } }] });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('crm_account', ['acc_1'], CTX);
    expect(carriesReadableIdsLeaf(out)).toBe(false);
  });

  it('a row on a record the principal cannot read, on an object with no arm, or with no record, keeps no arm', async () => {
    const unreadable = reads([]);
    expect(await resolvePrimaryRecordArmsAtRecord(
      filterOf(), 'sys_task', { id: 't1', object_name: 'crm_account', record_id: 'acc_2' }, CTX, unreadable, undefined,
    )).toEqual({ owner_id: 'u1' });
    const neverAsked = reads(['x']);
    for (const record of [{ id: 't2', object_name: 'crm_other', record_id: 'x' }, { id: 't3' }, { id: 't4', object_name: 'crm_account', record_id: null }]) {
      expect(await resolvePrimaryRecordArmsAtRecord(filterOf(), 'sys_task', record, CTX, neverAsked, undefined)).toEqual({ owner_id: 'u1' });
    }
    expect(neverAsked).not.toHaveBeenCalled();
  });

  it('a filter that is only arms keeps saying "no row" when none holds the record', async () => {
    const out = await resolvePrimaryRecordArmsAtRecord({ $or: [arm('crm_account')] }, 'sys_task', { id: 't1' }, CTX, reads([]), undefined);
    expect(out).toEqual({ object_name: 'crm_account', record_id: { $in: [] } });
  });

  it('a leaf anywhere but the arm, and any leaf with no resolver wired, is refused with INTERNAL_ERROR and logged once', async () => {
    const log = { error: vi.fn(), warn: vi.fn() };
    const misplaced = [
      { record_id: { $in: ReadableIds.of('crm_account') } },
      { object_name: 'crm_project', record_id: { $in: ReadableIds.of('crm_account') } },
      { $or: [{ owner_id: ReadableIds.of('crm_account') }] },
    ];
    for (const filter of misplaced) {
      expect(() => resolvePrimaryRecordArmsAtRecord(filter, 'sys_task', { id: 't1' }, CTX, reads([]), log))
        .toThrowError(expect.objectContaining({ code: 'INTERNAL_ERROR', status: 500 }));
    }
    expect(() => resolvePrimaryRecordArmsAtRecord(filterOf(), 'sys_task', { id: 't1' }, CTX, undefined, log))
      .toThrowError(/resolveReadableParentRecord/);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('a failed read of the parent rejects, as the read filter failing', async () => {
    const failing: ReadableParentRecordResolver = async () => { throw new Error('driver down'); };
    await expect(resolvePrimaryRecordArmsAtRecord(
      filterOf(), 'sys_task', { id: 't1', object_name: 'crm_account', record_id: 'acc_1' }, CTX, failing, undefined,
    )).rejects.toThrow('driver down');
  });

  it('a batch reads each (context, parent, record) once', async () => {
    const resolve = reads(['acc_1']);
    const once = memoizedReadableParentRecordResolver()(resolve);
    expect([...(await once('crm_account', ['acc_1'], CTX))]).toEqual(['acc_1']);
    expect([...(await once('crm_account', ['acc_1'], CTX))]).toEqual(['acc_1']);
    expect(resolve).toHaveBeenCalledTimes(1);
    await once('crm_account', ['acc_1'], { userId: 'u3' });
    expect(resolve).toHaveBeenCalledTimes(2);
    for (const _again of [1, 2]) await askedByAWrite(() => once('crm_account', ['acc_1'], CTX));
    expect(resolve, 'on behalf of a write it is another question, read once').toHaveBeenCalledTimes(3);
  });
});
