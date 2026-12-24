// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439] `storedHookRow`: the stored row and the pre-image of a dispatch, out
 * of reach of the hooks that dispatch runs. What an audit entry makes of it is
 * pinned on a real driver in plugin-audit
 * (`audit-stored-values.integration.test.ts`); this file holds the module's own
 * contract.
 */

import { describe, it, expect, vi } from 'vitest';
import type { HookContext } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import { carryPreImage, keepPredicateRow, keepStoredHookRow, storedHookRow } from './hook-stored-row.js';

const ctx = (members: Record<string, unknown>): HookContext => ({ object: 'o', input: {}, ...members }) as unknown as HookContext;

describe('[#44439] storedHookRow', () => {
  it('is what the engine handed the dispatch, for every handler and after it', async () => {
    const engine = new ObjectQL();
    const seen: unknown[] = [];
    engine.registerHook('afterUpdate', (c: any) => {
      c.result.name = 'ANSWER';
      c.result.nested.list[0].deep = 'ANSWER';
      c.previous = { name: 'ANSWER' };
      c.result = null;
    }, { priority: 1 });
    engine.registerHook('afterUpdate', (c) => { seen.push(storedHookRow(c)); }, { priority: 2 });
    const context = ctx({
      result: { id: '1', name: 'new', nested: { list: [{ deep: 1 }] } },
      previous: { id: '1', name: 'old' },
    });
    await engine.triggerHooks('afterUpdate', context);
    const expected = {
      result: { id: '1', name: 'new', nested: { list: [{ deep: 1 }] } },
      previous: { id: '1', name: 'old' },
    };
    expect(seen).toEqual([expected]);
    expect(storedHookRow(context)).toEqual(expected);
  });

  it('keeps the pre-image from before the first `before*` handler', async () => {
    const engine = new ObjectQL();
    engine.registerHook('beforeDelete', (c: any) => { c.previous.name = 'EDITED'; });
    engine.registerHook('afterDelete', () => {});
    const context = ctx({ previous: { id: '1', name: 'old' } });
    await engine.triggerHooks('beforeDelete', context);
    (context as any).result = true;
    await engine.triggerHooks('afterDelete', context);
    expect(storedHookRow(context)).toEqual({ result: true, previous: { id: '1', name: 'old' } });
  });

  it('answers a fresh copy: a reader cannot change what the next one gets', () => {
    const context = ctx({ result: { at: new Date(0), bytes: new Uint8Array([1, 2]), list: [{ a: 1 }] } });
    keepStoredHookRow('afterInsert', context);
    const first = storedHookRow(context).result as any;
    first.at.setTime(5);
    first.bytes[0] = 9;
    first.list[0].a = 9;
    expect(storedHookRow(context).result).toEqual({ at: new Date(0), bytes: new Uint8Array([1, 2]), list: [{ a: 1 }] });
  });

  it('copies a row of a driver\'s own class, a binary value and a value that names itself; keeps another class by reference', () => {
    class DriverRow { constructor(public id: string, public self?: unknown) {} }
    class ObjectId { constructor(readonly hex: string) {} }
    const oid = new ObjectId('ab');
    const loop: Record<string, unknown> = { oid, bytes: Buffer.from('ab') };
    loop.loop = loop;
    const row = new DriverRow('1', loop);
    const context = ctx({ result: row });
    keepStoredHookRow('afterInsert', context);
    row.id = 'EDITED';
    (loop.bytes as Buffer)[0] = 0;
    loop.oid = null;
    const kept = storedHookRow(context).result as any;
    expect(kept.id).toBe('1');
    expect(kept.self.oid).toBe(oid);
    expect(kept.self.bytes.toString()).toBe('ab');
    expect(kept.self.loop).toBe(kept.self);
  });

  it('keeps one read record and no list; a create has no pre-image', () => {
    const one = ctx({ result: { id: '1' } });
    keepStoredHookRow('afterFind', one);
    (one as any).result = { id: 'another' };
    expect(storedHookRow(one).result).toEqual({ id: '1' });

    const rows = [{ id: '1' }];
    const list = ctx({ result: rows });
    keepStoredHookRow('afterFind', list);
    expect(storedHookRow(list).result).toBe(rows);

    const create = ctx({ result: { id: '1' }, previous: { id: 'invented' } });
    keepStoredHookRow('afterInsert', create);
    expect(storedHookRow(create).previous).toBeUndefined();
  });

  it('a second dispatch on one context keeps that dispatch\'s row', () => {
    const context = ctx({ result: { id: '1' }, previous: { id: '1' } });
    keepStoredHookRow('beforeUpdate', context);
    keepStoredHookRow('afterUpdate', context);
    Object.assign(context, { result: { id: '2' }, previous: { id: '2', n: 1 } });
    keepStoredHookRow('afterUpdate', context);
    expect(storedHookRow(context)).toEqual({ result: { id: '2' }, previous: { id: '2', n: 1 } });
  });

  it('a predicate write\'s row: composed over the kept pre-image, temporal values in the stored form', () => {
    const row = { id: '1', day: null, due: null, at: null, note: 'kept', done: 0 };
    const before = ctx({ previous: row });
    keepStoredHookRow('beforeUpdate', before);
    carryPreImage(before, row);
    row.note = 'EDITED';
    const payload = { day: '2026-01-01T23:00:00Z', due: new Date(0), at: '09:05', done: 1 };
    const after = ctx({ previous: row, result: { ...row, ...payload, done: true } });
    const fields = { day: { type: 'date' }, due: { type: 'datetime' }, at: { type: 'time' }, done: { type: 'boolean' } };
    keepPredicateRow(after, row, { fields }, payload);
    (after as any).result.done = 'ANSWER';
    keepStoredHookRow('afterUpdate', after);
    expect(storedHookRow(after)).toEqual({
      previous: { id: '1', day: null, due: null, at: null, note: 'kept', done: 0 },
      result: { id: '1', day: '2026-01-01', due: '1970-01-01T00:00:00.000Z', at: '09:05:00', note: 'kept', done: true },
    });
  });

  it('is read through another copy of this module (the package\'s two entries, ESM and CJS)', async () => {
    const context = ctx({ result: { id: '1' } });
    keepStoredHookRow('afterInsert', context);
    (context as any).result = { id: 'ANSWER' };
    vi.resetModules();
    const other = await import('./hook-stored-row.js');
    expect(other.storedHookRow).not.toBe(storedHookRow);
    expect(other.storedHookRow(context).result).toEqual({ id: '1' });
  });

  it('a context no engine dispatched answers its own members', () => {
    const result = { id: '1' };
    expect(storedHookRow(ctx({ result }))).toEqual({ result, previous: undefined });
  });
});
