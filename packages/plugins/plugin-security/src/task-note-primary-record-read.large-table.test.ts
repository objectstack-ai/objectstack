// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] The primary-record read on a table larger than any bounded
 * pre-scan would cover, on the real stack, and the comment thread of a task
 * read through that task (the nested leaf, D6).
 *
 *  - No row is lost: a reader of 2,600 accounts lists every task on them, and
 *    `count`, a grouped count and a paged list with `total` all answer the
 *    number of rows served, past the 2,000 mark a bounded scan would stop at.
 *  - Each of those reads is ONE select on `sys_task`: the arm is a subquery of
 *    the statement, ⛔ never a pre-read of ids. The one other statement the
 *    scope costs is the grouped read of the names `object_name` holds, and it
 *    reads no parent.
 *  - A comment on a task is listed by a reader of the task's primary record,
 *    and by nobody the task itself is hidden from: one statement serves the
 *    rows, with the task's scope and the record's composed inside it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_prl';
const CREATOR = 'usr_prl_creator';
const READER = 'usr_prl_reader';
const STRANGER = 'usr_prl_stranger';
const PEOPLE = [CREATOR, READER, STRANGER];
const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string) => ({ userId, tenantId: ORG, positions: ['user', 'org_member', 'everyone'], permissions: [], org_user_ids: PEOPLE });

const ACCOUNT = 'qa_prl_account';
const READABLE = 2600;
const UNREADABLE = 400;

const ACCOUNT_OBJECT = {
  name: ACCOUNT,
  label: 'Account',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
    organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
  },
};

const member = defaultPermissionSets.find((set) => set.name === 'member_default')!;
const permissionSets = [
  ...defaultPermissionSets.filter((set) => set.name !== 'member_default'),
  {
    ...member,
    objects: {
      ...member.objects,
      [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
    },
  },
];

let kernel: ObjectKernel | undefined;
let ql: ObjectQL;
let driver: SqlDriver;
const statements: string[] = [];
let capturing = false;

/** The selects one engine call ran, by table. */
async function selectsOf<T>(call: () => Promise<T>): Promise<{ value: T; sql: string[] }> {
  statements.length = 0;
  capturing = true;
  try {
    const value = await call();
    return { value, sql: statements.filter((q) => /^\s*select/i.test(q)) };
  } finally {
    capturing = false;
  }
}
const onTable = (sql: string[], table: string) => sql.filter((q) => new RegExp(`from\\s+[\`"]?${table}[\`"]?`, 'i').test(q));
/** Statements whose OUTER table is `table` (a subquery over it elsewhere does not count). */
const outerOn = (sql: string[], table: string) =>
  sql.filter((q) => new RegExp(`^\\s*select[\\s\\S]*?from\\s+[\`"]?${table}[\`"]?`, 'i').test(q) && q.toLowerCase().indexOf(`from \`${table}\``) === q.toLowerCase().indexOf('from '));

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const driverPlugin: Plugin = {
    name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
  };
  const appPlugin: Plugin = {
    name: 'test.prl-app', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.prl-app', namespace: 'qa_prl', version: '1.0.0', type: 'plugin', name: 'Primary record read, large table',
        objects: [SysUser, SysMember, SysOrganization, ACCOUNT_OBJECT],
      });
    },
  };
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(driverPlugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(appPlugin);
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuditPlugin());
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: permissionSets as never, fallbackPermissionSet: 'member_default' }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  (driver as unknown as { knex: { on(e: string, f: (q: { sql?: unknown }) => void): void } }).knex.on('query', (q) => {
    if (capturing && typeof q?.sql === 'string') statements.push(q.sql);
  });

  const sys = (object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
  await sys('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' });
  for (const userId of PEOPLE) {
    await sys('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true });
    await sys('sys_member', { user_id: userId, organization_id: ORG, role: 'member' });
  }
  // The bulk rows go in through the driver's own connection: 6,000 engine
  // inserts would measure the write path, which this file does not.
  const knex = (driver as unknown as { knex: any }).knex;
  const now = new Date().toISOString();
  const accounts = Array.from({ length: READABLE + UNREADABLE }, (_, i) => ({
    id: `acc_${i}`, name: `Account ${i}`, owner_id: i < READABLE ? READER : CREATOR, organization_id: ORG, created_at: now, updated_at: now,
  }));
  const tasks = accounts.map((account, i) => ({
    id: `tsk_${i}`, title: `Task ${i}`, status: 'todo', owner_id: CREATOR, created_by: CREATOR, organization_id: ORG,
    object_name: ACCOUNT, record_id: account.id, created_at: now, updated_at: now,
  }));
  // The accounts go in through the engine (their table is the driver's to
  // name); the tasks through the driver's own connection, in batches: 3,000
  // more engine inserts would measure the write path, which this file does not.
  for (const account of accounts) {
    await sys(ACCOUNT, { id: account.id, name: account.name, owner_id: account.owner_id, organization_id: ORG });
  }
  await sys('sys_task', { ...tasks[0], created_at: undefined, updated_at: undefined });
  for (let i = 1; i < tasks.length; i += 100) await knex('sys_task').insert(tasks.slice(i, i + 100));
}, 180_000);

