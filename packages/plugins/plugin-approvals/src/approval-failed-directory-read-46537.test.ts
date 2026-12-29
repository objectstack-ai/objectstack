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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { ApprovalService } from './approval-service.js';
import { ApprovalsTranslations } from './translations/index.js';
import { approvalMessages as messages } from './translations/messages.js';

const HOUR = 3600_000;
const START = Date.parse('2026-10-30T00:00:00Z');
const SUBMITTER = { userId: 'u1', tenantId: 't1', positions: [], permissions: [] } as any;
const APPROVER = { userId: 'u9', tenantId: 't1', positions: [], permissions: [] } as any;

const down = () => new Error('connection reset by peer');
const absent = (object: string) => Object.assign(new Error(`object '${object}' is not registered`), { code: 'OBJECT_NOT_FOUND', object });

/** In-memory ObjectQL stand-in: equality/$in/$ne where, orderBy, limit; update/delete dispatch as the engine does. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>();
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in v) return v.$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in v) return row[k] !== v.$ne;
    return (row[k] ?? null) === v;
  });
  /** What a read of an object throws instead of answering. */
  const failing = new Map<string, (where: any) => Error | undefined>();
  return {
    rows,
    failing,
    async find(object: string, opts: any = {}) {
      const failure = failing.get(object)?.(opts.where);
      if (failure) throw failure;
      let out = rows(object).filter((r) => matches(r, opts.where));
      for (const ord of [...(opts.orderBy ?? [])].reverse()) {
        const dir = ord.order === 'desc' ? -1 : 1;
        out = [...out].sort((a, b) => (a[ord.field] < b[ord.field] ? -dir : a[ord.field] > b[ord.field] ? dir : 0));
      }
      const start = opts.offset ?? 0;
      return out.slice(start, typeof opts.limit === 'number' ? start + opts.limit : undefined).map((r) => ({ ...r }));
    },
    async insert(object: string, data: any) { rows(object).push({ ...data }); return { ...data }; },
    async update(object: string, data: any, options?: any) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      const hit = rows(object).filter((r) => (dispatch.kind === 'multi' ? matches(r, options?.where) : r.id === dispatch.id));
      for (const row of hit) Object.assign(row, data);
      return dispatch.kind === 'multi' ? { updated: hit.length } : hit[0] ? { ...hit[0] } : null;
    },
    async delete(object: string, options?: any) {
      const dispatch = assertEngineDeleteDispatch(options);
      const table = rows(object);
      const keep = table.filter((r) => !(dispatch.kind === 'multi' ? matches(r, options?.where) : r.id === dispatch.id));
      const deleted = table.length - keep.length;
      table.splice(0, table.length, ...keep);
      return dispatch.kind === 'multi' ? { deleted } : { id: dispatch.id };
    },
  };
}

let engine: ReturnType<typeof makeFakeEngine>;
let service: ApprovalService;
let logger: { info: any; warn: any; error: any; debug: any };
let emitted: any[];
let now: number;

beforeEach(() => {
  engine = makeFakeEngine();
  now = START;
  emitted = [];
  logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const i18n = createMemoryI18n();
  for (const [locale, pack] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, pack as any);
  service = new ApprovalService({
    engine: engine as any, logger, clock: { now: () => new Date((now += 1000)) }, i18nServiceSource: () => i18n,
  });
  service.attachMessaging({ async emit(input: any) { emitted.push(input); } } as any);
  engine.rows('sys_user').push(...['u1', 'u2', 'u5', 'u6', 'u9', 'boss'].map((id) => ({ id })));
  engine.rows('sys_user_position').push(
    { id: 'up1', user_id: 'u5', position: 'approvals_supervisor', organization_id: 't1' },
    { id: 'up2', user_id: 'u6', position: 'approvals_supervisor', organization_id: 't1' },
  );
  engine.rows('sys_team').push({ id: 'tm1', organization_id: 't1' });
  engine.rows('sys_business_unit').push({ id: 'd1', active: true, organization_id: 't1' });
});

