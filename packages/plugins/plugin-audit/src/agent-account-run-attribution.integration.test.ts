// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D5] The audit row of a background agent run made as an AI service
 * account: `user_id` is the account, `performed_by` is the agent,
 * `on_behalf_of` is the account (from the row's own `user_id`, as always) and
 * `agent_run_id` is the run. No column is added and no key names the account
 * as a performer (ADR-0151 D5's refusal stands).
 *
 * The envelope is the one the entrance answers (`resolveAgentAccountRunContext`,
 * `@objectstack/core`), over a table double for the identity rows; the write
 * goes through the real engine and the real shipped record writer. The
 * writer's rule (`auditPerformerMetadata`) reads the performer and never the
 * principal kind, so the account's run is recorded by the rule the test-panel
 * run already has — this file is the reading that says so on a real row.
 *
 * CONTROL: the same account writing with one of its keys (the envelope a key's
 * admission builds, `principalKind: 'agent'` and no performer) records itself as
 * `user_id`, and nothing else.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, assembleExecutionContext, resolveAgentAccountRunContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { installAuditWriters } from './audit-writers.js';
import { SysAuditLog } from './objects/index.js';

const LEDGER = 'sys_audit_log';
const AUDITED_OBJECT = 'ticket';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.account-run';
const ACCOUNT = 'u_triage_bot';
const ORG = 'org_1';
const AGENT = 'ticket_triage';
const RUN = 'agent_run_42';
const RUN_RECORD = 't_by_run';
const KEY_RECORD = 't_by_key';

/** The identity rows the entrance reads, for an account of ADR-0151's shape. */
const IDENTITY: Record<string, Array<Record<string, unknown>>> = {
  sys_user: [{ id: ACCOUNT, email: 'triage@agents.invalid', principal_kind: 'agent', accountable_user_id: 'u_owner' }],
  sys_member: [{ user_id: ACCOUNT, organization_id: ORG, role: 'member' }],
};

const identityStore = {
  async find(object: string, opts: { where?: Record<string, unknown>; limit?: number }) {
    const rows = (IDENTITY[object] ?? []).filter((row) =>
      Object.entries(opts?.where ?? {}).every(([k, v]) => {
        // Equality only: a combinator or an operator is refused, never read as a field name.
        if (k.startsWith('$') || (v !== null && typeof v === 'object')) {
          throw new Error(`identity double: unsupported where shape at '${k}'`);
        }
        return row[k] === v;
      }));
    return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
  },
};

const ticketObject = {
  name: AUDITED_OBJECT,
  label: 'Ticket',
  fields: { title: { name: 'title', label: 'Title', type: 'text' as const } },
};

function rows(result: unknown): Record<string, unknown>[] {
  const list = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  expect(Array.isArray(list)).toBe(true);
  return list as Record<string, unknown>[];
}

describe('[ADR-0165 D5] an AI service account\'s background run names the agent and the run on its audit row', () => {
  let kernel: ObjectKernel;
  let sql: (statement: string, bindings?: unknown[]) => Promise<unknown>;
  let runCtx: Record<string, unknown>;
  let keyCtx: Record<string, unknown>;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    const engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    sql = (statement, bindings) =>
      (driver as unknown as { execute(s: string, b: unknown[]): Promise<unknown> }).execute(statement, bindings ?? []);
    engine.registry.registerObject(ticketObject as any, HARNESS_PACKAGE);
    engine.registry.registerObject(SysAuditLog as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    installAuditWriters(engine, HARNESS_PACKAGE);

    runCtx = (await resolveAgentAccountRunContext(identityStore, { accountId: ACCOUNT, agentId: AGENT, runId: RUN })) as unknown as Record<string, unknown>;
    // CONTROL — the account's key admission: the account as its own subject, no performer.
    keyCtx = assembleExecutionContext({
      authz: {
        userId: ACCOUNT, tenantId: ORG, principalKind: 'agent', credential: 'api_key',
        positions: [], permissions: [], directPermissions: [], systemPermissions: [],
        org_user_ids: [ACCOUNT], accessible_org_ids: [ORG],
      },
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    }) as unknown as Record<string, unknown>;

    await engine.insert(AUDITED_OBJECT, { id: RUN_RECORD, title: 'Summarised by the run' }, { context: runCtx as any });
    await engine.insert(AUDITED_OBJECT, { id: KEY_RECORD, title: 'Written with a key' }, { context: keyCtx as any });
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  async function ledgerRow(recordId: string): Promise<Record<string, unknown>> {
    const list = rows(await sql(
      `SELECT * FROM "${LEDGER}" WHERE object_name = ? AND action = ? AND record_id = ?`,
      [AUDITED_OBJECT, 'create', recordId],
    ));
    expect(list).toHaveLength(1);
    return list[0]!;
  }

  it('the envelope is the account\'s, as an agent principal, with the agent and the run as its performer', () => {
    expect(runCtx).toMatchObject({ userId: ACCOUNT, principalKind: 'agent', performedBy: { agentId: AGENT, runId: RUN } });
    expect(runCtx.onBehalfOf).toBeUndefined();
  });

  it('the row: user_id the account; performed_by the agent, on_behalf_of the account, agent_run_id the run', async () => {
    const row = await ledgerRow(RUN_RECORD);
    expect(row.user_id).toBe(ACCOUNT);
    // ADR-0118 D1/D5: `actor` stays the subject, never the agent.
    expect(row.actor).toBe(ACCOUNT);
    expect(JSON.parse(String(row.metadata))).toEqual({
      performed_by: AGENT,
      on_behalf_of: ACCOUNT,
      agent_run_id: RUN,
    });
  });

  it('CONTROL — the same account writing with a key records itself as user_id, and nothing else', async () => {
    expect(keyCtx).toMatchObject({ userId: ACCOUNT, principalKind: 'agent' });
    expect('performedBy' in keyCtx).toBe(false);
    const row = await ledgerRow(KEY_RECORD);
    expect(row.user_id).toBe(ACCOUNT);
    expect(row.metadata ?? null).toBeNull();
  });
});
