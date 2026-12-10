// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 8] A write of the status mirror that a rule or a
 * hook of the app refuses, on a field the object closes on, is not swallowed.
 *
 * The mirror writes as the system, and every control of the object still meets
 * that write: a validation rule, an option's `visibleWhen` and a hook can each
 * refuse it, and no reading of a definition shows when. On every field the
 * mirror used to log such a refusal at `warn` and go on. On a field the object
 * closes on at `approved` or `rejected` (`closedStates`), ADR-0162 D5 states
 * what follows, by the write:
 *
 *  - the `pending` of an approval's FIRST request: the approval does not open.
 *    The request's row, written first, is voided as `cancelled`; no lock is
 *    taken; the run fails at that step with the refusal's own message; the
 *    record keeps the value it held, a closed one included;
 *  - every other write: the field keeps the value it held, and the refusal is
 *    reported — an `error` line, a line with no actor on the request's
 *    timeline carrying the refusal's message, and a notice to the
 *    organization's administrators.
 *
 * Each test records the value the field keeps. The last one is the control:
 * the same refusal on an object that declares no closed state is still the
 * `warn` it was, and its approval opens.
 *
 * Real kernel, real ObjectQL engine with its validator and hooks, real
 * automation engine, real approval node and record-lock hook, driver-sql on
 * better-sqlite3 `:memory:`. The organization's administrators are stubbed at
 * the one resolver the notice reads (`organizationAdministrators`): who holds
 * that rung is pinned elsewhere (`admin-rescue-named-slate.integration.test.ts`).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const SYS = { isSystem: true } as const;
const asPerson = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;

const text = (name: string) => ({ name, type: 'text' as const });
const PLATFORM_GLOBAL = { enabled: false };
const authzObjects = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;

/**
 * The status field, with the three controls of the app that can refuse the
 * mirror's write, each armed by the record's own `block` field:
 *  - a `script` validation rule refuses the status `block` names;
 *  - the `draft` option's `visibleWhen` hides it while `block` is `draft`;
 *  - a hook (bound in `beforeEach`) refuses a status in {@link hookRefuses}.
 * `recalled` is not declared, so an abandoned request puts the value at submit
 * back.
 */
const statusField = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: [
    { label: 'Draft', value: 'draft', visibleWhen: '!has(record.block) || record.block == null || record.block != "draft"' },
    ...['pending', 'approved', 'rejected', 'returned'].map((value) => ({ label: value, value })),
  ],
};
const blockRule = {
  type: 'script' as const, name: 'blocked_status', message: 'This status is blocked by a rule of the app.',
  condition: 'has(record.block) && record.block != null && record.approval_status == record.block',
};
const invoiceFields = { name: text('name'), note: text('note'), block: text('block'), approval_status: statusField };
/** Closes on its approval's outcome (ADR-0162 D1). */
const invoice = { name: 'crm_invoice', label: 'Invoice', fields: invoiceFields, validations: [blockRule], closedStates: { approval_status: ['approved'] } };
/** The same object, declaring no closed state: the control. */
const memo = { name: 'crm_memo', label: 'Memo', fields: invoiceFields, validations: [blockRule] };

const step = (id: string, approver: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], lockRecord: true, approvalStatusField: 'approval_status' },
});
/** One step, with a revise window so a send-back can be resubmitted (ADR-0044). */
const oneStep = {
  name: 'one_step', label: 'One step', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('review', 'approver'),
    { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting revision' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'end', label: 'approve' },
    { id: 'e3', source: 'review', target: 'end', label: 'reject' },
    { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
    { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
  ],
};
const twoStep = {
  name: 'two_step', label: 'Two steps', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('first', 'approver'),
    step('second', 'approver2'),
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'first' },
    { id: 'e2', source: 'first', target: 'second', label: 'approve' },
    { id: 'e3', source: 'first', target: 'end', label: 'reject' },
    { id: 'e4', source: 'second', target: 'end', label: 'approve' },
    { id: 'e5', source: 'second', target: 'end', label: 'reject' },
  ],
};

const HOOK_REFUSAL = 'The hook refuses this status.';

