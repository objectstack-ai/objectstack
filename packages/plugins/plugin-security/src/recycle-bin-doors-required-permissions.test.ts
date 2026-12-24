// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The engine's recycle-bin doors on an object that declares
 * `requiredPermissions` (ADR-0066 D3/⑤), through a real `ObjectQL`, the real
 * `sys_recycle_bin` object and the real `SecurityPlugin`.
 *
 * The permission map `/auth/me/permissions` serves withholds what a capability
 * refuses the caller. The bin's doors do not decide on that answer: they judge
 * `manageRecycleBin` as a grant of its own (ADR-0148 D5), and the capability of
 * a `restore` or a `purge` is the middleware's to ask. So the served map moves
 * and no door does. Every answer in `DOORS` was read on the tree before the map
 * knew the capability, for the same callers.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { objectPermissionGrants, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';

const CAP = 'qa_purge_accounts';
const FIELDS = { name: { name: 'name', type: 'text' } };
const OBJECTS = [
  { name: 'qa_open', label: 'Open', fields: FIELDS },
  { name: 'qa_delete_gated', label: 'Delete gated', fields: FIELDS, requiredPermissions: { delete: [CAP] } },
  { name: 'qa_read_gated', label: 'Read gated', fields: FIELDS, requiredPermissions: { read: [CAP] } },
  { name: 'qa_list_gated', label: 'List gated', fields: FIELDS, requiredPermissions: [CAP] },
];
const GATED = ['qa_delete_gated', 'qa_list_gated', 'qa_read_gated'];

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

/** Caller, then object: the listing, the restore and the purge of an entry someone else deleted. */
const DOORS: Record<string, Record<string, Doors>> = {
  qa_modify_all: {
    qa_open: SERVED,
    qa_delete_gated: { list: true, restore: true, purge: NO },
    qa_read_gated: SERVED,
    qa_list_gated: { list: true, restore: NO, purge: NO },
  },
  qa_bin_manager: {
    qa_open: SERVED,
    qa_delete_gated: { list: true, restore: true, purge: NO },
    qa_read_gated: SERVED,
    qa_list_gated: { list: true, restore: NO, purge: NO },
  },
  // CONTROL: no bin grant, so every door refuses, gated object or not.
  qa_reader: Object.fromEntries(OBJECTS.map((o) => [o.name, { list: NO, restore: NO, purge: NO }])),
  // CONTROL: the capability is held, so every door serves.
  qa_modify_all_capable: Object.fromEntries(OBJECTS.map((o) => [o.name, SERVED])),
};

describe('the recycle-bin doors on an object that requires a capability', () => {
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
    it(`${caller}: the listing, the restore and the purge answer as before the map knew the capability`, async () => {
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

  it('the overview holds every object whose bin the caller is granted, gated or not', async () => {
    for (const { name } of OBJECTS) await entryOf(name);
    const all = OBJECTS.map((o) => o.name).sort();
    for (const [caller, expected] of [
      ['qa_modify_all', all], ['qa_bin_manager', all], ['qa_modify_all_capable', all], ['qa_reader', []],
    ] as const) {
      const page = await engine.listRecycleBinOverview(as(caller));
      expect(page.counts.map((c) => c.object), caller).toEqual(expected);
      expect([...new Set(page.entries.map((e) => e.object))].sort(), caller).toEqual(expected);
    }
  });

  it('the served map: a refused delete leaves the bin grants and withholds purge; a refused read takes them', async () => {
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
