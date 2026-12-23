// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42850] A write an assistant made over OAuth names the APPLICATION on the
 * record's timeline row and on the ledger row, not only its client id.
 *
 * The record-write mirror copies the ledger's performer keys onto the
 * `sys_activity` row (`auditPerformerMetadata`), so an OAuth client's write
 * carried `performed_by` (the client id) and `on_behalf_of` (the person) and
 * no name: `performed_by_name` is the in-product agent's label only (#41776,
 * ruling Q1 A), and nothing read `sys_oauth_application`. The feed therefore
 * had nothing to name the assistant with. The writer now snapshots the
 * application's name under its own key, `performed_by_client_name`, beside
 * the client id. The ledger row carries the same key: its page draws the
 * `metadata` JSON as it is stored, so an id alone sent the administrator to
 * another screen to learn which application it was.
 *
 * Driven from `assembleExecutionContext`, as `agent-dual-attribution` is, so
 * the envelope under test is the one the `/mcp` OAuth door builds, and the
 * controls prove the identity channel is open (`actor_id` is the person on
 * every row) before any absence below means anything.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, assembleExecutionContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysOauthApplication } from '@objectstack/platform-objects/identity';

import { installAuditWriters } from './audit-writers.js';
import { SysActivity, SysAuditLog } from './objects/index.js';

const LEDGER = 'sys_audit_log';
const ACTIVITY = 'sys_activity';
const APPLICATIONS = 'sys_oauth_application';
const AUDITED_OBJECT = 'account';
/** An object whose writes mirror no timeline row (`enable.activities: false`). */
const UNMIRRORED_OBJECT = 'price_feed';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.oauth-client-name';
const ORG = 'org_1';
const PERSON = 'u_priya';

/** The registered application the assistant's access token was issued to. */
const CLIENT = 'cli_claude_42850';
const CLIENT_NAME = 'Claude';
/** A client id no application row carries (deleted since, or never readable). */
const UNKNOWN_CLIENT = 'cli_gone_42850';

const AUTHZ = {
  userId: PERSON,
  tenantId: ORG,
  email: 'priya@example.com',
  positions: [],
  permissions: [],
  directPermissions: [],
  systemPermissions: [],
  org_user_ids: [PERSON],
  accessible_org_ids: [ORG],
};

const accountObject = {
  name: AUDITED_OBJECT,
  label: 'Account',
  fields: {
    title: { name: 'title', label: 'Name', type: 'text' as const },
    credit_limit: { name: 'credit_limit', label: 'Credit limit', type: 'number' as const },
  },
};

const unmirroredObject = {
  name: UNMIRRORED_OBJECT,
  label: 'Price feed',
  enable: { activities: false },
  fields: { title: { name: 'title', label: 'Name', type: 'text' as const } },
};

/** The envelope the `/mcp` OAuth door builds for `clientId`, or the Console's with none. */
function contextFor(clientId: string | undefined): Record<string, unknown> {
  return assembleExecutionContext({
    authz: { ...AUTHZ } as any,
    oauth: clientId
      ? {
          userId: PERSON,
          scopes: ['data:read', 'data:write'],
          clientId,
          scopePermissions: ['agent_data_read', 'agent_data_write'],
          delegatesActions: false,
        }
      : undefined,
    localization: undefined,
    requestLocale: undefined,
    accessToken: undefined,
    authGate: undefined,
  }) as unknown as Record<string, unknown>;
}

/** knex wraps some results as `[rows]`; normalize both shapes. */
function rows(result: unknown): Record<string, unknown>[] {
  const list = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  expect(Array.isArray(list)).toBe(true);
  return list as Record<string, unknown>[];
}

const metadataOf = (row: Record<string, unknown>): Record<string, unknown> =>
  (row.metadata == null ? {} : JSON.parse(String(row.metadata))) as Record<string, unknown>;

type Sql = (statement: string, bindings?: unknown[]) => Promise<unknown>;

