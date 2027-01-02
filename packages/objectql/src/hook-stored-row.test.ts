// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439] `storedHookRow`: the stored row and the pre-image of a dispatch, out
 * of reach of the hooks that dispatch runs. What an audit entry makes of it is
 * pinned on a real driver in plugin-audit
 * (`audit-stored-values.integration.test.ts`); this file holds the module's own
 * contract. The reader and the list the engines add their lookups to live in
 * `@objectstack/core` (`stored-hook-row.test.ts` there).
 */

import { describe, it, expect, vi } from 'vitest';
import type { HookContext } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import { keepPredicateRow, keepPreImages, keepStoredHookRow, renewPreImage, storedHookRow } from './hook-stored-row.js';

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

  it('a map and a set are copied with what they hold, one that holds itself too; a subclass comes back as the plain one', () => {
    class Named extends Map<string, unknown> {}
    const map = new Map<string, any>([['k', { a: 1 }]]);
    map.set('self', map);
    const context = ctx({ result: { map, set: new Set([1]), named: new Named([['k', 1]]) } });
    keepStoredHookRow('afterInsert', context);
    const first = storedHookRow(context).result as any;
    first.map.get('k').a = 9;
    first.set.add(2);
    const second = storedHookRow(context).result as any;
    expect(second.map.get('k')).toEqual({ a: 1 });
    expect(second.map.get('self')).toBe(second.map);
    expect(second.map).not.toBe(map);
    expect(second.set).toEqual(new Set([1]));
    expect(second.named).toEqual(new Map([['k', 1]]));
    expect(Object.getPrototypeOf(second.named)).toBe(Map.prototype);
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

  it('[#47837] the row an update read again is the pre-image of its after phase, whatever a hook did to the first', () => {
    const context = ctx({ previous: { id: '1', status: 'draft' } });
    keepStoredHookRow('beforeUpdate', context);
    const again = { id: '1', status: 'submitted', tags: ['a'] };
    renewPreImage(context, again, { id: '1', status: 'draft' });
    Object.assign(context, { previous: again, result: { id: '1' } });
    again.tags.push('EDITED');
    keepStoredHookRow('afterUpdate', context);
    expect(storedHookRow(context).previous).toEqual({ id: '1', status: 'submitted', tags: ['a'] });
    // Where no handler ran before the write, the after phase keeps `ctx.previous` itself.
    const unheard = ctx({ previous: { id: '2' }, result: { id: '2' } });
    renewPreImage(unheard, { id: 'not kept' }, { id: '2' });
    keepStoredHookRow('afterUpdate', unheard);
    expect(storedHookRow(unheard).previous).toEqual({ id: '2' });
  });

  it('a predicate write\'s row: composed over the kept pre-image, temporal values in the stored form', () => {
    const row = { id: '1', day: null, due: null, at: null, note: 'kept', done: 0 };
    keepPreImages([row], [{ ...row, done: false }]);
    // The row's own dispatch keeps nothing: an earlier row's hook may have run.
    row.note = 'EDITED BEFORE ITS DISPATCH';
    keepStoredHookRow('beforeUpdate', ctx({ previous: row, dispatch: { mode: 'per-row', index: 1 } }));
    row.note = 'EDITED';
    const payload = { day: '2026-01-01T23:00:00Z', due: new Date(0), at: '09:05', done: 1 };
    const after = ctx({ previous: row, result: { ...row, ...payload, done: true } });
    const fields = { day: { type: 'date' }, due: { type: 'datetime' }, at: { type: 'time' }, done: { type: 'boolean' } };
    keepPredicateRow(after, row, { fields }, payload);
    (after as any).result.done = 'ANSWER';
    keepStoredHookRow('afterUpdate', after);
    expect(storedHookRow(after)).toEqual({
      previous: { id: '1', day: null, due: null, at: null, note: 'kept', done: false },
      result: { id: '1', day: '2026-01-01', due: '1970-01-01T00:00:00.000Z', at: '09:05:00', note: 'kept', done: true },
    });
  });

  it('another copy of this module in the process answers for its own dispatches (the package\'s two entries, ESM and CJS)', async () => {
    vi.resetModules();
    const other = await import('./hook-stored-row.js');
    expect(other.keepStoredHookRow).not.toBe(keepStoredHookRow);
    for (const keep of [keepStoredHookRow, other.keepStoredHookRow]) {
      const context = ctx({ result: { id: '1' } });
      keep('afterInsert', context);
      (context as any).result = { id: 'ANSWER' };
      expect(storedHookRow(context).result).toEqual({ id: '1' });
      expect(other.storedHookRow(context).result).toEqual({ id: '1' });
    }
  });

  it('a context no engine dispatched answers its own members', () => {
    const result = { id: '1' };
    expect(storedHookRow(ctx({ result }))).toEqual({ result, previous: undefined });
  });

  it('a list read and a `before*` event answer the context\'s own members, as the hooks left them', async () => {
    const engine = new ObjectQL();
    const seen: unknown[] = [];
    for (const event of ['afterFind', 'beforeUpdate']) {
      engine.registerHook(event, (c: any) => { c.previous = 'HOOK'; c.result = 'HOOK'; }, { priority: 1 });
      engine.registerHook(event, (c) => { seen.push(storedHookRow(c)); }, { priority: 2 });
    }
    await engine.triggerHooks('afterFind', ctx({ result: [{ id: '1' }] }));
    await engine.triggerHooks('beforeUpdate', ctx({ previous: { id: '1' } }));
    expect(seen).toEqual([{ result: 'HOOK', previous: 'HOOK' }, { result: 'HOOK', previous: 'HOOK' }]);
  });
});

