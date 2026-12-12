// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27908 — maintainer ruling 6513869839 on #27681, parameter 3] The
 * `action_invocation` writer stores a REAL, READ-BACK ledger row that names the
 * door the action came through.
 *
 * Every assertion reads the row back through a real ObjectQL engine, for the
 * reason `auth-event-audit.test.ts` records: every `sys_audit_log` field is
 * `readonly` and `validateRecord` skips readonly fields, so "the call did not
 * throw" is equally true when the row landed right, landed wrong, or was never
 * attempted. The door side — that both action doors hand this writer one event
 * per invocation on every branch — is `runtime/src/action-invocation-audit.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { assembleExecutionContext } from '@objectstack/core';
import {
  ACTION_INVOCATION_AUDIT_ACTION,
  buildActionInvocationAuditRow,
  createActionInvocationAuditWriter,
  type ActionInvocationAuditEvent,
} from './action-invocation-audit.js';
import { SysAuditLog } from './objects/index.js';

const OWNER_PACKAGE = 'com.objectstack.test.action-invocation-audit';

/** The ledger as every stack registers it since ADR-0131 D7 (no organization column). */
const ledger = {
  name: 'sys_audit_log',
  label: 'Audit Log',
  systemFields: { tenant: false },
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    action: { name: 'action', label: 'Action', type: 'text' as const },
    user_id: { name: 'user_id', label: 'User', type: 'text' as const },
    actor: { name: 'actor', label: 'Actor', type: 'text' as const },
    object_name: { name: 'object_name', label: 'Object', type: 'text' as const },
    record_id: { name: 'record_id', label: 'Record', type: 'text' as const },
    old_value: { name: 'old_value', label: 'Old', type: 'textarea' as const },
    new_value: { name: 'new_value', label: 'New', type: 'textarea' as const },
    tenant_id: { name: 'tenant_id', label: 'Tenant', type: 'text' as const },
    metadata: { name: 'metadata', label: 'Metadata', type: 'textarea' as const },
  },
};

/** Minimal in-memory driver — the `auth-event-audit.test.ts` shape. */
function makeMemoryDriver(opts: { failCreate?: Error } = {}) {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (obj: string) => {
    let s = stores.get(obj);
    if (!s) {
      s = new Map();
      stores.set(obj, s);
    }
    return s;
  };
  let nextId = 0;
  const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k.startsWith('$')) continue;
      const expected = v && typeof v === 'object' && '$eq' in (v as any) ? (v as any).$eq : v;
      if ((row[k] ?? null) !== (expected ?? null)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'memory',
    version: '0.0.0',
    supports: {} as any,
    async connect() {},
    async disconnect() {},
    async checkHealth() {
      return true;
    },
    async execute() {
      return null;
    },
    async find(object: string, ast: any) {
      const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(object: string, ast: any) {
      for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      if (opts.failCreate) throw opts.failCreate;
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row: Record<string, unknown> = { ...data, id };
      storeFor(object).set(id, row);
      return row;
    },
    async update() {
      return null;
    },
    async upsert(object: string, data: Record<string, unknown>) {
      return this.create(object, data);
    },
    async delete() {
      return false;
    },
    async count(object: string, ast: any) {
      return (await this.find(object, ast)).length;
    },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() {
      return [];
    },
    async bulkDelete() {},
    async updateMany() {
      return 0;
    },
    async beginTransaction() {
      return { commit: async () => {}, rollback: async () => {} };
    },
    async commit() {},
    async rollback() {},
  };
  return { driver };
}

async function boot(opts: { failCreate?: Error } = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(makeMemoryDriver(opts).driver, true);
  await engine.init();
  engine.registry.registerObject(ledger as any, OWNER_PACKAGE);
  return engine;
}

async function ledgerRows(engine: any) {
  return (await engine.find('sys_audit_log', { where: { action: ACTION_INVOCATION_AUDIT_ACTION } }, {
    context: { isSystem: true },
  })) as any[];
}

const CLICK: ActionInvocationAuditEvent = {
  context: { userId: 'usr_1', tenantId: 'org_1', surface: 'rest' },
  actionName: 'close_case',
  objectName: 'crm_case',
  recordId: 'case_1',
  branch: 'update',
  outcome: 'succeeded',
};

const AGENT: ActionInvocationAuditEvent = {
  context: { userId: 'usr_1', tenantId: 'org_1', surface: 'mcp', performedBy: { clientId: 'cli_agent' } },
  actionName: 'close_case',
  objectName: 'crm_case',
  recordId: 'case_1',
  branch: 'update',
  outcome: 'succeeded',
};

describe('[#27908] the action_invocation row tells an agent\'s call from a click', () => {
  it('a click and an agent\'s call of the same action land as two rows that differ by surface and performer', async () => {
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation(CLICK);
    await writer.recordActionInvocation(AGENT);

    const rows = await ledgerRows(engine);
    expect(rows).toHaveLength(2);
    const [click, agent] = rows.map((r) => ({ ...r, meta: JSON.parse(r.metadata) }));
    for (const row of [click, agent]) {
      expect(row.action).toBe('action_invocation');
      expect(row.user_id).toBe('usr_1');
      expect(row.actor).toBe('usr_1');
      expect(row.object_name).toBe('crm_case');
      expect(row.record_id).toBe('case_1');
      expect(row.tenant_id).toBe('org_1');
      expect(row.old_value ?? null).toBeNull();
      expect(row.new_value ?? null).toBeNull();
    }
    expect(click.meta).toEqual({ surface: 'rest', action_name: 'close_case', branch: 'update', outcome: 'succeeded' });
    expect(agent.meta).toEqual({
      surface: 'mcp', action_name: 'close_case', branch: 'update', outcome: 'succeeded',
      performed_by: 'cli_agent', on_behalf_of: 'usr_1',
    });
  });

  it('a refused invocation records the status and machine code; a resume records the run', async () => {
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation({
      ...AGENT, branch: 'flow', outcome: 'failed', status: 400, errorCode: 'FLOW_FAILED', runId: 'run_7',
    });

    const [row] = await ledgerRows(engine);
    expect(JSON.parse(row.metadata)).toMatchObject({
      surface: 'mcp', branch: 'flow', outcome: 'failed', status: 400, error_code: 'FLOW_FAILED', run_id: 'run_7',
    });
  });

  it('[#28281] an api forward\'s two rows name each other: the outer row its target, the inner row the forward', async () => {
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation({
      context: { userId: 'usr_1', tenantId: 'org_1', surface: 'rest' },
      actionName: 'nudge_case', objectName: 'crm_case', recordId: 'case_1', branch: 'script', outcome: 'succeeded',
      forwardedFrom: 'crm_case/forward_case',
    });
    await writer.recordActionInvocation({
      ...AGENT, actionName: 'forward_case', branch: 'api', target: '/api/v1/actions/crm_case/nudge_case',
    });

    const [inner, outer] = (await ledgerRows(engine)).map((r) => JSON.parse(r.metadata));
    expect(inner).toEqual({
      surface: 'rest', action_name: 'nudge_case', branch: 'script', outcome: 'succeeded',
      forwarded_from: 'crm_case/forward_case',
    });
    expect(outer).toEqual({
      surface: 'mcp', action_name: 'forward_case', branch: 'api', outcome: 'succeeded',
      target: '/api/v1/actions/crm_case/nudge_case', performed_by: 'cli_agent', on_behalf_of: 'usr_1',
    });
  });

  it('[#28281] a target is recorded only on the api branch', () => {
    const row = buildActionInvocationAuditRow({ ...CLICK, branch: 'flow', target: 'escalate_flow' });
    expect('target' in JSON.parse(String(row.metadata))).toBe(false);
  });

  it('a click from an impersonation session names the administrator; the user stays the subject', () => {
    const row = buildActionInvocationAuditRow({
      ...CLICK,
      context: { ...CLICK.context, impersonatedBy: 'usr_admin' } as any,
    });
    expect(row.user_id).toBe('usr_1');
    expect(row.actor).toBe('usr_1');
    expect(JSON.parse(String(row.metadata))).toEqual({
      surface: 'rest', action_name: 'close_case', branch: 'update', outcome: 'succeeded',
      impersonated_by: 'usr_admin',
    });
    // Control: the user's own click claims no impersonation.
    expect(JSON.parse(String(buildActionInvocationAuditRow(CLICK).metadata))).not.toHaveProperty('impersonated_by');
  });

  it('[ADR-0151 D5] an AI service account\'s call is its own: `user_id` is the account, and the row names no performer and no delegator', async () => {
    // The envelope the door hands over, built by the REAL assembler from the
    // account's resolution (its row's kind on `authz.principalKind`).
    const account = assembleExecutionContext({
      authz: {
        userId: 'usr_invoice_bot', tenantId: 'org_1', principalKind: 'agent',
        positions: [], permissions: [], directPermissions: [], systemPermissions: [],
        org_user_ids: ['usr_invoice_bot'], accessible_org_ids: ['org_1'],
      } as any,
      oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined,
    });
    expect(account).toMatchObject({ userId: 'usr_invoice_bot', principalKind: 'agent' });
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation({ ...CLICK, context: { ...account, surface: 'mcp' } as any });

    const [row] = await ledgerRows(engine);
    expect(row.user_id).toBe('usr_invoice_bot');
    expect(row.actor).toBe('usr_invoice_bot');
    expect(JSON.parse(row.metadata)).toEqual({ surface: 'mcp', action_name: 'close_case', branch: 'update', outcome: 'succeeded' });
  });

  it('an object-less action names no object and no record', () => {
    const row = buildActionInvocationAuditRow({ ...CLICK, objectName: undefined, recordId: 'r1' });
    expect(row.object_name).toBeNull();
    expect(row.record_id).toBeNull();
  });

  it('an envelope that names no surface records none — the writer never guesses one', () => {
    const row = buildActionInvocationAuditRow({ ...CLICK, context: { userId: 'usr_1' } });
    expect(JSON.parse(String(row.metadata)).surface).toBeNull();
  });

  it('an older ledger with no `actor` column is written without one', () => {
    const row = buildActionInvocationAuditRow(CLICK, () => false);
    expect('actor' in row).toBe(false);
  });

  it('a lost row is reported once per cause at `error`, and the writer never throws', async () => {
    const engine = await boot({ failCreate: Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' }) });
    const logger = { error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any, logger });

    await expect(writer.recordActionInvocation(CLICK)).resolves.toBeUndefined();
    await expect(writer.recordActionInvocation(AGENT)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(String(logger.error.mock.calls[0][0])).toContain('Action-invocation audit write FAILED');
    expect(logger.debug).toHaveBeenCalledTimes(1);
  });

  it('the value it writes is declared by sys_audit_log.action', () => {
    const options = ((SysAuditLog as any).fields.action.options ?? []).map((o: any) => (typeof o === 'string' ? o : o.value));
    expect(options).toContain(ACTION_INVOCATION_AUDIT_ACTION);
  });
});

describe('[#33694] an in-product AI call is marked on the action_invocation row by the CRUD mirror\'s rule', () => {
  const AI_CALL: ActionInvocationAuditEvent = {
    ...CLICK,
    context: {
      userId: 'usr_1',
      tenantId: 'org_1',
      surface: 'rest',
      performedBy: { agentId: 'sales_assistant', conversationId: 'conv_1', confirmationId: 'pend_1' },
    },
  };
  const PERFORMER_KEYS = ['performed_by', 'on_behalf_of', 'conversation_id', 'confirmation_id', 'agent_run_id'];
  const metaOf = (row: Record<string, unknown>) => JSON.parse(String(row.metadata));

  it('an AI-performed call records the agent, the person, the conversation and the confirmation', async () => {
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation(AI_CALL);

    const [row] = await ledgerRows(engine);
    expect(row.user_id).toBe('usr_1');
    expect(row.actor).toBe('usr_1');
    expect(JSON.parse(row.metadata)).toMatchObject({
      performed_by: 'sales_assistant',
      on_behalf_of: 'usr_1',
      conversation_id: 'conv_1',
      confirmation_id: 'pend_1',
    });
  });

  it('CONTROL: an OAuth client — alone, or beside an agent — is the performer, with no conversation or confirmation', () => {
    for (const performedBy of [
      { clientId: 'cli_agent', conversationId: 'conv_1', confirmationId: 'pend_1' },
      { clientId: 'cli_agent', agentId: 'sales_assistant', conversationId: 'conv_1', confirmationId: 'pend_1' },
    ]) {
      const meta = metaOf(buildActionInvocationAuditRow({ ...AI_CALL, context: { ...AI_CALL.context, performedBy } }));
      expect(meta).toMatchObject({ performed_by: 'cli_agent', on_behalf_of: 'usr_1' });
      expect(meta).not.toHaveProperty('conversation_id');
      expect(meta).not.toHaveProperty('confirmation_id');
    }
  });

  it('[#40904] an agent run resuming a paused flow keeps the flow run in run_id and its own run in agent_run_id', () => {
    const meta = metaOf(buildActionInvocationAuditRow({
      ...AI_CALL,
      branch: 'flow',
      runId: 'flow_run_7',
      context: { ...AI_CALL.context, performedBy: { agentId: 'ticket_triage', runId: 'agent_run_1' } },
    }));
    expect(meta).toMatchObject({
      performed_by: 'ticket_triage',
      on_behalf_of: 'usr_1',
      run_id: 'flow_run_7',
      agent_run_id: 'agent_run_1',
    });
    expect(meta).not.toHaveProperty('conversation_id');
  });

  it('CONTROL: a person\'s own call carries no performer key at all', () => {
    const meta = metaOf(buildActionInvocationAuditRow(CLICK));
    for (const key of PERFORMER_KEYS) expect(meta).not.toHaveProperty(key);
  });
});

/**
 * [#34292 — seat ruling 7000299515, maintainer 「B 仍记成功,加行数」] An
 * answered aggregate bulk call keeps `outcome: 'succeeded'` and its row adds
 * the per-row counts the door read off the handler's resolve value; a value
 * that could not be read adds one mark and no succeeded count. Read back
 * through a real engine.
 */
describe('[#34292] an aggregate bulk call\'s row records its per-row counts', () => {
  const BULK: ActionInvocationAuditEvent = {
    context: { userId: 'usr_1', tenantId: 'org_1', surface: 'rest' },
    actionName: 'merge_leads', objectName: 'crm_lead', branch: 'script', outcome: 'succeeded',
  };

  it('a partial run stays succeeded and records selected / succeeded / failed / unconfirmed', async () => {
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation({ ...BULK, bulk: { selected: 3, succeeded: 1, failed: 1, unconfirmed: 1 } });

    const [row] = await ledgerRows(engine);
    expect(JSON.parse(row.metadata)).toEqual({
      surface: 'rest', action_name: 'merge_leads', branch: 'script', outcome: 'succeeded',
      bulk_selected: 3, bulk_succeeded: 1, bulk_failed: 1, bulk_unconfirmed: 1,
    });
  });

  it('an unreadable resolve value records one mark and no succeeded count', async () => {
    const engine = await boot();
    const writer = createActionInvocationAuditWriter({ getEngine: () => engine as any });

    await writer.recordActionInvocation({ ...BULK, bulk: { unreadable: true } });

    const [row] = await ledgerRows(engine);
    expect(JSON.parse(row.metadata)).toEqual({
      surface: 'rest', action_name: 'merge_leads', branch: 'script', outcome: 'succeeded', bulk_unreadable: true,
    });
  });

  it('control: a call with no reading records no bulk key; a failed row records none either', () => {
    const keys = (event: ActionInvocationAuditEvent) =>
      Object.keys(JSON.parse(String(buildActionInvocationAuditRow(event).metadata))).filter((k) => k.startsWith('bulk_'));
    expect(keys(BULK)).toEqual([]);
    expect(keys({
      ...BULK, outcome: 'failed', status: 409, bulk: { selected: 3, succeeded: 1, failed: 1, unconfirmed: 1 },
    })).toEqual([]);
  });
});