/** One kernel with the shipped writer, the ledger, the timeline and (optionally) the application table. */
async function bootHarness(opts: { registerApplications: boolean }): Promise<{
  kernel: ObjectKernel;
  engine: ObjectQL;
  sql: Sql;
}> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.bootstrap();
  const engine = kernel.getService<ObjectQL>('objectql');
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  engine.registerDriver(driver, true);
  const sql: Sql = (statement, bindings) =>
    (driver as unknown as { execute(s: string, b: unknown[]): Promise<unknown> }).execute(statement, bindings ?? []);
  engine.registry.registerObject(accountObject as any, HARNESS_PACKAGE);
  engine.registry.registerObject(unmirroredObject as any, HARNESS_PACKAGE);
  engine.registry.registerObject(SysAuditLog as any, HARNESS_PACKAGE);
  engine.registry.registerObject(SysActivity as any, HARNESS_PACKAGE);
  if (opts.registerApplications) engine.registry.registerObject(SysOauthApplication as any, HARNESS_PACKAGE);
  await engine.syncSchemas();
  installAuditWriters(engine, HARNESS_PACKAGE);
  return { kernel, engine, sql };
}

async function shutdown(kernel: ObjectKernel | undefined): Promise<void> {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
}

async function rowFor(sql: Sql, table: string, recordId: string, verb: 'create' | 'update'): Promise<Record<string, unknown>> {
  const filter = table === LEDGER ? 'action = ?' : 'type = ?';
  const list = rows(await sql(
    `SELECT * FROM "${table}" WHERE object_name = ? AND record_id = ? AND ${filter}`,
    [AUDITED_OBJECT, recordId, table === LEDGER ? verb : verb === 'create' ? 'created' : 'updated'],
  ));
  expect(list).toHaveLength(1);
  return list[0]!;
}

describe('[#42850] an OAuth assistant\'s write names the application on its sys_activity row', () => {
  let kernel: ObjectKernel;
  let sql: Sql;

  const VIA_CLAUDE = 'acc_via_claude';
  const VIA_UNKNOWN = 'acc_via_unknown_client';
  const VIA_CONSOLE = 'acc_via_console';
  const VIA_AGENT = 'acc_via_inproduct_agent';

  beforeAll(async () => {
    let engine: ObjectQL;
    ({ kernel, engine, sql } = await bootHarness({ registerApplications: true }));
    // The application row better-auth's provider writes on registration.
    await sql(`INSERT INTO "${APPLICATIONS}" (id, client_id, name) VALUES (?, ?, ?)`, ['app_42850', CLIENT, CLIENT_NAME]);

    const personCtx = contextFor(undefined);
    for (const id of [VIA_CLAUDE, VIA_UNKNOWN, VIA_CONSOLE, VIA_AGENT]) {
      // Created by the person, so each change below is an update of their record.
      await engine.insert(AUDITED_OBJECT, { id, title: `Account ${id}`, credit_limit: 40_000 }, { context: personCtx as any });
    }
    await engine.update(AUDITED_OBJECT, { credit_limit: 60_000 },
      { where: { id: VIA_CLAUDE }, context: contextFor(CLIENT) as any });
    await engine.update(AUDITED_OBJECT, { credit_limit: 60_000 },
      { where: { id: VIA_UNKNOWN }, context: contextFor(UNKNOWN_CLIENT) as any });
    await engine.update(AUDITED_OBJECT, { credit_limit: 60_000 },
      { where: { id: VIA_CONSOLE }, context: personCtx as any });
    await engine.insert(UNMIRRORED_OBJECT, { id: 'feed_via_claude', title: 'Feed' }, { context: contextFor(CLIENT) as any });
    // The in-product path: an agent in a chat, as the person. Not an OAuth client.
    await engine.update(AUDITED_OBJECT, { credit_limit: 60_000 }, {
      where: { id: VIA_AGENT },
      context: { ...personCtx, performedBy: { agentId: 'credit_desk', conversationId: 'conv_1' } } as any,
    });
  }, 120_000);

  afterAll(() => shutdown(kernel), 30_000);

  it('CONTROL — every timeline row is the person\'s, and the OAuth row names the client and the person', async () => {
    for (const id of [VIA_CLAUDE, VIA_UNKNOWN, VIA_CONSOLE, VIA_AGENT]) {
      expect((await rowFor(sql, ACTIVITY, id, 'update')).actor_id).toBe(PERSON);
    }
    expect(metadataOf(await rowFor(sql, ACTIVITY, VIA_CLAUDE, 'update')))
      .toMatchObject({ performed_by: CLIENT, on_behalf_of: PERSON });
  });

  it('the OAuth client\'s timeline row carries the application\'s name beside the client id', async () => {
    const meta = metadataOf(await rowFor(sql, ACTIVITY, VIA_CLAUDE, 'update'));
    expect(meta).toMatchObject({ performed_by: CLIENT, on_behalf_of: PERSON, performed_by_client_name: CLIENT_NAME });
    // `performed_by_name` keeps its meaning: the in-product agent's label only (#41776, Q1 A).
    expect(meta).not.toHaveProperty('performed_by_name');
  });

  it('the ledger row carries the application\'s name beside the client id, and nothing else new', async () => {
    // The stored text, in order: the entry's page draws it as it is.
    expect(String((await rowFor(sql, LEDGER, VIA_CLAUDE, 'update')).metadata))
      .toBe(JSON.stringify({ performed_by: CLIENT, performed_by_client_name: CLIENT_NAME, on_behalf_of: PERSON }));
  });

  it('an object that mirrors no timeline row still names the application on its ledger row', async () => {
    expect(rows(await sql(`SELECT id FROM "${ACTIVITY}" WHERE object_name = ?`, [UNMIRRORED_OBJECT]))).toHaveLength(0);
    const ledger = rows(await sql(`SELECT * FROM "${LEDGER}" WHERE object_name = ?`, [UNMIRRORED_OBJECT]));
    expect(ledger).toHaveLength(1);
    expect(metadataOf(ledger[0]!)).toMatchObject({ performed_by: CLIENT, performed_by_client_name: CLIENT_NAME });
  });

  it('a client id no application carries writes no name on either row, and both are written all the same', async () => {
    for (const table of [ACTIVITY, LEDGER]) {
      const meta = metadataOf(await rowFor(sql, table, VIA_UNKNOWN, 'update'));
      expect(meta).toMatchObject({ performed_by: UNKNOWN_CLIENT, on_behalf_of: PERSON });
      expect(meta).not.toHaveProperty('performed_by_client_name');
    }
  });

  it('the person\'s own write and an in-product agent\'s write carry no client name', async () => {
    for (const table of [ACTIVITY, LEDGER]) {
      expect(metadataOf(await rowFor(sql, table, VIA_CONSOLE, 'update'))).not.toHaveProperty('performed_by_client_name');
      const agent = metadataOf(await rowFor(sql, table, VIA_AGENT, 'update'));
      expect(agent).toMatchObject({ performed_by: 'credit_desk', conversation_id: 'conv_1' });
      expect(agent).not.toHaveProperty('performed_by_client_name');
    }
  });
});