describe('[ADR-0162 item 8] a refused write of the status mirror on a field the object closes on', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let hookRefuses: Set<string>;
  let logs: Array<{ level: string; message: string; meta: any }>;
  let emits: Array<{ topic: string; audience: string[]; source?: { object: string; id: string }; payload?: any }>;

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    for (const def of [invoice, memo, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
      ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const o of authzObjects) ql.registry.registerObject(o.def as any, o.owner);
    ql.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } as any,
      '@objectstack/plugin-auth',
    );
    await ql.syncSchemas();
    await ql.insert('sys_organization', { id: ORG, name: 'Default Organization', slug: 'default' }, { context: SYS });
    for (const id of ['owner', 'approver', 'approver2']) {
      await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
      await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
    }

    hookRefuses = new Set();
    for (const object of ['crm_invoice', 'crm_memo']) {
      ql.registerHook('beforeUpdate', async (ctx: any) => {
        const status = (ctx.input?.data ?? {}).approval_status;
        if (typeof status === 'string' && hookRefuses.has(status)) throw new Error(HOOK_REFUSAL);
      }, { object });
    }

    logs = [];
    const record = (level: string) => (message: unknown, a?: unknown, b?: unknown) => {
      logs.push({ level, message: String(message), meta: level === 'error' ? b : a });
    };
    const logger = { debug: () => {}, info: () => {}, warn: record('warn'), error: record('error') };
    emits = [];
    svc = new ApprovalService({
      engine: ql, logger: logger as any,
      messaging: { emit: async (e: any) => { emits.push(e); } } as any,
    });
    (svc as any).holders.organizationAdministrators = async (org: unknown) => ({ ids: org === ORG ? ['org_admin'] : [] });
    // [#37766 slice B] The host runs the plugin's sweeps, as one with a `job`
    // service does: an approval on a closing object does not open on a host
    // that runs none (ADR-0162 item 7), which is not what this file pins.
    svc.noteSweepClockScheduled();
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, logger as any);
    bindApprovalLockHook(ql as any, logger as any);
    automation.registerFlow(oneStep.name, oneStep as any);
    automation.registerFlow(twoStep.name, twoStep as any);
  });

  const read = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }))[0];
  const field = async (object: string, id: string) => (await read(object, id))?.approval_status;
  const requestsOn = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }))
      .map((r: any) => ({ id: String(r.id), step: String(r.flow_node_id), status: String(r.status) }));
  const timelineNotes = async (requestId: string) =>
    (await ql.find('sys_approval_action', { where: { request_id: requestId, action: 'comment' }, context: SYS }))
      .map((r: any) => ({ actor: r.actor_id ?? null, comment: String(r.comment) }));
  const inboxRows = async (requestId: string) => ql.find('sys_approval_approver', { where: { request_id: requestId }, context: SYS });
  const seed = (object: string, id: string, extra: Record<string, unknown> = {}) =>
    ql.insert(object, { id, name: id, organization_id: ORG, ...extra }, { context: { isSystem: true, tenantId: ORG } });
  const start = async (flow: string, object: string, id: string) =>
    automation.execute(flow, { object, record: await read(object, id), userId: 'owner' } as any) as Promise<any>;
  const open = async (flow: string, object: string, id: string) => {
    const out = await start(flow, object, id);
    expect(out.status, JSON.stringify(out)).toBe('paused');
    const pending = (await requestsOn(id)).filter((r) => r.status === 'pending');
    expect(pending).toHaveLength(1);
    return pending[0].id;
  };
  const errors = () => logs.filter((l) => l.level === 'error');
  const notices = () => emits.filter((e) => e.topic === 'approval.status_mirror_refused');
  /** The three parts of a report, for one refused write. */
  async function expectReported(object: string, id: string, requestId: string, status: string, reason: string) {
    expect(errors().map((l) => l.meta), 'one error line, naming the write').toEqual([
      expect.objectContaining({ object, record: id, field: 'approval_status', value: status, request: requestId }),
    ]);
    expect(errors()[0].message).toContain('NOT written');
    expect(errors()[0].message, 'it names the fix').toContain('Change the rule or hook');
    expect(await timelineNotes(requestId), "a line with no actor, carrying the refusal's own message").toContainEqual({
      actor: null, comment: expect.stringContaining(reason),
    });
    expect(notices().map((e) => ({ audience: e.audience, source: e.source })), "a notice to the organization's administrators")
      .toEqual([{ audience: ['org_admin'], source: { object: 'sys_approval_request', id: requestId } }]);
  }

  describe("the `pending` of an approval's first request", () => {
    it('a validation rule refuses it: the approval does not open, the row is voided, the run fails with the rule\'s message, and the field keeps `draft`', async () => {
      await seed('crm_invoice', 'i_rule', { block: 'pending' });

      const out = await start('one_step', 'crm_invoice', 'i_rule');

      expect(out.status).toBe('failed');
      expect(JSON.stringify(out), "the run fails with the refusal's own message").toContain(blockRule.message);
      const [voided] = await requestsOn('i_rule');
      expect(await requestsOn('i_rule')).toEqual([{ id: voided.id, step: 'review', status: 'cancelled' }]);
      expect(await field('crm_invoice', 'i_rule'), 'the value the field keeps').toBe('draft');
      expect(await inboxRows(voided.id), "nobody's inbox lists it").toEqual([]);
      expect(await timelineNotes(voided.id)).toContainEqual({ actor: null, comment: expect.stringContaining(blockRule.message) });
      // No lock was taken: the owner edits the record at once.
      await expect(ql.update('crm_invoice', { id: 'i_rule', note: 'edited' }, { context: asPerson('owner') })).resolves.toBeTruthy();
      // The submitter was told by the run's failure; nothing was lost, so this is no durability error.
      expect(errors()).toEqual([]);
      expect(notices()).toEqual([]);
    });

    it('a hook refuses it on a record closed on its last approval: the record stays closed on `approved`', async () => {
      await seed('crm_invoice', 'i_closed', { approval_status: 'approved' });
      hookRefuses.add('pending');

      const out = await start('one_step', 'crm_invoice', 'i_closed');

      expect(out.status).toBe('failed');
      expect(JSON.stringify(out)).toContain(HOOK_REFUSAL);
      expect((await requestsOn('i_closed')).map((r) => r.status)).toEqual(['cancelled']);
      expect(await field('crm_invoice', 'i_closed'), 'the value the field keeps').toBe('approved');
    });

    it('a later submission of the same record, once the rule admits it, opens a new approval', async () => {
      await seed('crm_invoice', 'i_again', { block: 'pending' });
      expect((await start('one_step', 'crm_invoice', 'i_again')).status).toBe('failed');
      await ql.update('crm_invoice', { id: 'i_again', block: null }, { context: SYS });

      await open('one_step', 'crm_invoice', 'i_again');

      expect((await requestsOn('i_again')).map((r) => r.status)).toEqual(['cancelled', 'pending']);
      expect(await field('crm_invoice', 'i_again')).toBe('pending');
    });
  });

  it("a later request's `pending` refused: the request stays open, the refusal is reported, and the field keeps `pending`", async () => {
    await seed('crm_invoice', 'i_later');
    const first = await open('two_step', 'crm_invoice', 'i_later');
    hookRefuses.add('pending');

    await svc.decide(first, { decision: 'approve', actorId: 'approver' } as any, asPerson('approver'));

    const [, second] = await requestsOn('i_later');
    expect(await requestsOn('i_later')).toEqual([
      { id: first, step: 'first', status: 'approved' },
      { id: second.id, step: 'second', status: 'pending' },
    ]);
    // [ADR-0162 item 8, slice 3] The first step's decision is held back until
    // the approval is over, so the field still holds the `pending` the first
    // request wrote.
    expect(await field('crm_invoice', 'i_later'), 'the value the field keeps').toBe('pending');
    await expectReported('crm_invoice', 'i_later', second.id, 'pending', HOOK_REFUSAL);
  });

  it('the decision refused by a hook: the request is approved, the refusal is reported, and the field keeps `pending`', async () => {
    await seed('crm_invoice', 'i_decide');
    const request = await open('one_step', 'crm_invoice', 'i_decide');
    hookRefuses.add('approved');

    await svc.decide(request, { decision: 'approve', actorId: 'approver' } as any, asPerson('approver'));

    expect((await requestsOn('i_decide')).map((r) => r.status)).toEqual(['approved']);
    expect(await field('crm_invoice', 'i_decide'), 'the value the field keeps').toBe('pending');
    await expectReported('crm_invoice', 'i_decide', request, 'approved', HOOK_REFUSAL);
    expect(notices()[0].payload, 'the notice is about the record').toBeTruthy();
  });

  it('the put-back of a recall refused by the `visibleWhen` of the value it puts back: the field keeps `pending`', async () => {
    await seed('crm_invoice', 'i_recall');
    const request = await open('one_step', 'crm_invoice', 'i_recall');
    await ql.update('crm_invoice', { id: 'i_recall', block: 'draft' }, { context: SYS });

    await svc.recall(request, { actorId: 'owner' } as any, asPerson('owner'));

    expect((await requestsOn('i_recall')).map((r) => r.status)).toEqual(['recalled']);
    expect(await field('crm_invoice', 'i_recall'), 'the value the field keeps').toBe('pending');
    expect(errors()).toHaveLength(1);
    expect(errors()[0].meta).toMatchObject({ object: 'crm_invoice', record: 'i_recall', value: 'recalled', request });
    expect(await timelineNotes(request)).toHaveLength(1);
    expect(notices()).toHaveLength(1);
  });

  it('a send-back refused by a validation rule: the field keeps `pending`, and the refusal is reported', async () => {
    await seed('crm_invoice', 'i_back');
    const request = await open('one_step', 'crm_invoice', 'i_back');
    await ql.update('crm_invoice', { id: 'i_back', block: 'returned' }, { context: SYS });

    await svc.sendBack(request, { actorId: 'approver' } as any, asPerson('approver'));

    expect((await requestsOn('i_back')).map((r) => r.status)).toEqual(['returned']);
    expect(await field('crm_invoice', 'i_back'), 'the value the field keeps').toBe('pending');
    await expectReported('crm_invoice', 'i_back', request, 'returned', blockRule.message);
  });

  it('CONTROL — the same refusal on an object that declares no closed state is the `warn` it was, and the approval opens', async () => {
    await seed('crm_memo', 'm_rule', { block: 'pending' });

    await open('one_step', 'crm_memo', 'm_rule');

    expect((await requestsOn('m_rule')).map((r) => r.status)).toEqual(['pending']);
    expect(await field('crm_memo', 'm_rule'), 'the value the field keeps').toBe('draft');
    expect(logs.filter((l) => l.level === 'warn' && l.message.includes('mirrorStatusField failed'))).toHaveLength(1);
    expect(errors()).toEqual([]);
    const [request] = await requestsOn('m_rule');
    expect(await timelineNotes(request.id)).toEqual([]);
    expect(notices()).toEqual([]);
  });
});
