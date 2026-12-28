// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The recycle bin's doors on an object with `requiredPermissions`. The listing
// and the overview show an object's entries and counts to a manager who may
// read that object: one its `requiredPermissions` refuse the read is answered
// as one without the grant. Restore and purge ask the object gate, which asks
// the capability for their own verb.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { objectPermissionGrants, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';

const CAP = 'qa_gated_accounts';
const FIELDS = { name: { name: 'name', type: 'text' } };
const OBJECTS = [
  { name: 'qa_open', label: 'Open', fields: FIELDS },
  { name: 'qa_update_gated', label: 'Update gated', fields: FIELDS, requiredPermissions: { update: [CAP] } },
  { name: 'qa_delete_gated', label: 'Delete gated', fields: FIELDS, requiredPermissions: { delete: [CAP] } },
  { name: 'qa_read_gated', label: 'Read gated', fields: FIELDS, requiredPermissions: { read: [CAP] } },
  { name: 'qa_list_gated', label: 'List gated', fields: FIELDS, requiredPermissions: [CAP] },
];
const GATED = ['qa_delete_gated', 'qa_list_gated', 'qa_read_gated', 'qa_update_gated'];
/** The objects a manager without the capability may read. */
const READABLE = ['qa_delete_gated', 'qa_open', 'qa_update_gated'];

const set = (name: string, entry: Record<string, unknown>, systemPermissions: string[] = []): PermissionSet =>
  ({ name, label: name, objects: { '*': entry }, systemPermissions }) as unknown as PermissionSet;
const MODIFY_ALL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true };
const SETS = [
  set('member_default', {}),
  set('qa_modify_all', MODIFY_ALL),
  set('qa_bin_manager', { allowRead: true, manageRecycleBin: true }),
  set('qa_reader', { allowRead: true, allowDelete: true }),
  set('qa_modify_all_capable', MODIFY_ALL, [CAP]),
];

const ORG = 'org_a';
const SYSTEM = { context: { isSystem: true, userId: 'usr_deleter', tenantId: ORG } } as never;
const as = (permission: string) => ({ context: { userId: `usr_${permission}`, tenantId: ORG, positions: [], permissions: [permission] } }) as never;

/** What each door answers: `true` served, else the refusal's code. */
interface Doors { list: unknown; restore: unknown; purge: unknown }
const SERVED: Doors = { list: true, restore: true, purge: true };
const NO = 'PERMISSION_DENIED';

/** The doors' answers, by caller, then object. */
const DOORS: Record<string, Record<string, Doors>> = {
  qa_modify_all: {
    qa_open: SERVED,
    qa_update_gated: { list: true, restore: NO, purge: true },
    qa_delete_gated: { list: true, restore: true, purge: NO },
    qa_read_gated: { list: NO, restore: true, purge: true },
    qa_list_gated: { list: NO, restore: NO, purge: NO },
  },
  qa_bin_manager: {
    qa_open: SERVED,
    qa_update_gated: { list: true, restore: NO, purge: true },
    qa_delete_gated: { list: true, restore: true, purge: NO },
    qa_read_gated: { list: NO, restore: true, purge: true },
    qa_list_gated: { list: NO, restore: NO, purge: NO },
  },
  // CONTROL: a caller without the grant.
  qa_reader: Object.fromEntries(OBJECTS.map((o) => [o.name, { list: NO, restore: NO, purge: NO }])),
  // CONTROL: a caller with the capability.
  qa_modify_all_capable: Object.fromEntries(OBJECTS.map((o) => [o.name, SERVED])),
};

