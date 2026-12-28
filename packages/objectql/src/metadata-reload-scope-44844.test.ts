// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// What the engine plugin does for a `metadata:reloaded` event. A publish of
// display metadata alone (a dashboard, a page, a view) runs none of it: every
// part reads other types, one network round after another on a remote store. Any
// other event runs all of it: a package entry, an object, an artifact on the
// payload, a type nobody listed.
//
// The rule itself is pinned in core's `metadata-reload-scope-44844.test.ts`, the
// doors that announce a package as `app/ID` in runtime's
// `packages-reload-announce.test.ts` and in cloud-connection's install-local
// resync tests.

// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';
import { DISPLAY_METADATA_TYPES, ObjectKernel, type PluginContext } from '@objectstack/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { ObjectQL } from './engine.js';
import { OBJECTQL_SCHEMA_SYNCED_HOOK, ObjectQLPlugin } from './plugin.js';

type AnyRecord = Record<string, any>;

const SYSTEM = { context: { isSystem: true } } as const;
const PKG = 'com.example.desk';
const field = (name: string) => ({ [name]: { name, label: name, type: 'text' } });
const objectBody = (name: string, fields: AnyRecord = field('title')) => ({ name, label: name, sharingModel: 'public_read_write', fields });
const hookBody = (tag: string) => ({
  name: 'desk_stamp', object: 'desk_ticket', events: ['beforeInsert'], body: { language: 'js', source: `/* ${tag} */ return;` },
});
const actionBody = (tag: string) => ({
  name: 'desk_close', label: 'Close', type: 'script', objectName: 'desk_ticket', body: { language: 'js', source: `/* ${tag} */ return;` },
});
const dashboard = { name: 'desk_board', label: 'Desk', widgets: [] };
const tagOf = (body: AnyRecord | undefined) => /\/\* (\w+) \*\//.exec(body?.source ?? '')?.[1];

