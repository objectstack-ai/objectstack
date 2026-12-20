// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 D6, ADR-0165 D5] An agent run's write-back is credited to the
 * agent and the run on the record's TIMELINE row, not only on the ledger row.
 *
 * The ledger row (`sys_audit_log.metadata`) has carried `performed_by`,
 * `on_behalf_of` and `agent_run_id` for both kinds of agent run; the
 * `sys_activity` mirror of the same write carried only `actor_id`, so a record's
 * activity feed read "Dev Admin updated AI summary" (a test-panel run) or
 * "<service account> updated" (a background run) with no agent and no run.
 * The mirror now copies the performer keys the ledger row records, by the same
 * rule (`auditPerformerMetadata`), so the two rows can never disagree.
 *
 * Both run kinds write back as an UPDATE of a record someone else created,
 * the way an agent's `writeBack` field is filled:
 *  - the test-panel run executes AS the signed-in person (a human principal,
 *    `performedBy: { agentId, runId }`);
 *  - the background run executes as the agent's AI service account, the
 *    envelope `resolveAgentAccountRunContext` answers.
 *
 * CONTROL: the person's own update carries none of the keys.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, assembleExecutionContext, resolveAgentAccountRunContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { installAuditWriters } from './audit-writers.js';
import { SysActivity, SysAuditLog } from './objects/index.js';

const LEDGER = 'sys_audit_log';
const ACTIVITY = 'sys_activity';
const AUDITED_OBJECT = 'ticket';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.agent-run-activity';
const ORG = 'org_1';
const PERSON = 'u_dev_admin';
const ACCOUNT = 'u_summary_bot';
const AGENT = 'ticket_summarizer';
const AGENT_LABEL = '工单摘要员';
const TRY_RUN = 'agent_run_try_7';
const BACKGROUND_RUN = 'agent_run_bg_8';
const TRY_RUN_RECORD = 't_try_run';
const BACKGROUND_RUN_RECORD = 't_background_run';
const PERSON_RECORD = 't_person_control';

/** The identity rows the background-run entrance reads (ADR-0151's account shape). */
const IDENTITY: Record<string, Array<Record<string, unknown>>> = {
  sys_user: [{ id: ACCOUNT, email: 'summary@agents.invalid', principal_kind: 'agent', accountable_user_id: PERSON }],
  sys_member: [{ user_id: ACCOUNT, organization_id: ORG, role: 'member' }],
};

const identityStore = {
  async find(object: string, opts: { where?: Record<string, unknown>; limit?: number }) {
    const found = (IDENTITY[object] ?? []).filter((row) =>
      Object.entries(opts?.where ?? {}).every(([k, v]) => {
        if (k.startsWith('$') || (v !== null && typeof v === 'object')) {
          throw new Error(`identity double: unsupported where shape at '${k}'`);
        }
        return row[k] === v;
      }));
    return typeof opts?.limit === 'number' ? found.slice(0, opts.limit) : found;
  },
};

const ticketObject = {
  name: AUDITED_OBJECT,
  label: 'Ticket',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' as const },
    ai_summary: { name: 'ai_summary', label: 'AI summary', type: 'textarea' as const },
  },
};

/** knex wraps some results as `[rows]`; normalize both shapes. */
function rows(result: unknown): Record<string, unknown>[] {
  const list = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  expect(Array.isArray(list)).toBe(true);
  return list as Record<string, unknown>[];
}

