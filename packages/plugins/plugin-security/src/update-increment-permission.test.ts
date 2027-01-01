// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] A by-id update's `increment` (`UpdateIncrementOptions`,
 * `@objectstack/spec/contracts`) is judged as a write of the field AND as a
 * read of it, over a real `ObjectQL` on the SQL driver with the real
 * `SecurityPlugin` in front.
 *
 * `increment` is an option, and field permissions read the keys of the data.
 * What each pin holds:
 *  - a field the caller cannot edit is refused as in the data;
 *  - a field the caller cannot read is refused 403, with a bound or without
 *    one, before the row is locked: the answer carries the new number;
 *  - that refusal is the same whatever the row holds, and it holds for a field
 *    the caller sees masked or lacks the capability for, and for an agent whose
 *    delegator cannot read it;
 *  - a row the caller cannot see and a row that is not there answer alike,
 *    and neither is locked or read with a lock.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysPermissionSet, SysPosition, SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const ITEM = 'qa_increment_item';
const ME = 'usr_increment_member';
const CALLER = { userId: ME, permissions: ['qa_increment_set'], posture: 'MEMBER' as const, tenantId: DEFAULT_ORGANIZATION_ID };
/** The same caller under a write policy that names the field they cannot read. */
const CHECKED = { ...CALLER, permissions: ['qa_increment_checked_set'] };
/** An agent that may read and edit every field, for a person who cannot read `cost`. */
const AGENT = {
  userId: ME, permissions: ['qa_increment_agent_set'], posture: 'MEMBER' as const, tenantId: DEFAULT_ORGANIZATION_ID,
  principalKind: 'agent' as const, onBehalfOf: { userId: ME, principalKind: 'human' as const },
};
const SYSTEM = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };

interface Rig {
  engine: ObjectQL;
  read: (id: string) => Promise<Record<string, any>>;
  stored: (id: string) => Promise<Record<string, any>>;
  hooks: { before: string[]; after: string[] };
  /** The ids the engine asked the driver to read with a row lock. */
  locked: string[];
}

const teardowns: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const t of teardowns.splice(0)) await t();
});

