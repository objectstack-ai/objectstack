// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D3] A `controlled_by_parent` detail over a master in the legacy
 * `namespace__name` form is read by whoever may read its master, on a real
 * runtime: the composed `ReadableIds` leaf over that master compiles against
 * the master's TABLE (`StorageNameMapping.resolveTableName`: the namespace
 * dropped), the table every other read of the master addresses, ⛔ never
 * against its name. Before, the leaf's subquery named a table that does not
 * exist and the whole statement failed (`no such table`): the reader got an
 * error instead of rows.
 *
 * The CONTROL is the same fixture over a master whose name is its table: the
 * two must answer the same rows, so the pin proves the legacy master reads
 * like any other, not merely that it stopped failing.
 *
 * The master is `private`: READER reads the row it owns and the row shared to
 * it (`sys_record_share`, a fixed-read leaf inside the master's composed
 * scope), and not CREATOR's unshared row. STRANGER reads none of them.
 *
 * Not pinned here: a member's direct read of the legacy master itself. The
 * engine hands the read's middleware the master's TABLE name, so a permission
 * set that opens the object by its name does not open that read; that is
 * another seam than the leaf's, reported with this change.
 *
 * Real stack: `ObjectKernel`, `ObjectQLPlugin` over in-memory better-sqlite3,
 * `PlatformObjectsPlugin`, `SecurityPlugin` and `SharingServicePlugin`.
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

const ORG = 'org_cbl';
const CREATOR = 'usr_cbl_creator';
const READER = 'usr_cbl_reader';
const STRANGER = 'usr_cbl_stranger';
const PEOPLE = [CREATOR, READER, STRANGER];

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string) => ({ userId, tenantId: ORG, positions: ['user', 'org_member', 'everyone'], permissions: [], org_user_ids: PEOPLE });

/** The legacy `namespace__name` form: its table is `cbl_master`, not its name. */
const LEGACY_MASTER = 'qa_cbl__cbl_master';
const LEGACY_DETAIL = 'qa_cbl_legacy_detail';
/** The CONTROL: a master whose name is its table. */
const PLAIN_MASTER = 'qa_cbl_plain_master';
const PLAIN_DETAIL = 'qa_cbl_plain_detail';

const text = (name: string) => ({ name, type: 'text' });
const masterOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { name: text('name') } });
const detailOf = (name: string, master: string) => ({
  name,
  label: name,
  sharingModel: 'controlled_by_parent',
  fields: { name: text('name'), master: { name: 'master', type: 'master_detail', reference: master, required: true } },
});
const APP_OBJECTS = [masterOf(LEGACY_MASTER), detailOf(LEGACY_DETAIL, LEGACY_MASTER), masterOf(PLAIN_MASTER), detailOf(PLAIN_DETAIL, PLAIN_MASTER)];

/** The member baseline, opened for the application's objects too. */
const permissionSets = defaultPermissionSets.map((set) =>
  set.name !== 'member_default'
    ? set
    : {
        ...set,
        objects: {
          ...set.objects,
          ...Object.fromEntries(APP_OBJECTS.map((o) => [o.name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }])),
        },
      },
);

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
    name: 'test.cbl-app',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.cbl-app',
        namespace: 'qa_cbl',
        version: '1.0.0',
        type: 'plugin',
        name: 'Legacy-named master',
        objects: [SysUser, SysMember, SysOrganization, ...APP_OBJECTS],
      });
    },
  };
}

let kernel: ObjectKernel | undefined;
let ql: ObjectQL;

const sys = (object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
const listedAs = async (userId: string, object: string) =>
  ((await ql.find(object, { context: as(userId) } as never)) as Array<{ id: string }>).map((row) => row.id).sort();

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
  for (const [master, detail, p] of [[LEGACY_MASTER, LEGACY_DETAIL, 'leg'], [PLAIN_MASTER, PLAIN_DETAIL, 'pln']] as const) {
    await sys(master, { id: `${p}_m_own`, name: 'owned by the reader', owner_id: READER, organization_id: ORG });
    await sys(master, { id: `${p}_m_shared`, name: 'shared to the reader', owner_id: CREATOR, organization_id: ORG });
    await sys(master, { id: `${p}_m_other`, name: 'not the reader\'s', owner_id: CREATOR, organization_id: ORG });
    await sys('sys_record_share', {
      object_name: master, record_id: `${p}_m_shared`, recipient_type: 'user', recipient_id: READER,
      access_level: 'read', source: 'manual', organization_id: ORG,
    });
    for (const m of ['own', 'shared', 'other']) {
      await sys(detail, { id: `${p}_d_${m}`, name: m, master: `${p}_m_${m}`, owner_id: CREATOR, organization_id: ORG });
    }
  }
}, 120_000);

afterAll(async () => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
}, 30_000);

describe('ADR-0139 D3: a controlled_by_parent detail over a legacy namespace__name master reads through the master\'s table', () => {
  it('CONTROL: over a master whose name is its table, the reader reads the details of the masters it may read', async () => {
    expect(await listedAs(READER, PLAIN_MASTER)).toEqual(['pln_m_own', 'pln_m_shared']);
    expect(await listedAs(READER, PLAIN_DETAIL)).toEqual(['pln_d_own', 'pln_d_shared']);
    expect(await listedAs(STRANGER, PLAIN_DETAIL)).toEqual([]);
  });

  it('the detail over the legacy master answers the rows the CONTROL answers: listed, counted and read by id', async () => {
    expect(await listedAs(READER, LEGACY_DETAIL)).toEqual(['leg_d_own', 'leg_d_shared']);
    expect(await listedAs(STRANGER, LEGACY_DETAIL)).toEqual([]);
    expect(await ql.count(LEGACY_DETAIL, { context: as(READER) } as never)).toBe(2);
    expect(await ql.findOne(LEGACY_DETAIL, { where: { id: 'leg_d_shared' }, context: as(READER) } as never)).toMatchObject({ id: 'leg_d_shared' });
    expect(await ql.findOne(LEGACY_DETAIL, { where: { id: 'leg_d_other' }, context: as(READER) } as never)).toBeNull();
  });

  it('a grouped aggregate over the detail counts the readable rows only', async () => {
    const rows = (await ql.aggregate(LEGACY_DETAIL, {
      groupBy: ['name'],
      aggregations: [{ function: 'count', field: 'id', alias: 'n' }],
    } as never, { context: as(READER) } as never)) as Array<{ name: string; n: number }>;
    expect(rows.map((r) => [r.name, Number(r.n)]).sort()).toEqual([['own', 1], ['shared', 1]]);
  });
});