/**
 * A driver that answers its own nested objects, as `driver-memory` and
 * `driver-mongodb` do on a create and `driver-memory` does on a read: two rows
 * given one object answer that one object. Not `driver-memory` itself, whose
 * test consumers are a closed census (`check:driver-memory-census`).
 */
function ownObjectsDriver() {
  const table = new Map<string, Record<string, any>>();
  const wanted = (ast: any): Record<string, any>[] => {
    const id = ast?.where?.id;
    const ids: unknown[] | undefined = id === undefined ? undefined : Array.isArray(id?.$in) ? id.$in : [id?.$eq ?? id];
    return [...table.values()].filter((row) => !ids || ids.includes(row.id));
  };
  const driver = {
    name: 'own-objects', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; }, async syncSchema() {},
    async find(_object: string, ast: unknown) { return wanted(ast).map((row) => ({ ...row })); },
    async findOne(object: string, ast: unknown) { return (await driver.find(object, ast))[0] ?? null; },
    async count(_object: string, ast: unknown) { return wanted(ast).length; },
    async create(_object: string, data: Record<string, any>) {
      const row = { ...data, id: data.id ?? `r${table.size + 1}` };
      table.set(row.id, row);
      return { ...row };
    },
    async bulkCreate(object: string, rows: Record<string, any>[]) { return Promise.all(rows.map((row) => driver.create(object, row))); },
    async update(_object: string, id: string, data: Record<string, any>) {
      const row = { ...table.get(id), ...data, id };
      table.set(id, row);
      return { ...row };
    },
    async updateMany(object: string, ast: unknown, data: Record<string, any>) {
      const rows = wanted(ast);
      for (const row of rows) await driver.update(object, row.id, data);
      return rows.length;
    },
    async delete(_object: string, id: string) { return table.delete(id); },
    async deleteMany(_object: string, ast: unknown) { return wanted(ast).filter((row) => table.delete(row.id)).length; },
  };
  return driver;
}

