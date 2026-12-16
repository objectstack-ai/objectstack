// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 8 "The outcome when the approval is over",
 * #37767 slice 3] On a field the object closes on at `approved` or
 * `rejected`, every step's decision is held back and the field keeps
 * `pending` until the approval is over for the record. After each door that
 * resumes or cancels a run of the approval, the plugin reads the run that
 * carries the record and asks its own table for a request of the approval on
 * the record: finished, it writes the decision of the approval's latest
 * request; in progress, nothing; ended between two steps, it abandons the
 * approval and puts the field back; cannot tell, nothing, and the mark stays.
 *
 * Each case records the value the field keeps. Real kernel, real ObjectQL
 * engine, real automation engine, real approval node, driver-sql on
 * better-sqlite3 `:memory:`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { strandedDecisionDetails } from '@objectstack/types';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { withDeciderCredential } from './approval-service/decider-credential.js';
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

const statusField = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
};
const fields = { name: text('name'), approval_status: statusField, stage: text('stage') };
/** Closes on its approval's outcome, both ways. */
const invoice = { name: 'crm_invoice', label: 'Invoice', fields, closedStates: { approval_status: ['approved', 'rejected'] } };
/** Closes on `approved` alone: a rejected order moves on. */
const order = { name: 'crm_order', label: 'Order', fields, closedStates: { approval_status: ['approved'] } };
/** Closes on `rejected` alone: an approved claim moves on. */
const claim = { name: 'crm_claim', label: 'Claim', fields, closedStates: { approval_status: ['rejected'] } };
/** Declares closed states, on another field than the approval's: its approval holds nothing back. */
const ticket = { name: 'crm_ticket', label: 'Ticket', fields, closedStates: { stage: ['done'] } };
/** Declares no closed state: the control, which behaves as before. */
const memo = { name: 'crm_memo', label: 'Memo', fields };

const step = (id: string, approver: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], approvalStatusField: 'approval_status', ...extra },
});
const mark = (id: string) => ({ id, type: 'mark', label: id });
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };
const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}_${label ?? type ?? ''}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
const flow = (name: string, nodes: unknown[], edges: unknown[], extra: Record<string, unknown> = {}) =>
  ({ name, label: name, type: 'autolaunched', nodes: [START, ...nodes, END], edges, ...extra });
/** `a` then `b`, each step's reject edge to the end. */
const decided = (a: string, b: string) => [edge(a, b, 'approve'), edge(a, 'end', 'reject')];

