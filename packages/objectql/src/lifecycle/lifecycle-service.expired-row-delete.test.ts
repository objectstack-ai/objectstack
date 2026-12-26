// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 §3.3, #45486] Every delete the lifecycle service issues for an
 * expired record carries the mark a recorder reads as
 * `storedHookRow(ctx).expired`, whichever of its paths deletes: by id a page at
 * a time, the one predicate delete of an engine that cannot read rows, and the
 * sealed expiry's two. What the audit writer makes of it is pinned on a real
 * driver in plugin-audit (`audit-writers.lifecycle-sweep.integration.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import type { HookContext } from '@objectstack/spec/data';
import { assertEngineDeleteDispatch } from '@objectstack/metadata-core';
import { LifecycleService, type LifecycleObjectLike } from './lifecycle-service.js';
import { expiredRowDelete, keepPredicateRow, keepStoredHookRow, storedHookRow } from '../hook-stored-row.js';

const RETAINED: LifecycleObjectLike = {
  name: 'app_notice',
  lifecycle: { class: 'transient', retention: { maxAge: '30d' } } as any,
};
const SEALED: LifecycleObjectLike = {
  name: 'app_ledger',
  lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields: ['new_value'] } } as any,
};

/** What a recorder reads on the `afterDelete` of row `id` of `object`, deleted with `options`. */
const expiredOf = (options: unknown, object: string, id: unknown): unknown => {
  const context = { object, event: 'afterDelete', input: { id, options }, previous: { id } } as unknown as HookContext;
  keepStoredHookRow('afterDelete', context);
  return storedHookRow(context).expired;
};

function engineOver(object: LifecycleObjectLike, canRead: boolean) {
  const deletes: any[] = [];
  let rows = [{ id: 'a' }, { id: 'b' }];
  const engine: any = {
    registry: { getAllObjects: () => [object], getObjectOwner: () => ({}) },
    getDriverForObject: () => undefined,
    ...(canRead ? { find: async (_o: string, q: any) => rows.slice(0, q?.limit) } : {}),
    async delete(_object: string, options: any) {
      assertEngineDeleteDispatch(options);
      deletes.push(options);
      rows = rows.filter((row) => row.id !== options.where.id);
      return { deletedCount: 1 };
    },
  };
  return { engine, deletes };
}

const sweep = async (object: LifecycleObjectLike, canRead: boolean) => {
  const { engine, deletes } = engineOver(object, canRead);
  const service = new LifecycleService({
    getEngine: () => engine,
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
  });
  service.registerExpiryPrefix({ plan: async () => [{ chain: 'c', rowIds: ['a', 'b'], complete: async () => {} }] });
  await service.sweep();
  return deletes;
};

describe('the lifecycle service marks each delete of an expired record', () => {
  it.each([
    ['the paged reap, one delete per record', RETAINED, true, [['a'], ['b']]],
    ['the reap of an engine that cannot read rows', RETAINED, false, [['a', 'b']]],
    ['the sealed expiry, one delete per record', SEALED, true, [['a'], ['b']]],
    ['the sealed expiry of an engine that cannot read rows', SEALED, false, [['a', 'b']]],
  ])('%s', async (_name, object, canRead, idsPerDelete) => {
    const deletes = await sweep(object, canRead);
    expect(deletes).toHaveLength(idsPerDelete.length);
    deletes.forEach((options, at) => {
      for (const id of idsPerDelete[at]) expect(expiredOf(options, object.name, id)).toBe(true);
    });
  });

  it('the mark holds for the records it names alone', async () => {
    const [byId] = await sweep(RETAINED, true);
    expect(expiredOf(byId, RETAINED.name, 'b')).toBeUndefined();
    expect(expiredOf(byId, 'app_other', 'a')).toBeUndefined();
    const [byBatch] = await sweep(SEALED, false);
    expect(expiredOf(byBatch, SEALED.name, 'c')).toBeUndefined();
    const [byCutoff] = await sweep(RETAINED, false);
    expect(expiredOf(byCutoff, 'app_other', 'a')).toBeUndefined();
  });

  it('a numeric id is the same record as its text', () => {
    expect(expiredOf(expiredRowDelete('o', [7]), 'o', '7')).toBe(true);
  });

  it('the mark is on the options, so the context a cascade or a hook inherits does not carry it', async () => {
    const [options] = await sweep(RETAINED, true);
    expect(Object.getOwnPropertySymbols(options.context)).toEqual([]);
    expect(expiredOf({ where: { id: 'a' }, multi: true, context: options.context }, RETAINED.name, 'a')).toBeUndefined();
  });

  it('is kept for a row of a predicate delete, before a handler could take it off, and answered on a delete alone', async () => {
    const [options] = await sweep(RETAINED, false);
    const row = { id: 'a' };
    const after = { object: RETAINED.name, event: 'afterDelete', input: { id: 'a', options }, previous: row } as unknown as HookContext;
    keepPredicateRow(after, row, undefined);
    (after.input as any).options = {};
    expect(storedHookRow(after)).toEqual({ result: undefined, previous: row, expired: true });

    const update = { object: RETAINED.name, event: 'afterUpdate', input: { id: 'a', options }, previous: row, result: row } as unknown as HookContext;
    keepStoredHookRow('afterUpdate', update);
    expect(storedHookRow(update).expired).toBeUndefined();
  });
});
