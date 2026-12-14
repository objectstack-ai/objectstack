// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The audit copies of a record follow the record's own door, through the
 * generic data door, with the REAL security plugin installed.
 *
 * The activity stream's value-bearing columns (`summary`, `record_label`,
 * `metadata`, `changed_fields`, `milestone_key`) and the compliance ledger's
 * before/after copies (`old_value`, `new_value`) carry values of the record
 * each row is about. Where the installed security service cannot give a
 * reader its field answer about that record's object, a direct non-system
 * read of the record is refused, and so its copies are not served to that
 * reader either, and a query over them is refused. A system read is served
 * them whole. (With no security service installed nothing narrows either
 * door: `plugin-audit`'s `audit-copies-field-answer.integration.test.ts`.)
 *
 * ## The stack
 *
 *  - the REAL `SecurityPlugin` with the shipped permission sets and an app set
 *    granting the app object and the ledger read;
 *  - the REAL `AuditPlugin`: the CRUD mirror writes every row below, and its
 *    gates, redactions and query guard serve them;
 *  - the REAL caller resolution (`resolveAuthzContext`, then
 *    `assembleExecutionContext`);
 *  - the data door: `ObjectStackProtocolImplementation`'s `findData`, the call
 *    `GET /api/v1/data/:object` makes.
 *
 * ## What is staged, and what is measured
 *
 * The rule's two no-answer states are reached by the plugin's real mechanisms
 * only in narrow windows (a permission resolution failing between the read's
 * own admission and the field question; an object without a field universe
 * whose rows are still served). So the door pins stage exactly ONE member,
 * the plugin's field answer about the app object for a non-system reader, to
 * answer `undefined` or throw; every other decision (object admission, row
 * scope, the audit gates) is the real plugin's. The block "the record's own
 * door" measures, with nothing staged, that the plugin's real mechanisms for
 * those two answers refuse a direct read of the record.
 *
 * Disclosure discipline: no test title states a value.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectKernel, resolveAuthzContext, assembleExecutionContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { mapDataError } from '@objectstack/types';
import { SecurityPlugin } from './security-plugin.js';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ACTIVITY = 'sys_activity';
const LEDGER = 'sys_audit_log';
const TICKET = 'acf_ticket';
const ORG = 'org_acf';
const ALICE = 'usr_acf_alice';

/** Synthetic values, one per field per version. */
const V = { secret1: 'ACFSECSECRETONE51', secret2: 'ACFSECSECRETTWO52', open2: 'ACFSECOPENTWO53' };

const ACTIVITY_VALUE_COLUMNS = ['summary', 'record_label', 'metadata', 'changed_fields', 'milestone_key'];
const LEDGER_VALUE_COLUMNS = ['old_value', 'new_value'];

const APP_SET = PermissionSetSchema.parse({
  name: 'acf_app_member',
  label: 'Tickets member (the app set)',
  objects: {
    [TICKET]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    [LEDGER]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
});

const SYS = { isSystem: true, tenantId: ORG } as const;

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

function objectsPlugin(): Plugin {
  return {
    name: 'test.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.audit-copies-field-answer',
        namespace: 'acf',
        version: '1.0.0',
        type: 'plugin',
        name: 'Audit copies fixture',
        objects: [
          SysUser,
          SysMember,
          SysOrganization,
          {
            name: TICKET,
            label: 'Ticket',
            sharingModel: 'public_read',
            fields: {
              name: { type: 'text', label: 'Name' },
              f_secret: { type: 'text', label: 'Secret' },
              f_open: { type: 'text', label: 'Open' },
            },
          },
        ],
      });
    },
  };
}

type Row = Record<string, any>;
type Ctx = Record<string, unknown>;
type Staged = 'none' | 'undefined' | 'throw';