describe('[ADR-0164 D6, ADR-0165 D5] an agent run\'s write-back names the agent and the run on its sys_activity row', () => {
  let kernel: ObjectKernel;
  let sql: (statement: string, bindings?: unknown[]) => Promise<unknown>;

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
    engine.registry.registerObject(SysActivity as any, HARNESS_PACKAGE);
    // The agent's declaration, so the writer can snapshot its label (#41776, Q1 A).
    engine.registry.registerItem('agent', { name: AGENT, label: AGENT_LABEL, role: 'r', instructions: 'i' } as any,
      'name' as never, HARNESS_PACKAGE);
    await engine.syncSchemas();
    installAuditWriters(engine, HARNESS_PACKAGE);

    const personCtx = assembleExecutionContext({
      authz: {
        userId: PERSON, tenantId: ORG, positions: [], permissions: [], directPermissions: [], systemPermissions: [],
        org_user_ids: [PERSON], accessible_org_ids: [ORG],
      } as any,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    }) as unknown as Record<string, unknown>;
    // The test-panel run: the in-product path as the signed-in person.
    const tryRunCtx = { ...personCtx, performedBy: { agentId: AGENT, runId: TRY_RUN } };
    // The background run: the agent's AI service account.
    const backgroundCtx = (await resolveAgentAccountRunContext(identityStore, {
      accountId: ACCOUNT, agentId: AGENT, runId: BACKGROUND_RUN,
    })) as unknown as Record<string, unknown>;
    expect(backgroundCtx).toMatchObject({ userId: ACCOUNT, performedBy: { agentId: AGENT, runId: BACKGROUND_RUN } });

    for (const id of [TRY_RUN_RECORD, BACKGROUND_RUN_RECORD, PERSON_RECORD]) {
      // Created by the person, so each write-back below is an update of their record.
      await engine.insert(AUDITED_OBJECT, { id, title: `Ticket ${id}` }, { context: personCtx as any });
    }
    await engine.update(AUDITED_OBJECT, { ai_summary: 'Summary from the try-run' },
      { where: { id: TRY_RUN_RECORD }, context: tryRunCtx as any });
    await engine.update(AUDITED_OBJECT, { ai_summary: 'Summary from the background run' },
      { where: { id: BACKGROUND_RUN_RECORD }, context: backgroundCtx as any });
    await engine.update(AUDITED_OBJECT, { ai_summary: 'Typed by the person' },
      { where: { id: PERSON_RECORD }, context: personCtx as any });
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  async function updateRow(table: string, recordId: string): Promise<Record<string, unknown>> {
    const filter = table === LEDGER ? 'action = ?' : 'type = ?';
    const list = rows(await sql(
      `SELECT * FROM "${table}" WHERE object_name = ? AND record_id = ? AND ${filter}`,
      [AUDITED_OBJECT, recordId, table === LEDGER ? 'update' : 'updated'],
    ));
    expect(list).toHaveLength(1);
    return list[0]!;
  }
  const metadataOf = (row: Record<string, unknown>): Record<string, unknown> =>
    (row.metadata == null ? {} : JSON.parse(String(row.metadata))) as Record<string, unknown>;

  it('the try-run\'s timeline row: actor the person; performed_by the agent, agent_run_id the run', async () => {
    const row = await updateRow(ACTIVITY, TRY_RUN_RECORD);
    expect(row.actor_id).toBe(PERSON);
    expect(metadataOf(row)).toMatchObject({ performed_by: AGENT, on_behalf_of: PERSON, agent_run_id: TRY_RUN });
    expect(metadataOf(row)).not.toHaveProperty('conversation_id');
  });

  it('the background run\'s timeline row: actor the service account; performed_by the agent, agent_run_id the run', async () => {
    const row = await updateRow(ACTIVITY, BACKGROUND_RUN_RECORD);
    expect(row.actor_id).toBe(ACCOUNT);
    expect(metadataOf(row)).toMatchObject({ performed_by: AGENT, on_behalf_of: ACCOUNT, agent_run_id: BACKGROUND_RUN });
  });

  it('the timeline row carries exactly the performer keys its ledger row records, for both run kinds', async () => {
    const PERFORMER_KEYS = ['performed_by', 'on_behalf_of', 'conversation_id', 'confirmation_id', 'agent_run_id'];
    const pick = (meta: Record<string, unknown>) =>
      Object.fromEntries(PERFORMER_KEYS.filter((k) => k in meta).map((k) => [k, meta[k]]));
    for (const recordId of [TRY_RUN_RECORD, BACKGROUND_RUN_RECORD]) {
      const ledger = pick(metadataOf(await updateRow(LEDGER, recordId)));
      expect(ledger.performed_by).toBe(AGENT);
      expect(pick(metadataOf(await updateRow(ACTIVITY, recordId)))).toEqual(ledger);
    }
  });

  it('[#41776, Q1 A] both run kinds snapshot the agent\'s label on the timeline row, never on the ledger row', async () => {
    for (const recordId of [TRY_RUN_RECORD, BACKGROUND_RUN_RECORD]) {
      expect(metadataOf(await updateRow(ACTIVITY, recordId))).toMatchObject({ performed_by: AGENT, performed_by_name: AGENT_LABEL });
      expect(metadataOf(await updateRow(LEDGER, recordId))).not.toHaveProperty('performed_by_name');
    }
  });

  it('[#41776] the timeline row carries no origin: the feed credits an AI employee only on a row the platform wrote', async () => {
    // `ctx.activity.append` stamps `origin` with the app body that wrote the
    // entry; the record-write mirror never does, and the feed reads a
    // non-empty `origin` as an app's entry (`activityAgentPerformer`).
    for (const recordId of [TRY_RUN_RECORD, BACKGROUND_RUN_RECORD]) {
      expect((await updateRow(ACTIVITY, recordId)).origin ?? '').toBe('');
    }
  });

  it('CONTROL — the person\'s own update names no performer on its timeline row', async () => {
    const row = await updateRow(ACTIVITY, PERSON_RECORD);
    expect(row.actor_id).toBe(PERSON);
    const meta = metadataOf(row);
    for (const key of ['performed_by', 'performed_by_name', 'on_behalf_of', 'agent_run_id']) expect(meta).not.toHaveProperty(key);
    // The row is the change mirror all the same.
    expect(meta).toHaveProperty('new');
  });
});