/** Rows in memory behind DDL that counts: a table exists once `syncSchema` ran for it, with the columns it was given. */
function memoryDriver() {
  const tables = new Map<string, { columns: Set<string>; rows: Map<string, AnyRecord> }>();
  const calls: string[] = [];
  /** The objects whose DDL the database refuses. */
  const refused = new Set<string>();
  let nextId = 0;
  const table = (object: string) => {
    const found = tables.get(object);
    if (!found) throw new Error(`no such table: ${object}`);
    return found;
  };
  const is = (value: unknown, want: any): boolean => {
    const a = value ?? null;
    if (want && typeof want === 'object' && !Array.isArray(want)) {
      return Object.entries(want).every(([op, v]) => {
        if (op === '$eq') return a === (v ?? null);
        if (op === '$ne') return a !== (v ?? null);
        if (op === '$in') return (v as unknown[]).includes(a);
        if (op === '$null') return (a === null) === (v === true);
        throw new Error(`operator ${op} is not in this double`);
      });
    }
    return a === (want ?? null);
  };
  const matches = (row: AnyRecord, where: any): boolean => !where || Object.entries(where).every(([key, want]) => {
    if (key === '$and') return (want as any[]).every((w) => matches(row, w));
    if (key === '$or') return (want as any[]).some((w) => matches(row, w));
    return is(row[key], want);
  });
  const driver: AnyRecord = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async syncSchema(object: string, schema: AnyRecord) {
      calls.push(`sync ${object}`);
      if (refused.has(object)) throw new Error('the database refused the DDL');
      const held = tables.get(object) ?? { columns: new Set<string>(), rows: new Map<string, AnyRecord>() };
      for (const name of Object.keys(schema.fields ?? {})) held.columns.add(name);
      tables.set(object, held);
    },
    async find(object: string, ast: any) {
      calls.push(`find ${object}`);
      const rows = [...table(object).rows.values()].filter((r) => matches(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(object: string, ast: any) {
      return (await driver.find(object, { ...ast, limit: 1 }))[0] ?? null;
    },
    async count(object: string, ast: any) {
      calls.push(`count ${object}`);
      return [...table(object).rows.values()].filter((r) => matches(r, ast?.where)).length;
    },
    async create(object: string, data: AnyRecord) {
      calls.push(`create ${object}`);
      const row = { ...data, id: data.id ?? `r_${++nextId}` };
      table(object).rows.set(String(row.id), row);
      return row;
    },
    async update(object: string, id: string, data: AnyRecord) {
      calls.push(`update ${object}`);
      const row = { ...table(object).rows.get(id), ...data, id };
      table(object).rows.set(id, row);
      return row;
    },
    async delete(object: string, id: string) {
      calls.push(`delete ${object}`);
      return table(object).rows.delete(id);
    },
  };
  return { driver, tables, calls, refused };
}

let running: ObjectKernel | undefined;
afterEach(async () => {
  await running?.shutdown();
  running = undefined;
});

/** The engine plugin with its own protocol, over an empty database. */
async function boot() {
  const store = memoryDriver();
  const announced: Array<{ at: 'before' | 'after'; changed: unknown; active: boolean }> = [];
  let synced = 0;
  let ctx!: PluginContext;
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  running = kernel;
  /** A subscriber that says when it heard an announce, and whether the item was stored as published by then. */
  const hears = (at: 'before' | 'after') => ctx.hook('metadata:reloaded', async (payload?: unknown) => {
    const changed = (payload as AnyRecord | undefined)?.changed;
    const [type, name] = String(changed?.[0] ?? '').split('/');
    const rows = [...(store.tables.get('sys_metadata')?.rows.values() ?? [])];
    announced.push({ at, changed, active: rows.some((r) => r.type === type && r.name === name && r.state === 'active') });
  });
  await kernel.use({
    name: 'test.driver', type: 'driver', version: '1.0.0',
    init: async (context: PluginContext) => {
      ctx = context;
      context.registerService('driver.memory', store.driver);
      hears('before');
    },
  } as never);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.after', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    init: async () => {},
    start: async () => {
      hears('after');
      ctx.hook(OBJECTQL_SCHEMA_SYNCED_HOOK, async () => { synced += 1; });
    },
  } as never);
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const protocol = kernel.getService<AnyRecord>('protocol');
  /** What the bound bodies did, by the tag their source carries. */
  const ran: string[] = [];
  ql.setDefaultBodyRunner((hook: AnyRecord) => async () => { ran.push(`hook ${tagOf(hook.body)}`); });
  ql.setDefaultActionRunner((action: AnyRecord) => (action.body ? async () => { ran.push(`action ${tagOf(action.body)}`); } : undefined));
  ql.registry.installPackage({ id: PKG, name: 'Desk', version: '1.0.0' } as never, 'code');
  store.calls.length = 0;
  synced = 0;

  const save = (type: string, item: AnyRecord, mode: 'draft' | 'publish') =>
    protocol.saveMetaItem({ type, name: item.name, item, mode, packageId: PKG });
  return {
    ...store, ql, protocol, announced, ran, save,
    /** The per-item door: a draft, then its publish. */
    publish: async (type: string, item: AnyRecord) => {
      await save(type, item, 'draft');
      return protocol.publishMetaItem({ type, name: item.name, packageId: PKG });
    },
    reload: (payload?: unknown) => ctx.trigger('metadata:reloaded', payload as never),
    syncs: () => synced,
    /** Writes one ticket and calls the action: what the two bodies bound now do. */
    use: async () => {
      ran.length = 0;
      await ql.insert('desk_ticket', { title: 't' }, SYSTEM);
      await ql.executeAction('desk_ticket', 'desk_close', {}).catch(() => { ran.push('action none'); });
      return [...ran];
    },
  };
}
type Rig = Awaited<ReturnType<typeof boot>>;

/** A stored item of another process: the row is there, and nothing in this one was told. */
const storeRow = (rig: Rig, type: string, item: AnyRecord) =>
  rig.driver.create('sys_metadata', { type, name: item.name, state: 'active', package_id: PKG, metadata: JSON.stringify(item) });

/** A kernel that missed four changes: a hook, an action, a new object and a new field. */
async function behind() {
  const rig = await boot();
  rig.ql.registry.registerObject(objectBody('desk_ticket') as never, PKG);
  await rig.ql.syncObjectSchema('desk_ticket');
  await storeRow(rig, 'hook', hookBody('stored'));
  await storeRow(rig, 'action', actionBody('stored'));
  rig.ql.registry.registerObject(objectBody('desk_ticket', { ...field('title'), ...field('topic') }) as never, PKG);
  rig.ql.registry.registerObject(objectBody('desk_reply') as never, PKG);
  const caughtUp = async () => ({
    ran: await rig.use(),
    newTable: rig.tables.has('desk_reply'),
    newColumn: rig.tables.get('desk_ticket')!.columns.has('topic'),
  });
  expect(await caughtUp()).toEqual({ ran: ['action none'], newTable: false, newColumn: false });
  rig.calls.length = 0;
  return { ...rig, caughtUp };
}
const CAUGHT_UP = { ran: ['hook stored', 'action stored'], newTable: true, newColumn: true };

