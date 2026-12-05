// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38985, ADR-0162; maintainer ruling 7329450068] An approval step opens no
 * request on a run that has already ended.
 *
 * The engine runs a node's unconditional out-edges together, and when one
 * branch fails it does not stop the others. A branch that reaches an approval
 * step after another branch's failure ended the run opened a request there:
 * the step's approver was asked to decide for a run that can never resume, and
 * the record was held `pending` until the dead-run sweep recalled the request.
 * The step now refuses to open on a run whose status is terminal: no request
 * row, no notice to the approver, nothing left pending. The record's outcome
 * is the one the fan-out judge gives such a run: abandoned, never approved.
 * Without that judge (#38988) the same refusal leaves `approved` on a record
 * that closes on its approval, so the outcome assertions below also hold the
 * order the two land in.
 *
 * A run that is still running, or still being resumed (its status reads
 * `paused` until the resume ends), opens the step as before.
 *
 * Real kernel, real ObjectQL engine, real automation engine, real approval
 * node, driver-sql on better-sqlite3 `:memory:`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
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
/** Closes on its approval's outcome, both ways: the fan-out judge puts the record back. */
const invoice = { name: 'crm_invoice', label: 'Invoice', fields, closedStates: { approval_status: ['approved', 'rejected'] } };
/** Declares no closed state: no judge runs, the decision on `first` is mirrored at once. */
const memo = { name: 'crm_memo', label: 'Memo', fields };
/** Declares closed states on another field than the approval's. */
const ticket = { name: 'crm_ticket', label: 'Ticket', fields, closedStates: { stage: ['done'] } };

const step = (id: string, approver: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], approvalStatusField: 'approval_status' },
});
const mark = (id: string) => ({ id, type: 'mark', label: id });
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };
const edge = (source: string, target: string, label?: string) =>
  ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}) });
const flow = (name: string, nodes: unknown[], edges: unknown[]) =>
  ({ name, label: name, type: 'autolaunched', nodes: [START, ...nodes, END], edges });
/** `a` then `b`, the step's reject edge to the end. */
const decided = (a: string, b: string) => [edge(a, b, 'approve'), edge(a, 'end', 'reject')];
const sub = (id: string, flowName: string) => ({ id, type: 'subflow', label: id, config: { flowName } });
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

