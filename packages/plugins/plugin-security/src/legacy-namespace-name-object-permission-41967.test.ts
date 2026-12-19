// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0129 D1] An object in the legacy `namespace__name` form is judged by
 * the authorization middleware under its NAME, the identity a permission set
 * grants, ⛔ never under its storage name. The engine resolves such an object
 * to its table (`StorageNameMapping.resolveTableName`: the namespace dropped)
 * before the middleware chain runs, so the operation context arrives carrying
 * `lna_record` for `qa_lna__lna_record`. Before, the middleware asked the
 * member's sets about `lna_record`, which no set names, and a member granted
 * the object by name was refused `PERMISSION_DENIED` on every engine door.
 *
 * The CONTROLS: a member whose sets do not grant the object is still refused
 * on the same doors, and an object whose name is its table answers exactly as
 * before.
 *
 * Real stack: `ObjectKernel`, `ObjectQLPlugin` over in-memory better-sqlite3,
 * `PlatformObjectsPlugin`, `SecurityPlugin` and `SharingServicePlugin` — the
 * fixture shape of `controlled-by-parent-legacy-master.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_lna';
const READER = 'usr_lna_reader';
const STRANGER = 'usr_lna_stranger';
const PEOPLE = [READER, STRANGER];

/** The legacy `namespace__name` form: its table is `lna_record`, not its name. */
const LEGACY = 'qa_lna__lna_record';
/** The CONTROL: an object whose name is its table. */
const PLAIN = 'qa_lna_plain_record';

/** The one set that grants the two objects, by their names. `member_default` grants neither. */
const GRANT_SET = 'qa_lna_record_access';

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string, permissions: string[]) => ({
  userId, tenantId: ORG, positions: ['user', 'org_member', 'everyone'], permissions, org_user_ids: PEOPLE,
});
const reader = () => as(READER, [GRANT_SET]);
const stranger = () => as(STRANGER, []);

const recordOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text' } } });
const APP_OBJECTS = [recordOf(LEGACY), recordOf(PLAIN)];

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const permissionSets = [
  ...defaultPermissionSets,
  { name: GRANT_SET, label: 'Record access', objects: { [LEGACY]: FULL, [PLAIN]: FULL } },
];

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function appPlugin(): Plugin {
  return {
    name: 'test.lna-app',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.lna-app',
        namespace: 'qa_lna',
        version: '1.0.0',
        type: 'plugin',
        name: 'Legacy-named record',
        objects: [SysUser, SysMember, SysOrganization, ...APP_OBJECTS],
      });
    },
  };
}

let kernel: ObjectKernel | undefined;
let ql: ObjectQL;

const sys = (object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
const ids = (rows: unknown) => (rows as Array<{ id: string }>).map((row) => row.id).sort();
const DENIED = { code: 'PERMISSION_DENIED', status: 403 };

beforeAll(async () => {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(appPlugin());
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: permissionSets as never, fallbackPermissionSet: 'member_default' }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  await sys('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' });
  for (const userId of PEOPLE) {
    await sys('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true });
    await sys('sys_member', { user_id: userId, organization_id: ORG, role: 'member' });
  }
  for (const [object, p] of [[LEGACY, 'leg'], [PLAIN, 'pln']] as const) {
    await sys(object, { id: `${p}_own`, name: 'owned by the reader', owner_id: READER, organization_id: ORG });
    await sys(object, { id: `${p}_own_2`, name: 'also owned by the reader', owner_id: READER, organization_id: ORG });
    await sys(object, { id: `${p}_stranger`, name: 'owned by the stranger', owner_id: STRANGER, organization_id: ORG });
  }
}, 120_000);

afterAll(async () => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
}, 30_000);

describe('ADR-0129 D1: a legacy namespace__name object is judged by its own name', () => {
  it('the engine hands the middleware chain the storage name, which is not the object\'s name', () => {
    // The premise the rest of this file stands on: if the engine ever hands
    // the chain the name itself, the cases below no longer exercise the seam.
    expect(ql.getSchema('lna_record')?.name).toBe(LEGACY);
  });

  it('a member granted the legacy object by name reads its own rows: find, findOne, count, aggregate', async () => {
    expect(ids(await ql.find(LEGACY, { context: reader() } as never))).toEqual(['leg_own', 'leg_own_2']);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_own' }, context: reader() } as never)).toMatchObject({ id: 'leg_own' });
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_stranger' }, context: reader() } as never)).toBeNull();
    expect(await ql.count(LEGACY, { context: reader() } as never)).toBe(2);
    const rows = (await ql.aggregate(LEGACY, {
      groupBy: ['owner_id'],
      aggregations: [{ function: 'count', field: 'id', alias: 'n' }],
    } as never, { context: reader() } as never)) as Array<{ owner_id: string; n: number }>;
    expect(rows.map((r) => [r.owner_id, Number(r.n)])).toEqual([[READER, 2]]);
  });

  it('a member granted the legacy object by name writes it: insert, update, delete', async () => {
    await ql.insert(LEGACY, { id: 'leg_new', name: 'written by the reader', owner_id: READER, organization_id: ORG }, { context: reader() } as never);
    await ql.update(LEGACY, { id: 'leg_new', name: 'renamed by the reader' }, { context: reader() } as never);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_new' }, context: SYSTEM } as never)).toMatchObject({ name: 'renamed by the reader' });
    await ql.delete(LEGACY, { where: { id: 'leg_new' }, context: reader() } as never);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_new' }, context: SYSTEM } as never)).toBeNull();
  });

  it('CONTROL: a member whose sets do not grant the legacy object is still refused on every door', async () => {
    await expect(ql.find(LEGACY, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.findOne(LEGACY, { where: { id: 'leg_stranger' }, context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.count(LEGACY, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.aggregate(LEGACY, {
      groupBy: ['owner_id'],
      aggregations: [{ function: 'count', field: 'id', alias: 'n' }],
    } as never, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.insert(LEGACY, { id: 'leg_refused', name: 'x', owner_id: STRANGER, organization_id: ORG }, { context: stranger() } as never))
      .rejects.toMatchObject(DENIED);
    await expect(ql.update(LEGACY, { id: 'leg_stranger', name: 'x' }, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.delete(LEGACY, { where: { id: 'leg_stranger' }, context: stranger() } as never)).rejects.toMatchObject(DENIED);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_stranger' }, context: SYSTEM } as never)).toMatchObject({ name: 'owned by the stranger' });
  });

  it('CONTROL: an object whose name is its table answers as before, for both members', async () => {
    expect(ids(await ql.find(PLAIN, { context: reader() } as never))).toEqual(['pln_own', 'pln_own_2']);
    expect(await ql.count(PLAIN, { context: reader() } as never)).toBe(2);
    await expect(ql.find(PLAIN, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
  });
});
