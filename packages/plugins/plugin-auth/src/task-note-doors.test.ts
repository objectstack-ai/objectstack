// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40893] The task and note delete doors (`task-note-routes.ts`) on a real
 * runtime: an `ObjectKernel` with `ObjectQLPlugin` over in-memory SQLite,
 * `PlatformObjectsPlugin` (which declares `sys_task`, `sys_note` and the
 * `sys_task_assignee` sharing rule), `SecurityPlugin` with the platform
 * permission sets only (every member resolves `member_default`, which opens
 * both objects for read, create and edit and carries no delete bit) and
 * `SharingServicePlugin`.
 *
 * Asserted:
 *  - the owner deletes their task and their note through the door, and the
 *    row is gone;
 *  - the task's assignee, who reads and edits it through the declared share,
 *    is refused `403 PERMISSION_DENIED`; a member who reads neither is
 *    answered `404 RECORD_NOT_FOUND`; each row stays;
 *  - an agent principal acting for the owner is refused `403` by the door, and
 *    no member set gained a delete bit: the generic delete stays refused for
 *    the owner and for that agent;
 *  - the two routes are the ones mounted.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';

import { NOTE_DOOR, TASK_DOOR, registerTaskNoteRoutes, removeOwnTaskOrNote } from './task-note-routes.js';

const ORG = 'org_tnd';
const OWNER = 'usr_tnd_owner';
const ASSIGNEE = 'usr_tnd_assignee';
const STRANGER = 'usr_tnd_stranger';
const PEOPLE = [OWNER, ASSIGNEE, STRANGER];

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
/** An ordinary member's request context: no permission set of its own, the member baseline added by the plugin. */
const as = (userId: string) => ({
  userId, tenantId: ORG, positions: ['user', 'org_member', 'everyone'], permissions: [], org_user_ids: PEOPLE,
});
/** An OAuth-delegated agent acting for `userId`, holding the write-scoped agent ceiling. */
const agentFor = (userId: string) => ({
  ...as(userId), principalKind: 'agent', permissions: ['mcp_agent_data_write'],
  onBehalfOf: { userId, principalKind: 'human' },
});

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

function identityPlugin(): Plugin {
  return {
    name: 'test.identity',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.task-note-door-identity',
        namespace: 'qa_tnd',
        version: '1.0.0',
        type: 'plugin',
        name: 'Task and note door identity',
        objects: [SysUser, SysMember, SysOrganization],
      });
    },
  };
}

describe('the task and note delete doors on a real runtime', () => {
  let kernel: ObjectKernel | undefined;
  let ql: ObjectQL;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(identityPlugin());
    await kernel.use(new PlatformObjectsPlugin());
    await kernel.use(new SecurityPlugin({ fallbackPermissionSet: 'member_default' } as never));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    await ql.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' }, { context: SYSTEM } as never);
    for (const userId of PEOPLE) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true }, { context: SYSTEM } as never);
      await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role: 'member' }, { context: SYSTEM } as never);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const stored = async (object: string, id: string) =>
    ((await ql.find(object, { where: { id }, context: SYSTEM } as never)) as Array<Record<string, unknown>>)[0] ?? null;
  const engine = () => ql as never;
  const createTask = async (id: string) => {
    await ql.insert('sys_task', { id, title: `task ${id}`, assignee_id: ASSIGNEE }, { context: as(OWNER) } as never);
    return id;
  };

  it('mounts exactly the two doors', () => {
    const mounted: string[] = [];
    const record = (verb: string) => (path: string) => { mounted.push(`${verb} ${path}`); };
    registerTaskNoteRoutes({ get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') } as never, {} as never);
    expect(mounted).toEqual(['DELETE /api/v1/work/tasks/:id', 'DELETE /api/v1/work/notes/:id']);
  });

  it('the owner deletes their task; the assignee is refused 403 and another member 404, and the task stays until then', async () => {
    const id = await createTask('t_door');
    expect(await stored('sys_task', id)).toMatchObject({ owner_id: OWNER, assignee_id: ASSIGNEE });

    expect(await outcomeOf(removeOwnTaskOrNote(engine(), TASK_DOOR, id, as(ASSIGNEE) as never)))
      .toEqual({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
    expect(await outcomeOf(removeOwnTaskOrNote(engine(), TASK_DOOR, id, as(STRANGER) as never)))
      .toEqual({ kind: 'refused', code: 'RECORD_NOT_FOUND', status: 404 });
    expect(await stored('sys_task', id)).toMatchObject({ id });

    expect(await outcomeOf(removeOwnTaskOrNote(engine(), TASK_DOOR, id, as(OWNER) as never))).toEqual({ kind: 'landed' });
    expect(await stored('sys_task', id)).toBeNull();
  });

  it('the owner deletes their note; another member is refused 404, and the note stays until then', async () => {
    await ql.insert('sys_note', { id: 'n_door', body: 'scratch' }, { context: as(OWNER) } as never);
    expect(await stored('sys_note', 'n_door')).toMatchObject({ owner_id: OWNER });

    expect(await outcomeOf(removeOwnTaskOrNote(engine(), NOTE_DOOR, 'n_door', as(STRANGER) as never)))
      .toEqual({ kind: 'refused', code: 'RECORD_NOT_FOUND', status: 404 });
    expect(await outcomeOf(removeOwnTaskOrNote(engine(), NOTE_DOOR, 'n_door', as(ASSIGNEE) as never)))
      .toEqual({ kind: 'refused', code: 'RECORD_NOT_FOUND', status: 404 });
    expect(await stored('sys_note', 'n_door')).toMatchObject({ id: 'n_door' });

    expect(await outcomeOf(removeOwnTaskOrNote(engine(), NOTE_DOOR, 'n_door', as(OWNER) as never))).toEqual({ kind: 'landed' });
    expect(await stored('sys_note', 'n_door')).toBeNull();
  });

  it('an agent acting for the owner is refused 403 by the door, and the task stays', async () => {
    const id = await createTask('t_agent');
    expect(await outcomeOf(removeOwnTaskOrNote(engine(), TASK_DOOR, id, agentFor(OWNER) as never)))
      .toEqual({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
    expect(await stored('sys_task', id)).toMatchObject({ id, owner_id: OWNER });
  });

  it('no set gained a delete bit: the generic delete stays refused for the owner and for an agent acting for them', async () => {
    const id = await createTask('t_generic');
    const owner = await outcomeOf(ql.delete('sys_task', { where: { id }, context: as(OWNER) } as never));
    const agent = await outcomeOf(ql.delete('sys_task', { where: { id }, context: agentFor(OWNER) } as never));
    expect(owner).toMatchObject({ kind: 'refused', status: 403 });
    expect(agent).toMatchObject({ kind: 'refused', status: 403 });
    expect(await stored('sys_task', id)).toMatchObject({ id });
  });
});
