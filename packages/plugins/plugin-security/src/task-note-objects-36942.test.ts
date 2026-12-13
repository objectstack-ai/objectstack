// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The built-in tasks and notes (`sys_task`, `sys_note`) in a real runtime.
 *
 * `@objectstack/platform-objects` declares both objects, their sharing and the
 * platform-owned columns; what each of those MEANS is decided by the engine,
 * the security plugin and the sharing service together, so it is asserted
 * here, with all of them composed:
 *
 *  - both objects register from `PlatformObjectsPlugin` in a fresh runtime,
 *    with no application declaring either;
 *  - a task's `completed_at` is written when its status becomes done and
 *    cleared when it leaves done, through the engine's write path;
 *  - the platform's member baseline (`member_default`) opens both objects
 *    (maintainer ruling 7131539862, option A: read, create and edit, no
 *    delete), and with that grant in place a task is still read by its
 *    creator and its assignee only, a note by its creator only — by id and by
 *    list. The ruling rests on that premise. [ADR-0139 D7] A member who can
 *    read the record a task or note points at reads it too, and writes
 *    nothing: that is `task-note-primary-record-read.test.ts`; the rows here
 *    point at no record another member reads;
 *  - the assignee edits the task: the declared `sys_task_assignee` rule grants
 *    `edit`, and the member baseline's ownership floor (`owner_only_writes`,
 *    `created_by == current_user.id`) defers to that share;
 *  - a task or note names its primary record (`object_name` + `record_id`)
 *    only when the writer's own read returns that record: the hook's
 *    `ctx.api` is caller-scoped here, under the target's private sharing;
 *    and a seed load points a task at a record seeded later in the same load,
 *    on a new row and on a row an earlier load landed (the loader's deferral
 *    and second-pass back-fill, through the real loader).
 *
 * [#40893] The owner's delete is not a bit of that grant: it is plugin-auth's
 * own-row delete doors (`task-note-routes.ts`), pinned on a real runtime in
 * `task-note-doors.test.ts` there. The `no delete` pin below stays.
 *
 * Real stack: an `ObjectKernel` with `ObjectQLPlugin` over an in-memory
 * better-sqlite3 database, `PlatformObjectsPlugin`, `SecurityPlugin` with the platform permission
 * sets only (every member resolves `member_default` and nothing else — no
 * application set) and `SharingServicePlugin`.
 *
 * ## One boot, the organization created after it
 *
 * The organization and its members are inserted after `bootstrap()`, as a
 * fresh environment's first sign-up does. The sharing service serves the
 * declared `sys_task_assignee` rule for an organization created after boot
 * and grants its records without a restart (#36982), so the assignee's share
 * is written by the same kernel that serves every assertion here.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { mapDataError } from '@objectstack/types';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_tn';
const CREATOR = 'usr_tn_creator';
const ASSIGNEE = 'usr_tn_assignee';
const STRANGER = 'usr_tn_stranger';
const PEOPLE = [CREATOR, ASSIGNEE, STRANGER];

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
/**
 * A member's request context, as the auth layer builds it: the positions an
 * ordinary member of the organization holds (`user`, `org_member`, and the
 * `everyone` audience anchor), and the org peer set. `org_member` is what
 * brings the member baseline's ownership floor into force (`owner_only_writes`
 * is bound to it), so the assignee's edit below is measured under that floor.
 * No permission set of its own: the member baseline is all it holds.
 */
const MEMBER_POSITIONS = ['user', 'org_member', 'everyone'];
const as = (userId: string) => ({ userId, tenantId: ORG, positions: MEMBER_POSITIONS, permissions: [], org_user_ids: PEOPLE });

type Outcome = { kind: 'landed' } | { kind: 'refused'; code?: string; status?: number };
const outcomeOf = (p: Promise<unknown>): Promise<Outcome> =>
  p.then(
    () => ({ kind: 'landed' as const }),
    (e: { code?: unknown; status?: unknown; statusCode?: unknown } | null) => {
      const status = e?.statusCode ?? e?.status;
      return {
        kind: 'refused' as const,
        code: e?.code == null ? undefined : String(e.code),
        status: status == null ? undefined : Number(status),
      };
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

/** The identity objects only: tasks and notes come from `PlatformObjectsPlugin`. */
function identityPlugin(): Plugin {
  return {
    name: 'test.identity',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.task-note-identity',
        namespace: 'qa_tn',
        version: '1.0.0',
        type: 'plugin',
        name: 'Task and note identity',
        objects: [SysUser, SysMember, SysOrganization],
      });
    },
  };
}

async function boot(): Promise<ObjectKernel> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(identityPlugin());
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new SecurityPlugin({
    defaultPermissionSets,
    fallbackPermissionSet: 'member_default',
  }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  return kernel;
}

const shutdown = async (kernel: ObjectKernel | undefined) => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
};

