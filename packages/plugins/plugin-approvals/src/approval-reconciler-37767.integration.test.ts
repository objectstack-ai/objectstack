// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 8 "The reconciler", #37767 piece 4] The door
 * reads every run of an approval's tree, and the reconciler judges every
 * approval whose mark no door cleared.
 *
 * The door follows the child runs each delegating step records
 * (`childRunIds`): a sibling `subflow` child, a middle run two levels down,
 * a run another process is advancing. The reconciler scans the mark oldest
 * first and judges each approval as the door would have: a parent run that
 * was cancelled while its child's request was pending, a process that died
 * between a decision and the write of its outcome, an approval whose field
 * the object does not close on, a record deleted in a passage, and, past
 * the age bound, a run whose pause is gone and a run parked at a `subflow`
 * whose child has ended.
 *
 * Real kernel, real ObjectQL engine, real automation engine, real approval
 * node, driver-sql on better-sqlite3 `:memory:`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService, RECONCILER_AGE_BOUND_MS } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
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
  flow('child_one_step', [step('only', 'approver')], [edge('start', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')]),
  // A sibling child after the child that holds the first step: a node that
  // fails before its step, routed to the child's end.
  flow('child_boom_then_step', [mark('boom'), step('second', 'approver2')],
    [edge('start', 'boom'), edge('boom', 'second'), edge('boom', 'end', undefined, 'fault'), ...decided('second', 'end')]),
  flow('parent_two_subs', [
    { id: 'sub1', type: 'subflow', label: 'First', config: { flowName: 'child_one_step' } },
    { id: 'sub2', type: 'subflow', label: 'Second', config: { flowName: 'child_boom_then_step' } }],
  [edge('start', 'sub1'), edge('sub1', 'sub2'), edge('sub2', 'end')]),
  // Two levels down: the root delegates to a middle run, which delegates the
  // first step and holds the second after a node that fails, unrouted.
  flow('middle_boom', [{ id: 'inner', type: 'subflow', label: 'Inner', config: { flowName: 'child_one_step' } }, mark('boom'), step('second', 'approver2')],
    [edge('start', 'inner'), edge('inner', 'boom'), edge('boom', 'second'), ...decided('second', 'end')]),
  flow('root_of_middle', [{ id: 'mid', type: 'subflow', label: 'Middle', config: { flowName: 'middle_boom' } }],
    [edge('start', 'mid'), edge('mid', 'end'), edge('mid', 'end', undefined, 'fault')]),
  // A child step, then a step in the parent.
  flow('sub_then_second', [{ id: 'sub', type: 'subflow', label: 'Approval', config: { flowName: 'child_one_step' } }, step('second', 'approver2')],
    [edge('start', 'sub'), edge('sub', 'second'), ...decided('second', 'end')]),
  // A node between the two steps that fails, unrouted: the run fails there.
  flow('boom_between', [step('first', 'approver'), mark('boom'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'boom', 'approve'), edge('first', 'end', 'reject'), edge('boom', 'second'), ...decided('second', 'end')]),
  flow('two_step', [step('first', 'approver'), step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
  // A send-back past the limit auto-rejects the second step, whose reject
  // edge runs a node that fails before the third step, routed to the end.
  flow('spent_then_boom', [step('first', 'approver'), step('second', 'approver2', { maxRevisions: 0 }),
    { id: 'revise', type: APPROVAL_REVISE_NODE_TYPE, label: 'Revise' }, mark('boom'), step('third', 'approver')],
  [edge('start', 'first'), ...decided('first', 'second'), edge('second', 'third', 'approve'), edge('second', 'boom', 'reject'),
    edge('second', 'revise', 'revise'), { id: 'back', source: 'revise', target: 'second', label: 'resubmit', type: 'back' },
    edge('boom', 'third'), edge('boom', 'end', undefined, 'fault'), ...decided('third', 'end')]),
];

describe('[ADR-0162 item 8] the door reads every run, and the reconciler judges what no door did', () => {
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


  /** Run `fn` with no door judging: the shape a process that died after the door's own action leaves. */
  const withoutDoor = async <T>(fn: () => Promise<T>): Promise<T> => {
    const judge = (svc as any).judgeApprovalAfterDoor;
    (svc as any).judgeApprovalAfterDoor = async () => 'undetermined';
    try { return await fn(); } finally { (svc as any).judgeApprovalAfterDoor = judge; }
  };
  /** Move every mark on the record's requests past the reconciler's age bound. */
  const age = async (id: string) => {
    const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
    for (const r of await requestsOn(id)) {
      if (r.unjudged_since != null) await ql.update('sys_approval_request', { id: r.id, unjudged_since: past }, { context: SYS });
    }
  };
  const recordWrites = (object: string) => {
    const writes: unknown[] = [];
    const original = ql.update.bind(ql);
    (ql as any).update = async (o: string, data: any, options?: any) => {
      if (o === object && 'approval_status' in (data ?? {})) writes.push([data.approval_status, options?.context?.userId ?? null]);
      return original(o, data, options);
    };
    return writes;
  };

  describe('the door reads every run of the approval', () => {
    it('a sibling subflow child whose node failed before its step, routed to its end: abandoned, not finished', async () => {
      await start('parent_two_subs', 'crm_invoice', 'i_sib');
      throwOn.add('boom');
      await decide('i_sib', 'approve', 'approver');
      const [first] = await requestsOn('i_sib');
      expect((await automation.getRun(String(first.record_run_id)))?.status, 'the carrying run completed').toBe('completed');
      expect(await steps('i_sib'), 'the second step was never asked').toEqual([['only', 'approved']]);
      expect(await field('crm_invoice', 'i_sib')).toBe('recalled');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/its node 'boom' failed between two steps/);
      expect(await marks('i_sib')).toEqual([false]);
    });

    it('the delegating steps record the child runs they started', async () => {
      await start('parent_two_subs', 'crm_invoice', 'i_links');
      await decide('i_links', 'approve', 'approver');
      const [first] = await requestsOn('i_links');
      const root: any = await automation.getRun(String(first.record_run_id));
      const sub1 = root.steps.filter((s: any) => s.nodeId === 'sub1');
      expect(sub1.length).toBeGreaterThan(0);
      for (const s of sub1) expect(s.childRunIds).toEqual([String(first.flow_run_id)]);
      const sub2 = root.steps.find((s: any) => s.nodeId === 'sub2');
      expect(sub2.childRunIds).toHaveLength(1);
      expect(sub2.childRunIds[0]).not.toBe(String(first.flow_run_id));
      expect(root.steps.find((s: any) => s.nodeId === 'start').childRunIds).toBeUndefined();
    });

    it('a middle run, two levels down, that failed between two steps: abandoned', async () => {
      await start('root_of_middle', 'crm_invoice', 'i_mid');
      throwOn.add('boom');
      await settle(decide('i_mid', 'approve', 'approver'));
      const [first] = await requestsOn('i_mid');
      expect(await steps('i_mid')).toEqual([['only', 'approved']]);
      expect(await field('crm_invoice', 'i_mid')).toBe('recalled');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/ended failed at node 'boom', between two steps/);
    });

    it('a middle run another process is advancing: nothing is written, and the mark stays', async () => {
      await start('root_of_middle', 'crm_invoice', 'i_mid_busy');
      const [first] = await requestsOn('i_mid_busy');
      const root: any = await automation.getRun(String(first.record_run_id));
      const middle = String(root.steps.find((s: any) => s.nodeId === 'mid').childRunIds[0]);
      expect(middle).not.toBe(String(first.flow_run_id));
      const original = automation.getRun.bind(automation);
      (automation as any).getRun = async (id: string) => {
        const run: any = await original(id);
        return id === middle ? { ...run, status: 'running' } : run;
      };
      throwOn.add('boom');
      await settle(decide('i_mid_busy', 'approve', 'approver'));
      expect(await field('crm_invoice', 'i_mid_busy')).toBe('pending');
      expect(await marks('i_mid_busy')).toEqual([true]);
      expect(infos.some((m) => m.includes(`the run '${middle}' is running, so another process may be advancing it`))).toBe(true);
    });

    it('an abandoned auto-rejection sends the abandoned notice and no auto-rejected one', async () => {
      await start('spent_then_boom', 'crm_invoice', 'i_spent');
      await decide('i_spent', 'approve', 'approver');
      throwOn.add('boom');
      const second = await pendingOn('i_spent');
      notices.length = 0;
      const out: any = await svc.sendBack(String(second.id), { actorId: 'approver2' } as any, asPerson('approver2'));
      expect(out.autoRejected).toBe(true);
      expect(await field('crm_invoice', 'i_spent')).toBe('recalled');
      expect(notices.filter((n) => n.topic === 'approval.abandoned').map((n) => n.audience)).toEqual([['owner']]);
      expect(notices.some((n) => n.topic === 'approval.returned'), 'no auto-rejected notice').toBe(false);
    });
  });

  describe('the reconciler', () => {
    it('a parent run cancelled while its child\'s request is pending, which no door judged: abandoned', async () => {
      await start('sub_then_second', 'crm_invoice', 'i_cancel');
      const [child] = await requestsOn('i_cancel');
      await automation.cancelRun(String(child.record_run_id));
      await withoutDoor(() => settle(decide('i_cancel', 'approve', 'approver')));
      expect(await field('crm_invoice', 'i_cancel'), 'held: no door judged').toBe('pending');
      expect(await marks('i_cancel')).toEqual([true]);

      const out = await svc.reconcileMarkedApprovals();
      expect(out.judged).toEqual({ abandoned: 1 });
      expect(await steps('i_cancel')).toEqual([['only', 'approved']]);
      expect(await field('crm_invoice', 'i_cancel')).toBe('recalled');
      expect(await marks('i_cancel')).toEqual([false]);
      expect((await svc.reconcileMarkedApprovals()).scanned, 'nothing left to judge').toBe(0);
    });

    it('a process that died between the last decision and the write of its outcome: written in the decider\'s name', async () => {
      await start('two_step', 'crm_invoice', 'i_died');
      await decide('i_died', 'approve', 'approver');
      await withoutDoor(() => decide('i_died', 'approve', 'approver2'));
      expect(await field('crm_invoice', 'i_died')).toBe('pending');
      expect(await marks('i_died')).toEqual([false, true]);

      const writes = recordWrites('crm_invoice');
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(writes).toEqual([['approved', 'approver2']]);
      expect(await field('crm_invoice', 'i_died')).toBe('approved');
      expect(await marks('i_died')).toEqual([false, false]);
    });

    it('a refused outcome is tried again while the mark stands, noted once and told under one key', async () => {
      await start('two_step', 'crm_invoice', 'i_refuse');
      await decide('i_refuse', 'approve', 'approver');
      await withoutDoor(() => decide('i_refuse', 'approve', 'approver2'));
      const original = ql.update.bind(ql);
      let refuse = true;
      (ql as any).update = async (o: string, data: any, options?: any) => {
        if (refuse && o === 'crm_invoice' && data?.approval_status === 'approved') throw new Error('VALIDATION_FAILED: a rule of the app');
        return original(o, data, options);
      };
      (svc as any).organizationAdministrators = async () => ({ ids: ['org_admin'] });
      const keys: unknown[] = [];
      svc.attachMessaging({ emit: async (n: any) => { if (n.topic === 'approval.status_mirror_refused') keys.push([n.audience, n.dedupKey]); } } as any);
      await svc.reconcileMarkedApprovals();
      await svc.reconcileMarkedApprovals();
      expect(await field('crm_invoice', 'i_refuse')).toBe('pending');
      expect(await marks('i_refuse')).toEqual([false, true]);
      const [, last] = await requestsOn('i_refuse');
      // The notice is keyed per request and status, so the messaging service sends it once.
      expect(keys).toEqual([[['org_admin'], `approval-mirror-refused-${last.id}-approved`], [['org_admin'], `approval-mirror-refused-${last.id}-approved`]]);
      const lines = (await timeline(String(last.id))).filter(([, actor, text]) => actor === null && /could not|NOT|refused/i.test(String(text)));
      expect(lines, 'the refusal is noted on the timeline once').toHaveLength(1);

      refuse = false;
      await svc.reconcileMarkedApprovals();
      expect(await field('crm_invoice', 'i_refuse')).toBe('approved');
      expect(await marks('i_refuse')).toEqual([false, false]);
    });

    it('an approval whose field the object does not close on: the hold ends, the mark is cleared and nothing is written', async () => {
      await start('two_step', 'crm_ticket', 't_died');
      await decide('t_died', 'approve', 'approver');
      await withoutDoor(() => decide('t_died', 'approve', 'approver2'));
      expect(await field('crm_ticket', 't_died'), 'written at once, as on main').toBe('approved');
      expect(await marks('t_died')).toEqual([false, true]);

      const writes = recordWrites('crm_ticket');
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(writes).toEqual([]);
      expect(await marks('t_died')).toEqual([false, false]);
    });

    it('a record deleted in a passage: the marks are cleared once, with nothing written and no notice', async () => {
      await start('two_step', 'crm_invoice', 'i_gone');
      await decide('i_gone', 'approve', 'approver');
      await withoutDoor(() => decide('i_gone', 'approve', 'approver2'));
      await ql.delete('crm_invoice', { where: { id: 'i_gone' }, context: SYS } as any);
      expect(await read('crm_invoice', 'i_gone')).toBeUndefined();
      notices.length = 0;

      const out = await svc.reconcileMarkedApprovals();
      expect(out.deletedRecords).toBe(1);
      expect(out.judged).toEqual({});
      expect(await marks('i_gone')).toEqual([false, false]);
      expect(notices).toEqual([]);
      expect((await svc.reconcileMarkedApprovals()).scanned, 'cleared once: not scanned again').toBe(0);
    });

    it('past the age bound, a run that reports paused while its pause is gone stopped where it stood: abandoned', async () => {
      await start('two_step', 'crm_invoice', 'i_lost');
      const [first] = await requestsOn('i_lost');
      // The shape a process that died after the decision's row landed and as
      // its run's pause was consumed leaves: decided, marked, and a run that
      // reports paused with no pause.
      await ql.update('sys_approval_request', { id: first.id, status: 'approved', unjudged_since: new Date().toISOString() }, { context: SYS });
      const runId = String(first.flow_run_id);
      const suspensionOf = (automation as any).suspensionOf.bind(automation);
      (automation as any).suspensionOf = async (id: string) => (id === runId ? undefined : suspensionOf(id));
      expect((await automation.getRun(runId))?.status).toBe('paused');

      expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: cannot tell').toEqual({ undetermined: 1 });
      expect(await field('crm_invoice', 'i_lost')).toBe('pending');
      expect(await marks('i_lost')).toEqual([true]);

      await age('i_lost');
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
      expect(await field('crm_invoice', 'i_lost')).toBe('recalled');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/reports paused at a pause that is gone, so it will not go on, between two steps\./);
      expect(await marks('i_lost')).toEqual([false]);
    });

    it('past the age bound, a run parked at a subflow whose child has ended, which nothing will resume: abandoned', async () => {
      await start('sub_then_second', 'crm_invoice', 'i_orphan');
      const [child] = await requestsOn('i_orphan');
      // The child's step was decided and its run ended, and the parent was never resumed.
      await ql.update('sys_approval_request', { id: child.id, status: 'approved', unjudged_since: new Date().toISOString() }, { context: SYS });
      await automation.cancelRun(String(child.flow_run_id));
      expect((await automation.getRun(String(child.record_run_id)))?.status).toBe('paused');

      expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: the parent is parked between two steps').toEqual({ in_progress: 1 });
      expect(await marks('i_orphan')).toEqual([true]);

      await age('i_orphan');
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
      expect(await field('crm_invoice', 'i_orphan')).toBe('recalled');
      expect((await timeline(String(child.id))).at(-1)![2]).toMatch(/parked at 'sub' on a child run that has ended, so nothing will resume it, between two steps\./);
      expect(await marks('i_orphan')).toEqual([false]);
    });

    it('scans the oldest mark first and at most its limit', async () => {
      for (const id of ['i_a', 'i_b']) {
        await start('two_step', 'crm_invoice', id);
        await decide(id, 'approve', 'approver');
        await withoutDoor(() => decide(id, 'approve', 'approver2'));
      }
      await age('i_b');
      const out = await svc.reconcileMarkedApprovals({ limit: 1 });
      expect(out.scanned).toBe(1);
      expect(await field('crm_invoice', 'i_b'), 'the older mark').toBe('approved');
      expect(await field('crm_invoice', 'i_a')).toBe('pending');
    });

    it('the stranded-request report leaves a stamped request to the reconciler, and still reports an unstamped one', async () => {
      throwOn.add('boom');
      await start('boom_between', 'crm_invoice', 'i_report');
      await settle(decide('i_report', 'approve', 'approver'));
      await start('boom_between', 'crm_memo', 'm_report');
      await settle(decide('m_report', 'approve', 'approver'));
      const [stamped] = await requestsOn('i_report');
      const [unstamped] = await requestsOn('m_report');
      expect((await automation.getRun(String(stamped.flow_run_id)))?.status).toBe('failed');
      expect(stamped.between_steps_json).toBeTruthy();
      expect(unstamped.between_steps_json ?? null).toBeNull();
      const reported = (await svc.inspectStrandedRequests()).stranded.map((r: any) => String(r.requestId));
      expect(reported).toContain(String(unstamped.id));
      expect(reported).not.toContain(String(stamped.id));
    });
  });
});