describe('[#42850] a name that cannot be read never costs the write', () => {
  const kernels: ObjectKernel[] = [];
  afterAll(async () => {
    for (const k of kernels) await shutdown(k);
  }, 30_000);

  it('no application table in the composition: the OAuth row is written with the client id alone', async () => {
    const { kernel, engine, sql } = await bootHarness({ registerApplications: false });
    kernels.push(kernel);
    await engine.insert(AUDITED_OBJECT, { id: 'acc_no_table', title: 'A', credit_limit: 1 },
      { context: contextFor(CLIENT) as any });
    const meta = metadataOf(await rowFor(sql, ACTIVITY, 'acc_no_table', 'create'));
    expect(meta).toMatchObject({ performed_by: CLIENT, on_behalf_of: PERSON });
    expect(meta).not.toHaveProperty('performed_by_client_name');
  }, 120_000);

  it('a failing read: the OAuth row is written with the client id alone', async () => {
    const { kernel, engine, sql } = await bootHarness({ registerApplications: true });
    kernels.push(kernel);
    // The object stays registered, so the writer attempts the read; the table
    // under it is gone, so the read throws.
    await sql(`DROP TABLE "${APPLICATIONS}"`);
    await expect(engine.find(APPLICATIONS, { where: { client_id: CLIENT } })).rejects.toBeDefined();
    const created = await engine.insert(AUDITED_OBJECT, { id: 'acc_read_fails', title: 'B', credit_limit: 2 },
      { context: contextFor(CLIENT) as any });
    expect(created).toMatchObject({ id: 'acc_read_fails' });
    const meta = metadataOf(await rowFor(sql, ACTIVITY, 'acc_read_fails', 'create'));
    expect(meta).toMatchObject({ performed_by: CLIENT, on_behalf_of: PERSON });
    expect(meta).not.toHaveProperty('performed_by_client_name');
  }, 120_000);
});