async function boot(): Promise<Rig> {
  const engine = new ObjectQL();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const locked: string[] = [];
  const findOne = driver.findOne.bind(driver);
  driver.findOne = (object, query, options) => {
    if (object === ITEM && options?.lockRows) locked.push(JSON.stringify(query?.where));
    return findOne(object, query, options);
  };
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.update-increment-permission',
    name: 'Update increment permission',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      SysPosition, SysPermissionSet, SysPositionPermissionSet, SysUserPosition, SysUserPermissionSet, SysOrganization, SysUser, SysMember,
      {
        name: ITEM,
        label: 'Item',
        sharingModel: 'public_read_write',
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          name: { name: 'name', type: 'text', label: 'Name' },
          qty: { name: 'qty', type: 'number', label: 'In stock' },
          cost: { name: 'cost', type: 'number', label: 'Cost' },
          reserved: { name: 'reserved', type: 'number', label: 'Reserved' },
          account: { name: 'account', type: 'number', label: 'Account', maskingRule: 'bank_account' },
          margin: { name: 'margin', type: 'number', label: 'Margin', requiredPermissions: ['qa_see_margin'] },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as never);
  await engine.insert(ITEM, [
    { id: 'i1', name: 'Bolt', qty: 5, cost: 40, reserved: 2, account: 62220001, margin: 7 },
    { id: 'i2', name: 'Nut', qty: 5, cost: 100, reserved: 2 },
    { id: 'hidden', name: 'Secret bolt', qty: 5, cost: 40, reserved: 2 },
  ], { context: SYSTEM } as never);

  const set = PermissionSetSchema.parse({
    name: 'qa_increment_set',
    objects: { [ITEM]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: {
      [`${ITEM}.cost`]: { readable: false, editable: true },
      [`${ITEM}.reserved`]: { readable: true, editable: false },
    },
    rowLevelSecurity: [
      { name: 'qa_not_hidden', object: ITEM, operation: 'all', using: "record.name != 'Secret bolt'" },
    ],
  });
  const checked = PermissionSetSchema.parse({
    name: 'qa_increment_checked_set',
    objects: { [ITEM]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: { [`${ITEM}.cost`]: { readable: false, editable: true } },
    rowLevelSecurity: [
      { name: 'qa_cost_ceiling', object: ITEM, operation: 'update', using: "record.name != ''", check: 'record.cost <= 100' },
    ],
  });
  const agent = PermissionSetSchema.parse({
    name: 'qa_increment_agent_set',
    objects: { [ITEM]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  });
  const sets = [MEMBER_DEFAULT, set, checked, agent];
  // What the person behind the agent holds: the caller's own set, granted by a row.
  await engine.insert('sys_user', { id: ME, name: 'Member', email: 'member@example.test' }, { context: SYSTEM } as never);
  await engine.insert('sys_member', { id: 'mem_1', user_id: ME, organization_id: DEFAULT_ORGANIZATION_ID, role: 'member' }, { context: SYSTEM } as never);
  await engine.insert('sys_user_permission_set', { id: 'ups_1', user_id: ME, permission_set: set.name, organization_id: DEFAULT_ORGANIZATION_ID }, { context: SYSTEM } as never);
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? sets.find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => sets,
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);

  const hooks = { before: [] as string[], after: [] as string[] };
  const packageId = 'com.objectstack.qa.update-increment-permission';
  engine.registerHook('beforeUpdate', async (h: any) => { hooks.before.push(String(h.input?.id)); }, { object: ITEM, packageId });
  engine.registerHook('afterUpdate', async (h: any) => { hooks.after.push(String(h.input?.id)); }, { object: ITEM, packageId });

  teardowns.push(async () => { try { await engine.destroy(); } catch { /* noop */ } });
  return {
    engine,
    hooks,
    locked,
    read: async (id) => (await engine.findOne(ITEM, { where: { id }, context: { ...CALLER } } as never)) as Record<string, any>,
    stored: async (id) => (await engine.findOne(ITEM, { where: { id }, context: SYSTEM } as never)) as Record<string, any>,
  };
}

const missing = (r: Rig, id: string, change: object, context: object = { ...CALLER }) =>
  r.engine.update(ITEM, { id }, { context, increment: change } as never).then(
    (row) => ({ row }),
    (e: any) => ({ code: e.code, status: e.status, name: e.name, message: String(e.message).replaceAll(id, '<id>') }),
  );

describe('[#44246] by-id update `increment`: judged as a write and as a read', () => {
  it('a field the caller may read and edit is changed, with the hooks of any by-id update', async () => {
    const r = await boot();
    await expect(r.engine.update(ITEM, { id: 'i1' }, { context: { ...CALLER }, increment: { qty: { by: -3, min: 0 } } } as never))
      .resolves.toMatchObject({ id: 'i1', qty: 2 });
    expect(r.hooks).toEqual({ before: ['i1'], after: ['i1'] });
    expect(r.locked, 'the control of the two empty lists below').toHaveLength(1);
  });

  it('a field the caller cannot edit is refused as it is in the data', async () => {
    const r = await boot();
    const inData = await r.engine.update(ITEM, { id: 'i1', reserved: 1 }, { context: { ...CALLER } } as never).catch((e: any) => e);
    const inOption = await r.engine.update(ITEM, { id: 'i1' }, { context: { ...CALLER }, increment: { reserved: { by: -1 } } } as never).catch((e: any) => e);
    expect(inData).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect({ code: inOption.code, status: inOption.status, message: inOption.message })
      .toEqual({ code: inData.code, status: inData.status, message: inData.message });
    expect((await r.stored('i1')).reserved).toBe(2);
  });

  it('a field the caller cannot read is refused 403 with or without a bound, before the row is locked', async () => {
    const r = await boot();
    for (const change of [{ by: 1 }, { by: 1, max: 10 }, { by: 1, max: 1000 }, { by: -1, min: 0 }]) {
      r.locked.length = 0;
      await expect(r.engine.update(ITEM, { id: 'i1' }, { context: { ...CALLER }, increment: { cost: change } } as never))
        .rejects.toMatchObject({
          code: 'PERMISSION_DENIED', status: 403,
          // What the user lacks is the right to see the field, which the sentence says without naming it.
          userMessage: 'This request adds to or takes from a field you do not have access to. Contact your administrator if you need access.',
        });
      expect(r.locked).toEqual([]);
    }
    expect((await r.stored('i1')).cost).toBe(40);
    // The same field changes for a caller who may read it.
    await expect(r.engine.update(ITEM, { id: 'i1' }, { context: SYSTEM, increment: { cost: { by: 1 } } } as never))
      .resolves.toMatchObject({ cost: 41 });
  });

  it('a field the caller cannot read gets one answer, whatever the row holds and whatever a write policy says of it', async () => {
    const r = await boot();
    // The policy judges `cost`: a caller who may read it is let through on i1 and refused on i2.
    await expect(r.engine.update(ITEM, { id: 'i1', cost: 41 }, { context: { ...CHECKED } } as never)).resolves.toBeTruthy();
    await expect(r.engine.update(ITEM, { id: 'i2', cost: 101 }, { context: { ...CHECKED } } as never))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    // [#47837] The save that went through locked its row for the `afterUpdate` hook. Below, no `increment` may.
    expect(r.locked.splice(0)).toEqual(['{"id":"i1"}']);

    const answer = async (id: string, change: object): Promise<string> => {
      const e: any = await r.engine.update(ITEM, { id }, { context: { ...CHECKED }, increment: { cost: change } } as never)
        .then(() => { throw new Error('it was written'); }, (refusal: unknown) => refusal);
      return JSON.stringify({ name: e.name, message: e.message, ...e });
    };
    for (const change of [{ by: 1 }, { by: 1, max: 100 }, { by: -1, min: 0 }]) {
      const passes = await answer('i1', change);
      const fails = await answer('i2', change);
      expect(fails).toBe(passes);
      expect(passes).toContain("'increment' on");
      expect(passes).toContain('"status":403');
    }
    expect(r.locked).toEqual([]);
    expect((await r.stored('i2')).cost).toBe(100);
  });

  it('a field the caller sees masked, or lacks the capability for, is refused 403 as well', async () => {
    const r = await boot();
    for (const field of ['account', 'margin']) {
      await expect(r.engine.update(ITEM, { id: 'i1' }, { context: { ...CALLER }, increment: { [field]: { by: 1 } } } as never), field)
        .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(r.locked).toEqual([]);
    expect(await r.stored('i1')).toMatchObject({ account: 62220001, margin: 7 });
  });

  it('an agent does not change by an amount a field the person behind it cannot read', async () => {
    const r = await boot();
    const by = (field: string) => r.engine.update(ITEM, { id: 'i1' }, { context: { ...AGENT }, increment: { [field]: { by: 1 } } } as never);
    await expect(by('qty'), 'the control: both may read and edit it').resolves.toMatchObject({ qty: 6 });
    r.locked.length = 0;
    await expect(by('cost')).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: expect.stringContaining("'increment' on") });
    expect(r.locked).toEqual([]);
    expect((await r.stored('i1')).cost).toBe(40);
  });

  it('a row the caller cannot see and a row that is not there answer alike, whatever the bound, and neither is locked', async () => {
    const r = await boot();
    for (const change of [{ qty: { by: -3, min: 0 } }, { qty: { by: -30, min: 0 } }, { qty: { by: 1 } }]) {
      r.locked.length = 0;
      const hidden = await missing(r, 'hidden', change);
      const absent = await missing(r, 'nowhere', change);
      expect(hidden).toEqual(absent);
      expect(hidden).toHaveProperty('code');
      expect((hidden as any).code).not.toBe('INCREMENT_OUT_OF_BOUNDS');
      expect(r.locked).toEqual([]);
    }
    expect((await r.stored('hidden')).qty).toBe(5);
  });

  it('too few in stock is 409 INCREMENT_OUT_OF_BOUNDS and changes nothing', async () => {
    const r = await boot();
    await expect(r.engine.update(ITEM, { id: 'i1', name: 'Sold' }, { context: { ...CALLER }, increment: { qty: { by: -6, min: 0 } } } as never))
      .rejects.toMatchObject({ code: 'INCREMENT_OUT_OF_BOUNDS', status: 409, field: 'qty', bound: 'min', limit: 0 });
    expect(await r.stored('i1')).toMatchObject({ name: 'Bolt', qty: 5 });
    expect(r.hooks).toEqual({ before: [], after: [] });
  });
});
