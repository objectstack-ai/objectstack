// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rule: a directory read that failed is not an answer, at the two doors that
 * ask the directory before they write.
 *
 *  - The escalation sweep: a request whose `escalateTo` could not be looked up
 *    is left whole for the next sweep, whatever the action. The `escalate` row
 *    is written once per request, so a sweep that could not read the target
 *    does not spend it.
 *  - A decision that carries a picked value: when the read behind the value
 *    fails, the decision is refused, asks to try again, and records nothing.
 *
 * An object this stack does not have is no failed read. Nobody holds a position
 * there, and a picked user, team or department stands as given, since there is
 * no directory to judge it by.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { ApprovalsTranslations } from './translations/index.js';
import { approvalMessages as messages } from './translations/messages.js';

const HOUR = 3600_000;
const ORG = 'org_a';
const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = { userId: 'u1', tenantId: ORG, positions: [], permissions: [] } as any;
const APPROVER = { userId: 'u9', tenantId: ORG, positions: [], permissions: [] } as any;

const objectDef = (name: string, fields: string[], booleans: string[] = []) => ({
  name, label: name,
  fields: Object.fromEntries([
    ['id', { name: 'id', label: 'id', type: 'text', primaryKey: true }],
    ...fields.map((f) => [f, { name: f, label: f, type: 'text' }]),
    ...booleans.map((f) => [f, { name: f, label: f, type: 'boolean' }]),
  ]),
});

/** The directory: each object the two doors read, and the rows it holds. */
const DIRECTORY: Record<string, { def: any; rows: Array<Record<string, unknown>> }> = {
  sys_user: {
    def: objectDef('sys_user', ['name', 'email', 'organization_id']),
    rows: ['u1', 'u2', 'u5', 'u6', 'u9', 'boss'].map((id) => ({ id, name: id })),
  },
  sys_member: {
    def: objectDef('sys_member', ['user_id', 'role', 'organization_id']),
    rows: ['u1', 'u2', 'u5', 'u6', 'u9', 'boss'].map((user_id) => ({ id: `m_${user_id}`, user_id, role: 'member' })),
  },
  sys_user_position: {
    def: objectDef('sys_user_position', ['user_id', 'position', 'business_unit_id', 'valid_from', 'valid_until', 'organization_id']),
    rows: ['u5', 'u6'].map((user_id) => ({ id: `up_${user_id}`, user_id, position: 'approvals_supervisor' })),
  },
  sys_team: { def: objectDef('sys_team', ['name', 'organization_id']), rows: [{ id: 'tm1', name: 'Reviewers' }] },
  sys_business_unit: {
    def: objectDef('sys_business_unit', ['name', 'kind', 'parent_business_unit_id', 'organization_id'], ['active']),
    rows: [{ id: 'd1', name: 'Finance', kind: 'department', active: true }],
  },
};

let engine: ObjectQL;
/** What a read of an object throws instead of answering, by object. */
let failing: Map<string, (where: any) => Error | undefined>;
let service: ApprovalService;
let logger: { info: any; warn: any; error: any; debug: any };
let emitted: any[];
let now: number;

const down = () => new Error('connection reset by peer');

async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  await new ApprovalsServicePlugin().init({
    logger: quiet,
    getService(name: string) {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
  } as any);
  return manifest.objects;
}

/** The real service on the real engine over SQLite. `without` names a directory object this stack does not have. */
async function boot(without?: string): Promise<void> {
  await engine?.destroy();
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  const directory = Object.entries(DIRECTORY).filter(([name]) => name !== without);
  for (const def of [...directory.map(([, { def }]) => def), ...(await packageObjects())]) {
    engine.registry.registerObject(def, 'approvals-test', 'approvals-test');
  }
  await engine.syncSchemas();
  for (const [name, { rows }] of directory) {
    for (const row of rows) await engine.insert(name, { organization_id: ORG, ...row }, { context: SYSTEM } as any);
  }

  failing = new Map();
  const answer = engine.find.bind(engine);
  vi.spyOn(engine, 'find').mockImplementation((async (object: string, options: any) => {
    const failure = failing.get(object)?.(options?.where);
    if (failure) throw failure;
    return answer(object, options);
  }) as any);

  now = Date.parse('2026-10-30T00:00:00Z');
  emitted = [];
  logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const i18n = createMemoryI18n();
  for (const [locale, pack] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, pack as any);
  service = new ApprovalService({
    engine: engine as any, logger, clock: { now: () => new Date((now += 1000)) }, i18nServiceSource: () => i18n,
  });
  service.attachMessaging({ async emit(input: any) { emitted.push(input); } } as any);
}