describe('sys_task and sys_note in a real runtime: registration, the completion stamp, and who reads and edits them', () => {
  let kernel: ObjectKernel | undefined;
  let ql: ObjectQL;

  beforeAll(async () => {
    kernel = await boot();
    ql = kernel.getService<ObjectQL>('objectql');
    // After bootstrap(): the organization did not exist when the sharing
    // service bound its rule hooks.
    await ql.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' }, { context: SYSTEM } as never);
    for (const userId of PEOPLE) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true }, { context: SYSTEM } as never);
      await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role: 'member' }, { context: SYSTEM } as never);
    }
  }, 120_000);

  afterAll(async () => {
    await shutdown(kernel);
  }, 30_000);

  const stored = async (object: string, id: string) =>
    ((await ql.find(object, { where: { id }, context: SYSTEM } as never)) as Array<Record<string, unknown>>)[0] ?? null;
  const readAs = async (userId: string, object: string, id: string) =>
    (await ql.findOne(object, { where: { id }, context: as(userId) } as never)) as Record<string, unknown> | null;
  const createTask = async (id: string) => {
    await ql.insert('sys_task', { id, title: `task ${id}`, assignee_id: ASSIGNEE }, { context: as(CREATOR) } as never);
    return id;
  };

  it('registers both objects from PlatformObjectsPlugin, with no application declaring either', () => {
    expect(ql.getSchema('sys_task')).toMatchObject({ name: 'sys_task', sharingModel: 'private' });
    expect(ql.getSchema('sys_note')).toMatchObject({ name: 'sys_note', sharingModel: 'private' });
  });

  it('writes completed_at when the status becomes done, and clears it when the status leaves done', async () => {
    const id = await createTask('t_stamp');
    expect(await stored('sys_task', id)).toMatchObject({ status: 'todo', completed_at: null, owner_id: CREATOR });

    await ql.update('sys_task', { status: 'done' }, { where: { id }, context: as(CREATOR) } as never);
    const done = await stored('sys_task', id);
    expect(done?.status).toBe('done');
    expect(Number.isNaN(Date.parse(String(done?.completed_at)))).toBe(false);

    await ql.update('sys_task', { status: 'in_progress' }, { where: { id }, context: as(CREATOR) } as never);
    expect(await stored('sys_task', id)).toMatchObject({ status: 'in_progress', completed_at: null });
  });

  const listedAs = async (userId: string, object: string) =>
    ((await ql.find(object, { context: as(userId) } as never)) as Array<{ id: string }>).map((row) => row.id);

  it('the member baseline opens both objects: read, create and edit, no delete', () => {
    const baseline = defaultPermissionSets.find((set) => set.name === 'member_default');
    // No widening bit either: the rows stay the objects' own sharing's.
    const shape = {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false,
      allowTransfer: false, viewAllRecords: false, modifyAllRecords: false,
    };
    expect(baseline?.objects?.sys_task).toEqual(shape);
    expect(baseline?.objects?.sys_note).toEqual(shape);
  });

  it('a task is read by its creator and its assignee, and not by another member holding the same baseline', async () => {
    const id = await createTask('t_read');
    expect(await readAs(CREATOR, 'sys_task', id)).toMatchObject({ id });
    expect(await readAs(ASSIGNEE, 'sys_task', id)).toMatchObject({ id });
    expect(await readAs(STRANGER, 'sys_task', id)).toBeNull();
    expect(await listedAs(CREATOR, 'sys_task')).toContain(id);
    expect(await listedAs(ASSIGNEE, 'sys_task')).toContain(id);
    expect(await listedAs(STRANGER, 'sys_task')).not.toContain(id);
  });

  it('a note is read by its creator only', async () => {
    await ql.insert('sys_note', { id: 'n_read', body: 'groceries' }, { context: as(CREATOR) } as never);
    expect(await stored('sys_note', 'n_read')).toMatchObject({ owner_id: CREATOR, heading: 'groceries' });
    expect(await readAs(CREATOR, 'sys_note', 'n_read')).toMatchObject({ id: 'n_read' });
    expect(await readAs(STRANGER, 'sys_note', 'n_read')).toBeNull();
    expect(await readAs(ASSIGNEE, 'sys_note', 'n_read')).toBeNull();
    expect(await listedAs(CREATOR, 'sys_note')).toContain('n_read');
    expect(await listedAs(STRANGER, 'sys_note')).not.toContain('n_read');
    expect(await listedAs(ASSIGNEE, 'sys_note')).not.toContain('n_read');
  });

  it('a task or note is put only on a record its writer can read: another member\'s private note is refused at record_id, the writer\'s own lands', async () => {
    await ql.insert('sys_note', { id: 'n_target', body: 'account plan' }, { context: as(CREATOR) } as never);
    const refusal = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: any) => {
          const door = mapDataError(e, 'sys_task');
          return { code: e?.code, status: door.status, fields: (e?.fields ?? []).map((f: any) => `${f.field}:${f.code}`) };
        },
      );

    // The stranger cannot read the creator's private note, so cannot point at it.
    expect(await refusal(ql.insert('sys_task', { id: 't_ptr_refused', title: 'follow up', object_name: 'sys_note', record_id: 'n_target' }, { context: as(STRANGER) } as never)))
      .toEqual({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:reference_not_found'] });
    expect(await refusal(ql.insert('sys_note', { id: 'n_ptr_refused', body: 'x', object_name: 'sys_note', record_id: 'n_target' }, { context: as(STRANGER) } as never)))
      .toEqual({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:reference_not_found'] });
    expect(await stored('sys_task', 't_ptr_refused')).toBeNull();

    // The creator reads it, so the pointer lands, both halves stored.
    expect(await refusal(ql.insert('sys_task', { id: 't_ptr_landed', title: 'follow up', object_name: 'sys_note', record_id: 'n_target' }, { context: as(CREATOR) } as never)))
      .toBeNull();
    expect(await stored('sys_task', 't_ptr_landed')).toMatchObject({ object_name: 'sys_note', record_id: 'n_target' });

    // One half alone is refused for any caller.
    expect(await refusal(ql.insert('sys_task', { id: 't_ptr_half', title: 'half', object_name: 'sys_note' }, { context: as(CREATOR) } as never)))
      .toEqual({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
  });

  it('a seed load points a task at a note seeded later in the same load: on a new row, and on a row an earlier load landed', async () => {
    const loader = new SeedLoaderService(
      ql as never,
      { getObject: async () => undefined, listObjects: async () => [], register: async () => {}, get: async () => undefined, list: async () => [], unregister: async () => {}, exists: async () => false } as never,
      { info() {}, warn() {}, error() {}, debug() {} } as never,
    );
    const CONFIG = { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false };
    const ENV = ['prod', 'dev', 'test'];
    const taskSeed = (records: Array<Record<string, unknown>>) => ({ object: 'sys_task', externalId: 'title', mode: 'upsert', env: ENV, records });

    // An earlier load lands a task with no pointer.
    const first = await loader.load({ seeds: [taskSeed([{ title: 'seed: landed task', organization_id: ORG }])], config: CONFIG } as never);
    expect(first.success).toBe(true);

    // The next load gives it a pointer, and adds a new pointed task, both
    // BEFORE the note they name: pass 1 defers `record_id`, pass 2 back-fills it.
    const second = await loader.load({
      seeds: [
        taskSeed([
          { title: 'seed: landed task', object_name: 'sys_note', record_id: 'seed: plan', organization_id: ORG },
          { title: 'seed: new task', object_name: 'sys_note', record_id: 'seed: plan', organization_id: ORG },
        ]),
        { object: 'sys_note', externalId: 'title', mode: 'upsert', env: ENV, records: [{ title: 'seed: plan', body: 'plan', organization_id: ORG }] },
      ],
      config: CONFIG,
    } as never);
    expect(second.errors, JSON.stringify(second.errors)).toEqual([]);
    expect(second.success).toBe(true);

    const note = ((await ql.find('sys_note', { where: { title: 'seed: plan' }, context: SYSTEM } as never)) as Array<{ id: string }>)[0];
    expect(note?.id).toBeTruthy();
    for (const title of ['seed: landed task', 'seed: new task']) {
      const task = ((await ql.find('sys_task', { where: { title }, context: SYSTEM } as never)) as Array<Record<string, unknown>>)[0];
      expect(task, title).toMatchObject({ object_name: 'sys_note', record_id: note.id });
    }
  });

  it('the assignee edits the task and marks it done; another member is refused as if the task did not exist', async () => {
    const id = await createTask('t_edit');

    expect(await outcomeOf(
      ql.update('sys_task', { status: 'done' }, { where: { id }, context: as(ASSIGNEE) } as never),
    )).toEqual({ kind: 'landed' });
    const done = await stored('sys_task', id);
    expect(done).toMatchObject({ status: 'done', updated_by: ASSIGNEE, owner_id: CREATOR });
    expect(Number.isNaN(Date.parse(String(done?.completed_at)))).toBe(false);

    expect(await outcomeOf(
      ql.update('sys_task', { title: 'renamed' }, { where: { id }, context: as(STRANGER) } as never),
    )).toEqual({ kind: 'refused', code: 'RECORD_NOT_FOUND', status: 404 });
    expect(await stored('sys_task', id)).toMatchObject({ title: `task ${id}` });
  });
});
