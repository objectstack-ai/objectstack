// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D4] Acceptance of the background-run entrance
 * (`resolveAgentAccountRunContext`, `@objectstack/core`): an AI service account
 * that holds View All on a private object still does not read another
 * person's record there, because the envelope the entrance answers is the
 * agent principal the ceiling clamp (`agent-ceiling-clamp.ts`) is applied to.
 * Card: 「账号持有「查看全部」也读不到私有记录；停用后入口拒绝。」
 *
 * Real kernel, real ObjectQL over an in-memory SQLite, the real SecurityPlugin
 * and the real SharingServicePlugin. The CONTROL is a person holding the very
 * same set: she reads the record, so the set does grant View All, and what the
 * account is missing is exactly what the clamp clears.
 *
 * The account's grant of a View All set is a row no assignment door writes
 * (`agent-account-grant-refusal.ts` refuses it by name); a store can still hold
 * it — a set edited after it was assigned reads the same — so the row is put
 * in the store directly, under the engine's hooks.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ObjectKernel,
  assembleExecutionContext,
  isAgentAccountRunRefusedError,
  resolveAgentAccountRunContext,
  resolveAuthzContext,
  type Plugin,
  type PluginContext,
} from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';

const ORG = 'org_entr';
const REP = 'usr_entr_rep';
const MIA = 'usr_entr_mia';
const BOT = 'usr_entr_bot';
const SYS = { isSystem: true, tenantId: ORG } as const;
const RUN = { agentId: 'ticket_triage', runId: 'run_entr_1' };

const TICKET = {
  name: 'entr_ticket',
  label: 'Ticket',
  sharingModel: 'private',
  fields: {
    title: { type: 'text', label: 'Title' },
    owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
  },
};

/** Every member reads and creates tickets — its own, under the private model. */
const MEMBER_SET = PermissionSetSchema.parse({
  name: 'entr_member',
  label: 'Ticket member',
  objects: { [TICKET.name]: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false } },
});

/** View All on tickets: every ticket, whoever owns it. */
const VIEW_ALL_SET = PermissionSetSchema.parse({
  name: 'entr_ticket_view_all',
  label: 'Ticket view all',
  objects: { [TICKET.name]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false, viewAllRecords: true } },
});

function sqliteDriverPlugin(driver: SqlDriver): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('driver.default', driver);
    },
  };
}

function objectsPlugin(): Plugin {
  return {
    name: 'test.entrance.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      const manifest = ctx.getService<{ register(m: unknown): unknown }>('manifest');
      manifest.register({
        id: 'test.entrance.identity',
        namespace: 'sys',
        version: '1.0.0',
        type: 'plugin',
        name: 'Identity stand-in',
        objects: [SysUser, SysMember, SysOrganization],
      });
      manifest.register({
        id: 'test.entrance.app',
        namespace: 'entr',
        version: '1.0.0',
        type: 'app',
        name: 'Ticket app',
        objects: [TICKET],
      });
    },
  };
}

const listedIds = async (ql: ObjectQL, context: unknown) =>
  ((await ql.find(TICKET.name, { context } as never)) as Array<{ id: string }>).map((row) => String(row.id)).sort();

describe('[ADR-0165 D4] an AI service account entered for a background run, holding View All', () => {
  let kernel: ObjectKernel | undefined;
  let ql: ObjectQL;
  let driver: SqlDriver;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    await kernel.use(sqliteDriverPlugin(driver));
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [MEMBER_SET, VIEW_ALL_SET], fallbackPermissionSet: MEMBER_SET.name }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');

    await ql.insert('sys_organization', { id: ORG, name: 'Entrance', slug: 'entrance' }, { context: SYS } as never);
    for (const id of [REP, MIA]) {
      await ql.insert('sys_user', { id, name: id, email: `${id}@entrance.test`, email_verified: true }, { context: SYS } as never);
    }
    await ql.insert('sys_user', {
      id: BOT, name: 'Triage bot', email: `${BOT}@agents.invalid`, email_verified: false,
      principal_kind: 'agent', accountable_user_id: MIA,
    }, { context: SYS } as never);
    for (const id of [REP, MIA, BOT]) {
      await ql.insert('sys_member', { user_id: id, organization_id: ORG, role: 'member' }, { context: SYS } as never);
    }
    await ql.insert('sys_user_permission_set', { user_id: MIA, permission_set: VIEW_ALL_SET.name, organization_id: ORG }, { context: SYS } as never);
    // Under the engine's hooks: the row no assignment door writes for an account.
    await driver.create('sys_user_permission_set', { id: 'ups_entr_bot', user_id: BOT, permission_set: VIEW_ALL_SET.name, organization_id: ORG });

    for (const owner of [REP, BOT]) {
      const row = (await ql.insert(TICKET.name, { title: `${owner}'s`, owner_id: owner }, { context: { ...SYS, userId: owner } } as never)) as { id: string };
      ids[owner] = String(row.id);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const personContext = async (userId: string) => assembleExecutionContext({
    authz: await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({ user: { id: userId }, session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG } }),
    } as never),
    oauth: undefined,
    localization: undefined,
    requestLocale: undefined,
    accessToken: undefined,
    authGate: undefined,
  });

  it('the store holds the grant: the entrance\'s envelope names the View All set', async () => {
    const ctx = await resolveAgentAccountRunContext(ql, { accountId: BOT, ...RUN });
    expect(ctx).toMatchObject({ userId: BOT, principalKind: 'agent', isSystem: false, tenantId: ORG, performedBy: RUN });
    expect(ctx.onBehalfOf).toBeUndefined();
    expect(ctx.permissions).toContain(VIEW_ALL_SET.name);
  });

  it('CONTROL: a person holding the same set reads another person\'s private record', async () => {
    const mia = await personContext(MIA);
    expect(mia?.permissions).toContain(VIEW_ALL_SET.name);
    expect(await listedIds(ql, mia)).toEqual([ids[REP], ids[BOT]].sort());
    // …and the record is private: its owner's peer without the set does not.
    const rep = await personContext(REP);
    expect(await listedIds(ql, rep)).toEqual([ids[REP]]);
  });

  it('the account does not read another person\'s private record, by list or by id; it reads its own', async () => {
    const ctx = await resolveAgentAccountRunContext(ql, { accountId: BOT, ...RUN });
    expect(await listedIds(ql, ctx)).toEqual([ids[BOT]]);
    expect(await ql.findOne(TICKET.name, { where: { id: ids[REP] }, context: ctx } as never)).toBeNull();
    // Control: the record exists, and the system reads it.
    expect(await ql.findOne(TICKET.name, { where: { id: ids[REP] }, context: SYS } as never)).not.toBeNull();
  });

  it('once suspended, the entrance refuses the account: no envelope, so no read', async () => {
    await ql.update('sys_user', { banned: true }, { where: { id: BOT }, context: SYS } as never);
    const err = await resolveAgentAccountRunContext(ql, { accountId: BOT, ...RUN }).then(() => undefined, (e: unknown) => e);
    expect(isAgentAccountRunRefusedError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, reason: 'suspended', accountId: BOT });
  });
});