beforeEach(() => boot());
afterEach(async () => { await engine?.destroy(); });

/** Open a request on `u9`'s slate, and forget the notices of its opening. */
async function open(config: Record<string, unknown>, recordId = 'opp1'): Promise<string> {
  const request: any = await service.openNodeRequest({
    object: 'opportunity', recordId, runId: `run_${recordId}`, nodeId: 'approve_step', flowName: 'deal_approval',
    config: { approvers: [{ type: 'user', value: 'u9' }], behavior: 'first_response', lockRecord: true, ...config } as any,
    record: { id: recordId }, organizationId: ORG,
  } as any, SUBMITTER);
  emitted.splice(0);
  return request.id;
}

const stored = async (id: string): Promise<any> =>
  (await engine.find('sys_approval_request', { where: { id }, context: SYSTEM }))[0];
const actionsOf = (id: string): Promise<any[]> =>
  engine.find('sys_approval_action', { where: { request_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYSTEM });
const timeline = async (id: string) => (await actionsOf(id)).map((r) => r.action);
const escalateRow = async (id: string) => (await actionsOf(id)).find((r) => r.action === 'escalate');

describe('the escalation sweep leaves a request it could not look the target up for', () => {
  const escalation = (action: string, escalateTo = 'approvals_supervisor') =>
    ({ escalation: { enabled: true, timeoutHours: 1, action, escalateTo, notifySubmitter: true } });

  /** A sweep that must leave `id` exactly as it is. */
  async function sweepLeaves(id: string) {
    const before = await stored(id);
    expect(await service.runEscalations()).toMatchObject({ escalated: 0 });
    expect(await stored(id)).toEqual(before);
    expect(await timeline(id)).toEqual(['submit']);
    expect(emitted).toEqual([]);
  }

  it.each([
    ['the assignments of the position', 'sys_user_position'],
    ['the memberships that carry its name', 'sys_member'],
    ['the companies of the organization', 'sys_business_unit'],
  ])('reassign: %s could not be read, and the next sweep hands the request to the holders', async (_what, object) => {
    const id = await open(escalation('reassign'));
    now += 2 * HOUR;
    failing.set(object, down);
    await sweepLeaves(id);
    expect(logger.warn).toHaveBeenCalledWith('[approvals] escalation failed for request', {
      request: id, error: expect.stringContaining('connection reset by peer'),
    });

    failing.clear();
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(await stored(id)).toMatchObject({ status: 'pending', pending_approvers: 'u5,u6' });
    expect((await escalateRow(id))!.comment).toBe('reassign → approvals_supervisor');
    expect(emitted.map((e) => [e.topic, e.audience])).toEqual([
      ['approval.escalated', ['u5', 'u6']], ['approval.sla_breached', ['u1']],
    ]);
    expect(await service.runEscalations()).toMatchObject({ escalated: 0 });
  });

  it('notify: nobody is told until the holders can be, and the position is never told as a person', async () => {
    const id = await open(escalation('notify'));
    now += 2 * HOUR;
    failing.set('sys_user_position', down);
    await sweepLeaves(id);

    failing.clear();
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(emitted.map((e) => e.audience)).toEqual([['u9', 'u5', 'u6'], ['u1']]);
  });

  it.each([['auto_approve', 'approved'], ['auto_reject', 'rejected']])('%s: decided by the next sweep', async (action, status) => {
    const id = await open(escalation(action));
    now += 2 * HOUR;
    failing.set('sys_user_position', down);
    await sweepLeaves(id);

    failing.clear();
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect((await stored(id)).status).toBe(status);
  });

  it('the other overdue requests of the same sweep are still handled', async () => {
    const unread = await open(escalation('reassign'), 'opp1');
    const read = await open(escalation('reassign', 'boss'), 'opp2');
    now += 2 * HOUR;
    failing.set('sys_user_position', (where) => (where?.position === 'approvals_supervisor' ? down() : undefined));
    expect(await service.runEscalations()).toMatchObject({ scanned: 2, escalated: 1 });
    expect((await stored(unread)).pending_approvers).toBe('u9');
    expect(await escalateRow(unread)).toBeUndefined();
    expect((await stored(read)).pending_approvers).toBe('boss');
    expect(await escalateRow(read)).toBeDefined();
  });

  it('control: a stack without the object has no holders, so the slate is kept, told, and the row says why', async () => {
    await boot('sys_user_position');
    const id = await open(escalation('reassign'));
    now += 2 * HOUR;
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(await stored(id)).toMatchObject({ status: 'pending', pending_approvers: 'u9' });
    expect((await escalateRow(id))!.comment).toBe(
      "reassign → approvals_supervisor — not applied: it names no user in this request's organization. "
      + 'The pending approvers were kept and notified.',
    );
    expect(emitted.map((e) => [e.topic, e.audience])).toEqual([
      ['approval.sla_breached', ['u9']], ['approval.sla_breached', ['u1']],
    ]);
    expect(await service.runEscalations()).toMatchObject({ escalated: 0 });
  });
});

/**
 * The code and status a refusal answers with. This service carries both in the
 * code its message opens with, which the approvals door reads
 * (`packages/rest/src/approvals-routes.ts`, pinned in
 * `rest-approvals-wire-codes.test.ts`).
 */
function wireOf(refused: Error): { code: string; status: number | undefined } {
  const code = /^([A-Z_]+): /.exec(refused.message)?.[1] ?? '';
  return { code, status: { VALIDATION_FAILED: 400, INVALID_STATE: 409 }[code] };
}

describe('a decision whose picked value could not be checked', () => {
  /** Each kind of picker, a value of it that resolves, and the object the check reads. */
  const KINDS = [
    ['user', 'u2', 'sys_user'],
    ['team', 'tm1', 'sys_team'],
    ['department', 'd1', 'sys_business_unit'],
    ['position', 'approvals_supervisor', 'sys_user_position'],
  ] as const;

  const picker = (type: string) => ({ decisionOutputs: [{ key: 'next', type }] });
  const decide = (id: string, value: string, decision: 'approve' | 'reject' = 'approve', context: any = APPROVER) =>
    service.decideNode(id, { decision, actorId: 'u9', outputs: { next: value } }, context);
  const refusalOf = (deciding: Promise<unknown>): Promise<any> =>
    deciding.then(() => { throw new Error('expected a refusal'); }, (err) => err);

  it.each(KINDS)('%s: refused as a conflict that asks to try again, nothing recorded, and taken once the read answers', async (type, value, object) => {
    const id = await open(picker(type));
    const before = await stored(id);
    failing.set(object, down);
    for (const decision of ['approve', 'reject'] as const) {
      const refused = await refusalOf(decide(id, value, decision));
      expect(wireOf(refused)).toEqual({ code: 'INVALID_STATE', status: 409 });
      expect(refused.userMessage).toBe(messages.en.approvalDecisionValueUnchecked);
      expect(refused.message).toContain('`outputs.next`');
      // The store's own words go to the log, never to the approver.
      expect(refused.message).not.toContain('connection reset');
    }
    expect(await stored(id)).toEqual(before);
    expect(await timeline(id)).toEqual(['submit']);
    expect(emitted).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), {
      request: id, output: 'next', type, error: expect.stringContaining('connection reset by peer'),
    });

    failing.clear();
    const taken = await decide(id, value);
    expect(taken).toMatchObject({ finalized: true, outputs: { next: value } });
    expect((await stored(id)).status).toBe('approved');
  });

  it.each(KINDS.slice(0, 3))('control: %s on a stack without the object: the value stands', async (type, value, object) => {
    await boot(object);
    const id = await open(picker(type));
    expect(await decide(id, value)).toMatchObject({ finalized: true, outputs: { next: value } });
    expect((await stored(id)).status).toBe('approved');
  });

  it('control: position on a stack without the object: nobody holds it, so the value is refused as before', async () => {
    await boot('sys_user_position');
    const id = await open(picker('position'));
    const refused = await refusalOf(decide(id, 'approvals_supervisor'));
    expect(wireOf(refused)).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
    expect(refused.message).toContain("`outputs.next`: 'approvals_supervisor' is not a position anyone holds");
    expect(await timeline(id)).toEqual(['submit']);
    expect((await stored(id)).status).toBe('pending');
  });

  it('the approver is told in their own language', async () => {
    const id = await open(picker('position'));
    failing.set('sys_user_position', down);
    const refused = await refusalOf(decide(id, 'approvals_supervisor', 'approve', { ...APPROVER, locale: 'zh-CN' }));
    expect(refused.userMessage).toBe(messages['zh-CN'].approvalDecisionValueUnchecked);
    expect(refused.userMessage).not.toBe(messages.en.approvalDecisionValueUnchecked);
  });

  it('a decision that carries no value asks the directory nothing, as an SLA decision and an approval link do', async () => {
    const id = await open(picker('position'));
    failing.set('sys_user_position', down);
    const taken = await service.decideNode(id, { decision: 'approve', actorId: 'u9' }, APPROVER);
    expect(taken.finalized).toBe(true);
  });
});