describe('the audit copies of a record follow its door at the data door, with the real security plugin', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let plugin: SecurityPlugin;
  let security: { getReadableFields(object: string, context?: unknown): Promise<string[] | undefined> };
  let protocol: ObjectStackProtocolImplementation;
  let alice: Ctx;
  let ticketId = '';
  let staged: Staged = 'none';
  const fieldQuestions: string[] = [];

  const contextOf = async (userId: string): Promise<Ctx> => {
    const authz = await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({
        user: { id: userId },
        session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG },
      }),
    } as never);
    return assembleExecutionContext({
      authz,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
    } as never) as unknown as Ctx;
  };

  /** `GET /api/v1/data/:object?filter=…`: the rows the door hands back. */
  const listed = async (object: string, context: Ctx, where: Row = { object_name: TICKET, record_id: ticketId }): Promise<Row[]> => {
    const res: any = await protocol.findData({ object, query: { filter: where }, context } as never);
    return res.records as Row[];
  };
  /** The wire answer of a refused door call; `undefined` when it was served. */
  const refusalOf = async (object: string, run: () => Promise<unknown>) => {
    try {
      await run();
      return undefined;
    } catch (err) {
      const wire = mapDataError(err, object);
      return { status: wire.status, code: String(wire.body.code) };
    }
  };

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    plugin = new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, APP_SET],
      fallbackPermissionSet: APP_SET.name,
    });
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    await kernel.use(new AuditPlugin());
    await kernel.use(plugin);
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService('security');
    protocol = new ObjectStackProtocolImplementation(ql as never);

    // The one staged member: the plugin's field answer about the ticket object,
    // for a non-system reader. Every other answer is the plugin's own.
    const real = plugin.getReadableFields.bind(plugin);
    vi.spyOn(plugin, 'getReadableFields').mockImplementation(async (object: string, context?: any) => {
      if (object === TICKET && !context?.isSystem) {
        fieldQuestions.push(staged);
        if (staged === 'undefined') return undefined;
        if (staged === 'throw') throw new Error('field answer unavailable');
      }
      return real(object, context);
    });

    await ql.insert('sys_organization', { id: ORG, name: 'Tickets Co', slug: 'tickets' }, { context: SYS } as never);
    await ql.insert('sys_user', { id: ALICE, name: ALICE, email: `${ALICE}@tickets.test`, email_verified: true }, { context: SYS } as never);
    await ql.insert('sys_member', { user_id: ALICE, organization_id: ORG, role: 'member' }, { context: SYS } as never);

    ticketId = String((await ql.insert(TICKET, { name: 'ticket', f_secret: V.secret1, f_open: 'o1' }, { context: SYS } as never)).id);
    await ql.update(TICKET, { f_secret: V.secret2, f_open: V.open2 }, { where: { id: ticketId }, context: SYS } as never);
    alice = await contextOf(ALICE);
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('the stack is armed: the member reads the ticket, and both copies of it, with their values', async () => {
    staged = 'none';
    const [ticket] = await listed(TICKET, alice, { id: ticketId });
    expect(ticket).toMatchObject({ f_secret: V.secret2 });
    const activity = await listed(ACTIVITY, alice);
    expect(activity.map((r) => r.type).sort()).toEqual(['created', 'updated']);
    expect(JSON.stringify(activity)).toContain(V.secret2);
    const ledger = await listed(LEDGER, alice);
    expect(ledger.map((r) => r.action).sort()).toEqual(['create', 'update']);
    expect(JSON.stringify(ledger)).toContain(V.secret1);
    expect(fieldQuestions.length, 'the audit reads asked the plugin\'s field answer').toBeGreaterThan(0);
  });

  describe.each(['undefined', 'throw'] as const)('the plugin\'s field answer about the record\'s object is %s', (noAnswer) => {
    it('GET /data/sys_activity serves the member no value-bearing column, and not the update row', async () => {
      staged = noAnswer;
      const rows = await listed(ACTIVITY, alice);
      expect(rows.map((r) => r.type)).toEqual(['created']);
      for (const row of rows) for (const col of ACTIVITY_VALUE_COLUMNS) expect(row, col).not.toHaveProperty(col);
      for (const v of Object.values(V)) expect(JSON.stringify(rows)).not.toContain(v);
    });

    it('GET /data/sys_audit_log serves the member no before/after copy', async () => {
      staged = noAnswer;
      const rows = await listed(LEDGER, alice);
      expect(rows.map((r) => r.action).sort()).toEqual(['create', 'update']);
      for (const row of rows) for (const col of LEDGER_VALUE_COLUMNS) expect(row, col).not.toHaveProperty(col);
      for (const v of Object.values(V)) expect(JSON.stringify(rows)).not.toContain(v);
    });

    it('a filter over a value-bearing column is refused at both doors', async () => {
      staged = noAnswer;
      for (const [object, column] of [[ACTIVITY, 'summary'], [LEDGER, 'new_value']] as const) {
        const answer = await refusalOf(object, () =>
          listed(object, alice, { object_name: TICKET, record_id: ticketId, [column]: { $contains: 'x' } }));
        expect(answer, object).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      }
    });

    it('a system read is served both copies whole', async () => {
      staged = noAnswer;
      const rows = [...(await listed(ACTIVITY, SYS)), ...(await listed(LEDGER, SYS))];
      const blob = JSON.stringify(rows);
      for (const v of Object.values(V)) expect(blob).toContain(v);
    });
  });

  describe('the record\'s own door, nothing staged', () => {
    it('an object with no field universe: the plugin has no field answer, and a direct read is refused', async () => {
      staged = 'none';
      const gone = 'acf_not_registered';
      expect(await security.getReadableFields(gone, alice)).toBeUndefined();
      const answer = await refusalOf(gone, () => listed(gone, alice, {}));
      expect(answer?.status).toBeGreaterThanOrEqual(400);
    });

    it('a permission resolution that fails: the field answer throws, and a direct read of the record is refused', async () => {
      staged = 'none';
      const evaluator = (plugin as any).permissionEvaluator;
      const fresh = await contextOf(ALICE);
      (plugin as any).permissionEvaluator = {
        ...evaluator,
        resolvePermissionSets: async () => { throw new Error('permission store unavailable'); },
      };
      try {
        await expect(security.getReadableFields(TICKET, fresh)).rejects.toThrow();
        const answer = await refusalOf(TICKET, () => listed(TICKET, fresh, { id: ticketId }));
        expect(answer).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      } finally {
        (plugin as any).permissionEvaluator = evaluator;
      }
    });
  });
});
