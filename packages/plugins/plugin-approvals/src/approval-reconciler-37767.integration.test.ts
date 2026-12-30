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

import { describe, it, expect, beforeEach, afterEach, onTestFinished } from 'vitest';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { RESUME_OPERATOR_ADMISSION } from '@objectstack/spec/contracts';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, MAX_PERSISTED_HISTORY_STEPS, ObjectStoreSuspendedRunStore, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService, HISTORY_STEPS_KEPT, MAX_RUNS_READ_PER_APPROVAL, RECONCILER_AGE_BOUND_MS } from './approval-service.js';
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

/** A start node whose condition never holds: the flow is skipped and starts no run. */
const GATED_START = { id: 'start', type: 'start', label: 'Start', config: { condition: '1 == 2' } };
/** The signal of an operator, who may continue a timed wait before its time. */
const OPERATOR = { [RESUME_OPERATOR_ADMISSION]: async () => true };
const WAIT = { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } };

const FLOWS = [
  // [M1] A child flow its start condition skips: the call starts no run.
  { name: 'child_gated', label: 'child_gated', type: 'autolaunched', nodes: [GATED_START, mark('noop'), END], edges: [edge('start', 'noop'), edge('noop', 'end')] },
  flow('gated_sub_between', [step('first', 'approver'), { id: 'gate', type: 'subflow', label: 'Gate', config: { flowName: 'child_gated' } }, step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'gate', 'approve'), edge('first', 'end', 'reject'), edge('gate', 'second'), ...decided('second', 'end')]),
  // [ruling A3] A child that ends before the first step opens.
  flow('child_noop', [mark('noop')], [edge('start', 'noop'), edge('noop', 'end')]),
  flow('early_sub_two_step', [{ id: 'prep', type: 'subflow', label: 'Prepare', config: { flowName: 'child_noop' } }, step('first', 'approver'), step('second', 'approver2')],
    [edge('start', 'prep'), edge('prep', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
  // [M3] A node between the two steps that fails, routed to a pause no step follows.
  flow('routed_to_wait', [step('first', 'approver'), mark('boom'), WAIT, step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'boom', 'approve'), edge('first', 'end', 'reject'), edge('boom', 'second'),
      edge('boom', 'hold', undefined, 'fault'), edge('hold', 'end'), ...decided('second', 'end')]),
  // [S3] A map item run that holds no request: its node fails before the item's step, routed to its end.
  flow('first_then_items', [step('first', 'approver'), { id: 'each', type: 'map', label: 'Each', config: { flowName: 'child_boom_then_step', collection: [1] } }],
    [edge('start', 'first'), edge('first', 'each', 'approve'), edge('first', 'end', 'reject'), edge('each', 'end')]),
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
  // ── The fixtures of the rebuild on contract review 7257527251 ──
  // A child that fails, unrouted.
  flow('child_fail', [mark('boom')], [edge('start', 'boom'), edge('boom', 'end')]),
  // The only step, then a child that fails: the run fails at `sub`, after its last step.
  flow('fail_after_last', [step('only', 'approver'), { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child_fail' } }, mark('after')],
    [edge('start', 'only'), edge('only', 'sub', 'approve'), edge('only', 'end', 'reject'), edge('sub', 'after'), edge('after', 'end')]),
  // The same, with the child's failure routed on: the run goes on along the fault edge and completes.
  flow('fault_after_last', [step('only', 'approver'), { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child_fail' } }, mark('after')],
    [edge('start', 'only'), edge('only', 'sub', 'approve'), edge('only', 'end', 'reject'), edge('sub', 'after'), edge('sub', 'after', undefined, 'fault'), edge('after', 'end')]),
  // A child between the two steps, which ends inside the passage.
  flow('sub_between', [step('first', 'approver'), { id: 'mid', type: 'subflow', label: 'Mid', config: { flowName: 'child_noop' } }, step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'mid', 'approve'), edge('first', 'end', 'reject'), edge('mid', 'second'), ...decided('second', 'end')]),
  // Two levels down: the root delegates to a middle run, which delegates the first step; the second step is the root's.
  flow('mid_one_step', [{ id: 'inner', type: 'subflow', label: 'Inner', config: { flowName: 'child_one_step' } }], [edge('start', 'inner'), edge('inner', 'end')]),
  flow('root_mid_then_second', [{ id: 'mid', type: 'subflow', label: 'Middle', config: { flowName: 'mid_one_step' } }, step('second', 'approver2')],
    [edge('start', 'mid'), edge('mid', 'second'), ...decided('second', 'end')]),
  // A root above the two sibling children: the middle run ends over a child the plugin may not have read.
  flow('root_of_two_subs', [{ id: 'mid', type: 'subflow', label: 'Middle', config: { flowName: 'parent_two_subs' } }], [edge('start', 'mid'), edge('mid', 'end')]),
  // A map whose two items are not records. An earlier version started each on the parent's record (`earlierItems`).
  flow('first_then_two_items', [step('first', 'approver'), { id: 'each', type: 'map', label: 'Each', config: { flowName: 'child_boom_then_step', collection: [1, 2] } }],
    [edge('start', 'first'), edge('first', 'each', 'approve'), edge('first', 'end', 'reject'), edge('each', 'end')]),
  // ── The fixtures of the rework on contract review 7266979193 ──
  // A map whose items are records, between two steps: each item's step is an approval of the item's own record.
  flow('first_then_records', [step('first', 'approver'),
    { id: 'each', type: 'map', label: 'Each', config: { flowName: 'child_one_step', collection: [{ id: 'm_line_1' }, { id: 'm_line_2' }], itemObject: 'crm_memo' } },
    step('second', 'approver2')],
  [edge('start', 'first'), edge('first', 'each', 'approve'), edge('first', 'end', 'reject'), edge('each', 'second'), ...decided('second', 'end')]),
  // The only step, then a map of one item more than the engine names on a step; the items are not records.
  flow('only_then_fan', [step('only', 'approver'),
    { id: 'fan', type: 'map', label: 'Fan', config: { flowName: 'child_noop', collection: Array.from({ length: 201 }, (_, i) => i) } }],
  [edge('start', 'only'), edge('only', 'fan', 'approve'), edge('only', 'end', 'reject'), edge('fan', 'end')]),
  // A child between the two steps, one of whose nodes carries the id of the parent's last step.
  flow('child_named_final', [mark('final')], [edge('start', 'final'), edge('final', 'end')]),
  flow('gate_sub_final', [step('gate', 'approver'), { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child_named_final' } }, step('final', 'approver2')],
    [edge('start', 'gate'), edge('gate', 'sub', 'approve'), edge('gate', 'end', 'reject'), edge('sub', 'final'), ...decided('final', 'end')]),
  // ── The fixture of the patch on delta review 7269135624 ──
  // A wait between the two steps that outlasts the age bound by design, then a node before the second step.
  flow('wait_between', [step('first', 'approver'), WAIT, mark('probe'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'hold', 'approve'), edge('first', 'end', 'reject'), edge('hold', 'probe'), edge('probe', 'second'), ...decided('second', 'end')]),
];

describe('[ADR-0162 item 8] the door reads every run, and the reconciler judges what no door did', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  /** Nodes of type `mark` that throw, by id. */
  let throwOn: Set<string>;
  /** What runs while a node of type `mark` executes, by id: inside the passage that reached it. */
  let during: Map<string, () => Promise<void>>;
  /** What each `read` node saw on the record's field. */
  let seen: unknown[];
  let notices: Array<{ topic: string; audience: string[] }>;
  let infos: string[];

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    throwOn = new Set();
    during = new Map();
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
        await during.get(node.id)?.();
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
  /** Start the items of a map that are no records on the record of the batch, as versions did that handed it on. */
  const earlierItems = (object: string, id: string) => {
    const execute = automation.execute.bind(automation);
    (automation as any).execute = async (name: string, context: any) =>
      execute(name, context?.$parentMapNode && !context.record ? { ...context, object, record: await read(object, id) } : context);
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
      (svc as any).holders.organizationAdministrators = async () => ({ ids: ['org_admin'] });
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

    it('scans the oldest mark first, and at most its limit in each of its two windows', async () => {
      for (const id of ['i_a', 'i_b']) {
        await start('two_step', 'crm_invoice', id);
        await decide(id, 'approve', 'approver');
        await withoutDoor(() => decide(id, 'approve', 'approver2'));
      }
      await age('i_b');
      const out = await svc.reconcileMarkedApprovals({ limit: 1 });
      expect(out.scanned).toBeLessThanOrEqual(2);
      expect(await field('crm_invoice', 'i_b'), 'the older mark').toBe('approved');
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

      // [S4] A returned request of a stamped approval (a send-back sets no
      // mark, and no judgement places it) is reported as before.
      await ql.update('sys_approval_request', { id: stamped.id, status: 'returned' }, { context: SYS });
      const again = (await svc.inspectStrandedRequests()).stranded.map((r: any) => String(r.requestId));
      expect(again).toContain(String(stamped.id));
    });

    it('[S2] marks that stay cannot hold the head of the scan: a newer approval is still judged', async () => {
      // Two approvals that stay in progress, oldest, and a newer one that a process left unjudged.
      for (const id of ['i_hold_a', 'i_hold_b']) {
        await start('sub_then_second', 'crm_invoice', id);
        const [child] = await requestsOn(id);
        await ql.update('sys_approval_request', { id: child.id, status: 'approved', unjudged_since: new Date(Date.now() - 1000).toISOString() }, { context: SYS });
      }
      await start('two_step', 'crm_invoice', 'i_new');
      await decide('i_new', 'approve', 'approver');
      await withoutDoor(() => decide('i_new', 'approve', 'approver2'));
      for (let pass = 0; pass < 3 && (await field('crm_invoice', 'i_new')) !== 'approved'; pass++) {
        await svc.reconcileMarkedApprovals({ limit: 1 });
      }
      expect(await field('crm_invoice', 'i_new')).toBe('approved');
      expect(await marks('i_hold_a'), 'still in progress').toEqual([true]);
    });
  });

  describe('the rulings on #37767 piece 4 (A3 and B2: one rule), and the fixes of 7255916895', () => {
    /** Runs whose history the engine no longer holds: `getRun` answers no row. */
    let trimmed: Set<string>;
    let storeDown: Set<string>;
    beforeEach(() => {
      trimmed = new Set();
      storeDown = new Set();
      const original = automation.getRun.bind(automation);
      (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
        if (storeDown.has(id)) {
          if (options?.strict) throw new Error('the run store did not answer');
          return null;
        }
        return trimmed.has(id) ? null : original(id, options);
      };
      (svc as any).holders.organizationAdministrators = async () => ({ ids: ['org_admin'] });
    });
    /** The decision is recorded, and the process stops before the run is resumed. */
    const withoutResume = async <T>(fn: () => Promise<T>): Promise<T> => {
      const resume = (svc as any).runs.resumeRecordedOutcome;
      (svc as any).runs.resumeRecordedOutcome = async () => { throw new Error('the process stopped'); };
      try { return await fn(); } finally { (svc as any).runs.resumeRecordedOutcome = resume; }
    };
    const kept = (r: any) => JSON.parse(String(r.node_config_json ?? '{}')).__runsRead;
    const notified = (topic: string) => notices.filter((n) => n.topic === topic).map((n) => n.audience);

    it('[M1] a subflow its child flow skipped names no run, and the approval finishes at the door', async () => {
      await start('gated_sub_between', 'crm_invoice', 'i_gated');
      await decide('i_gated', 'approve', 'approver');
      await decide('i_gated', 'approve', 'approver2');
      const [first] = await requestsOn('i_gated');
      const root: any = await automation.getRun(String(first.record_run_id));
      expect(root.steps.find((s: any) => s.nodeId === 'gate').childRunIds).toBeUndefined();
      expect(await field('crm_invoice', 'i_gated')).toBe('approved');
      expect(await marks('i_gated')).toEqual([false, false]);
    });

    it('[M3] a failure between two steps routed to a pause no step follows: abandoned, not finished', async () => {
      await start('routed_to_wait', 'crm_invoice', 'i_wait');
      throwOn.add('boom');
      await decide('i_wait', 'approve', 'approver');
      const [first] = await requestsOn('i_wait');
      expect((await automation.getRun(String(first.flow_run_id)))?.status, 'parked at the pause').toBe('paused');
      expect(await steps('i_wait')).toEqual([['first', 'approved']]);
      expect(await field('crm_invoice', 'i_wait')).toBe('recalled');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/its node 'boom' failed between two steps/);
    });

    it('[S3] a map item run that holds no request, whose node failed before its step: abandoned', async () => {
      await start('first_then_items', 'crm_invoice', 'i_items');
      throwOn.add('boom');
      await decide('i_items', 'approve', 'approver');
      expect(await steps('i_items')).toEqual([['first', 'approved']]);
      expect(await field('crm_invoice', 'i_items')).toBe('recalled');
    });

    it('[A3] a child that ended before the first step is kept as read: its trimmed history does not hold the approval', async () => {
      await start('early_sub_two_step', 'crm_invoice', 'i_early');
      const [first] = await requestsOn('i_early');
      const root: any = await automation.getRun(String(first.record_run_id));
      const child = String(root.steps.find((s: any) => s.nodeId === 'prep').childRunIds[0]);
      await decide('i_early', 'approve', 'approver');
      const [, second] = await requestsOn('i_early');
      expect(kept(second)?.ended, 'kept as the next request opened').toContain(child);
      trimmed.add(child);
      await decide('i_early', 'approve', 'approver2');
      expect(await field('crm_invoice', 'i_early'), 'written at the door').toBe('approved');
      expect(await marks('i_early')).toEqual([false, false]);
    });

    it('[A3] a refused outcome tried again after the run that carries the record was trimmed: written, not held', async () => {
      await start('two_step', 'crm_invoice', 'i_retry');
      await decide('i_retry', 'approve', 'approver');
      const original = ql.update.bind(ql);
      let refuse = true;
      (ql as any).update = async (o: string, data: any, options?: any) => {
        if (refuse && o === 'crm_invoice' && data?.approval_status === 'approved') throw new Error('VALIDATION_FAILED: a rule of the app');
        return original(o, data, options);
      };
      await decide('i_retry', 'approve', 'approver2');
      expect(await field('crm_invoice', 'i_retry')).toBe('pending');
      const [, last] = await requestsOn('i_retry');
      expect(kept(last)?.ended, 'the door kept the run it read to its end').toContain(String(last.record_run_id));
      trimmed.add(String(last.record_run_id));
      refuse = false;
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(await field('crm_invoice', 'i_retry')).toBe('approved');
    });

    it('[A3] a run with no row after the last decision: within the bound held, past it written, and the administrators are told', async () => {
      await start('two_step', 'crm_invoice', 'i_norow');
      await decide('i_norow', 'approve', 'approver');
      await withoutDoor(() => decide('i_norow', 'approve', 'approver2'));
      const [, last] = await requestsOn('i_norow');
      trimmed.add(String(last.record_run_id));
      notices.length = 0;

      expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: cannot tell').toEqual({ undetermined: 1 });
      expect(await field('crm_invoice', 'i_norow')).toBe('pending');
      expect(await marks('i_norow')).toEqual([false, true]);

      await age('i_norow');
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(await field('crm_invoice', 'i_norow'), 'the last step: its decision stands').toBe('approved');
      expect(await marks('i_norow')).toEqual([false, false]);
      expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
    });

    it('[A3] a run with no row after a step a later step follows: past the bound, abandoned', async () => {
      await start('two_step', 'crm_invoice', 'i_norow_mid');
      await settle(withoutResume(() => decide('i_norow_mid', 'approve', 'approver')));
      const [first] = await requestsOn('i_norow_mid');
      trimmed.add(String(first.record_run_id));
      expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: cannot tell').toEqual({ undetermined: 1 });
      await age('i_norow_mid');
      notices.length = 0;
      expect((await svc.reconcileMarkedApprovals()).judged, 'past the bound, and the judgement before read the same').toEqual({ abandoned: 1 });
      expect(await steps('i_norow_mid'), 'the decision stays on its request').toEqual([['first', 'approved']]);
      expect(await field('crm_invoice', 'i_norow_mid')).toBe('recalled');
      expect(notified('approval.abandoned')).toEqual([['owner']]);
      expect(notified('approval.flow_not_continued')).toEqual([]);
    });

    it('[A3] a store that does not answer is not a run with no row: held at any age', async () => {
      await start('two_step', 'crm_invoice', 'i_down');
      await decide('i_down', 'approve', 'approver');
      await withoutDoor(() => decide('i_down', 'approve', 'approver2'));
      const [, last] = await requestsOn('i_down');
      storeDown.add(String(last.record_run_id));
      await age('i_down');
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ undetermined: 1 });
      expect(await field('crm_invoice', 'i_down')).toBe('pending');
      expect(await marks('i_down')).toEqual([false, true]);
    });

    it('[B2] a decision whose run was never resumed, at a step a later step follows: past the bound abandoned, and the run cancelled', async () => {
      await start('two_step', 'crm_invoice', 'i_parked');
      await settle(withoutResume(() => decide('i_parked', 'approve', 'approver')));
      const [first] = await requestsOn('i_parked');
      expect((await automation.getRun(String(first.flow_run_id)))?.status).toBe('paused');
      expect(await field('crm_invoice', 'i_parked'), 'held at the door').toBe('pending');
      expect(await marks('i_parked')).toEqual([true]);

      expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: the run may still be resumed').toEqual({ undetermined: 1 });
      expect(await marks('i_parked')).toEqual([true]);

      await age('i_parked');
      notices.length = 0;
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
      expect(await steps('i_parked'), 'the decision stays on its request').toEqual([['first', 'approved']]);
      expect(await field('crm_invoice', 'i_parked')).toBe('recalled');
      expect(await marks('i_parked')).toEqual([false]);
      expect(notified('approval.abandoned')).toEqual([['owner']]);
      expect((await automation.getRun(String(first.flow_run_id)))?.status, 'nothing resumes it').toBe('cancelled');
      expect((await timeline(String(first.id))).at(-1)![2]).toMatch(/still parked at the step 'first' its decision was recorded on/);
    });

    it('[B2] a decision whose run was never resumed, at the last step: past the bound written, the administrators told, and the pause left', async () => {
      await start('two_step', 'crm_invoice', 'i_parked_last');
      await decide('i_parked_last', 'approve', 'approver');
      await settle(withoutResume(() => decide('i_parked_last', 'approve', 'approver2')));
      const [, last] = await requestsOn('i_parked_last');
      expect(await field('crm_invoice', 'i_parked_last'), 'held at the door').toBe('pending');
      expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });

      await age('i_parked_last');
      notices.length = 0;
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(await field('crm_invoice', 'i_parked_last')).toBe('approved');
      expect(await marks('i_parked_last')).toEqual([false, false]);
      expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
      expect(notified('approval.abandoned')).toEqual([]);
      expect((await automation.getRun(String(last.flow_run_id)))?.status, 'the pause is left for an operator').toBe('paused');
    });

    describe('the rebuild on contract review 7257527251: the kept reading is safe to judge from', () => {
      /** Flows whose runs have no row from the start: trimmed before the plugin read them. */
      let trimmedFlows: Set<string>;
      /** Flows for whose runs the run store does not answer. */
      let downFlows: Set<string>;
      beforeEach(() => {
        trimmedFlows = new Set();
        downFlows = new Set();
        const original = automation.getRun.bind(automation);
        (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
          const run: any = await original(id, options);
          const name = String(run?.flowName ?? '');
          if (run && downFlows.has(name)) {
            if (options?.strict) throw new Error('the run store did not answer');
            return null;
          }
          return run && trimmedFlows.has(name) ? null : run;
        };
      });
      const statusOf = async (runId: unknown) => (await automation.getRun(String(runId)))?.status;
      const lastLine = async (requestId: unknown) => String((await timeline(String(requestId))).at(-1)![2]);
      /** The summary the engine folds from a whole step log: one execution for each step. */
      const folded = (steps: any[]) => ({
        selected: 0, acted: 0, skipped: 0,
        nodes: steps.map((s) => ({ nodeId: s.nodeId, nodeType: s.nodeType ?? 'script', status: 'success', runs: 1, failures: 0, skipped: 0 })),
      });
      /** Refuse the mirror's write of `approved` on the invoice while `on()` holds. */
      const refuseApproved = (on: () => boolean) => {
        const original = ql.update.bind(ql);
        (ql as any).update = async (o: string, data: any, options?: any) => {
          if (on() && o === 'crm_invoice' && data?.approval_status === 'approved') throw new Error('VALIDATION_FAILED: a rule of the app');
          return original(o, data, options);
        };
      };

      it('[M4] a sibling child whose read threw at the door is read on the next pass: abandoned, not finished', async () => {
        await start('parent_two_subs', 'crm_invoice', 'i_m4_throw');
        throwOn.add('boom');
        downFlows.add('child_boom_then_step');
        await decide('i_m4_throw', 'approve', 'approver');
        const [first] = await requestsOn('i_m4_throw');
        expect(await statusOf(first.record_run_id), 'the carrying run completed').toBe('completed');
        expect(await field('crm_invoice', 'i_m4_throw'), 'the door cannot tell').toBe('pending');
        expect(await marks('i_m4_throw')).toEqual([true]);

        downFlows.clear();
        expect((await svc.reconcileMarkedApprovals()).judged, 'the store answers now: the sibling is read').toEqual({ abandoned: 1 });
        expect(await steps('i_m4_throw'), 'the second step was never asked').toEqual([['only', 'approved']]);
        expect(await field('crm_invoice', 'i_m4_throw')).toBe('recalled');
        expect(await lastLine(first.id)).toMatch(/its node 'boom' failed between two steps/);
        expect(await marks('i_m4_throw')).toEqual([false]);
      });

      it('[M4] a child with no row under a run that ended at its step: nothing is written within the bound on any pass; past it, the one rule and the notice', async () => {
        await start('fail_after_last', 'crm_invoice', 'i_m4_norow');
        throwOn.add('boom');
        trimmedFlows.add('child_fail');
        await settle(decide('i_m4_norow', 'approve', 'approver'));
        const [only] = await requestsOn('i_m4_norow');
        expect(await statusOf(only.record_run_id), 'the run failed at the child\'s step').toBe('failed');
        expect(await field('crm_invoice', 'i_m4_norow'), 'the door cannot tell').toBe('pending');
        notices.length = 0;

        for (const pass of ['the next pass', 'the pass after it']) {
          expect((await svc.reconcileMarkedApprovals()).judged, `${pass}, within the bound`).toEqual({ undetermined: 1 });
          expect(await field('crm_invoice', 'i_m4_norow'), pass).toBe('pending');
          expect(await marks('i_m4_norow'), pass).toEqual([true]);
        }
        expect(notified('approval.flow_not_continued')).toEqual([]);

        await age('i_m4_norow');
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', 'i_m4_norow'), 'the last step: its decision stands').toBe('approved');
        expect(await marks('i_m4_norow')).toEqual([false]);
        expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
      });

      it('[M4] past the 200 runs one judgement reads: cannot tell, and the next pass reads on to the failure the first never reached', async () => {
        await start('two_step', 'crm_invoice', 'i_m4_cap');
        await decide('i_m4_cap', 'approve', 'approver');
        await withoutDoor(() => decide('i_m4_cap', 'approve', 'approver2'));
        const [, last] = await requestsOn('i_m4_cap');
        const rootId = String(last.record_run_id);
        // A double of the run store for a tree the engine does not build
        // cheaply: the run that carries the record names 250 child runs, each
        // completed, and the last holds a failure the flow routed between two
        // steps (matched by its node id, as a run of an unknown flow is).
        const fan = Array.from({ length: 250 }, (_, i) => `run_fan_${i}`);
        const at = new Date().toISOString();
        const real = automation.getRun.bind(automation);
        (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
          if (id === rootId) {
            const run: any = await real(id, options);
            return { ...run, steps: [...run.steps, { nodeId: 'fan', nodeType: 'subflow', status: 'success', startedAt: at, childRunIds: fan }] };
          }
          const i = fan.indexOf(id);
          if (i < 0) return real(id, options);
          const steps = i === fan.length - 1 ? [{ nodeId: 'first', nodeType: 'mark', status: 'failure', startedAt: at }] : [];
          return {
            id, flowName: 'fan_child', status: 'completed', startedAt: at, completedAt: at,
            trigger: { object: 'crm_invoice', recordId: 'i_m4_cap' }, steps, summary: folded(steps),
          };
        };

        expect((await svc.reconcileMarkedApprovals()).judged, 'the first 200 runs').toEqual({ undetermined: 1 });
        expect(await field('crm_invoice', 'i_m4_cap')).toBe('pending');
        expect(await marks('i_m4_cap')).toEqual([false, true]);

        expect((await svc.reconcileMarkedApprovals()).judged, 'the runs past them').toEqual({ abandoned: 1 });
        expect(await field('crm_invoice', 'i_m4_cap')).toBe('recalled');
        expect(await lastLine(last.id)).toMatch(/its node 'first' failed between two steps/);
      });

      it('[M4] a run in progress beside a sibling that failed: in progress, and once it has ended the sibling still counts', async () => {
        await start('two_step', 'crm_invoice', 'i_m4_wait');
        await decide('i_m4_wait', 'approve', 'approver');
        await withoutDoor(() => decide('i_m4_wait', 'approve', 'approver2'));
        const [, last] = await requestsOn('i_m4_wait');
        const rootId = String(last.record_run_id);
        // A double of the run store, as in the case of the 200 runs: the run
        // that carries the record names two child runs. The first is parked
        // between two steps (matched by its node id, as a run of an unknown
        // flow is); the second ended with a failure the flow routed there.
        const at = new Date().toISOString();
        const child = { flowName: 'fan_child', startedAt: at, trigger: { object: 'crm_invoice', recordId: 'i_m4_wait' } };
        let waiting = true;
        const real = automation.getRun.bind(automation);
        (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
          if (id === rootId) {
            const run: any = await real(id, options);
            return { ...run, steps: [...run.steps, { nodeId: 'fan', nodeType: 'subflow', status: 'success', startedAt: at, childRunIds: ['run_wait', 'run_done'] }] };
          }
          if (id === 'run_wait') {
            return waiting ? { id, ...child, status: 'paused', steps: [] } : { id, ...child, status: 'completed', completedAt: at, steps: [], summary: folded([]) };
          }
          if (id === 'run_done') {
            const steps = [{ nodeId: 'first', nodeType: 'mark', status: 'failure', startedAt: at }];
            return { id, ...child, status: 'completed', completedAt: at, steps, summary: folded(steps) };
          }
          return real(id, options);
        };
        const parkedAt = automation.suspensionOf.bind(automation);
        (automation as any).suspensionOf = async (id: string) => (id === 'run_wait'
          ? (waiting ? { nodeId: 'first', flowName: 'fan_child' } : undefined)
          : parkedAt(id));

        expect((await svc.reconcileMarkedApprovals()).judged, 'a run is parked between two steps').toEqual({ in_progress: 1 });
        expect(await field('crm_invoice', 'i_m4_wait')).toBe('pending');

        waiting = false;
        expect((await svc.reconcileMarkedApprovals()).judged, 'it ended: the sibling that failed is not skipped').toEqual({ abandoned: 1 });
        expect(await field('crm_invoice', 'i_m4_wait')).toBe('recalled');
        expect(await lastLine(last.id)).toMatch(/its node 'first' failed between two steps/);
      });

      it('[M4] a run read to its end over a child not read yet, whose own row is gone by the next pass, is not taken as passed', async () => {
        await start('root_of_two_subs', 'crm_invoice', 'i_m4_owed');
        throwOn.add('boom');
        downFlows.add('child_boom_then_step');
        await decide('i_m4_owed', 'approve', 'approver');
        const [first] = await requestsOn('i_m4_owed');
        expect(await statusOf(first.record_run_id), 'the root went on past the middle run and completed').toBe('completed');
        expect(await field('crm_invoice', 'i_m4_owed'), 'the door cannot tell').toBe('pending');

        // The store answers again, and the middle run's row is gone: the
        // root's log says it went on past it, but the plugin read that run
        // and knows a child of it was never read.
        downFlows.clear();
        trimmedFlows.add('parent_two_subs');
        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });
        expect(await field('crm_invoice', 'i_m4_owed')).toBe('pending');
        expect(await marks('i_m4_owed')).toEqual([true]);

        await age('i_m4_owed');
        expect((await svc.reconcileMarkedApprovals()).judged, 'placed by the step last decided, which a step can follow').toEqual({ abandoned: 1 });
        expect(await field('crm_invoice', 'i_m4_owed')).toBe('recalled');
      });

      it('[S1] a decision in a child run whose parent is parked at its subflow between two steps: held within the bound, past it abandoned, and both runs cancelled', async () => {
        await start('sub_then_second', 'crm_invoice', 'i_s1');
        await settle(withoutResume(() => decide('i_s1', 'approve', 'approver')));
        const [child] = await requestsOn('i_s1');
        expect(String(child.flow_run_id)).not.toBe(String(child.record_run_id));
        expect(await statusOf(child.flow_run_id), 'the child is parked at its decided step').toBe('paused');
        expect(await statusOf(child.record_run_id), 'the parent is parked at its subflow').toBe('paused');
        expect(await field('crm_invoice', 'i_s1'), 'held at the door').toBe('pending');
        expect(await marks('i_s1')).toEqual([true]);

        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: the run may still be resumed').toEqual({ undetermined: 1 });
        expect(await marks('i_s1')).toEqual([true]);

        await age('i_s1');
        notices.length = 0;
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
        expect(await steps('i_s1'), 'the decision stays on its request').toEqual([['only', 'approved']]);
        expect(await field('crm_invoice', 'i_s1')).toBe('recalled');
        expect(await marks('i_s1')).toEqual([false]);
        expect(notified('approval.abandoned')).toEqual([['owner']]);
        expect(await lastLine(child.id)).toMatch(/still parked at the step 'only' its decision was recorded on/);
        expect(await statusOf(child.flow_run_id), 'nothing resumes the child').toBe('cancelled');
        expect(await statusOf(child.record_run_id), 'nor the parent that waited on it').toBe('cancelled');
        expect((await svc.reconcileMarkedApprovals()).scanned, 'nothing left to judge').toBe(0);
      });

      it('[S1] the same two levels down: the walk reaches the decided step through both parked runs', async () => {
        await start('root_mid_then_second', 'crm_invoice', 'i_s1_deep');
        await settle(withoutResume(() => decide('i_s1_deep', 'approve', 'approver')));
        const [child] = await requestsOn('i_s1_deep');
        const root: any = await automation.getRun(String(child.record_run_id));
        const middle = String(root.steps.find((s: any) => s.nodeId === 'mid').childRunIds[0]);
        expect(middle).not.toBe(String(child.flow_run_id));
        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });

        await age('i_s1_deep');
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
        expect(await field('crm_invoice', 'i_s1_deep')).toBe('recalled');
        expect(await marks('i_s1_deep')).toEqual([false]);
        expect([await statusOf(child.flow_run_id), await statusOf(middle), await statusOf(child.record_run_id)]).toEqual(['cancelled', 'cancelled', 'cancelled']);
      });

      it('[S1, N8] the same under a map whose item an earlier version started on the batch\'s record: the batch above the item run is cancelled with it, and no later item opens', async () => {
        earlierItems('crm_invoice', 'i_n8');
        await start('first_then_two_items', 'crm_invoice', 'i_n8');
        await decide('i_n8', 'approve', 'approver');
        await settle(withoutResume(() => decide('i_n8', 'approve', 'approver2')));
        const [, item] = await requestsOn('i_n8');
        expect(String(item.flow_run_id)).not.toBe(String(item.record_run_id));
        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });

        await age('i_n8');
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
        expect(await field('crm_invoice', 'i_n8')).toBe('recalled');
        expect(await statusOf(item.flow_run_id), 'the item run').toBe('cancelled');
        expect(await statusOf(item.record_run_id), 'the batch that waited on it').toBe('cancelled');
        expect(await steps('i_n8'), 'the second item\'s step never opens on a record that was put back').toEqual([['first', 'approved'], ['second', 'approved']]);
      });

      it('[S7 point 1] a door that leaves the next request pending still reads the runs it can reach, and keeps them', async () => {
        await start('sub_between', 'crm_invoice', 'i_s7_door');
        await decide('i_s7_door', 'approve', 'approver');
        const [first, second] = await requestsOn('i_s7_door');
        expect(second.status).toBe('pending');
        const root: any = await automation.getRun(String(first.record_run_id));
        const child = String(root.steps.find((s: any) => s.nodeId === 'mid').childRunIds[0]);
        // The child ended inside the passage: no opening could read it (the
        // run that was being advanced had not logged its step yet), and the
        // door that left the second request pending did.
        expect(kept(second)?.ended, 'kept at the door').toContain(child);
      });

      it('[S7 point 2] a child whose row is gone before any read, under a run that went on past its step, is passed: finished at the door, with no notice', async () => {
        trimmedFlows.add('child_noop');
        await start('early_sub_two_step', 'crm_invoice', 'i_s7_passed');
        await decide('i_s7_passed', 'approve', 'approver');
        notices.length = 0;
        await decide('i_s7_passed', 'approve', 'approver2');
        expect(await field('crm_invoice', 'i_s7_passed'), 'written at the door').toBe('approved');
        expect(await marks('i_s7_passed')).toEqual([false, false]);
        expect(notified('approval.flow_not_continued')).toEqual([]);
        expect((await svc.reconcileMarkedApprovals()).scanned, 'nothing left to judge').toBe(0);
      });

      it('[S7, the failure route] a run that went on along a fault edge did not go on past the step: its child with no row is held, then placed', async () => {
        await start('fault_after_last', 'crm_invoice', 'i_s7_fault');
        throwOn.add('boom');
        trimmedFlows.add('child_fail');
        await decide('i_s7_fault', 'approve', 'approver');
        const [only] = await requestsOn('i_s7_fault');
        const root: any = await automation.getRun(String(only.record_run_id));
        expect(root.status, 'the failure was routed, and the run completed').toBe('completed');
        expect(root.steps.find((s: any) => s.nodeId === 'sub').status).toBe('failure');
        expect(await field('crm_invoice', 'i_s7_fault'), 'not passed: the door cannot tell').toBe('pending');
        expect(await marks('i_s7_fault')).toEqual([true]);
        notices.length = 0;

        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });
        expect(await field('crm_invoice', 'i_s7_fault')).toBe('pending');

        await age('i_s7_fault');
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', 'i_s7_fault')).toBe('approved');
        expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
      });

      it('[S7 point 2, its edge] a run still parked at the step that names a child did not go on past it, whatever it logged after', async () => {
        await start('two_step', 'crm_invoice', 'i_s7_parked');
        await decide('i_s7_parked', 'approve', 'approver');
        await withoutDoor(() => decide('i_s7_parked', 'approve', 'approver2'));
        const [, last] = await requestsOn('i_s7_parked');
        const rootId = String(last.record_run_id);
        // A double of the run store for a shape the engine logs in an order
        // a fixture cannot fix: after the last step the run is parked at a
        // `subflow` no step follows, on a child with no row, and a step on
        // another branch of the flow was logged after the visit that parked it.
        const at = new Date().toISOString();
        const real = automation.getRun.bind(automation);
        (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
          if (id === 'run_tail_child') return null;
          if (id !== rootId) return real(id, options);
          const run: any = await real(id, options);
          return {
            ...run, status: 'paused', completedAt: undefined,
            steps: [...run.steps,
              { nodeId: 'tail_sub', nodeType: 'subflow', status: 'success', startedAt: at, childRunIds: ['run_tail_child'] },
              { nodeId: 'tail_note', nodeType: 'script', status: 'success', startedAt: at }],
          };
        };
        const parkedAt = automation.suspensionOf.bind(automation);
        (automation as any).suspensionOf = async (id: string) => (id === rootId
          ? { nodeId: 'tail_sub', flowName: 'two_step', correlation: 'subflow:run_tail_child' }
          : parkedAt(id));

        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: no run speaks for the child').toEqual({ undetermined: 1 });
        expect(await field('crm_invoice', 'i_s7_parked')).toBe('pending');
        expect(await marks('i_s7_parked')).toEqual([false, true]);

        await age('i_s7_parked');
        notices.length = 0;
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', 'i_s7_parked')).toBe('approved');
        expect(notified('approval.flow_not_continued'), 'the one rule, with its notice').toEqual([['org_admin']]);
      });

      it('[M5] a map step that started more item runs than it names: cannot tell, held to the bound and then placed; its log speaks for no run it names', async () => {
        await start('two_step', 'crm_invoice', 'i_m5_trunc');
        await decide('i_m5_trunc', 'approve', 'approver');
        await withoutDoor(() => decide('i_m5_trunc', 'approve', 'approver2'));
        const [, last] = await requestsOn('i_m5_trunc');
        const rootId = String(last.record_run_id);
        // A double of the run store: after the last step the run went through
        // a `map` whose step carries the engine's mark that it started more
        // item runs than it names (`childRunIdsTruncated`, ruling 7258590209),
        // and on to its end. One of the two item runs it names has no row.
        const at = new Date().toISOString();
        const real = automation.getRun.bind(automation);
        (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
          if (id === 'run_item_gone') return null;
          if (id === 'run_item_0') {
            return { id, flowName: 'fan_child', status: 'completed', startedAt: at, completedAt: at, trigger: { object: 'crm_invoice', recordId: 'i_m5_trunc' }, steps: [], summary: folded([]) };
          }
          if (id !== rootId) return real(id, options);
          const run: any = await real(id, options);
          const steps = [...run.steps,
            { nodeId: 'fan', nodeType: 'map', status: 'success', startedAt: at, childRunIds: ['run_item_0', 'run_item_gone'], childRunIdsTruncated: true },
            { nodeId: 'tail', nodeType: 'script', status: 'success', startedAt: at }];
          return { ...run, steps, summary: folded(steps) };
        };

        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: the item runs the step does not name cannot be read').toEqual({ undetermined: 1 });
        expect(await field('crm_invoice', 'i_m5_trunc')).toBe('pending');
        expect(await marks('i_m5_trunc')).toEqual([false, true]);
        const read = kept((await requestsOn('i_m5_trunc')).at(-1));
        expect(read.ended, 'a truncated step does not speak for an item run with no row').not.toContain('run_item_gone');
        expect(read.ended, 'and its run is not done with').not.toContain(rootId);
        expect(read.open).toContain(rootId);

        await age('i_m5_trunc');
        notices.length = 0;
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', 'i_m5_trunc')).toBe('approved');
        expect(notified('approval.flow_not_continued'), 'placed by the step last decided, with its notice').toEqual([['org_admin']]);
      });

      it.each([
        ['cut short', 'cut', (steps: any[]) => steps.slice(1)],
        ['stored as null', 'null', () => [] as any[]],
      ])('[M5] a step log the history row %s: cannot tell, held to the bound and then placed', async (_how, tag, stored) => {
        const id = `i_m5_${tag}`;
        await start('two_step', 'crm_invoice', id);
        await decide(id, 'approve', 'approver');
        await withoutDoor(() => decide(id, 'approve', 'approver2'));
        const [, last] = await requestsOn(id);
        const rootId = String(last.record_run_id);
        // The run's summary still counts every step it logged; the row keeps fewer.
        const real = automation.getRun.bind(automation);
        (automation as any).getRun = async (runId: string, options?: { strict?: boolean }) => {
          const run: any = await real(runId, options);
          return runId === rootId && run ? { ...run, steps: stored(run.steps), summary: folded(run.steps) } : run;
        };

        expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });
        expect(await field('crm_invoice', id)).toBe('pending');
        expect(await marks(id)).toEqual([false, true]);

        await age(id);
        notices.length = 0;
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', id)).toBe('approved');
        expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
      });

      it('[S6] a note another writer leaves on the request between the reading and the kept write survives it', async () => {
        await start('parent_two_subs', 'crm_invoice', 'i_s6');
        throwOn.add('boom');
        downFlows.add('child_boom_then_step');
        const original = ql.update.bind(ql);
        let landed = false;
        (ql as any).update = async (o: string, data: any, options?: any) => {
          if (!landed && o === 'sys_approval_request' && typeof data?.node_config_json === 'string' && data.node_config_json.includes('"__runsRead"')) {
            landed = true;
            // The kept reading is on its way to the row. Before it lands,
            // another writer puts its notes on the same snapshot.
            const [row] = await requestsOn('i_s6');
            await original('sys_approval_request', {
              id: row.id,
              node_config_json: JSON.stringify({
                ...JSON.parse(String(row.node_config_json)),
                __laterStepNotOpened: { node: 'second', at: new Date().toISOString(), reason: 'no approver' },
                __strandedContinuation: { decision: 'approve' },
              }),
            }, { context: SYS });
          }
          return original(o, data, options);
        };
        await decide('i_s6', 'approve', 'approver');
        expect(landed, 'the door kept what it read').toBe(true);
        const [row] = await requestsOn('i_s6');
        const snapshot = JSON.parse(String(row.node_config_json));
        expect(snapshot.__laterStepNotOpened?.node, 'the note that a later step could not open').toBe('second');
        expect(snapshot.__strandedContinuation, 'the journal of a failed resume').toEqual({ decision: 'approve' });
        expect(snapshot.__runsRead?.ended, 'and the reading is kept beside them').toContain(String(row.flow_run_id));
      });

      it('[S6] a note that lands while the runs are being read is the judgement\'s: abandoned, not finished', async () => {
        await start('two_step', 'crm_invoice', 'i_s6_late');
        await decide('i_s6_late', 'approve', 'approver');
        const original = automation.getRun.bind(automation);
        let landed = false;
        (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
          if (!landed && options?.strict) {
            landed = true;
            // The judgement has read the request and is reading its runs.
            // The passage of another process notes that the step after the
            // last decision could not open, as `noteLaterStepNotOpened` does.
            const row = (await requestsOn('i_s6_late')).at(-1)!;
            await ql.update('sys_approval_request', {
              id: row.id,
              node_config_json: JSON.stringify({
                ...JSON.parse(String(row.node_config_json)),
                __laterStepNotOpened: { node: 'third', at: new Date().toISOString(), reason: 'no approver' },
              }),
            }, { context: SYS });
          }
          return original(id, options);
        };
        notices.length = 0;
        await decide('i_s6_late', 'approve', 'approver2');
        expect(landed, 'the door read the runs').toBe(true);
        expect(await steps('i_s6_late')).toEqual([['first', 'approved'], ['second', 'approved']]);
        expect(await field('crm_invoice', 'i_s6_late'), 'a later step could not open: the record is not closed').toBe('recalled');
        expect(await marks('i_s6_late')).toEqual([false, false]);
        expect(notified('approval.abandoned')).toEqual([['owner']]);
        const last = (await requestsOn('i_s6_late')).at(-1)!;
        expect(await lastLine(last.id)).toMatch(/its step 'third' could not open \(no approver\)/);
      });

      it('[S8] a refused outcome at a last step that was placed sends no notice that the flow did not go on; the pass on which the write lands sends it', async () => {
        await start('two_step', 'crm_invoice', 'i_s8');
        await decide('i_s8', 'approve', 'approver');
        await settle(withoutResume(() => decide('i_s8', 'approve', 'approver2')));
        await age('i_s8');
        let refuse = true;
        refuseApproved(() => refuse);
        notices.length = 0;

        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', 'i_s8'), 'the write was refused').toBe('pending');
        expect(await marks('i_s8')).toEqual([false, true]);
        expect(notified('approval.status_mirror_refused'), 'the refusal is told').toEqual([['org_admin']]);
        expect(notified('approval.flow_not_continued'), 'no outcome, no notice').toEqual([]);

        refuse = false;
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
        expect(await field('crm_invoice', 'i_s8')).toBe('approved');
        expect(await marks('i_s8')).toEqual([false, false]);
        expect(notified('approval.flow_not_continued'), 'with the outcome').toEqual([['org_admin']]);
      });

      it('[N9] where nothing was held back, a placed approval leaves a line in the log; nothing is written, told or cancelled', async () => {
        await start('two_step', 'crm_ticket', 't_n9');
        await settle(withoutResume(() => decide('t_n9', 'approve', 'approver')));
        const [first] = await requestsOn('t_n9');
        await age('t_n9');
        infos.length = 0;
        notices.length = 0;
        const writes = recordWrites('crm_ticket');
        expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ ended: 1 });
        expect(await marks('t_n9')).toEqual([false]);
        expect(writes).toEqual([]);
        expect(notices).toEqual([]);
        expect(await statusOf(first.flow_run_id), 'the pause is left').toBe('paused');
        expect(infos.filter((m) => m.includes('crm_ticket/t_n9')), 'what the reconciler concluded is in the log').toHaveLength(1);
      });

      describe('the rework on contract review 7266979193: a tree one judgement cannot read has an end, and a map of records is placed', () => {
        const at = new Date().toISOString();
        /** A run of a double that reached its end, on the record `record`. */
        const ended = (id: string, record: string, steps: any[] = []) => ({
          id, flowName: 'fan_child', status: 'completed', startedAt: at, completedAt: at,
          trigger: { object: 'crm_invoice', recordId: record }, steps, summary: folded(steps),
        });
        /** A `map` step that names the item runs `ids`. */
        const fan = (node: string, ids: string[]) => ({ nodeId: node, nodeType: 'map', status: 'success', startedAt: at, childRunIds: ids });
        const ids = (prefix: string) => Array.from({ length: 200 }, (_, i) => `${prefix}_${i}`);
        /**
         * A double of the run store over the real one, for trees the engine
         * does not build cheaply: the run that carries the record logs
         * `rootSteps` after its own (and reads as `root` says), and `runs`
         * answers for the runs those steps name.
         */
        const tree = (rootId: string, rootSteps: any[], runs: (id: string) => unknown, root: Record<string, unknown> = {}) => {
          const real = automation.getRun.bind(automation);
          (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
            if (id === rootId) {
              const run: any = await real(id, options);
              return { ...run, ...root, steps: [...run.steps, ...rootSteps] };
            }
            const run = runs(id);
            return run === undefined ? real(id, options) : run;
          };
        };
        /** An item run that is not a record's, and called a `subflow`; and the run that `subflow` started. */
        const itemsThatDelegate = (record: string) => (id: string) => {
          const [, kind, i] = /^run_(item|below)_(\d+)$/.exec(id) ?? [];
          if (kind === 'item') return ended(id, record, [{ nodeId: 'sub', nodeType: 'subflow', status: 'success', startedAt: at, childRunIds: [`run_below_${i}`] }]);
          return kind === 'below' ? ended(id, record) : undefined;
        };
        const keptOn = async (id: string) => kept((await requestsOn(id)).at(-1));
        /** The item run the batch of `first_then_records` waits on. */
        const itemOf = async (batch: string) => String((await automation.suspensionOf(batch))?.correlation ?? '').replace(/^map:/, '');
        const seedLines = async () => { for (const id of ['m_line_1', 'm_line_2']) await seed('crm_memo', id); };

        it('[S11] a map of 200 items that are not records, each calling a subflow: no judgement can keep a run, so the approval is held within the bound and placed past it', async () => {
          await start('two_step', 'crm_invoice', 'i_s11_deep');
          await decide('i_s11_deep', 'approve', 'approver');
          await withoutDoor(() => decide('i_s11_deep', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_s11_deep');
          // After the last step the run went through a `map` of 200 items
          // that are not records, and on to its end; each item run called a
          // `subflow`. One judgement reads the run and 199 item runs, and no
          // run an item started: no run is read to its end with every run
          // below it, so nothing is kept as ended, on any pass.
          tree(String(last.record_run_id), [fan('fan', ids('run_item'))], itemsThatDelegate('i_s11_deep'));
          notices.length = 0;

          for (const pass of ['the first pass', 'the pass after it']) {
            expect((await svc.reconcileMarkedApprovals()).judged, `${pass}, within the bound`).toEqual({ undetermined: 1 });
            expect(await field('crm_invoice', 'i_s11_deep'), pass).toBe('pending');
            expect(await marks('i_s11_deep'), pass).toEqual([false, true]);
          }
          expect((await keptOn('i_s11_deep')).ended, 'no run was read to its end with every run below it').toEqual([]);

          await age('i_s11_deep');
          expect((await svc.reconcileMarkedApprovals()).judged, 'past the bound: a tree the walk cannot finish is placed').toEqual({ finished: 1 });
          expect(await field('crm_invoice', 'i_s11_deep'), 'the last step: its decision stands').toBe('approved');
          expect(await marks('i_s11_deep')).toEqual([false, false]);
          expect(notified('approval.flow_not_continued'), 'placed by the step last decided, with its notice').toEqual([['org_admin']]);
          expect((await svc.reconcileMarkedApprovals()).scanned, 'nothing left to judge').toBe(0);
        });

        it('[S11] two map steps of 200 record items after the decision: past the bound the judgements read on while each keeps more runs, and the one that can keep no more places the approval', async () => {
          await start('two_step', 'crm_invoice', 'i_s11_wide');
          await decide('i_s11_wide', 'approve', 'approver');
          await withoutDoor(() => decide('i_s11_wide', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_s11_wide');
          // After the last step the run went through two `map` steps of 200
          // items each, every item a record of its own, and on to its end:
          // 401 runs, where one judgement reads 200 and the kept list holds 200.
          tree(String(last.record_run_id), [fan('fan_a', ids('run_a')), fan('fan_b', ids('run_b'))],
            (id) => (/^run_[ab]_\d+$/.test(id) ? ended(id, `line_of_${id}`) : undefined));
          // No door judged, and the first judgement comes past the bound.
          await age('i_s11_wide');
          notices.length = 0;

          expect((await svc.reconcileMarkedApprovals()).judged, 'it keeps 199 item runs, so the next judgement reads on').toEqual({ undetermined: 1 });
          expect((await keptOn('i_s11_wide')).ended).toHaveLength(199);
          expect((await svc.reconcileMarkedApprovals()).judged, 'it keeps one more, and the kept list is full').toEqual({ undetermined: 1 });
          expect((await keptOn('i_s11_wide')).ended).toHaveLength(200);
          expect(await field('crm_invoice', 'i_s11_wide')).toBe('pending');
          expect(notified('approval.flow_not_continued')).toEqual([]);

          expect((await svc.reconcileMarkedApprovals()).judged, 'it can keep no more: the tree cannot be finished, and is placed').toEqual({ finished: 1 });
          expect(await field('crm_invoice', 'i_s11_wide')).toBe('approved');
          expect(await marks('i_s11_wide')).toEqual([false, false]);
          expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
        });

        it('[S11] a parked run whose child the judgement did not get to says nothing: the tree is placed all the same', async () => {
          await start('two_step', 'crm_invoice', 'i_s11_parked');
          await decide('i_s11_parked', 'approve', 'approver');
          await withoutDoor(() => decide('i_s11_parked', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_s11_parked');
          const rootId = String(last.record_run_id);
          // The tree of the first case, still in flight: after its last step
          // the run is parked at the `map` (a node no step follows) on item
          // 198, and that item run is parked between two steps (matched by
          // its node id, as a run of an unknown flow is) on a child run. One
          // judgement reads the run and items 0 to 198, and not that child.
          const delegating = itemsThatDelegate('i_s11_parked');
          tree(rootId, [fan('fan', ids('run_item'))], (id) => (id === 'run_item_198'
            ? { id, flowName: 'fan_child', status: 'paused', startedAt: at, trigger: { object: 'crm_invoice', recordId: 'i_s11_parked' }, steps: [] }
            : delegating(id)), { status: 'paused', completedAt: undefined });
          const parkedAt = automation.suspensionOf.bind(automation);
          (automation as any).suspensionOf = async (id: string) => {
            if (id === rootId) return { nodeId: 'fan', flowName: 'two_step', correlation: 'map:run_item_198' };
            return id === 'run_item_198' ? { nodeId: 'first', flowName: 'fan_child', correlation: 'subflow:run_waited_on' } : parkedAt(id);
          };
          notices.length = 0;

          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });
          expect(await marks('i_s11_parked')).toEqual([false, true]);

          await age('i_s11_parked');
          expect((await svc.reconcileMarkedApprovals()).judged, 'past the bound: placed, not in progress for good').toEqual({ finished: 1 });
          expect(await field('crm_invoice', 'i_s11_parked')).toBe('approved');
          expect(await marks('i_s11_parked')).toEqual([false, false]);
          expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
        });

        it('[S11] a reading that cannot be kept does not read on: past the bound the approval is placed at once', async () => {
          await start('two_step', 'crm_invoice', 'i_s11_unkept');
          await decide('i_s11_unkept', 'approve', 'approver');
          await withoutDoor(() => decide('i_s11_unkept', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_s11_unkept');
          // The tree of two map steps, whose first reading keeps 199 item runs.
          tree(String(last.record_run_id), [fan('fan_a', ids('run_a')), fan('fan_b', ids('run_b'))],
            (id) => (/^run_[ab]_\d+$/.test(id) ? ended(id, `line_of_${id}`) : undefined));
          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: the tree is too large to read, and what was read is kept').toEqual({ undetermined: 1 });
          expect((await keptOn('i_s11_unkept')).ended).toHaveLength(199);
          await age('i_s11_unkept');
          // From here the store refuses the kept reading, on every try: a
          // judgement that reads on would find the next one where it is itself.
          const update = ql.update.bind(ql);
          (ql as any).update = async (o: string, data: any, options?: any) => {
            if (o === 'sys_approval_request' && String(data?.node_config_json ?? '').includes('__runsRead')) throw new Error('the store refused the write');
            return update(o, data, options);
          };
          notices.length = 0;

          expect((await svc.reconcileMarkedApprovals()).judged, 'what it read is not on the request, so it does not wait for a next reading').toEqual({ finished: 1 });
          expect((await keptOn('i_s11_unkept')).ended, 'the one run more it read to its end was not kept').toHaveLength(199);
          expect(await field('crm_invoice', 'i_s11_unkept')).toBe('approved');
          expect(await marks('i_s11_unkept')).toEqual([false, false]);
          expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
        });

        it('[S11] the child a parked run waits on is read before the runs beside it: in a tree too large to read, a child that is in progress still says so', async () => {
          await start('two_step', 'crm_invoice', 'i_s11_live');
          await decide('i_s11_live', 'approve', 'approver');
          await withoutDoor(() => decide('i_s11_live', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_s11_live');
          const rootId = String(last.record_run_id);
          // The run that carries the record is parked between two steps on a
          // child run, after a `map` of 200 items that each called a
          // `subflow`; the child it waits on is parked between two steps in
          // its own right (matched by its node id, as a run of an unknown
          // flow is). No step names that child, so the walk learns of it
          // from the pause alone.
          const delegating = itemsThatDelegate('i_s11_live');
          tree(rootId, [fan('fan', ids('run_item'))], (id) => (id === 'run_waited_on'
            ? { id, flowName: 'fan_child', status: 'paused', startedAt: at, trigger: { object: 'crm_invoice', recordId: 'i_s11_live' }, steps: [] }
            : delegating(id)), { status: 'paused', completedAt: undefined });
          const parkedAt = automation.suspensionOf.bind(automation);
          (automation as any).suspensionOf = async (id: string) => {
            if (id === rootId) return { nodeId: 'first', flowName: 'two_step', correlation: 'subflow:run_waited_on' };
            return id === 'run_waited_on' ? { nodeId: 'first', flowName: 'fan_child' } : parkedAt(id);
          };
          await age('i_s11_live');
          notices.length = 0;

          for (const pass of ['the first pass', 'the pass after it']) {
            expect((await svc.reconcileMarkedApprovals()).judged, `${pass}, past the bound`).toEqual({ in_progress: 1 });
            expect(await field('crm_invoice', 'i_s11_live'), pass).toBe('pending');
            expect(await marks('i_s11_live'), pass).toEqual([false, true]);
          }
          expect(notified('approval.flow_not_continued')).toEqual([]);
        });

        it('[S12] a run parked at a map whose items are records, on an item run that has ended: past the bound nothing will resume it, and the approval is over', async () => {
          await seedLines();
          await start('first_then_records', 'crm_ticket', 't_s12');
          // The first step is decided, and the batch starts its first item,
          // whose step is an approval of the item's own record. No door
          // judges: the process stops there.
          await withoutDoor(() => decide('t_s12', 'approve', 'approver'));
          const [first] = await requestsOn('t_s12');
          const batch = String(first.record_run_id);
          const item = await itemOf(batch);
          expect((await automation.getRun(item) as any)?.trigger, 'the item run carries a record of its own').toMatchObject({ object: 'crm_memo', recordId: 'm_line_1' });
          // The item run ends, and nothing resumes the batch.
          await automation.cancelRun(item);
          expect([await statusOf(item), await statusOf(batch)]).toEqual(['cancelled', 'paused']);
          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: the engine may still be resuming the batch').toEqual({ in_progress: 1 });
          expect(await marks('t_s12')).toEqual([true]);

          await age('t_s12');
          expect((await svc.reconcileMarkedApprovals()).judged, 'the batch is parked between two steps on a run that has ended, as the judgement before read it').toEqual({ ended: 1 });
          expect(await marks('t_s12'), 'the ticket closes on another field, so nothing was held back: the hold ends').toEqual([false]);
          expect(await steps('t_s12'), 'the decision stays on its request').toEqual([['first', 'approved']]);
          expect((await svc.reconcileMarkedApprovals()).scanned, 'nothing left to judge').toBe(0);
        });

        it('[S12] an item run that has not ended is not kept as ended: the batch waits on it past the bound, and goes on when the item is decided', async () => {
          await seedLines();
          await start('first_then_records', 'crm_ticket', 't_s12_live');
          await decide('t_s12_live', 'approve', 'approver');
          const [first] = await requestsOn('t_s12_live');
          const item = await itemOf(String(first.record_run_id));
          expect(await statusOf(item), 'the item waits for its own approval').toBe('paused');
          // The door read the item run: it carries another record, and it has not ended.
          expect(kept(first)?.ended ?? [], 'not kept as ended').not.toContain(item);
          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ in_progress: 1 });

          await age('t_s12_live');
          expect((await svc.reconcileMarkedApprovals()).judged, 'past the bound, the item is still being approved').toEqual({ in_progress: 1 });
          expect(await marks('t_s12_live')).toEqual([true]);

          // Each item's own approval is decided: the batch goes on to the next item, and after the last to the second step.
          await decide('m_line_1', 'approve', 'approver');
          await decide('m_line_2', 'approve', 'approver');
          expect(await steps('t_s12_live')).toEqual([['first', 'approved'], ['second', 'pending']]);
          expect(kept((await requestsOn('t_s12_live')).at(-1))?.ended, 'an item run that ended is kept').toContain(item);
        });

        it('[S12] as a request opens, an item run of another record that has not ended is not kept as ended either', async () => {
          await start('two_step', 'crm_invoice', 'i_s12_open');
          const [first] = await requestsOn('i_s12_open');
          // A double of the run store: before its second step the run went
          // through a `map` whose one item is a record of its own, and that
          // item run has not ended.
          tree(String(first.record_run_id), [fan('each', ['run_of_a_line'])], (id) => (id === 'run_of_a_line'
            ? { id, flowName: 'fan_child', status: 'paused', startedAt: at, trigger: { object: 'crm_memo', recordId: 'm_line_9' }, steps: [] }
            : undefined));

          // The second step opens, and its request keeps what the plugin can read; the door then reads again.
          await decide('i_s12_open', 'approve', 'approver');
          const [, second] = await requestsOn('i_s12_open');
          expect(second.status).toBe('pending');
          expect(kept(second)?.ended ?? [], 'neither the opening nor the door kept it').not.toContain('run_of_a_line');
        });

        it('[N20] the step last decided is placed in its own flow: a node of another flow of the set that carries its id does not answer for it', async () => {
          await start('gate_sub_final', 'crm_invoice', 'i_n20');
          await decide('i_n20', 'approve', 'approver');
          await withoutDoor(() => decide('i_n20', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_n20');
          expect(await statusOf(last.record_run_id), 'the run went on to its end').toBe('completed');
          // The set names the child's node `final`, which stands between the
          // two steps, and not the parent's step of that id, which is the last.
          const stamp = JSON.parse(String(last.between_steps_json));
          expect(stamp).toContainEqual({ flow: 'child_named_final', node: 'final' });
          expect(stamp).not.toContainEqual({ flow: 'gate_sub_final', node: 'final' });
          expect(last.process_name, 'the request records the flow its step stands in').toBe('flow:gate_sub_final');

          // No door judged, and the run that carries the record has no row any more.
          trimmed.add(String(last.record_run_id));
          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: cannot tell').toEqual({ undetermined: 1 });
          await age('i_n20');
          notices.length = 0;
          expect((await svc.reconcileMarkedApprovals()).judged, 'placed by its last step: no step can follow it').toEqual({ finished: 1 });
          expect(await field('crm_invoice', 'i_n20')).toBe('approved');
          expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
        });

        it('[N21] the number of steps the plugin takes the engine to keep of a long log is the engine\'s', () => {
          expect(HISTORY_STEPS_KEPT).toBe(MAX_PERSISTED_HISTORY_STEPS);
        });

        it('[N22] the runs kept as open seed the next reading: a failure below one is found though the run above it has no row left', async () => {
          await start('root_of_two_subs', 'crm_invoice', 'i_n22_seed');
          throwOn.add('boom');
          downFlows.add('child_boom_then_step');
          await decide('i_n22_seed', 'approve', 'approver');
          const [first] = await requestsOn('i_n22_seed');
          const root: any = await automation.getRun(String(first.record_run_id));
          const middle = String(root.steps.find((s: any) => s.nodeId === 'mid').childRunIds[0]);
          expect(await field('crm_invoice', 'i_n22_seed'), 'the door cannot tell').toBe('pending');
          expect([...kept(first).open].sort(), 'the root and the middle run ended over a child that was not read').toEqual([String(first.record_run_id), middle].sort());

          // The store answers again, and the root's row is gone: only the
          // kept reading still leads to the middle run and the child below it.
          downFlows.clear();
          trimmedFlows.add('root_of_two_subs');
          expect((await svc.reconcileMarkedApprovals()).judged, 'the middle run is read from the kept reading').toEqual({ abandoned: 1 });
          expect(await field('crm_invoice', 'i_n22_seed')).toBe('recalled');
          expect(await marks('i_n22_seed')).toEqual([false]);
        });

        it('[M5, N22] a marked step that carries no list, as a history row whose links were shed: cannot tell, held to the bound and then placed', async () => {
          await start('two_step', 'crm_invoice', 'i_m5_shed');
          await decide('i_m5_shed', 'approve', 'approver');
          await withoutDoor(() => decide('i_m5_shed', 'approve', 'approver2'));
          const [, last] = await requestsOn('i_m5_shed');
          const rootId = String(last.record_run_id);
          // A double of the run store: after the last step the run went
          // through a `map` whose step carries the engine's mark and no list.
          const real = automation.getRun.bind(automation);
          (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => {
            const run: any = await real(id, options);
            if (id !== rootId || !run) return run;
            const all = [...run.steps, { nodeId: 'fan', nodeType: 'map', status: 'success', startedAt: at, childRunIdsTruncated: true }];
            return { ...run, steps: all, summary: folded(all) };
          };
          notices.length = 0;

          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });
          expect(await field('crm_invoice', 'i_m5_shed')).toBe('pending');
          expect((await keptOn('i_m5_shed')).ended, 'its run is not done with').not.toContain(rootId);

          await age('i_m5_shed');
          expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
          expect(await field('crm_invoice', 'i_m5_shed')).toBe('approved');
          expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
        });

        /**
         * [#41669] The terminal history writes of the runs a case started, held
         * until they have landed. The engine writes a finished run's history row
         * without awaiting it (`ObjectStoreSuspendedRunStore.recordTerminal`: its
         * one caller, the terminal arm of `recordLog`, does not await it), so
         * the rows of 201 item runs, and the per-flow prune each one runs, were
         * still landing when the case below returned: 1178 ms of them, idle,
         * after its last line. They landed in the next case's `beforeEach`,
         * which vitest clocks at 10 s: on Test Core that hook timed out once the
         * case before it had taken 37 s. A case pays for the work it starts, in
         * its own clock. The store is the engine's own; the hold only counts
         * the writes it is asked for and returns each one unchanged.
         *
         * Measured on 4 vCPU under twenty-four CPU-bound busy loops, the full
         * file: before, this case 35.2 s and the two cases after it 4.5 s and
         * 4.3 s (1.1-1.9 s for the rest); with the hold, this case 46.1 s and
         * 46.0 s, the two after it 1.5 s. Most of the held work is the prune:
         * 202 terminal writes ran 6888 deletes of history rows, of which 103
         * removed a row and 6785 answered RECORD_NOT_FOUND (sibling prunes
         * over one overflow read). That cost is the store's, not this file's.
         */
        const holdTerminalWrites = () => {
          const proto = ObjectStoreSuspendedRunStore.prototype;
          const recordTerminal = proto.recordTerminal;
          const pending = new Set<Promise<void>>();
          let asked = 0;
          proto.recordTerminal = function (this: ObjectStoreSuspendedRunStore, record: Parameters<typeof recordTerminal>[0]) {
            const write = recordTerminal.call(this, record);
            asked++;
            pending.add(write);
            void write.then(() => pending.delete(write), () => pending.delete(write));
            return write;
          };
          onTestFinished(() => { proto.recordTerminal = recordTerminal; });
          return {
            /** Every write asked for so far has landed (or failed); a write one of them leads to is waited on too. */
            landed: async () => { while (pending.size > 0) await Promise.allSettled([...pending]); },
            asked: () => asked,
          };
        };

        it('[M5, N21, N22] on the real engine, a map of 201 items: its step names as many item runs as one judgement reads and is marked, so the approval is held and then placed', async () => {
          const writes = holdTerminalWrites();
          await start('only_then_fan', 'crm_invoice', 'i_m5_real');
          await decide('i_m5_real', 'approve', 'approver');
          const [only] = await requestsOn('i_m5_real');
          const rootId = String(only.record_run_id);
          const root: any = await automation.getRun(rootId);
          expect(root.status, 'the run went through the map to its end').toBe('completed');
          const fanStep = root.steps.find((s: any) => s.nodeId === 'fan');
          expect(fanStep.childRunIds, 'the engine names on one step as many child runs as one judgement reads').toHaveLength(MAX_RUNS_READ_PER_APPROVAL);
          expect(fanStep.childRunIdsTruncated, 'and marks the step that started more').toBe(true);
          expect(await field('crm_invoice', 'i_m5_real'), 'the door cannot tell').toBe('pending');
          expect(await marks('i_m5_real')).toEqual([true]);
          notices.length = 0;

          expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound').toEqual({ undetermined: 1 });
          const read = await keptOn('i_m5_real');
          expect(read.ended, 'every item run the step names was read to its end').toEqual(expect.arrayContaining(fanStep.childRunIds));
          expect(read.ended, 'the run that carries the record is not done with: the item run its step does not name was never read').not.toContain(rootId);
          expect(await field('crm_invoice', 'i_m5_real')).toBe('pending');

          await age('i_m5_real');
          expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
          expect(await field('crm_invoice', 'i_m5_real'), 'the last step: its decision stands').toBe('approved');
          expect(await marks('i_m5_real')).toEqual([false]);
          expect(notified('approval.flow_not_continued'), 'placed by the step last decided, with its notice').toEqual([['org_admin']]);
          // [#41669] The history of the 201 item runs lands here, not in the next case's hook.
          expect(writes.asked(), 'the item runs wrote their history through the store the hold counts').toBeGreaterThanOrEqual(201);
          await writes.landed();
          // 201 runs of the child flow through the real engine and its store:
          // well over the default timeout on a loaded runner (12 s measured in CI,
          // 37 s on PR #41631's shard before the hold above).
        }, 60_000);

        // Every case below drives the real engine and store (CPU, no real wait): 7.9 s and 14.2 s measured on a loaded CI shard vs the 5 s default (#41505).
        describe('the patch on delta review 7269135624: past the bound, a run is placed only once two judgements in a row read it the same', { timeout: 60_000 }, () => {
          // An object that closes on its approval field admits no pause
          // between two steps (the opening check refuses the flow), so the
          // approvals that wait there by design are those that hold nothing
          // back: a ticket, which closes on another field.
          it('[S14] a run the engine is resuming past the bound is not placed: its approval waited longer than the bound between two steps, by design', async () => {
            await start('wait_between', 'crm_ticket', 't_s14_live');
            await decide('t_s14_live', 'approve', 'approver');
            const [first] = await requestsOn('t_s14_live');
            const runId = String(first.record_run_id);
            expect((await automation.suspensionOf(runId))?.nodeId, 'parked at the wait, between the two steps').toBe('hold');
            expect(await marks('t_s14_live')).toEqual([true]);
            // The wait outlasts the bound, and a sweep in that time reads the run as in progress.
            await age('t_s14_live');
            expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ in_progress: 1 });

            // The wait ends and the engine resumes the run. The sweep of
            // another process reads the run inside that passage: its pause is
            // consumed, and it has not parked again.
            let inside: unknown;
            during.set('probe', async () => {
              const readAs = [(await automation.getRun(runId))?.status, (await automation.suspensionOf(runId))?.nodeId];
              const judged = (await svc.reconcileMarkedApprovals()).judged;
              inside = { readAs, judged, marks: await marks('t_s14_live') };
            });
            await automation.resume(runId, OPERATOR);
            // [#38708] The engine reports the run it is advancing as running,
            // which the plugin cannot tell at any age.
            expect(inside, 'inside the passage the run reports running with its pause gone, and the judgement cannot tell').toEqual({
              readAs: ['running', undefined], judged: { undetermined: 1 }, marks: [true],
            });
            expect(await steps('t_s14_live'), 'the run went on to its second step').toEqual([['first', 'approved'], ['second', 'pending']]);
            expect(await marks('t_s14_live'), 'the opening of the second step answers the mark of the first, as any opening does').toEqual([false, false]);
            expect((await svc.reconcileMarkedApprovals()).scanned, 'the approval is in its second step: nothing is left to judge').toBe(0);
          });

          // [#38708, N30 of contract review 7270552441] Two judgements in a
          // row that both fall inside one passage of the run: before the
          // engine reported the run it advances, both read it as paused with
          // its pause gone, and the second placed it.
          it('[#38708] a resume held open across two judgements is not placed: the engine reports the run it is advancing as running', async () => {
            await start('wait_between', 'crm_ticket', 't_38708_held');
            await decide('t_38708_held', 'approve', 'approver');
            const [first] = await requestsOn('t_38708_held');
            const runId = String(first.record_run_id);
            await age('t_38708_held');
            expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ in_progress: 1 });

            const inside: unknown[] = [];
            during.set('probe', async () => {
              for (let i = 0; i < 2; i++) {
                const readAs = [(await automation.getRun(runId))?.status, (await automation.getRun(runId, { strict: true }))?.status];
                inside.push({ readAs, judged: (await svc.reconcileMarkedApprovals()).judged, marks: await marks('t_38708_held') });
              }
            });
            await automation.resume(runId, OPERATOR);
            expect(inside, 'both judgements inside the passage read the run as running and cannot tell; nothing is placed').toEqual([
              { readAs: ['running', 'running'], judged: { undetermined: 1 }, marks: [true] },
              { readAs: ['running', 'running'], judged: { undetermined: 1 }, marks: [true] },
            ]);
            expect(await steps('t_38708_held'), 'the run went on to its second step').toEqual([['first', 'approved'], ['second', 'pending']]);
            const after = await automation.getRun(runId);
            expect(after?.status, 'parked again at the second step: the run reads paused once more').toBe('paused');
          });

          it('[S14] a run with no row on one judgement and back on the next is not placed; one that stays without a row is placed by the judgement after', async () => {
            await start('wait_between', 'crm_ticket', 't_s14_norow');
            await decide('t_s14_norow', 'approve', 'approver');
            const [first] = await requestsOn('t_s14_norow');
            const runId = String(first.record_run_id);
            await age('t_s14_norow');
            expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ in_progress: 1 });

            // A process that does not hold the run reads no row for it while another advances it.
            trimmed.add(runId);
            expect((await svc.reconcileMarkedApprovals()).judged, 'the first judgement to read no row cannot tell').toEqual({ undetermined: 1 });
            expect(await marks('t_s14_norow')).toEqual([true]);
            trimmed.delete(runId);
            expect((await svc.reconcileMarkedApprovals()).judged, 'the run is back, parked between two steps').toEqual({ in_progress: 1 });

            // The row goes again and stays gone: the judgement that reads it
            // so starts over, and the one after it places the run.
            trimmed.add(runId);
            expect((await svc.reconcileMarkedApprovals()).judged, 'read so anew: the earlier reading does not count').toEqual({ undetermined: 1 });
            expect(await marks('t_s14_norow')).toEqual([true]);
            expect((await svc.reconcileMarkedApprovals()).judged, 'read the same twice in a row: the hold ends').toEqual({ ended: 1 });
            expect(await marks('t_s14_norow')).toEqual([false]);
          });

          it('[S14] where the approval holds a decision back, the judgement that first reads a run as stopped past the bound writes nothing, and the next one puts the record back', async () => {
            await start('two_step', 'crm_invoice', 'i_s14_held');
            const [first] = await requestsOn('i_s14_held');
            // Decided, marked, and a run that reports paused with no pause;
            // no judgement read it before the bound passed.
            await ql.update('sys_approval_request', { id: first.id, status: 'approved', unjudged_since: new Date().toISOString() }, { context: SYS });
            const runId = String(first.flow_run_id);
            const suspensionOf = (automation as any).suspensionOf.bind(automation);
            (automation as any).suspensionOf = async (id: string) => (id === runId ? undefined : suspensionOf(id));
            await age('i_s14_held');
            notices.length = 0;

            expect((await svc.reconcileMarkedApprovals()).judged, 'the first judgement to read it so').toEqual({ undetermined: 1 });
            expect(await field('crm_invoice', 'i_s14_held'), 'nothing is put back').toBe('pending');
            expect(await marks('i_s14_held')).toEqual([true]);
            expect(notified('approval.abandoned'), 'and nobody is told to submit again').toEqual([]);

            expect((await svc.reconcileMarkedApprovals()).judged, 'read the same twice in a row').toEqual({ abandoned: 1 });
            expect(await field('crm_invoice', 'i_s14_held')).toBe('recalled');
            expect(await marks('i_s14_held')).toEqual([false]);
          });

          it('[S14] a judgement whose reading cannot be kept leaves nothing for the next to stand on: the approval is held until one is kept, and placed by the judgement after', async () => {
            await start('two_step', 'crm_invoice', 'i_s14_unkept');
            await decide('i_s14_unkept', 'approve', 'approver');
            await withoutDoor(() => decide('i_s14_unkept', 'approve', 'approver2'));
            const [, last] = await requestsOn('i_s14_unkept');
            trimmed.add(String(last.record_run_id));
            await age('i_s14_unkept');
            const update = ql.update.bind(ql);
            let refuse = true;
            (ql as any).update = async (o: string, data: any, options?: any) => {
              if (refuse && o === 'sys_approval_request' && String(data?.node_config_json ?? '').includes('__runsRead')) throw new Error('the store refused the write');
              return update(o, data, options);
            };
            notices.length = 0;

            for (const pass of ['the first judgement', 'the one after it']) {
              expect((await svc.reconcileMarkedApprovals()).judged, `${pass}: what it read is not on the request`).toEqual({ undetermined: 1 });
              expect(await keptOn('i_s14_unkept'), pass).toBeUndefined();
              expect(await field('crm_invoice', 'i_s14_unkept'), pass).toBe('pending');
            }
            refuse = false;
            expect((await svc.reconcileMarkedApprovals()).judged, 'the reading is kept').toEqual({ undetermined: 1 });
            expect((await keptOn('i_s14_unkept')).stood, 'with the state it read, and the run').toEqual([`no_row ${String(last.record_run_id)}`]);
            expect((await svc.reconcileMarkedApprovals()).judged, 'read the same twice in a row').toEqual({ finished: 1 });
            expect(await field('crm_invoice', 'i_s14_unkept')).toBe('approved');
            expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
          });

          it('[S14] a batch over records parked on an item that has just ended is not placed by the first judgement that reads it so, and goes on when the engine resumes it', async () => {
            await seedLines();
            await start('first_then_records', 'crm_ticket', 't_s14');
            await withoutDoor(() => decide('t_s14', 'approve', 'approver'));
            const [first] = await requestsOn('t_s14');
            const batch = String(first.record_run_id);
            const item = await itemOf(batch);
            // The item waits for its own approval longer than the bound.
            await age('t_s14');
            expect((await svc.reconcileMarkedApprovals()).judged, 'the item has not ended').toEqual({ in_progress: 1 });

            // The item's run ends, and the engine has not resumed the batch yet.
            await automation.cancelRun(item);
            expect([await statusOf(item), await statusOf(batch)]).toEqual(['cancelled', 'paused']);
            expect((await svc.reconcileMarkedApprovals()).judged, 'the first judgement to read the item as ended does not place the batch').toEqual({ in_progress: 1 });
            expect(await marks('t_s14')).toEqual([true]);

            // The engine resumes the batch, which goes on to its next item.
            await automation.resume(batch, OPERATOR);
            const next = await itemOf(batch);
            expect(next, 'the batch waits on another item').not.toBe(item);
            expect(await statusOf(next)).toBe('paused');
            expect(await marks('t_s14'), 'the approval is still held').toEqual([true]);

            // That item ends in turn before a judgement comes. The batch is
            // parked on a run that has ended, as the judgement before read
            // it; but on another run, so it is read anew.
            await automation.cancelRun(next);
            expect((await svc.reconcileMarkedApprovals()).judged, 'parked on another item that has ended: not the state read before').toEqual({ in_progress: 1 });
            expect(await marks('t_s14')).toEqual([true]);
            // Nothing resumes the batch this time, and the judgement after reads the same.
            expect((await svc.reconcileMarkedApprovals()).judged, 'read the same twice in a row: the hold ends').toEqual({ ended: 1 });
            expect(await marks('t_s14')).toEqual([false]);
          });

          it('[S14] a run parked at the step of a request that is still open has not stopped there: what is read while the request is open does not stand once it is decided', async () => {
            await start('two_step', 'crm_invoice', 'i_s14_open');
            // The door after the first decision reads the runs with the second request open.
            await decide('i_s14_open', 'approve', 'approver');
            const [, open] = await requestsOn('i_s14_open');
            expect([open.status, kept(open)?.stood], 'read with the request open: no state is kept').toEqual(['pending', undefined]);
            // The second step is decided, and the process stops before its
            // run is resumed and before the door judges.
            await withoutDoor(() => settle(withoutResume(() => decide('i_s14_open', 'approve', 'approver2'))));
            const [, last] = await requestsOn('i_s14_open');
            expect([last.status, (await automation.suspensionOf(String(last.flow_run_id)))?.nodeId], 'decided, and its run still parked at its step').toEqual(['approved', 'second']);
            expect(kept(last)?.stood, 'nothing read while it was open is kept as a state').toBeUndefined();
            await age('i_s14_open');
            notices.length = 0;

            expect((await svc.reconcileMarkedApprovals()).judged, 'the first judgement to read the run as stopped at its own step').toEqual({ undetermined: 1 });
            expect(await field('crm_invoice', 'i_s14_open')).toBe('pending');
            expect((await svc.reconcileMarkedApprovals()).judged, 'read the same twice in a row: placed by its last step').toEqual({ finished: 1 });
            expect(await field('crm_invoice', 'i_s14_open')).toBe('approved');
            expect(notified('approval.flow_not_continued')).toEqual([['org_admin']]);
          });

          it('[S14] a state read before a later request opened does not stand for the judgement after it', async () => {
            await start('wait_between', 'crm_ticket', 't_s14_later');
            await decide('t_s14_later', 'approve', 'approver');
            const [first] = await requestsOn('t_s14_later');
            const runId = String(first.record_run_id);
            // A judgement reads no row for the run, and keeps that on the first request.
            trimmed.add(runId);
            expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ undetermined: 1 });
            expect(kept((await requestsOn('t_s14_later'))[0]).stood).toEqual([`no_row ${runId}`]);
            trimmed.delete(runId);
            // The run goes on: the second request opens and is decided, with
            // no door judging, and the run reaches its end.
            await automation.resume(runId, OPERATOR);
            await withoutDoor(() => decide('t_s14_later', 'approve', 'approver2'));
            expect(await statusOf(runId)).toBe('completed');
            expect(await marks('t_s14_later')).toEqual([false, true]);

            // Its row is gone again when the first judgement after comes, past the bound.
            trimmed.add(runId);
            await age('t_s14_later');
            expect((await svc.reconcileMarkedApprovals()).judged, 'what was read before the second request opened does not stand').toEqual({ undetermined: 1 });
            expect(await marks('t_s14_later')).toEqual([false, true]);
            expect((await svc.reconcileMarkedApprovals()).judged, 'read the same twice in a row').toEqual({ finished: 1 });
            expect(await marks('t_s14_later')).toEqual([false, false]);
          });
        });
      });
    });
  });
});