const FLOWS = [
  // A child whose one node takes its time: the branch that calls it finishes late.
  flow('child_slow', [mark('slow')], [edge('start', 'slow'), edge('slow', 'end')]),
  // The card's flow. After `first`, `fork` fans out: `note` ends the run when
  // it fails; `mid` calls the slow child, then reaches `second`.
  flow('fork_fail_side', [step('first', 'approver'), mark('fork'), sub('mid', 'child_slow'), mark('note'), step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'fork'),
      edge('fork', 'mid'), edge('fork', 'note'), edge('note', 'end'), edge('mid', 'second'), ...decided('second', 'end')]),
  // [#38985 S3] The approval's first step inside a child run: `first`, alone in a subflow body.
  flow('child_first', [step('first', 'approver')], [edge('start', 'first'), ...decided('first', 'end')]),
  // The card's fan-out, after a `first` the child run opened and decided.
  flow('sub_fork_fail_side', [sub('ask', 'child_first'), mark('fork'), sub('mid', 'child_slow'), mark('note'), step('second', 'approver2')],
    [edge('start', 'ask'), edge('ask', 'fork'),
      edge('fork', 'mid'), edge('fork', 'note'), edge('note', 'end'), edge('mid', 'second'), ...decided('second', 'end')]),
  // [#38985 S4] The fan-out inside a child run: `fork` in a subflow body, `note` fails, `second` comes late.
  flow('child_fork_fail', [mark('fork'), sub('mid', 'child_slow'), mark('note'), step('second', 'approver2')],
    [edge('start', 'fork'), edge('fork', 'mid'), edge('fork', 'note'), edge('note', 'end'), edge('mid', 'second'), ...decided('second', 'end')]),
  // The parent decides `first` itself, then calls that child.
  flow('parent_then_child_fork', [step('first', 'approver'), sub('inner', 'child_fork_fail')],
    [edge('start', 'first'), ...decided('first', 'inner'), edge('inner', 'end')]),
  // One child decides `first`, a sibling child then fans out.
  flow('sibling_then_child_fork', [sub('ask', 'child_first'), sub('inner', 'child_fork_fail')],
    [edge('start', 'ask'), edge('ask', 'inner'), edge('inner', 'end')]),
  // The control with no fan-out: `first`, then `second`.
  flow('chain', [step('first', 'approver'), step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
];

describe('[#38985] an approval step opens no request on a run that has already ended', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  /** What runs while a node of type `mark` executes, by id. */
  let during: Map<string, () => Promise<void>>;
  let notices: Array<{ topic: string; audience: string[] }>;

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    during = new Map();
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
    for (const def of [invoice, memo, ticket, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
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
    svc = new ApprovalService({ engine: ql, logger: quiet as any });
    svc.noteSweepClockScheduled();
    svc.attachMessaging({ emit: async (n: any) => { notices.push({ topic: n.topic, audience: n.audience }); } } as any);
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    (automation as any).registerNodeExecutor({
      type: 'mark',
      descriptor: { type: 'mark', supportsPause: false },
      async execute(node: any) {
        await during.get(node.id)?.();
        return { success: true };
      },
    });
    for (const f of FLOWS) automation.registerFlow(f.name, f as any);
  });

  /** The object each record id was started on. */
  const objectOf = new Map<string, string>();
  const read = async (id: string) => (await ql.find(objectOf.get(id) ?? 'crm_invoice', { where: { id }, context: SYS }))[0];
  const field = async (id: string) => (await read(id))?.approval_status;
  const requestsOn = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS })) as any[];
  const steps = async (id: string) => (await requestsOn(id)).map((r) => `${r.flow_node_id}:${r.status}`);
  const start = async (name: string, id: string, object = 'crm_invoice') => {
    objectOf.set(id, object);
    await ql.insert(object, { id, name: id, organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } });
    return automation.execute(name, { object, record: await read(id), userId: 'owner' } as any);
  };
  const timeline = async (requestId: string) =>
    (await ql.find('sys_approval_action', { where: { request_id: requestId }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[])
      .map((a) => ({ action: a.action, actor: a.actor_id ?? null, comment: a.comment ?? null }));
  /** The decided request's own columns: what a later write must leave as the approver wrote it. */
  const decidedRow = (r: any) => ({ id: r.id, status: r.status, completed_at: r.completed_at, pending_approvers: r.pending_approvers ?? null, flow_node_id: r.flow_node_id, node_config_json: r.node_config_json });
  const decideFirst = async (id: string) =>
    svc.decide(String((await requestsOn(id)).find((r) => r.status === 'pending').id), { decision: 'approve', actorId: 'approver' } as any, asPerson('approver'))
      .then(() => undefined, () => undefined);
  /** Run `fn` with no door judging: the shape a process that died after the door's own action leaves. */
  const withoutDoor = async <T>(fn: () => Promise<T>): Promise<T> => {
    const judge = (svc as any).judgeApprovalAfterDoor;
    (svc as any).judgeApprovalAfterDoor = async () => 'undetermined';
    try { return await fn(); } finally { (svc as any).judgeApprovalAfterDoor = judge; }
  };
  /** The run carrying `id`'s first request, once it has logged `until`. */
  const loggedTo = async (id: string, until: string) => {
    const runId = String((await requestsOn(id))[0].record_run_id);
    for (let i = 0; i < 100; i++) {
      const run: any = await automation.getRun(runId);
      if (run?.steps?.some((s: any) => s.nodeId === until)) return run;
      await sleep(20);
    }
    throw new Error(`the run '${runId}' never logged '${until}'`);
  };
  const told = (who: string) => notices.filter((n) => n.topic === 'approval.requested' && n.audience.includes(who)).length;
  /** `note` fails after 30 ms; the branch through `mid` reaches `second` at about 120 ms. */
  const failNote = () => {
    during.set('note', async () => { await sleep(30); throw new Error('note failed'); });
    during.set('slow', () => sleep(120));
  };

  const KINDS = [
    ['crm_invoice', 'an object that closes on its approval: the fan-out judge puts it back'],
    ['crm_memo', 'an object with no closed state: the step puts it back'],
    ['crm_ticket', 'an object that closes on another field: the step puts it back'],
  ] as const;
  for (const [object, kind] of KINDS) {
    for (const door of [true, false]) {
      it(`after another branch failed, \`second\` opens no request, tells no one, and the record ends recalled: ${kind} (${door ? 'the door judges' : 'no door'})`, async () => {
        const id = `${object}_${door ? 'door' : 'nodoor'}`;
        await start('fork_fail_side', id, object);
        expect(await steps(id)).toEqual(['first:pending']);
        failNote();
        await (door ? decideFirst(id) : withoutDoor(() => decideFirst(id)));
        const first = decidedRow((await requestsOn(id))[0]);
        expect(first.status).toBe('approved');
        await loggedTo(id, 'second');
        await sleep(50);
        const runId = String((await requestsOn(id))[0].record_run_id);
        const run: any = await automation.getRun(runId);
        const { flow_run_id, root_run_id } = (await requestsOn(id))[0];
        expect([flow_run_id, root_run_id], 'a top-level run is its own root: its request carries its id in both').toEqual([runId, runId]);

        expect(run.status).toBe('failed');
        expect(run.error, 'the refusal does not replace how the run ended').toBe('note failed');
        expect(await steps(id), 'no request row for `second`').toEqual(['first:approved']);
        expect(decidedRow((await requestsOn(id))[0]), 'the first approver\'s decided row stays as written').toEqual(first);
        expect(told('approver'), 'the first step was asked').toBe(1);
        expect(told('approver2'), 'the approver of `second` is not asked').toBe(0);

        if (!door) await svc.reconcileMarkedApprovals();
        expect(await field(id), 'abandoned, never approved').toBe('recalled');
        expect(await svc.releaseDeadRunRequests(), 'nothing is left for the dead-run sweep').toEqual({ scanned: 0, released: 0 });
        expect(await svc.reconcileMarkedApprovals(), 'nothing is left for the reconciler').toMatchObject({ scanned: 0 });

        const recalls = (await timeline(String(first.id))).filter((t) => t.action === 'recall');
        if (object === 'crm_invoice') {
          expect(recalls, 'the judge already put it back: the step writes nothing more').toEqual([]);
        } else {
          expect(recalls).toEqual([{
            action: 'recall', actor: null,
            comment: `owning flow run ${runId} is failed: step 'second' opened no request, so the approval was abandoned and the record put back`,
          }]);
        }
      });
    }
  }

  it('the decided request was opened by a child run: the step reaches it, and the record ends recalled', async () => {
    await start('sub_fork_fail_side', 'm_child', 'crm_memo');
    expect(await steps('m_child')).toEqual(['first:pending']);
    failNote();
    await decideFirst('m_child');
    const firstRaw = (await requestsOn('m_child'))[0];
    const first = decidedRow(firstRaw);
    const runId = String(firstRaw.root_run_id);
    expect(first.status).toBe('approved');
    expect(String(firstRaw.flow_run_id), 'opened by the child run, not the run that refuses').not.toBe(runId);
    expect(String(firstRaw.record_run_id), 'a subflow body carries its parent\'s record run').toBe(runId);
    await loggedTo('m_child', 'second');
    await sleep(50);
    const run: any = await automation.getRun(runId);

    expect(run.status).toBe('failed');
    expect(await steps('m_child'), 'no request row for `second`').toEqual(['first:approved']);
    expect(decidedRow((await requestsOn('m_child'))[0])).toEqual(first);
    expect(told('approver2')).toBe(0);
    expect(await field('m_child'), 'abandoned, never approved').toBe('recalled');
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 0, released: 0 });
    expect((await timeline(String(first.id))).filter((t) => t.action === 'recall')).toEqual([{
      action: 'recall', actor: null,
      comment: `owning flow run ${runId} is failed: step 'second' opened no request, so the approval was abandoned and the record put back`,
    }]);
    const row = (await ql.find('sys_approval_action', { where: { request_id: first.id, action: 'recall' }, context: SYS }) as any[])[0];
    expect(row.step_name, 'the row names the request\'s own step, as the sweep\'s; the refused one is in the comment').toBe('first');
  });

  /** The child run of `child_fork_fail` that started last, once its late `second` has run. */
  const refusedChild = async () => {
    for (let i = 0; i < 100; i++) {
      const runs: any[] = await automation.listRuns('child_fork_fail');
      const child = runs.find((r) => r?.steps?.some((x: any) => x.nodeId === 'second'));
      if (child) return child;
      await sleep(20);
    }
    throw new Error('the child run never logged `second`');
  };
  for (const [flowName, who] of [
    ['parent_then_child_fork', 'the parent opened it'],
    ['sibling_then_child_fork', 'a sibling child opened it'],
  ] as const) {
    it(`the refusing run is a child, and the decided request is not its own (${who}): the step reaches it, and the record ends recalled`, async () => {
      const id = `m_${flowName}`;
      await start(flowName, id, 'crm_memo');
      expect(await steps(id)).toEqual(['first:pending']);
      failNote();
      await decideFirst(id);
      const firstRaw = (await requestsOn(id))[0];
      const first = decidedRow(firstRaw);
      expect(first.status).toBe('approved');
      const child = await refusedChild();
      await sleep(50);
      const childId = String(child.id ?? child.runId);
      const rootId = String(firstRaw.root_run_id);
      expect(childId, 'the run that refuses is not the root').not.toBe(rootId);
      expect(String(firstRaw.flow_run_id), 'nor did it open the decided request').not.toBe(childId);

      expect((await automation.getRun(childId) as any)?.status).toBe('failed');
      expect(await steps(id), 'no request row for `second`').toEqual(['first:approved']);
      expect(decidedRow((await requestsOn(id))[0])).toEqual(first);
      expect(told('approver2')).toBe(0);
      expect(await field(id), 'abandoned, never approved').toBe('recalled');
      expect((await timeline(String(first.id))).filter((t) => t.action === 'recall')).toEqual([{
        action: 'recall', actor: null,
        comment: `owning flow run ${childId} is failed: step 'second' opened no request, so the approval was abandoned and the record put back`,
      }]);
    });
  }

  it('the put-back never writes over a live request: the newest request of the tree is pending, so it answers open and writes nothing', async () => {
    await start('chain', 'm_live', 'crm_memo');
    await decideFirst('m_live');
    const [firstRaw, secondRaw] = await requestsOn('m_live');
    expect([firstRaw.status, secondRaw.status]).toEqual(['approved', 'pending']);
    const rootId = String(secondRaw.root_run_id);

    const answer = await svc.abandonAtRefusedStep({
      runId: 'run_child_elsewhere', rootRunId: rootId, nodeId: 'late', object: 'crm_memo', recordId: 'm_live', runStatus: 'failed',
    });
    expect(answer, 'the newest is the pending `second`, not the older decided `first`').toBe('open');
    expect(await field('m_live')).toBe('pending');
    expect((await timeline(String(firstRaw.id))).filter((t) => t.action === 'recall')).toEqual([]);
  });

  it('a put-back that fails is said, on the refused step\'s own log line: the record keeps the last decision\'s value', async () => {
    (svc as any).abandonAtRefusedStep = async () => { throw new Error('store down'); };
    await start('fork_fail_side', 'm_fail', 'crm_memo');
    failNote();
    await decideFirst('m_fail');
    await loggedTo('m_fail', 'second');
    await sleep(50);
    const runId = String((await requestsOn('m_fail'))[0].record_run_id);
    const second = (await automation.getRun(runId) as any).steps.find((x: any) => x.nodeId === 'second');

    expect(second.status).toBe('failure');
    expect(JSON.stringify(second.error)).toContain('The approval could not be put back: store down');
    expect(await steps('m_fail')).toEqual(['first:approved']);
    expect(await field('m_fail')).toBe('approved');
  });

  it('control: a fan-out run still running opens `second` as before', async () => {
    await start('fork_fail_side', 'i_live');
    during.set('note', () => sleep(30));
    during.set('slow', () => sleep(120));
    await decideFirst('i_live');
    await loggedTo('i_live', 'second');

    expect(await steps('i_live')).toEqual(['first:approved', 'second:pending']);
    expect(told('approver2')).toBe(1);
    expect(await field('i_live')).toBe('pending');
    const runId = String((await requestsOn('i_live'))[1].flow_run_id);
    expect((await automation.getRun(runId))?.status).toBe('paused');
  });

  it('control: a flow with no fan-out opens `second` as before', async () => {
    await start('chain', 'i_chain');
    await decideFirst('i_chain');

    expect(await steps('i_chain')).toEqual(['first:approved', 'second:pending']);
    expect(told('approver2')).toBe(1);
    expect(await field('i_chain')).toBe('pending');
  });

  it('a run whose status cannot be read opens the step as before: an unreadable run is not an ended one', async () => {
    await start('fork_fail_side', 'i_unread');
    failNote();
    const real = automation.getRun.bind(automation);
    (automation as any).getRun = async (runId: string, options?: { strict?: boolean }) => {
      if (new Error().stack?.includes('approval-node.ts')) throw new Error('store down');
      return real(runId, options);
    };
    await decideFirst('i_unread');
    await loggedTo('i_unread', 'second');
    await sleep(50);

    // Opened, not refused: a refused step writes no request row at all. The
    // engine then releases the pause the failed run dropped unstored
    // (#39465), so the request it opened is closed at once, as the dead-run
    // sweep would close it, never left pending.
    expect(await steps('i_unread'), 'opened as before the refusal existed, then closed for the ended run').toEqual(['first:approved', 'second:recalled']);
    expect(told('approver2')).toBe(1);
  });
});