describe('[#44439] storedHookRow: rows of one write that share a nested object', () => {
  const shape = () => ({ a: { b: 1 } });
  /** Runs `hook` first and answers what `storedHookRow` says to the last handler, per row, of the nested value and of the row's name. */
  const written = async (
    event: string, hook: (c: any) => void,
    write: (engine: ObjectQL, ids: string[]) => Promise<unknown>, seed: Record<string, unknown>[] = [],
  ) => {
    const engine = new ObjectQL();
    engine.registerDriver(ownObjectsDriver() as any, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'o', label: 'O', fields: {
        name: { name: 'name', type: 'text' }, shape: { name: 'shape', type: 'json' },
        preset: { name: 'preset', type: 'json', defaultValue: { a: { b: 1 } } },
      },
    } as any);
    const ids: string[] = [];
    for (const row of seed.length ? await engine.insert('o', seed) as any[] : []) ids.push(row.id);
    const seen: unknown[] = [];
    engine.registerHook(event, hook, { priority: 1 });
    engine.registerHook(event.replace('before', 'after'), (c) => {
      const { result, previous } = storedHookRow(c) as { result: any; previous: any };
      seen.push({ old: previous?.shape?.a.b, new: result?.shape?.a.b, preset: (result ?? previous)?.preset?.a.b, name: result?.name });
    }, { priority: 2 });
    await write(engine, ids);
    return seen;
  };
  const editAnswer = (c: any): void => { c.result.shape.a.b = 'EDIT'; c.result.preset.a.b = 'EDIT'; c.result.name = 'EDIT'; };
  const editPreImage = (c: any): void => { c.previous.shape.a.b = 'EDIT'; c.previous.preset.a.b = 'EDIT'; };

  it.each([['one shared object', true], ['an object of its own per row', false]])(
    'batch create, %s and an object `defaultValue`: every row is as stored', async (_label, oneObject) => {
      const shared = shape();
      const rows = ['r1', 'r2', 'r3'].map((name) => ({ name, shape: oneObject ? shared : shape() }));
      expect(await written('afterInsert', editAnswer, (engine) => engine.insert('o', rows))).toEqual(
        ['r1', 'r2', 'r3'].map((name) => ({ old: undefined, new: 1, preset: 1, name })),
      );
    },
  );

  it.each(['beforeUpdate', 'afterUpdate'])('[#47876] update by id (%s): the pre-image is the stored one, though the row is read again after the hook', async (event) => {
    expect(await written(event, editPreImage, (engine, ids) => engine.update('o', { id: ids[0], name: 'n' } as any), [{ name: 'r1', shape: shape() }]))
      .toMatchObject([{ old: 1, name: 'n' }]);
  });

  it.each([['deletes', (c: any) => { delete c.previous.id; }], ['edits', (c: any) => { c.previous.id = 'another'; }]])(
    '[#47876] bulk update, and a beforeUpdate hook %s `previous.id`: the rows matched are written, each with its own pre-image', async (_how, hook) => {
      for (const names of [['r1'], ['r1', 'r2']]) {
        expect(await written('beforeUpdate', hook, (engine, ids) =>
          engine.update('o', { name: 'n' }, { where: { id: { $in: ids } }, multi: true } as any),
        names.map((name, i) => ({ name, shape: { a: { b: i } } })))).toMatchObject(names.map((_name, i) => ({ old: i, new: i, name: 'n' })));
      }
    });

  it.each(['beforeUpdate', 'afterUpdate'])('bulk update (%s): every row\'s pre-image is the stored one', async (event) => {
    const shared = shape();
    expect(await written(event, editPreImage, (engine, ids) =>
      engine.update('o', { name: 'n' }, { where: { id: { $in: ids } }, multi: true } as any),
    [{ name: 'r1', shape: shared }, { name: 'r2', shape: shared }])).toEqual(
      ['r1', 'r2'].map(() => ({ old: 1, new: 1, preset: 1, name: 'n' })),
    );
  });

  it.each(['beforeDelete', 'afterDelete'])('bulk delete (%s): every row\'s pre-image is the stored one', async (event) => {
    const shared = shape();
    expect(await written(event, editPreImage, (engine, ids) =>
      engine.delete('o', { where: { id: { $in: ids } }, multi: true } as any),
    [{ name: 'r1', shape: shared }, { name: 'r2', shape: shared }])).toEqual(
      ['r1', 'r2'].map(() => ({ old: 1, new: undefined, preset: 1, name: undefined })),
    );
  });

  it('a batch create no handler matches keeps nothing', async () => {
    const engine = new ObjectQL();
    engine.registerDriver(ownObjectsDriver() as any, true);
    await engine.init();
    engine.registry.registerObject({ name: 'o', label: 'O', fields: { name: { name: 'name', type: 'text' } } } as any);
    const contexts: HookContext[] = [];
    engine.registerHook('beforeInsert', (c) => { contexts.push(c); });
    await engine.insert('o', [{ name: 'r1' }, { name: 'r2' }]);
    (contexts[1] as any).result = 'its own';
    expect(storedHookRow(contexts[1]!).result).toBe('its own');
  });
});

/**
 * [#44539] What the realtime event says of a row, on a driver that answers a
 * boolean as a number. The handlers are then handed a converted copy, and the
 * event keeps the driver's spelling whether a handler runs or not. The totals
 * and events on SQLite are `packages/qa/dogfood/test/hook-answer-rollup-event.test.ts`.
 */
describe('[#44539] the event of a write is made from the stored row, in the driver\'s spelling', () => {
  const published = async (hook?: (c: any) => void) => {
    const driver = ownObjectsDriver();
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'o', label: 'O', fields: {
        name: { name: 'name', type: 'text' }, done: { name: 'done', type: 'boolean' }, shape: { name: 'shape', type: 'json' },
      },
    } as any);
    for (const verb of ['create', 'update'] as const) {
      const real = driver[verb] as (...args: any[]) => Promise<any>;
      (driver as any)[verb] = async (...args: any[]) => { const row = structuredClone(await real(...args)); return { ...row, done: Number(row.done) }; };
    }
    const events: any[] = [];
    engine.setRealtimeService({ publish: async (e: any) => { events.push(e.payload); }, subscribe: async () => '', unsubscribe: async () => {} } as any);
    if (hook) for (const event of ['afterInsert', 'afterUpdate']) engine.registerHook(event, hook);
    await engine.insert('o', [{ id: '1', name: 'n', done: true, shape: { a: { b: 1 } } }, { id: '2', name: 'n', done: false }]);
    await engine.update('o', { id: '1', name: 'm', done: false });
    return events.map(({ type, recordId, after, changes }) => ({ type, recordId, after: { ...after, created_at: 0, updated_at: 0 }, changes }));
  };

  it.each<[string, (c: any) => void]>([
    ['no change', () => {}],
    ['an edit in place, nested values too', (c) => {
      Object.assign(c.result, { id: 'another', name: 'ANSWER', done: 'ANSWER', extra: 1 });
      if (c.result.shape) c.result.shape.a.b = 'ANSWER';
    }],
    ['a flipped boolean', (c) => { c.result.done = !c.result.done; }],
    ['`null`', (c) => { c.result = null; }],
    ['an edited payload', (c) => { c.input.data.name = 'ANSWER'; c.input.id = 'another'; }],
  ])('%s', async (_label, hook) => {
    const plain = await published();
    expect(plain.map((e) => [e.recordId, e.after.done])).toEqual([['1', 1], ['2', 0], ['1', 0]]);
    expect(await published(hook)).toEqual(plain);
  });
});
