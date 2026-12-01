// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38691, ADR-0162 Execution item 8] A top-level fan-out: where a terminal
 * run stood, and whether it went on past a step, are read from the steps it
 * logged by its end.
 *
 * The engine runs a node's unconditional out-edges together, and when one
 * branch fails it does not stop the others: they go on appending steps to the
 * run's log after the run has ended (measured below on the real engine). The
 * plugin read "the last top-level step" as where a terminal run stood and
 * "a later step" as going on past a step, so a step another branch completed
 * after the run's end moved both readings. A run cancelled while parked is
 * not this shape: its stored log ends at the pause.
 *
 * Real kernel, real ObjectQL engine, real automation engine, real approval
 * node, driver-sql on better-sqlite3 `:memory:`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sub = (id: string, flowName: string) => ({ id, type: 'subflow', label: id, config: { flowName } });

const FLOWS = [
  // A child whose one node takes its time: the branch that calls it finishes late.
  flow('child_slow', [mark('slow')], [edge('start', 'slow'), edge('slow', 'end')]),
  flow('child_one_step', [step('only', 'approver')], [edge('start', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')]),
  // After the first step `fork` fans out: `note` fails, unrouted, between the two
  // steps; `mid` calls the slow child and ends, finishing after the run has failed.
  flow('fork_fail', [step('first', 'approver'), mark('fork'), sub('mid', 'child_slow'), mark('note'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'mid'), edge('fork', 'note'), edge('mid', 'end'), edge('note', 'second'), ...decided('second', 'end')]),
  // The only step, then a fan-out to three branches that each end: `note` fails,
  // unrouted; `mid` calls the slow child; `tail` finishes last.
  flow('fork_three', [step('first', 'approver'), mark('fork'), sub('mid', 'child_slow'), mark('note'), mark('tail')],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'mid'), edge('fork', 'note'), edge('fork', 'tail'), edge('mid', 'end'), edge('note', 'end'), edge('tail', 'end')]),
  // The control: a run parked at `mid` while `note` is logged after it, then cancelled.
  flow('fork_parked', [mark('fork'), sub('mid', 'child_one_step'), mark('note'), step('second', 'approver2')],
    [edge('start', 'fork'), edge('fork', 'mid'), edge('fork', 'note'), edge('note', 'end'), edge('mid', 'second'), ...decided('second', 'end')]),
];

describe('[#38691] a top-level fan-out: a terminal run is read by the steps it logged by its end', () => {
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


  /** The run carrying `id`'s first request, once every branch of it has logged. */
  const settled = async (id: string, until: string) => {
    const [first] = await requestsOn(id);
    const runId = String(first.record_run_id);
    for (let i = 0; i < 100; i++) {
      const run: any = await automation.getRun(runId);
      if (run?.steps?.some((s: any) => s.nodeId === until)) return { first, runId, run };
      await sleep(20);
    }
    throw new Error(`the run '${runId}' never logged '${until}'`);
  };
  const failLate = () => {
    during.set('note', async () => { await sleep(30); throw new Error('note failed'); });
    during.set('slow', () => sleep(120));
  };

  it('the engine goes on logging another branch after a failure has ended the run: the stored log says so', async () => {
    await start('fork_fail', 'crm_invoice', 'i_log');
    failLate();
    await withoutDoor(() => settle(decide('i_log', 'approve', 'approver')));
    const { run } = await settled('i_log', 'mid');
    expect(run.status).toBe('failed');
    const order = run.steps.map((s: any) => [s.nodeId, s.status]);
    expect(order.slice(-2), 'the branch that failed, then the other branch').toEqual([['note', 'failure'], ['mid', 'success']]);
    const mid = run.steps.at(-1);
    expect(Date.parse(mid.completedAt), 'completed after the run ended').toBeGreaterThan(Date.parse(run.completedAt));
  });

  it('where the run failed is read from the steps it logged by its end: the reconciler and the door say the same', async () => {
    // The reconciler, reading the whole stored log.
    await start('fork_fail', 'crm_invoice', 'i_rec');
    failLate();
    await withoutDoor(() => settle(decide('i_rec', 'approve', 'approver')));
    const { first, runId } = await settled('i_rec', 'mid');
    expect(await marks('i_rec'), 'no door judged').toEqual([true]);
    expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
    expect(await field('crm_invoice', 'i_rec')).toBe('recalled');
    expect((await timeline(String(first.id))).at(-1)![2], 'an unrouted failure, never one the flow went on from')
      .toBe(`The approval did not go on: its run '${runId}' ended failed at node 'note', between two steps. The record's approval_status was put back to 'recalled'.`);

    // The door, judging as the failure ends the run.
    await start('fork_fail', 'crm_invoice', 'i_door');
    await settle(decide('i_door', 'approve', 'approver'));
    const door = await settled('i_door', 'mid');
    expect(await field('crm_invoice', 'i_door')).toBe('recalled');
    expect((await timeline(String(door.first.id))).at(-1)![2])
      .toBe(`The approval did not go on: its run '${door.runId}' ended failed at node 'note', between two steps. The record's approval_status was put back to 'recalled'.`);
  });

  it('a step another branch completed after the run ended is no later step: a child with no row is not taken as passed', async () => {
    await start('fork_three', 'crm_invoice', 'i_three');
    failLate();
    during.set('tail', () => sleep(200));
    await withoutDoor(() => settle(decide('i_three', 'approve', 'approver')));
    const { run } = await settled('i_three', 'tail');
    expect(run.steps.map((s: any) => s.nodeId).slice(-3)).toEqual(['note', 'mid', 'tail']);
    const child = String(run.steps.find((s: any) => s.nodeId === 'mid').childRunIds[0]);
    // The child's row is gone, as a trimmed history leaves it.
    const real = automation.getRun.bind(automation);
    (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => (id === child ? null : real(id, options));

    expect((await svc.reconcileMarkedApprovals()).judged, 'within the bound: nothing speaks for the child').toEqual({ undetermined: 1 });
    expect(await field('crm_invoice', 'i_three')).toBe('pending');
    expect(await marks('i_three')).toEqual([true]);
  });

  it('control: a run cancelled while parked stores its log as at the pause, so the step it parked at is still where it stood', async () => {
    during.set('note', () => sleep(40));
    await start('fork_parked', 'crm_invoice', 'i_parked');
    const [child] = await requestsOn('i_parked');
    const rootId = String(child.record_run_id);
    const { run: paused } = await settled('i_parked', 'note');
    expect(paused.steps.map((s: any) => s.nodeId).slice(-2), 'while parked, the other branch is logged after the pause').toEqual(['mid', 'note']);
    await automation.cancelRun(rootId);
    const cancelled: any = await automation.getRun(rootId);
    expect(cancelled.steps.map((s: any) => s.nodeId).at(-1)).toBe('mid');
    await withoutDoor(() => settle(decide('i_parked', 'approve', 'approver')));
    expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
    const reqs = await requestsOn('i_parked');
    expect((await timeline(String(reqs.at(-1).id))).at(-1)![2]).toMatch(new RegExp(`its run '${rootId}' ended cancelled at node 'mid', between two steps`));
  });
});