afterAll(async () => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
}, 30_000);

describe('ADR-0139 D7: no row is lost on a large table, and each read is one statement', () => {
  it('the list serves every task on a readable account and none on an unreadable one, in one select on the task table', async () => {
    const { value, sql } = await selectsOf(() => ql.find('sys_task', { limit: 5000, context: as(READER) } as never));
    const ids = (value as Array<{ id: string; record_id: string }>);
    expect(ids).toHaveLength(READABLE);
    expect(ids.every((row) => Number(row.record_id.slice(4)) < READABLE)).toBe(true);
    expect(onTable(sql, 'sys_task').filter((q) => !/group by/i.test(q))).toHaveLength(1);
    // The parent is read inside that statement, never before it.
    expect(sql.filter((q) => !/sys_task/i.test(q) && /account/i.test(q))).toHaveLength(0);
    expect(await ql.find('sys_task', { limit: 5000, context: as(STRANGER) } as never)).toHaveLength(0);
    expect(await ql.find('sys_task', { limit: 5000, context: as(CREATOR) } as never)).toHaveLength(READABLE + UNREADABLE);
  }, 60_000);

  it('count, a grouped count and a page with its total equal the rows served', async () => {
    const counted = await selectsOf(() => ql.count('sys_task', { context: as(READER) } as never));
    expect(counted.value).toBe(READABLE);
    expect(onTable(counted.sql, 'sys_task').filter((q) => !/group by/i.test(q))).toHaveLength(1);

    const groups = (await ql.aggregate(
      'sys_task',
      { groupBy: ['object_name'], aggregations: [{ function: 'count', field: 'id', alias: 'n' }] } as never,
      { context: as(READER) } as never,
    )) as Array<{ object_name: string; n: number }>;
    expect(groups).toEqual([expect.objectContaining({ object_name: ACCOUNT })]);
    expect(Number(groups[0]!.n)).toBe(READABLE);

    // A page deep past 2,000, in a stable order: the rows a bounded scan would never reach.
    const page = (await ql.find('sys_task', { orderBy: [{ field: 'id', order: 'asc' }], limit: 50, offset: 2500, context: as(READER) } as never)) as Array<{ id: string }>;
    expect(page).toHaveLength(50);
    const all = ((await ql.find('sys_task', { orderBy: [{ field: 'id', order: 'asc' }], limit: 5000, context: as(READER) } as never)) as Array<{ id: string }>).map((r) => r.id);
    expect(page.map((r) => r.id)).toEqual(all.slice(2500, 2550));
  }, 60_000);
});

describe('ADR-0139 D6, D7: a comment on a task is read through the task, which is read through its record', () => {
  const COMMENT = 'sys_comment';
  const comment = (id: string, task: string) =>
    ql.insert(COMMENT, { id, thread_id: `sys_task:${task}`, author_id: CREATOR, body: id }, { context: { ...SYSTEM, userId: CREATOR } } as never);
  const listed = async (userId: string) => {
    const { value, sql } = await selectsOf(() => ql.find(COMMENT, { limit: 100, context: as(userId) } as never));
    return { ids: (value as Array<{ id: string }>).map((r) => r.id).sort(), selects: outerOn(sql, COMMENT) };
  };

  beforeAll(async () => {
    await comment('cmt_readable', 'tsk_0');
    await comment('cmt_unreadable', `tsk_${READABLE}`);
  }, 60_000);

  it('a reader of the account lists the comment on its task; the comment on a task of an unreadable account stays hidden', async () => {
    const reader = await listed(READER);
    expect(reader.ids).toEqual(['cmt_readable']);
    // The rows come from one statement, and the task's scope sits inside it
    // with the account's inside that: the nested leaf, composed, never
    // pre-read. (The gate's own bounded probes for the parents it does not
    // compose are its other statements on this table, and read no task.)
    const rows = reader.selects.filter((q) => /^\s*select \*/i.test(q));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/from `sys_task` where[\s\S]*from `qa_prl_account` where/);
    expect(reader.selects.filter((q) => !/^\s*select \*/i.test(q)).some((q) => /sys_task|qa_prl_account/.test(q))).toBe(false);
    expect((await listed(STRANGER)).ids).toEqual([]);
    expect((await listed(CREATOR)).ids).toEqual(['cmt_readable', 'cmt_unreadable']);
  }, 60_000);
});