describe('the recycle bin\'s doors on an object with requiredPermissions', () => {
  let engine: ObjectQL;
  let security: { getEffectiveObjectPermissions(context: unknown): Promise<Record<string, any>> };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqliteWasmDriver({ filename: ':memory:' }) as never, true);
    await engine.init();
    engine.registerApp({
      id: 'com.objectstack.qa.recycle-bin-doors', name: 'Recycle bin doors', version: '1.0.0', type: 'plugin', scope: 'system',
      objects: [SysRecycleBin, ...OBJECTS],
    } as never);
    await engine.syncSchemas();
    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: engine,
      metadata: {
        get: async (type: string, name: string) => (type === 'permission' ? SETS.find((s) => s.name === name) : engine.getSchema(name)) ?? null,
        list: async () => SETS,
      },
      'org-scoping': { name: 'com.objectstack.org-scoping' },
      tenancy: { posture: 'isolated' },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      hook: () => undefined,
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
    security = ctx.registerService.mock.calls.find((c) => c[0] === 'security')![1];
  }, 60_000);

  afterAll(async () => { await engine?.destroy(); });

  /** A fresh entry of `object`, deleted by someone who is none of the callers. */
  const entryOf = async (object: string): Promise<string> => {
    const row = (await engine.insert(object, { name: object }, SYSTEM)) as { id: string };
    await engine.delete(object, { where: { id: row.id }, ...(SYSTEM as object) } as never);
    const page = await engine.listRecycleBin(object, SYSTEM);
    return page.entries.find((e) => e.recordId === row.id)!.id;
  };
  const answer = async (door: () => Promise<unknown>): Promise<unknown> => {
    try { return Boolean(await door()); } catch (e) { return (e as { code?: string }).code ?? e; }
  };

  for (const [caller, objects] of Object.entries(DOORS)) {
    it(`${caller}: listing asks the read, restore and purge ask their own verb`, async () => {
      const read: Record<string, Doors> = {};
      for (const object of Object.keys(objects)) {
        const entry = await entryOf(object);
        const list = await answer(async () => (await engine.listRecycleBin(object, as(caller))).entries.some((e) => e.id === entry));
        const restore = await answer(() => engine.restore(entry, as(caller)));
        const purge = await answer(async () => engine.purge(await entryOf(object), as(caller)));
        read[object] = { list, restore, purge };
      }
      expect(read).toEqual(objects);
    });
  }

  it('the overview serves the entries and counts of the managed objects the caller may read', async () => {
    for (const { name } of OBJECTS) await entryOf(name);
    const all = OBJECTS.map((o) => o.name).sort();
    for (const [caller, expected] of [
      ['qa_modify_all', READABLE], ['qa_bin_manager', READABLE], ['qa_modify_all_capable', all], ['qa_reader', []],
    ] as const) {
      const page = await engine.listRecycleBinOverview(as(caller));
      expect(page.counts.map((c) => c.object), caller).toEqual(expected);
      expect([...new Set(page.entries.map((e) => e.object))].sort(), caller).toEqual(expected);
    }
  });

  it('the overview\'s `object` filter answers no entry of an object the caller may not read, and leaves it out of the counts', async () => {
    for (const { name } of OBJECTS) await entryOf(name);
    for (const [caller, served] of [
      ['qa_modify_all', READABLE], ['qa_bin_manager', READABLE], ['qa_modify_all_capable', OBJECTS.map((o) => o.name).sort()],
    ] as const) {
      for (const { name: object } of OBJECTS) {
        const page = await engine.listRecycleBinOverview({ ...(as(caller) as object), object } as never);
        expect(page.counts.map((c) => c.object), `${caller} ${object}`).toEqual(served);
        expect([...new Set(page.entries.map((e) => e.object))], `${caller} ${object}`).toEqual((served as readonly string[]).includes(object) ? [object] : []);
      }
    }
  });

  it('the system lists every object\'s bin', async () => {
    for (const { name } of OBJECTS) await entryOf(name);
    for (const { name } of OBJECTS) expect((await engine.listRecycleBin(name, SYSTEM)).entries.length, name).toBeGreaterThan(0);
    expect((await engine.listRecycleBinOverview(SYSTEM)).counts.map((c) => c.object)).toEqual(OBJECTS.map((o) => o.name).sort());
  });

  it('the served map withholds what the capability refuses', async () => {
    for (const caller of ['qa_modify_all', 'qa_bin_manager']) {
      const map = await security.getEffectiveObjectPermissions((as(caller) as any).context);
      const grants = (object: string) =>
        (['allowRead', 'manageRecycleBin', 'allowRestoreOwnDeleted', 'allowDelete'] as const).map((bit) => objectPermissionGrants(map[object], bit));
      expect(grants('qa_delete_gated'), caller).toEqual([true, true, true, false]);
      expect(map.qa_delete_gated.apiOperations, caller).toContain('restore');
      expect(map.qa_delete_gated.apiOperations, caller).not.toContain('purge');
      for (const object of ['qa_read_gated', 'qa_list_gated']) expect(grants(object), `${caller} ${object}`).toEqual(Array(4).fill(false));
    }
    // CONTROL: the capability is what withheld them.
    const capable = await security.getEffectiveObjectPermissions((as('qa_modify_all_capable') as any).context);
    for (const object of GATED) expect(objectPermissionGrants(capable[object], 'manageRecycleBin'), object).toBe(true);
  });
});