/** Open a request on `u9`'s slate, and forget the notices of its opening. */
async function open(config: Record<string, unknown>, recordId = 'opp1'): Promise<string> {
  const request: any = await service.openNodeRequest({
    object: 'opportunity', recordId, runId: `run_${recordId}`, nodeId: 'approve_step', flowName: 'deal_approval',
    config: { approvers: [{ type: 'user', value: 'u9' }], behavior: 'first_response', lockRecord: true, ...config } as any,
    record: { id: recordId },
  }, SUBMITTER);
  emitted.splice(0);
  return request.id;
}

const stored = (id: string) => ({ ...engine.rows('sys_approval_request').find((r) => r.id === id) });
const timeline = (id: string) => engine.rows('sys_approval_action').filter((r) => r.request_id === id).map((r) => r.action);
const escalateRow = (id: string) => engine.rows('sys_approval_action').find((r) => r.request_id === id && r.action === 'escalate');

describe('the escalation sweep leaves a request it could not look the target up for', () => {
  const escalation = (action: string, escalateTo = 'approvals_supervisor') =>
    ({ escalation: { enabled: true, timeoutHours: 1, action, escalateTo, notifySubmitter: true } });

  /** A sweep that must leave `id` exactly as it is. */
  async function sweepLeaves(id: string) {
    const before = stored(id);
    expect(await service.runEscalations()).toMatchObject({ escalated: 0 });
    expect(stored(id)).toEqual(before);
    expect(timeline(id)).toEqual(['submit']);
    expect(emitted).toEqual([]);
  }

  it.each([
    ['the assignments of the position', 'sys_user_position'],
    ['the memberships that carry its name', 'sys_member'],
    ['the companies of the organization', 'sys_business_unit'],
  ])('reassign: %s could not be read, and the next sweep hands the request to the holders', async (_what, object) => {
    const id = await open(escalation('reassign'));
    now += 2 * HOUR;
    engine.failing.set(object, down);
    await sweepLeaves(id);
    expect(logger.warn).toHaveBeenCalledWith('[approvals] escalation failed for request', {
      request: id, error: expect.stringContaining('connection reset by peer'),
    });

    engine.failing.clear();
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(stored(id)).toMatchObject({ status: 'pending', pending_approvers: 'u5,u6' });
    expect(escalateRow(id)!.comment).toBe('reassign → approvals_supervisor');
    expect(emitted.map((e) => [e.topic, e.audience])).toEqual([
      ['approval.escalated', ['u5', 'u6']], ['approval.sla_breached', ['u1']],
    ]);
    expect(await service.runEscalations()).toMatchObject({ escalated: 0 });
  });

  it('notify: nobody is told until the holders can be, and the position is never told as a person', async () => {
    const id = await open(escalation('notify'));
    now += 2 * HOUR;
    engine.failing.set('sys_user_position', down);
    await sweepLeaves(id);

    engine.failing.clear();
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(emitted.map((e) => e.audience)).toEqual([['u9', 'u5', 'u6'], ['u1']]);
  });

  it.each([['auto_approve', 'approved'], ['auto_reject', 'rejected']])('%s: decided by the next sweep', async (action, status) => {
    const id = await open(escalation(action));
    now += 2 * HOUR;
    engine.failing.set('sys_user_position', down);
    await sweepLeaves(id);

    engine.failing.clear();
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(stored(id).status).toBe(status);
  });

  it('the other overdue requests of the same sweep are still handled', async () => {
    const unread = await open(escalation('reassign'), 'opp1');
    const read = await open(escalation('reassign', 'boss'), 'opp2');
    now += 2 * HOUR;
    engine.failing.set('sys_user_position', (where) => (where?.position === 'approvals_supervisor' ? down() : undefined));
    expect(await service.runEscalations()).toMatchObject({ scanned: 2, escalated: 1 });
    expect(stored(unread).pending_approvers).toBe('u9');
    expect(escalateRow(unread)).toBeUndefined();
    expect(stored(read).pending_approvers).toBe('boss');
    expect(escalateRow(read)).toBeDefined();
  });

  it('control: a stack without the object has no holders, so the slate is kept, told, and the row says why', async () => {
    const id = await open(escalation('reassign'));
    now += 2 * HOUR;
    engine.failing.set('sys_user_position', () => absent('sys_user_position'));
    expect(await service.runEscalations()).toMatchObject({ escalated: 1 });
    expect(stored(id)).toMatchObject({ status: 'pending', pending_approvers: 'u9' });
    expect(escalateRow(id)!.comment).toBe(
      "reassign → approvals_supervisor — not applied: it names no user in this request's organization. "
      + 'The pending approvers were kept and notified.',
    );
    expect(emitted.map((e) => [e.topic, e.audience])).toEqual([
      ['approval.sla_breached', ['u9']], ['approval.sla_breached', ['u1']],
    ]);
    expect(await service.runEscalations()).toMatchObject({ escalated: 0 });
  });
});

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
    const before = stored(id);
    engine.failing.set(object, down);
    for (const decision of ['approve', 'reject'] as const) {
      const refused = await refusalOf(decide(id, value, decision));
      expect(refused).toMatchObject({
        code: 'INVALID_STATE', status: 409, userMessage: messages.en.approvalDecisionValueUnchecked,
      });
      // The approvals door reads the code off the prefix.
      expect(refused.message).toMatch(/^INVALID_STATE: /);
      expect(refused.message).toContain('`outputs.next`');
      // The store's own words go to the log, never to the approver.
      expect(refused.message).not.toContain('connection reset');
    }
    expect(stored(id)).toEqual(before);
    expect(timeline(id)).toEqual(['submit']);
    expect(emitted).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), {
      request: id, output: 'next', type, error: expect.stringContaining('connection reset by peer'),
    });

    engine.failing.clear();
    const taken = await decide(id, value);
    expect(taken).toMatchObject({ finalized: true, outputs: { next: value } });
    expect(stored(id).status).toBe('approved');
  });

  it.each(KINDS.slice(0, 3))('control: %s on a stack without the object: the value stands', async (type, value, object) => {
    const id = await open(picker(type));
    engine.failing.set(object, () => absent(object));
    expect(await decide(id, value)).toMatchObject({ finalized: true, outputs: { next: value } });
    expect(stored(id).status).toBe('approved');
  });

  it('control: position on a stack without the object: nobody holds it, so the value is refused as before', async () => {
    const id = await open(picker('position'));
    engine.failing.set('sys_user_position', () => absent('sys_user_position'));
    const refused = await refusalOf(decide(id, 'approvals_supervisor'));
    expect(refused.message).toMatch(/^VALIDATION_FAILED: /);
    expect(refused.message).toContain("`outputs.next`: 'approvals_supervisor' is not a position anyone holds");
    expect(timeline(id)).toEqual(['submit']);
    expect(stored(id).status).toBe('pending');
  });

  it('the approver is told in their own language', async () => {
    const id = await open(picker('position'));
    engine.failing.set('sys_user_position', down);
    const refused = await refusalOf(decide(id, 'approvals_supervisor', 'approve', { ...APPROVER, locale: 'zh-CN' }));
    expect(refused.userMessage).toBe(messages['zh-CN'].approvalDecisionValueUnchecked);
    expect(refused.userMessage).not.toBe(messages.en.approvalDecisionValueUnchecked);
  });

  it('a decision that carries no value asks the directory nothing, as an SLA decision and an approval link do', async () => {
    const id = await open(picker('position'));
    engine.failing.set('sys_user_position', down);
    const taken = await service.decideNode(id, { decision: 'approve', actorId: 'u9' }, APPROVER);
    expect(taken.finalized).toBe(true);
  });
});