describe('metadata:reloaded runs the hook and action re-binds and the schema sync', () => {
  it.each<[string, unknown]>([
    ['a package installed, upgraded or removed', { changed: [`app/${PKG}`] }],
    ['an object', { changed: ['object/desk_ticket'] }],
    ['an object extension', { changed: ['object_extension/desk_ticket'] }],
    ['a hook', { changed: ['hook/desk_stamp'] }],
    ['an action', { changed: ['action/desk_close'] }],
    ['a flow', { changed: ['flow/desk_escalate'] }],
    ['a type nobody listed', { changed: ['some_new_type/x'] }],
    ['a display type beside an object', { changed: ['dashboard/desk_board', 'object/desk_reply'] }],
    ['a display type beside an artifact', { changed: ['dashboard/desk_board'], metadata: {} }],
    ['the collections of an artifact', { changed: ['views', 'dashboards'] }],
    ['an empty list', { changed: [] }],
    ['no payload', undefined],
  ])('for %s', async (_what, payload) => {
    const rig = await behind();
    await rig.reload(payload);
    expect(rig.syncs()).toBe(1);
    expect(await rig.caughtUp()).toEqual(CAUGHT_UP);
  });

  it.each([...DISPLAY_METADATA_TYPES])('and asks the database nothing for a publish of a %s', async (type) => {
    const rig = await behind();
    await rig.reload({ changed: [`${type}/x`] });
    expect(rig.calls).toEqual([]);
    expect(rig.syncs()).toBe(0);
    // What was missed is not lost: the next event of any other type finds it.
    await rig.reload({ changed: [`app/${PKG}`] });
    expect(rig.syncs()).toBe(1);
    expect(await rig.caughtUp()).toEqual(CAUGHT_UP);
  });
});

describe('through the publish doors', () => {
  it('the first object of a package published on a running server gets its table, and a new field its column', async () => {
    const rig = await boot();
    await rig.save('object', objectBody('desk_ticket'), 'draft');
    await rig.save('dashboard', dashboard, 'draft');
    expect(rig.tables.has('desk_ticket')).toBe(false);
    expect((await rig.protocol.publishPackageDrafts({ packageId: PKG })).outcome).toBe('published');
    await expect(rig.ql.insert('desk_ticket', { title: 'one' }, SYSTEM)).resolves.toMatchObject({ title: 'one' });

    await rig.publish('object', objectBody('desk_ticket', { ...field('title'), ...field('topic') }));
    expect(rig.tables.get('desk_ticket')!.columns.has('topic')).toBe(true);
  });

  it('a published hook or action is bound, its next version replaces it, and a delete unbinds it', async () => {
    const rig = await boot();
    await rig.publish('object', objectBody('desk_ticket'));
    await rig.publish('hook', hookBody('first'));
    await rig.publish('action', actionBody('first'));
    expect(await rig.use()).toEqual(['hook first', 'action first']);
    await rig.publish('hook', hookBody('second'));
    await rig.publish('action', actionBody('second'));
    // A dashboard published next leaves what is bound as it is.
    await rig.publish('dashboard', dashboard);
    expect(await rig.use()).toEqual(['hook second', 'action second']);
    await rig.protocol.deleteMetaItem({ type: 'hook', name: 'desk_stamp', packageId: PKG });
    await rig.protocol.deleteMetaItem({ type: 'action', name: 'desk_close', packageId: PKG });
    // The delete's own signal re-binds without being waited for; a reload queues behind it.
    await rig.reload({ changed: [`app/${PKG}`] });
    expect(await rig.use()).toEqual(['action none']);
  });

  it('a published dashboard is announced once to every subscriber, in the same order, when it is stored', async () => {
    const rig = await boot();
    await rig.publish('object', objectBody('desk_ticket'));
    await rig.publish('dashboard', dashboard);
    expect(rig.announced).toEqual(['object/desk_ticket', 'dashboard/desk_board'].flatMap((changed) => [
      { at: 'before', changed: [changed], active: true },
      { at: 'after', changed: [changed], active: true },
    ]));
  });

  it('a table the database refused is not built by the next dashboard publish; publishing any object builds it', async () => {
    const rig = await boot();
    rig.refused.add('desk_ticket');
    const answer = await rig.publish('object', objectBody('desk_ticket'));
    rig.refused.clear();
    // The publish has said so.
    expect(answer.advisories).toEqual([expect.objectContaining({ rule: 'object-storage-sync-refused' })]);
    expect(rig.tables.has('desk_ticket')).toBe(false);
    await rig.publish('dashboard', dashboard);
    expect(rig.tables.has('desk_ticket')).toBe(false);
    await rig.publish('object', objectBody('desk_reply'));
    expect(rig.tables.has('desk_ticket')).toBe(true);
  });
});