const FLOWS = [
  // Two steps: the second opens in the segment the first decision resumes.
  flow('two_step', [step('first', 'approver'), step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
  // Two steps and a node after the last that reads the record.
  flow('two_step_then_read', [step('first', 'approver'), step('second', 'approver2'), mark('read')],
    [edge('start', 'first'), ...decided('first', 'second'), edge('second', 'read', 'approve'), edge('second', 'read', 'reject'), edge('read', 'end')]),
  // A timer after the last step.
  flow('wait_after', [step('first', 'approver'), step('second', 'approver2'),
    { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } }],
  [edge('start', 'first'), ...decided('first', 'second'), edge('second', 'hold', 'approve'), edge('second', 'end', 'reject'), edge('hold', 'end')]),
  // A node that fails after the last step.
  flow('fail_after', [step('first', 'approver'), step('second', 'approver2'), mark('boom')],
    [edge('start', 'first'), ...decided('first', 'second'), edge('second', 'boom', 'approve'), edge('second', 'end', 'reject'), edge('boom', 'end')]),
  // The second step resolves to no one under `fail`: unrouted, with a fault edge to the end, and with one to a third step.
  flow('second_empty', [step('first', 'approver'), step('second', 'nobody', { onEmptyApprovers: 'fail' })],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
  flow('second_empty_fault_end', [step('first', 'approver'), step('second', 'nobody', { onEmptyApprovers: 'fail' })],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end'), edge('second', 'end', undefined, 'fault')]),
  flow('second_empty_fault_third', [step('first', 'approver'), step('second', 'nobody', { onEmptyApprovers: 'fail' }), step('third', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end'), edge('second', 'third', undefined, 'fault'), ...decided('third', 'end')]),
  // Another node between two steps fails: with a fault edge to the end, and unrouted.
  flow('boom_between_fault_end', [step('first', 'approver'), mark('boom'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'boom', 'approve'), edge('first', 'end', 'reject'), edge('boom', 'second'), edge('boom', 'end', undefined, 'fault'), ...decided('second', 'end')]),
  flow('boom_between', [step('first', 'approver'), mark('boom'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'boom', 'approve'), edge('first', 'end', 'reject'), edge('boom', 'second'), ...decided('second', 'end')]),
  // The same two steps in a `subflow` child, whose steps the parent's run does not log.
  flow('parent_of_boom', [{ id: 'sub', type: 'subflow', label: 'Approval', config: { flowName: 'boom_between_fault_end' } }],
    [edge('start', 'sub'), edge('sub', 'end')]),
  // That node's failure handled in a try_catch region, after which a gateway ends the flow.
  flow('boom_handled', [step('first', 'approver'),
    { id: 'guard', type: 'try_catch', label: 'Guard', config: { try: { nodes: [mark('boom')], edges: [] }, catch: { nodes: [mark('handled')], edges: [] } } },
    { id: 'gate', type: 'decision', label: 'Gate' },
    step('second', 'approver2')],
  [edge('start', 'first'), edge('first', 'guard', 'approve'), edge('first', 'end', 'reject'), edge('guard', 'gate'),
    { id: 'gate_end', source: 'gate', target: 'end', condition: 'true' },
    { id: 'gate_second', source: 'gate', target: 'second', condition: 'false' },
    ...decided('second', 'end')]),
  // The second step can send back into a revise window.
  flow('second_revise', [step('first', 'approver'), step('second', 'approver2'), { id: 'revise', type: APPROVAL_REVISE_NODE_TYPE, label: 'Revise' }],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end'), edge('second', 'revise', 'revise'),
      { id: 'back', source: 'revise', target: 'second', label: 'resubmit', type: 'back' }]),
  // The same, with no send-back left: a send-back auto-rejects.
  flow('second_revise_spent', [step('first', 'approver'), step('second', 'approver2', { maxRevisions: 0 }), { id: 'revise', type: APPROVAL_REVISE_NODE_TYPE, label: 'Revise' }],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end'), edge('second', 'revise', 'revise'),
      { id: 'back', source: 'revise', target: 'second', label: 'resubmit', type: 'back' }]),
  // The first step's reject edge to an `end` that refuses: the run ends `refused`, an `end` logging no step.
  flow('refuse_on_reject', [step('first', 'approver'), step('second', 'approver2'),
    { id: 'refuse', type: 'end', label: 'Refuse', config: { outcome: 'refused', message: 'Refused' } }],
  [edge('start', 'first'), edge('first', 'second', 'approve'), edge('first', 'refuse', 'reject'), ...decided('second', 'end')]),
  // A node before the first step fails and is routed on; the first step is in a `subflow` child, the second after it.
  flow('child_one_step', [step('only', 'approver')], [edge('start', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')]),
  flow('early_fault_then_sub', [mark('early'), { id: 'sub', type: 'subflow', label: 'Approval', config: { flowName: 'child_one_step' } }, step('second', 'approver2')],
    [edge('start', 'early'), edge('early', 'sub'), edge('early', 'sub', undefined, 'fault'), edge('sub', 'second'), ...decided('second', 'end')]),
  // A batch whose items are records, each approved in its own run of `item_step`.
  flow('item_step', [step('only', 'approver'), mark('after')], [edge('start', 'only'), edge('only', 'after', 'approve'), edge('only', 'end', 'reject'), edge('after', 'end')]),
  { name: 'batch', label: 'batch', type: 'autolaunched', variables: [{ name: 'items', type: 'list', isInput: true }],
    nodes: [START, { id: 'each', type: 'map', label: 'Each', config: { collection: { dialect: 'cel', source: 'items' }, flowName: 'item_step', itemObject: 'crm_invoice' } }, END],
    edges: [edge('start', 'each'), edge('each', 'end')] },
];

describe('[ADR-0162 item 8] the outcome is written when the approval is over', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  /** Nodes of type `mark` that throw, by id. */
  let throwOn: Set<string>;
  /** What each `read` node saw on the record's field. */
  let seen: unknown[];
  let notices: Array<{ topic: string; audience: string[] }>;
  let infos: string[];

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    throwOn = new Set();
    seen = [];
    notices = [];
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    for (const def of [invoice, order, claim, ticket, memo, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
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
    const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    infos = [];
    const heard = { ...quiet, info: (m: unknown) => { infos.push(String(m)); } };
    svc = new ApprovalService({ engine: ql, logger: heard as any });
    svc.noteSweepClockScheduled();
    svc.attachMessaging({ emit: async (n: any) => { notices.push({ topic: n.topic, audience: n.audience }); } } as any);
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    (automation as any).registerNodeExecutor({
      type: 'mark',
      descriptor: { type: 'mark', supportsPause: false },
      async execute(node: any, _variables: any, context: any) {
        if (throwOn.has(node.id)) throw new Error(`${node.id} failed`);
        if (node.id === 'read') {
          const id = context?.record?.id;
          seen.push((await ql.find(context?.object ?? 'crm_invoice', { where: { id }, context: SYS }))[0]?.approval_status);
        }
        return { success: true };
      },
    });
    for (const f of FLOWS) automation.registerFlow(f.name, f as any);
  });

  const read = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }))[0];
  const field = async (object: string, id: string) => (await read(object, id))?.approval_status;
  const requestsOn = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS })) as any[];
  const steps = async (id: string) => (await requestsOn(id)).map((r) => [r.flow_node_id, r.status]);
  const marks = async (id: string) => (await requestsOn(id)).map((r) => r.unjudged_since != null);
  const pendingOn = async (id: string) => (await requestsOn(id)).find((r) => r.status === 'pending' || r.status === 'returned');
  const timeline = async (requestId: string) =>
    (await ql.find('sys_approval_action', { where: { request_id: requestId }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[])
      .map((a) => [a.action, a.actor_id ?? null, a.comment ?? null]);
  const seed = (object: string, id: string) =>
    ql.insert(object, { id, name: id, organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } });
  const start = async (name: string, object: string, id: string) => {
    await seed(object, id);
    return automation.execute(name, { object, record: await read(object, id), userId: 'owner' } as any) as Promise<any>;
  };
  const decide = async (id: string, decision: 'approve' | 'reject', who: string) =>
    svc.decide(String((await requestsOn(id)).find((r) => r.status === 'pending').id), { decision, actorId: who, ...(decision === 'reject' ? { comment: 'no' } : {}) } as any, asPerson(who));
  const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: v as T }), (e: any) => ({ error: e as Error }));

  describe('the decision is held back, and written when the approval is over', () => {
    it('two steps approved: the field reads pending after the first and approved once the run ends; marks are set and cleared', async () => {
      // Every value written to the field, in order: the second step's opening
      // writes `pending` straight after the first decision, so the field read
      // alone cannot tell a held-back decision from a written one.
      const written: unknown[] = [];
      const update = ql.update.bind(ql);
      (ql as any).update = async (object: string, data: any, opts?: any) => {
        if (object === 'crm_invoice' && data?.id === 'i_two' && 'approval_status' in data) written.push(data.approval_status);
        return update(object, data, opts);
      };
      expect((await start('two_step', 'crm_invoice', 'i_two')).status).toBe('paused');
      await decide('i_two', 'approve', 'approver');
      expect(await steps('i_two')).toEqual([['first', 'approved'], ['second', 'pending']]);
      expect(await field('crm_invoice', 'i_two'), 'the first decision is held back').toBe('pending');
      expect(await marks('i_two'), 'the next request opened, so the first decision\'s passage ended').toEqual([false, false]);

      await decide('i_two', 'approve', 'approver2');
      expect(await field('crm_invoice', 'i_two')).toBe('approved');
      expect(written, 'the first decision was never written onto the record').toEqual(['pending', 'pending', 'approved']);
      expect(await marks('i_two'), 'judged: no mark stands').toEqual([false, false]);
    });

    it.each([
      ['a decision its door did not mark keeps the run\'s agent chain on', undefined, true],
      ['a signed-in decision ends the run\'s agent chain on', 'session' as const, false],
    ])('[ADR-0165 D6] %s the outcome written when the approval is over', async (_what, credential, keeps) => {
      const CHAIN = { rootRunId: 'run_a0', runId: 'run_a1', agentId: 'drafter', length: 2 };
      const id = `i_chain_${credential ?? 'none'}`;
      const written: Array<[unknown, unknown]> = [];
      const update = ql.update.bind(ql);
      (ql as any).update = async (object: string, data: any, opts?: any) => {
        if (object === 'crm_invoice' && data?.id === id && 'approval_status' in data) written.push([data.approval_status, opts?.context?.agentChain]);
        return update(object, data, opts);
      };
      await seed('crm_invoice', id);
      await automation.execute('two_step', { object: 'crm_invoice', record: await read('crm_invoice', id), userId: 'owner', agentChain: CHAIN } as any);
      await decide(id, 'approve', 'approver');
      const second = (await requestsOn(id)).find((r) => r.status === 'pending');
      await svc.decide(String(second.id), { decision: 'approve', actorId: 'approver2' } as any,
        credential ? withDeciderCredential(asPerson('approver2'), credential) : asPerson('approver2'));
      expect(await field('crm_invoice', id)).toBe('approved');
      expect(written, 'the held-back outcome is the one `approved` write').toEqual([
        ['pending', CHAIN], ['pending', CHAIN], ['approved', keeps ? CHAIN : undefined],
      ]);
    });

    it('a node after the last decision reads pending; the outcome lands as the run ends', async () => {
      await start('two_step_then_read', 'crm_invoice', 'i_read');
      await decide('i_read', 'approve', 'approver');
      await decide('i_read', 'approve', 'approver2');
      expect(seen).toEqual(['pending']);
      expect(await field('crm_invoice', 'i_read')).toBe('approved');
    });

    it('a second step that rejects on an object that closes on approved alone: pending until the approval is over, then rejected', async () => {
      await start('two_step_then_read', 'crm_order', 'o_rej');
      await decide('o_rej', 'approve', 'approver');
      expect(await field('crm_order', 'o_rej'), 'the first decision is held back').toBe('pending');
      await decide('o_rej', 'reject', 'approver2');
      expect(seen, 'held back although the object does not close on rejected').toEqual(['pending']);
      expect(await field('crm_order', 'o_rej')).toBe('rejected');
    });

    it('a first step that approves on an object that closes on rejected alone: pending until the approval is over', async () => {
      await start('two_step_then_read', 'crm_claim', 'c_app');
      await decide('c_app', 'approve', 'approver');
      expect(await field('crm_claim', 'c_app'), 'the object does not close on approved, and it is held back all the same').toBe('pending');
      await decide('c_app', 'approve', 'approver2');
      expect(seen).toEqual(['pending']);
      expect(await field('crm_claim', 'c_app')).toBe('approved');
    });

    it('a wait after the last step: the outcome is written as the run parks', async () => {
      await start('wait_after', 'crm_invoice', 'i_wait');
      await decide('i_wait', 'approve', 'approver');
      await decide('i_wait', 'approve', 'approver2');
      expect((await automation.getRun(String((await requestsOn('i_wait'))[0].record_run_id)))?.status).toBe('paused');
      expect(await field('crm_invoice', 'i_wait')).toBe('approved');
    });

    it('a node that fails after the last step: the outcome stands', async () => {
      await start('fail_after', 'crm_invoice', 'i_fail_after');
      await decide('i_fail_after', 'approve', 'approver');
      throwOn.add('boom');
      const out = await settle(decide('i_fail_after', 'approve', 'approver2'));
      expect('error' in out && out.error.message).toMatch(/^RESUME_FAILED/);
      expect(await field('crm_invoice', 'i_fail_after')).toBe('approved');
      expect(await marks('i_fail_after')).toEqual([false, false]);
    });

    it('the outcome is written in the name of the person who decided the last step', async () => {
      await start('two_step', 'crm_invoice', 'i_who');
      await decide('i_who', 'approve', 'approver');
      const writes: unknown[] = [];
      const original = ql.update.bind(ql);
      (ql as any).update = async (object: string, data: any, options?: any) => {
        if (object === 'crm_invoice') writes.push([data.approval_status, options?.context?.userId, options?.context?.isSystem]);
        return original(object, data, options);
      };
      await decide('i_who', 'approve', 'approver2');
      expect(writes).toEqual([['approved', 'approver2', true]]);
    });
  });

  describe('a map item that is a record', () => {
    it('its outcome does not wait for the later items, and a later item\'s failure does not undo it', async () => {
      await seed('crm_invoice', 'i_m1');
      await seed('crm_invoice', 'i_m2');
      const items = [await read('crm_invoice', 'i_m1'), await read('crm_invoice', 'i_m2')];
      const batch: any = await automation.execute('batch', { params: { items }, userId: 'owner' } as any);
      expect(batch.status).toBe('paused');

      await decide('i_m1', 'approve', 'approver');
      expect(await pendingOn('i_m2'), 'the next item is in approval').toBeTruthy();
      expect(await field('crm_invoice', 'i_m1'), 'the first item\'s approval is over for its record').toBe('approved');

      throwOn.add('after');
      await settle(decide('i_m2', 'approve', 'approver'));
      expect(await field('crm_invoice', 'i_m1')).toBe('approved');
      // A node after the last step of a `map` body stands before that step's
      // next opening (ADR-0162 D5): the second item's run stopped between two
      // steps, and only its own record is put back.
      expect(await field('crm_invoice', 'i_m2')).toBe('recalled');
    });
  });

  describe('an abandoned latest request: nothing is written', () => {
    it('a first step approved, a second recalled, and a run that then completes: no approved', async () => {
      await start('two_step', 'crm_invoice', 'i_recall');
      await decide('i_recall', 'approve', 'approver');
      const second = await pendingOn('i_recall');
      await svc.recall(String(second.id), { actorId: 'owner' } as any, asPerson('owner'));
      const run = await automation.getRun(String(second.record_run_id));
      expect(run?.status).toBe('completed');
      expect(await steps('i_recall')).toEqual([['first', 'approved'], ['second', 'recalled']]);
      expect(await field('crm_invoice', 'i_recall')).toBe('recalled');
      expect(await marks('i_recall')).toEqual([false, false]);
    });

    it('the same for a returned request recalled in its revise window', async () => {
      await start('second_revise', 'crm_invoice', 'i_revise');
      await decide('i_revise', 'approve', 'approver');
      const second = await pendingOn('i_revise');
      await svc.sendBack(String(second.id), { actorId: 'approver2', comment: 'fix it' } as any, asPerson('approver2'));
      expect(await field('crm_invoice', 'i_revise')).toBe('returned');
      await svc.recall(String(second.id), { actorId: 'owner' } as any, asPerson('owner'));
      expect(await steps('i_revise')).toEqual([['first', 'approved'], ['second', 'recalled']]);
      expect(await field('crm_invoice', 'i_revise')).toBe('recalled');
      expect(await marks('i_revise')).toEqual([false, false]);
    });
  });

  describe('the other doors', () => {
    it('a send-back, a resubmission and the decision of the new round: the field reads returned, then pending, then approved', async () => {
      await start('second_revise', 'crm_invoice', 'i_round');
      await decide('i_round', 'approve', 'approver');
      const second = await pendingOn('i_round');
      await svc.sendBack(String(second.id), { actorId: 'approver2', comment: 'fix it' } as any, asPerson('approver2'));
      expect(await field('crm_invoice', 'i_round')).toBe('returned');
      await svc.resubmit(String(second.id), { actorId: 'owner' } as any, asPerson('owner'));
      expect(await field('crm_invoice', 'i_round')).toBe('pending');
      await decide('i_round', 'approve', 'approver2');
      expect(await steps('i_round')).toEqual([['first', 'approved'], ['second', 'returned'], ['second', 'approved']]);
      expect(await field('crm_invoice', 'i_round')).toBe('approved');
      expect(await marks('i_round')).toEqual([false, false, false]);
    });

    it('a send-back past the revision limit auto-rejects: held back, then written when the approval is over', async () => {
      await start('second_revise_spent', 'crm_invoice', 'i_spent');
      await decide('i_spent', 'approve', 'approver');
      const second = await pendingOn('i_spent');
      const out: any = await svc.sendBack(String(second.id), { actorId: 'approver2' } as any, asPerson('approver2'));
      expect(out.autoRejected).toBe(true);
      expect(await steps('i_spent')).toEqual([['first', 'approved'], ['second', 'rejected']]);
      expect(await field('crm_invoice', 'i_spent')).toBe('rejected');
      expect(await marks('i_spent')).toEqual([false, false]);
    });

    it('a recall clears a mark an earlier decision of the approval left', async () => {
      await start('two_step', 'crm_invoice', 'i_clear');
      await decide('i_clear', 'approve', 'approver');
      const [first, second] = await requestsOn('i_clear');
      // The shape a process that died before the next request cleared it leaves.
      await ql.update('sys_approval_request', { id: first.id, unjudged_since: new Date().toISOString() }, { context: SYS });
      expect(await marks('i_clear')).toEqual([true, false]);
      await svc.recall(String(second.id), { actorId: 'owner' } as any, asPerson('owner'));
      expect(await marks('i_clear')).toEqual([false, false]);
      expect(await field('crm_invoice', 'i_clear')).toBe('recalled');
    });
  });

  describe('a later step that cannot open', () => {
    it('on an empty slate, unrouted: the approval is abandoned and the field is put back', async () => {
      await start('second_empty', 'crm_invoice', 'i_empty');
      const out = await settle(decide('i_empty', 'approve', 'approver'));
      expect('error' in out && out.error.message).toMatch(/^RESUME_FAILED/);
      const [first] = await requestsOn('i_empty');
      expect(first.status, 'the decision stays on its request').toBe('approved');
      expect(await field('crm_invoice', 'i_empty')).toBe('recalled');
      expect(JSON.parse(first.node_config_json).__abandoned).toBeTruthy();
      expect(JSON.parse(first.node_config_json).__laterStepNotOpened.node).toBe('second');
      const line = (await timeline(String(first.id))).at(-1)!;
      expect(line.slice(0, 2), 'a line with no actor').toEqual(['comment', null]);
      expect(line[2]).toMatch(/^The approval did not go on: its step 'second' could not open \(.*NO_APPROVERS.*\)\. The record's approval_status was put back to 'recalled'\.$/);
      expect(notices.filter((n) => n.topic === 'approval.abandoned').map((n) => n.audience)).toEqual([['owner']]);
      expect(notices.some((n) => n.topic === 'approval.approved'), 'no approved notice for an approval that did not finish').toBe(false);
      expect(await marks('i_empty')).toEqual([false]);
    });

    it('with a fault edge to the end: abandoned', async () => {
      await start('second_empty_fault_end', 'crm_invoice', 'i_empty_end');
      await decide('i_empty_end', 'approve', 'approver');
      expect((await automation.getRun(String((await requestsOn('i_empty_end'))[0].record_run_id)))?.status).toBe('completed');
      expect(await field('crm_invoice', 'i_empty_end')).toBe('recalled');
    });

    it('with a fault edge to another step, which opens: in progress, then finished', async () => {
      await start('second_empty_fault_third', 'crm_invoice', 'i_empty_third');
      await decide('i_empty_third', 'approve', 'approver');
      expect(await steps('i_empty_third')).toEqual([['first', 'approved'], ['third', 'pending']]);
      expect(await field('crm_invoice', 'i_empty_third')).toBe('pending');
      await decide('i_empty_third', 'approve', 'approver2');
      expect(await field('crm_invoice', 'i_empty_third')).toBe('approved');
    });

    it('on a request of another approval already pending on the record: the field keeps that approval\'s pending', async () => {
      await start('two_step', 'crm_invoice', 'i_dup');
      const [first] = await requestsOn('i_dup');
      // Another approval's request on the record, on the same field: the
      // shape a second approval leaves when it opens between two steps.
      await ql.insert('sys_approval_request', {
        id: 'areq_other', process_name: 'flow:other', object_name: 'crm_invoice', record_id: 'i_dup', status: 'pending',
        root_run_id: 'run_other', record_run_id: 'run_other', flow_run_id: 'run_other', flow_node_id: 'x',
        node_config_json: JSON.stringify({ approvers: [], approvalStatusField: 'approval_status' }),
        organization_id: ORG, created_at: new Date().toISOString(),
      }, { context: SYS });
      const out = await settle(svc.decide(String(first.id), { decision: 'approve', actorId: 'approver' } as any, asPerson('approver')));
      expect('error' in out && out.error.message).toMatch(/^RESUME_FAILED/);
      const mine = (await requestsOn('i_dup')).filter((r) => r.root_run_id !== 'run_other');
      expect(mine.map((r) => [r.flow_node_id, r.status])).toEqual([['first', 'approved']]);
      expect(JSON.parse(mine[0].node_config_json).__abandoned).toBeTruthy();
      expect(await field('crm_invoice', 'i_dup')).toBe('pending');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/left as it is: the request 'areq_other' of another approval is open on it\.$/);
    });
  });

  describe('another node between two steps fails', () => {
    it('with a fault edge to the end: abandoned', async () => {
      await start('boom_between_fault_end', 'crm_invoice', 'i_boom_end');
      throwOn.add('boom');
      await decide('i_boom_end', 'approve', 'approver');
      expect((await automation.getRun(String((await requestsOn('i_boom_end'))[0].record_run_id)))?.status).toBe('completed');
      expect(await field('crm_invoice', 'i_boom_end')).toBe('recalled');
      const [first] = await requestsOn('i_boom_end');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/its node 'boom' failed between two steps/);
    });

    it('in a subflow child, with a fault edge to the child\'s end: abandoned, read off the child\'s own run', async () => {
      await start('parent_of_boom', 'crm_invoice', 'i_child');
      throwOn.add('boom');
      await decide('i_child', 'approve', 'approver');
      const [first] = await requestsOn('i_child');
      expect(first.flow_run_id, 'the request is the child run\'s').not.toBe(first.record_run_id);
      expect((await automation.getRun(String(first.record_run_id)))?.status).toBe('completed');
      expect(await field('crm_invoice', 'i_child')).toBe('recalled');
    });

    it('handled in a try_catch region, after which a gateway ends the flow: finished', async () => {
      await start('boom_handled', 'crm_invoice', 'i_handled');
      throwOn.add('boom');
      await decide('i_handled', 'approve', 'approver');
      expect((await automation.getRun(String((await requestsOn('i_handled'))[0].record_run_id)))?.status).toBe('completed');
      expect(await steps('i_handled')).toEqual([['first', 'approved']]);
      expect(await field('crm_invoice', 'i_handled')).toBe('approved');
    });

    it('unrouted: the run fails between two steps, the approval is abandoned, and a restored run is refused', async () => {
      await start('boom_between', 'crm_invoice', 'i_boom');
      throwOn.add('boom');
      const out = await settle(decide('i_boom', 'approve', 'approver'));
      expect('error' in out && strandedDecisionDetails(out.error)?.repairable).toBe(true);
      expect(await field('crm_invoice', 'i_boom')).toBe('recalled');
      const [first] = await requestsOn('i_boom');

      throwOn.clear();
      const restored = await (automation as any).restoreConsumedSuspension(String(first.flow_run_id), { requestedBy: 'ops', reason: 'test' });
      expect(restored.restored).toBe(true);
      const refused = await settle(svc.continueRestoredRun(String(first.id)));
      expect('error' in refused && refused.error.message).toMatch(/^INVALID_STATE: .*was abandoned when its run ended between two steps.*Cancel the restored run/);
      expect(await steps('i_boom'), 'no next step opened').toEqual([['first', 'approved']]);
    });
  });

  describe('an approval that holds nothing back, and the control', () => {
    it('an object whose closed states are on another field: the decision is written at once, the mark is set and cleared', async () => {
      await start('two_step_then_read', 'crm_ticket', 't_two');
      const [first] = await requestsOn('t_two');
      expect(first.between_steps_json, 'stamped: the object declares the key').toBeTruthy();
      await decide('t_two', 'approve', 'approver');
      await decide('t_two', 'approve', 'approver2');
      expect(seen, 'as on main: a node after the decision reads it').toEqual(['approved']);
      expect(await field('crm_ticket', 't_two')).toBe('approved');
      expect(await marks('t_two')).toEqual([false, false]);
    });

    it('the same object, whose run ends between two steps: nothing is written and the mark is cleared', async () => {
      await start('boom_between_fault_end', 'crm_ticket', 't_boom');
      throwOn.add('boom');
      await decide('t_boom', 'approve', 'approver');
      const [first] = await requestsOn('t_boom');
      expect(await field('crm_ticket', 't_boom')).toBe('approved');
      expect(JSON.parse(first.node_config_json).__abandoned ?? null).toBeNull();
      expect(await marks('t_boom')).toEqual([false]);
    });

    it('an object that declares no closed state: unstamped, no mark, written as before', async () => {
      await start('two_step_then_read', 'crm_memo', 'm_two');
      await decide('m_two', 'approve', 'approver');
      await decide('m_two', 'approve', 'approver2');
      const rows = await requestsOn('m_two');
      expect(rows.map((r) => r.between_steps_json ?? null)).toEqual([null, null]);
      expect(rows.map((r) => r.unjudged_since ?? null)).toEqual([null, null]);
      expect(seen).toEqual(['approved']);
      expect(await field('crm_memo', 'm_two')).toBe('approved');
    });
  });

  describe('where a run stopped', () => {
    it('a run that ends on a refusing end is finished: the rejection is written, not abandoned', async () => {
      await start('refuse_on_reject', 'crm_invoice', 'i_refused');
      await decide('i_refused', 'reject', 'approver');
      const [only] = await requestsOn('i_refused');
      expect((await automation.getRun(String(only.record_run_id)))?.status).toBe('refused');
      expect(await field('crm_invoice', 'i_refused')).toBe('rejected');
      expect(await marks('i_refused')).toEqual([false]);
      expect(notices.some((n) => n.topic === 'approval.abandoned')).toBe(false);
      expect(notices.filter((n) => n.topic === 'approval.rejected').map((n) => n.audience)).toEqual([['owner']]);
    });

    it('a cancelled run stopped where it stood, not at an earlier failure the flow routed on: abandoned', async () => {
      throwOn.add('early');
      await start('early_fault_then_sub', 'crm_invoice', 'i_cancel');
      const [child] = await requestsOn('i_cancel');
      expect(child.flow_run_id, 'the request is the child run\'s').not.toBe(child.record_run_id);
      await automation.cancelRun(String(child.record_run_id));
      await settle(decide('i_cancel', 'approve', 'approver'));
      expect((await automation.getRun(String(child.record_run_id)))?.status).toBe('cancelled');
      expect(await steps('i_cancel'), 'the second step was never asked').toEqual([['only', 'approved']]);
      expect(await field('crm_invoice', 'i_cancel'), 'stopped at the subflow, between two steps').toBe('recalled');
      expect(await marks('i_cancel')).toEqual([false]);
    });
  });

  describe('cannot tell', () => {
    it('a run another process is advancing: nothing is written, and the mark stays', async () => {
      await start('two_step', 'crm_invoice', 'i_busy');
      await decide('i_busy', 'approve', 'approver');
      const original = automation.getRun.bind(automation);
      (automation as any).getRun = async (id: string) => ({ ...(await original(id)), status: 'running' });
      await decide('i_busy', 'approve', 'approver2');
      expect(await field('crm_invoice', 'i_busy')).toBe('pending');
      expect(await marks('i_busy')).toEqual([false, true]);
      // The reason names the advancing run, not only an unplaced status: the
      // two answer alike, and only the reason tells them apart.
      expect(infos.some((m) => m.includes('i_busy') && m.includes("is running, so another process may be advancing it"))).toBe(true);
    });

    it('a run that cannot be read: nothing is written, and the mark stays', async () => {
      await start('two_step', 'crm_invoice', 'i_unread');
      await decide('i_unread', 'approve', 'approver');
      (automation as any).getRun = async () => { throw new Error('store down'); };
      await decide('i_unread', 'approve', 'approver2');
      expect(await field('crm_invoice', 'i_unread')).toBe('pending');
      expect(await marks('i_unread')).toEqual([false, true]);
      expect(infos.some((m) => m.includes('i_unread') && m.includes('could not be read (store down)'))).toBe(true);
    });
  });
});
