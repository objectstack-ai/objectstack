// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38988, ADR-0162 Execution item 8] A top-level fan-out: the cells the
 * time-based reading of #38691 did not reach.
 *
 * #38691 reads a terminal run by the steps it logged by its end: a step
 * completed after the run's `completedAt` is another branch's, which the
 * engine did not stop when the run ended. Three readings did not apply it:
 *
 *  - a suspension held in memory (`suspendedRunStore: 'memory'`) was the live
 *    log, so a run cancelled where it waited carried the other branch's steps,
 *    logged before its end (the engine now copies it at the pause);
 *  - a run that reached an `end` (`completed` or `refused`) passed every
 *    successful step, a late one included: a `refused` end unwinds the fan-out
 *    as a failure does, and the other branches go on;
 *  - the routed-failure reading took a failure another branch logged after the
 *    run had ended for one the flow went on from. It now leaves such a step
 *    out, and the maintainer's ruling on a fan-out where one branch fails
 *    (abandoned, never approved) is read by the fan-out judge
 *    (`approval-fanout-judge.ts`): the last describe pins both.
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

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const sub = (id: string, flowName: string) => ({ id, type: 'subflow', label: id, config: { flowName } });

const REFUSE = { id: 'refuse', type: 'end', label: 'Refuse', config: { outcome: 'refused', message: 'Refused' } };

const FLOWS = [
  // A child whose one node takes its time: the branch that calls it finishes late.
  flow('child_slow', [mark('slow')], [edge('start', 'slow'), edge('slow', 'end')]),
  flow('child_one_step', [step('only', 'approver')], [edge('start', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')]),
  // The control of #38691, on the memory store: a run parked at `mid` while `note` is logged after it, then cancelled.
  flow('fork_parked', [mark('fork'), sub('mid', 'child_one_step'), mark('note'), step('second', 'approver2')],
    [edge('start', 'fork'), edge('fork', 'mid'), edge('fork', 'note'), edge('note', 'end'), edge('mid', 'second'), ...decided('second', 'end')]),
  // After the only step `fork` fans out: `note` reaches a refusing end; `mid` calls
  // the slow child and ends, finishing after the run was refused.
  flow('fork_refuse', [step('first', 'approver'), mark('fork'), sub('mid', 'child_slow'), mark('note'), REFUSE],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'mid'), edge('fork', 'note'), edge('mid', 'end'), edge('note', 'refuse')]),
  // After the first step `fork` fans out: `note` reaches a refusing end; `late`
  // fails, unrouted, between the two steps, after the run was refused.
  flow('fork_refuse_fail', [step('first', 'approver'), mark('fork'), mark('note'), mark('late'), step('second', 'approver2'), REFUSE],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'note'), edge('fork', 'late'), edge('note', 'refuse'), edge('late', 'second'), ...decided('second', 'end')]),
  // After the first step `fork` fans out: `note`, on the way to the end, fails
  // unrouted and ends the run; `late`, between the two steps, fails after it.
  // Only the late branch could have led to `second`.
  flow('fork_fail_both', [step('first', 'approver'), mark('fork'), mark('note'), mark('late'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'note'), edge('fork', 'late'), edge('note', 'end'), edge('late', 'second'), ...decided('second', 'end')]),
  // The control: the first step routes by its decision, no fan-out. Approved,
  // it goes to `note`, which fails on its way to the end; rejected, it would
  // have gone to `late`, between the two steps. The branch not taken is not open.
  flow('label_fail', [step('first', 'approver'), mark('note'), mark('late'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'note', 'approve'), edge('first', 'late', 'reject'),
      edge('note', 'end'), edge('late', 'second'), ...decided('second', 'end')]),
  // Two deep: after the first step `fork` fans out to `note1` then `note2`
  // (fails) to the end, and to `late1` then `late2` to the second step. `late1`
  // has completed when `note2` ends the run; `late2` is still running.
  flow('fork_two_deep', [step('first', 'approver'), mark('fork'), mark('note1'), mark('note2'), mark('late1'), mark('late2'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'note1'), edge('fork', 'late1'), edge('note1', 'note2'), edge('note2', 'end'),
      edge('late1', 'late2'), edge('late2', 'second'), ...decided('second', 'end')]),
  // A control: two labels share a target. Approved, `first` goes to `second`
  // and `notify` together; rejected, to `notify` alone, which fails. The
  // approve group never ran.
  flow('shared_notify', [step('first', 'approver'), mark('notify'), step('second', 'approver2'), step('third', 'approver2')],
    [edge('start', 'first'), edge('first', 'second', 'approve'), edge('first', 'notify', 'approve'), edge('first', 'notify', 'reject'),
      edge('notify', 'end'), ...decided('second', 'third'), edge('third', 'end', 'approve'), edge('third', 'end', 'reject')]),
  // A decision on the open branch: after the first step `fork` fans out to
  // `note` (fails, on its way to the end) and to `late1`, then the decision
  // `dec`, whose condition holds for `late2` (still running) on the way to
  // the second step; its fallback edge goes to the end.
  flow('fork_decision', [step('first', 'approver'), mark('fork'), mark('note'), mark('late1'), { id: 'dec', type: 'decision', label: 'dec' }, mark('late2'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'note'), edge('fork', 'late1'), edge('note', 'end'), edge('late1', 'dec'),
      { id: 'dec_late2', source: 'dec', target: 'late2', condition: 'true' }, { id: 'dec_end', source: 'dec', target: 'end', isDefault: true },
      edge('late2', 'second'), ...decided('second', 'end')]),
  // Approved, `first` runs `prep` (on its way to the second step) and `notify`
  // together; rejected, `notify` alone. The only target logged by the end is
  // the shared one.
  flow('approved_shared', [step('first', 'approver'), mark('prep'), mark('notify'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'prep', 'approve'), edge('first', 'notify', 'approve'), edge('first', 'notify', 'reject'),
      edge('prep', 'second'), edge('notify', 'end'), ...decided('second', 'end')]),
  // A control: approved, `first` runs the second step and `audit` together;
  // rejected, `notify` then `audit`. Rejected, `audit` fails: the approve group
  // never ran, though `audit` is logged.
  flow('reject_audit', [step('first', 'approver'), mark('notify'), mark('audit'), step('second', 'approver2'), step('third', 'approver2')],
    [edge('start', 'first'), edge('first', 'second', 'approve'), edge('first', 'audit', 'approve'), edge('first', 'notify', 'reject'),
      edge('notify', 'audit'), edge('audit', 'end'), ...decided('second', 'third'), edge('third', 'end', 'approve'), edge('third', 'end', 'reject')]),
  // A fan-out whose edges carry labels the node never routes by: `fork` is no
  // decision and no approval step, so the engine runs both. `note` fails on its
  // way to the end; `late`, on its way to the second step, is still running.
  flow('labelled_fork', [step('first', 'approver'), mark('fork'), mark('note'), mark('late'), step('second', 'approver2')],
    [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
      edge('fork', 'note', 'notice'), edge('fork', 'late', 'go'), edge('note', 'end'), edge('late', 'second'), ...decided('second', 'end')]),
  // A decision that routes by its conditions, beside a sibling that runs the
  // same node: after the first step `fork` fans out to `audit` and to `dec`;
  // `dec` answers `high` (to `prep`, on its way to the second step), and its
  // `low` label names `audit` too. `audit`, run by the sibling, fails after
  // `dec` was logged; `prep` is still running.
  flow('dec_sibling', [step('first', 'approver'), mark('fork'), mark('audit'),
    { id: 'dec', type: 'decision', label: 'dec', config: { conditions: [{ label: 'high', expression: 'true' }, { label: 'low', expression: 'false' }] } },
    mark('prep'), step('second', 'approver2')],
  [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
    edge('fork', 'audit'), edge('fork', 'dec'), edge('dec', 'prep', 'high'), edge('dec', 'audit', 'low'),
    edge('audit', 'end'), edge('prep', 'second'), ...decided('second', 'end')]),
  // A decision that declares `high` and `low`, neither of which holds, and has
  // no default route: it answers `default`, no edge carries it, and the engine
  // runs every out-edge. `tidy` fails while `prep`, on its way to the second
  // step, is still running.
  flow('dec_nodefault', [step('first', 'approver'),
    { id: 'dec', type: 'decision', label: 'dec', config: { conditions: [{ label: 'high', expression: 'false' }, { label: 'low', expression: 'false' }] } },
    mark('prep'), mark('tidy'), step('second', 'approver2')],
  [edge('start', 'first'), edge('first', 'dec', 'approve'), edge('first', 'end', 'reject'),
    edge('dec', 'prep', 'high'), edge('dec', 'tidy', 'low'), edge('prep', 'second'), edge('tidy', 'end'), ...decided('second', 'end')]),
  // A decision whose taken label `high` has a conditional edge into `audit`,
  // which its `low` label also names: `dec` answers `high`, `audit` runs first
  // and is logged, then `prep` (on its way to the second step) runs; `note`,
  // on the sibling branch, fails meanwhile.
  flow('dec_own_cond', [step('first', 'approver'), mark('fork'), mark('note'),
    { id: 'dec', type: 'decision', label: 'dec', config: { conditions: [{ label: 'high', expression: 'true' }, { label: 'low', expression: 'false' }] } },
    mark('audit'), mark('prep'), step('second', 'approver2')],
  [edge('start', 'first'), edge('first', 'fork', 'approve'), edge('first', 'end', 'reject'),
    edge('fork', 'note'), edge('fork', 'dec'), edge('note', 'end'),
    edge('dec', 'prep', 'high'), { id: 'dec_audit_high', source: 'dec', target: 'audit', label: 'high', condition: 'true' }, edge('dec', 'audit', 'low'),
    { id: 'dec_end_default', source: 'dec', target: 'end', isDefault: true },
    edge('audit', 'end'), edge('prep', 'second'), ...decided('second', 'end')]),
  // The cost of reading every group of a decision whose label is not
  // recorded: approved, `first` leads to `dec`, which answers `low` (to
  // `notify`, which fails); its `high` label leads to the second step (a third
  // follows it), which never ran. Read as open, the record is put back.
  flow('dec_low_notify', [step('first', 'approver'),
    { id: 'dec', type: 'decision', label: 'dec', config: { conditions: [{ label: 'high', expression: 'false' }, { label: 'low', expression: 'true' }] } },
    mark('notify'), step('second', 'approver2'), step('third', 'approver2')],
  [edge('start', 'first'), edge('first', 'dec', 'approve'), edge('first', 'notify', 'reject'),
    edge('dec', 'second', 'high'), edge('dec', 'notify', 'low'), edge('notify', 'end'),
    ...decided('second', 'third'), edge('third', 'end', 'approve'), edge('third', 'end', 'reject')]),
  // A control: the first step's reject edge reaches `fork`, which fans out
  // to a refusing end and to `late` (on its way to a second step). The run is
  // refused while the branch through `late` was never seen through: an
  // approver's rejection, not an approval with an approver missing.
  flow('reject_fork_refuse', [step('first', 'approver'), mark('fork'), mark('late'), step('second', 'approver2'), REFUSE],
    [edge('start', 'first'), edge('first', 'end', 'approve'), edge('first', 'fork', 'reject'),
      edge('fork', 'refuse'), edge('fork', 'late'), edge('late', 'second'), ...decided('second', 'end')]),
];

/** One composition of the approvals plugin over a real automation engine. */
interface Harness {
  ql: ObjectQL;
  automation: AutomationEngine;
  svc: ApprovalService;
  /** What runs while a node of type `mark` executes, by id: inside the passage that reached it. */
  during: Map<string, () => Promise<void>>;
  shutdown: () => Promise<void>;
}

async function boot(automationOptions: ConstructorParameters<typeof AutomationServicePlugin>[0] = {}): Promise<Harness> {
  const during = new Map<string, () => Promise<void>>();
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin(automationOptions));
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const automation = kernel.getService<AutomationEngine>('automation');

  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [invoice, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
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
  const svc = new ApprovalService({ engine: ql, logger: quiet as any });
  svc.noteSweepClockScheduled();
  svc.attachMessaging({ emit: async () => {} } as any);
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
  return { ql, automation, svc, during, shutdown: async () => { try { await kernel.shutdown(); } catch { /* noop */ } } };
}

/** The reading helpers of #38691's suite, over one harness. */
function helpers(h: Harness) {
  const { ql, automation, svc } = h;
  const read = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }))[0];
  const field = async (object: string, id: string) => (await read(object, id))?.approval_status;
  const requestsOn = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS })) as any[];
  const marks = async (id: string) => (await requestsOn(id)).map((r) => r.unjudged_since != null);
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
  /** The run carrying `id`'s first request, once every branch of it has logged `until`. */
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
  /** Hide `childId`'s row, as a trimmed history leaves it. */
  const trim = (childId: string) => {
    const real = automation.getRun.bind(automation);
    (automation as any).getRun = async (id: string, options?: { strict?: boolean }) => (id === childId ? null : real(id, options));
  };
  return { field, requestsOn, marks, timeline, start, decide, settle, withoutDoor, settled, trim };
}

describe('[#38988] a suspension held in memory: a run cancelled where it waited is read where it parked', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot({ suspendedRunStore: 'memory' }); });
  afterEach(async () => { await h?.shutdown(); });

  it('the memory store: the cancelled run ends at the node it parked at, and the approval is placed there', async () => {
    const { requestsOn, settled, decide, withoutDoor, settle, timeline, start } = helpers(h);
    h.during.set('note', () => sleep(40));
    await start('fork_parked', 'crm_invoice', 'i_parked');
    const [child] = await requestsOn('i_parked');
    const rootId = String(child.record_run_id);
    const { run: paused } = await settled('i_parked', 'note');
    expect(paused.steps.map((s: any) => s.nodeId).slice(-2), 'while parked, the other branch is logged after the pause').toEqual(['mid', 'note']);
    await h.automation.cancelRun(rootId);
    const cancelled: any = await h.automation.getRun(rootId);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.steps.map((s: any) => s.nodeId).at(-1), 'the log as at the pause').toBe('mid');
    await withoutDoor(() => settle(decide('i_parked', 'approve', 'approver')));
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
    const reqs = await requestsOn('i_parked');
    expect((await timeline(String(reqs.at(-1).id))).at(-1)![2]).toMatch(new RegExp(`its run '${rootId}' ended cancelled at node 'mid', between two steps`));
  });
});

describe('[#38988] a refused fan-out run: a step another branch completed after the refusal is not passed', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h?.shutdown(); });

  it('a refused run: a step another branch completed after the refusal is not one the run went past', async () => {
    const { start, decide, withoutDoor, settle, settled, trim, field, marks } = helpers(h);
    await start('fork_refuse', 'crm_invoice', 'i_refuse');
    h.during.set('slow', () => sleep(120));
    await withoutDoor(() => settle(decide('i_refuse', 'approve', 'approver')));
    const { run } = await settled('i_refuse', 'mid');
    expect(run.status).toBe('refused');
    const mid = run.steps.at(-1);
    expect(mid.nodeId).toBe('mid');
    expect(Date.parse(mid.completedAt), 'completed after the run was refused').toBeGreaterThan(Date.parse(run.completedAt));
    trim(String(mid.childRunIds[0]));

    expect((await h.svc.reconcileMarkedApprovals()).judged, 'within the bound: nothing speaks for the child').toEqual({ undetermined: 1 });
    expect(await field('crm_invoice', 'i_refuse')).toBe('pending');
    expect(await marks('i_refuse')).toEqual([true]);
  });
});

/**
 * [#38988 item 3, maintainer ruling 7329430078] A fan-out where one branch
 * fails is abandoned, never approved: when the run ends, a step that could
 * still follow from a branch that had not finished counts as not done
 * (`approval-fanout-judge.ts`). The door judges as the run ends, while the
 * open branch has logged nothing yet; the reconciler reads the whole stored
 * log, the open branch's late failure included. Both say the same. And a
 * failure another branch logged after the run ended is not one the flow went
 * on from: the reading names the branch that had not finished.
 */
describe('[#38988] a fan-out where one branch fails: abandoned, never approved', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h?.shutdown(); });

  it('fork_fail_both: the door and the reconciler both abandon it, naming the branch that had not finished', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('note', async () => { await sleep(30); throw new Error('note failed'); });
    h.during.set('late', async () => { await sleep(120); throw new Error('late failed'); });

    // The reconciler, reading the whole stored log.
    await start('fork_fail_both', 'crm_invoice', 'i_both_rec');
    await withoutDoor(() => settle(decide('i_both_rec', 'approve', 'approver')));
    const rec = await settled('i_both_rec', 'late');
    expect(rec.run.status).toBe('failed');
    expect(rec.run.steps.map((s: any) => [s.nodeId, s.status]).slice(-2)).toEqual([['note', 'failure'], ['late', 'failure']]);
    expect(Date.parse(rec.run.steps.at(-1).completedAt), 'failed after the run ended').toBeGreaterThan(Date.parse(rec.run.completedAt));
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    // The door, judging as the failure ends the run.
    await start('fork_fail_both', 'crm_invoice', 'i_both_door');
    await settle(decide('i_both_door', 'approve', 'approver'));
    const door = await settled('i_both_door', 'late');

    expect(await field('crm_invoice', 'i_both_rec'), 'the reconciler').toBe('recalled');
    expect(await field('crm_invoice', 'i_both_door'), 'the door').toBe('recalled');
    for (const [id, first] of [['i_both_rec', rec.first], ['i_both_door', door.first]] as const) {
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      const why = String((await timeline(String(first.id))).at(-1)![2]);
      expect(why, `${id}: the branch that had not finished is named`).toMatch(/its branch at node 'late'/);
      expect(why, `${id}: a late failure is not one the flow went on from`).not.toMatch(/the flow went on/);
    }
  });

  it('a refused run with a branch still open: the door and the reconciler both abandon it', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('late', async () => { await sleep(120); throw new Error('late failed'); });

    await start('fork_refuse_fail', 'crm_invoice', 'i_refuse_rec');
    await withoutDoor(() => settle(decide('i_refuse_rec', 'approve', 'approver')));
    const rec = await settled('i_refuse_rec', 'late');
    expect(rec.run.status).toBe('refused');
    const late = rec.run.steps.at(-1);
    expect([late.nodeId, late.status]).toEqual(['late', 'failure']);
    expect(Date.parse(late.completedAt), 'failed after the run was refused').toBeGreaterThan(Date.parse(rec.run.completedAt));
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('fork_refuse_fail', 'crm_invoice', 'i_refuse_door');
    await settle(decide('i_refuse_door', 'approve', 'approver'));
    const door = await settled('i_refuse_door', 'late');

    expect(await field('crm_invoice', 'i_refuse_rec'), 'the reconciler').toBe('recalled');
    expect(await field('crm_invoice', 'i_refuse_door'), 'the door').toBe('recalled');
    for (const [id, first] of [['i_refuse_rec', rec.first], ['i_refuse_door', door.first]] as const) {
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      const why = String((await timeline(String(first.id))).at(-1)![2]);
      expect(why, `${id}: the branch that had not finished is named`).toMatch(/its branch at node 'late'/);
      expect(why, `${id}: a late failure is not one the flow went on from`).not.toMatch(/the flow went on/);
    }
  });

  it('two deep: a branch that logged its first node and is still running is open, at the door and at the reconciler', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('note2', async () => { await sleep(40); throw new Error('note2 failed'); });
    h.during.set('late2', async () => { await sleep(150); throw new Error('late2 failed'); });

    await start('fork_two_deep', 'crm_invoice', 'i_deep_rec');
    await withoutDoor(() => settle(decide('i_deep_rec', 'approve', 'approver')));
    const rec = await settled('i_deep_rec', 'late2');
    expect(rec.run.status).toBe('failed');
    const at = (node: string) => Date.parse(rec.run.steps.find((s: any) => s.nodeId === node).completedAt);
    const ended = Date.parse(rec.run.completedAt);
    expect(at('late1'), 'the branch logged its first node by the end').toBeLessThanOrEqual(ended);
    expect(at('late2'), 'and its second after it').toBeGreaterThan(ended);
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('fork_two_deep', 'crm_invoice', 'i_deep_door');
    await settle(decide('i_deep_door', 'approve', 'approver'));
    const door = await settled('i_deep_door', 'late2');

    expect(await field('crm_invoice', 'i_deep_rec'), 'the reconciler').toBe('recalled');
    expect(await field('crm_invoice', 'i_deep_door'), 'the door').toBe('recalled');
    for (const [id, first] of [['i_deep_rec', rec.first], ['i_deep_door', door.first]] as const) {
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      expect(String((await timeline(String(first.id))).at(-1)![2]), `${id}: the branch's frontier is named`).toMatch(/its branch at node 'late2'/);
    }
  });

  it('a decision on the open branch: a conditional target still running is open, at the door and at the reconciler', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('note', async () => { await sleep(40); throw new Error('note failed'); });
    h.during.set('late2', async () => { await sleep(150); throw new Error('late2 failed'); });

    await start('fork_decision', 'crm_invoice', 'i_dec_rec');
    await withoutDoor(() => settle(decide('i_dec_rec', 'approve', 'approver')));
    const rec = await settled('i_dec_rec', 'late2');
    expect(rec.run.status).toBe('failed');
    const ended = Date.parse(rec.run.completedAt);
    const at = (node: string) => Date.parse(rec.run.steps.find((s: any) => s.nodeId === node).completedAt);
    expect(at('dec'), 'the decision was logged by the end').toBeLessThanOrEqual(ended);
    expect(at('late2'), 'its taken target after it').toBeGreaterThan(ended);
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('fork_decision', 'crm_invoice', 'i_dec_door');
    await settle(decide('i_dec_door', 'approve', 'approver'));
    const door = await settled('i_dec_door', 'late2');

    expect(await field('crm_invoice', 'i_dec_rec'), 'the reconciler').toBe('recalled');
    expect(await field('crm_invoice', 'i_dec_door'), 'the door').toBe('recalled');
    for (const [id, first] of [['i_dec_rec', rec.first], ['i_dec_door', door.first]] as const) {
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      expect(String((await timeline(String(first.id))).at(-1)![2]), `${id}: the branch's frontier is named`).toMatch(/its branch at node 'late2'/);
    }
  });

  it('an approval step\'s label is its request\'s decision: approved, a shared target logged and the other branch running is open', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('notify', async () => { await sleep(30); throw new Error('notify failed'); });
    h.during.set('prep', async () => { await sleep(150); throw new Error('prep failed'); });

    await start('approved_shared', 'crm_invoice', 'i_appr_rec');
    await withoutDoor(() => settle(decide('i_appr_rec', 'approve', 'approver')));
    const rec = await settled('i_appr_rec', 'prep');
    expect(rec.run.status).toBe('failed');
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('approved_shared', 'crm_invoice', 'i_appr_door');
    await settle(decide('i_appr_door', 'approve', 'approver'));
    const door = await settled('i_appr_door', 'prep');

    for (const [id, first] of [['i_appr_rec', rec.first], ['i_appr_door', door.first]] as const) {
      expect(await field('crm_invoice', id), id).toBe('recalled');
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      expect(String((await timeline(String(first.id))).at(-1)![2]), `${id}: the open branch is named`).toMatch(/its branch at node 'prep'/);
    }
  });

  it('control: rejected, a node the approve group also names is logged downstream of the reject edge: no open branch, rejected stays', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('audit', async () => { await sleep(20); throw new Error('audit failed'); });

    await start('reject_audit', 'crm_invoice', 'i_audit_rec');
    await withoutDoor(() => settle(decide('i_audit_rec', 'reject', 'approver')));
    const rec = await settled('i_audit_rec', 'audit');
    expect(rec.run.status).toBe('failed');
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });

    await start('reject_audit', 'crm_invoice', 'i_audit_door');
    await settle(decide('i_audit_door', 'reject', 'approver'));
    const door = await settled('i_audit_door', 'audit');

    for (const [id, first] of [['i_audit_rec', rec.first], ['i_audit_door', door.first]] as const) {
      expect(await field('crm_invoice', id), id).toBe('rejected');
      expect((await requestsOn(id)).length).toBe(1);
      const lines = (await timeline(String(first.id))).map((a) => String(a[2] ?? ''));
      expect(lines.some((l) => /did not go on/.test(l)), `${id}: no put-back line`).toBe(false);
    }
  });

  it('labels on the edges of a node that routes by none: the engine runs them together, and the branch still running is open', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('note', async () => { await sleep(30); throw new Error('note failed'); });
    h.during.set('late', async () => { await sleep(150); throw new Error('late failed'); });

    await start('labelled_fork', 'crm_invoice', 'i_lab_rec');
    await withoutDoor(() => settle(decide('i_lab_rec', 'approve', 'approver')));
    const rec = await settled('i_lab_rec', 'late');
    expect(rec.run.status).toBe('failed');
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('labelled_fork', 'crm_invoice', 'i_lab_door');
    await settle(decide('i_lab_door', 'approve', 'approver'));
    const door = await settled('i_lab_door', 'late');

    for (const [id, first] of [['i_lab_door', door.first], ['i_lab_rec', rec.first]] as const) {
      expect(await field('crm_invoice', id), id).toBe('recalled');
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      expect(String((await timeline(String(first.id))).at(-1)![2]), `${id}: the open branch is named`).toMatch(/its branch at node 'late'/);
    }
  });

  it('a decision\'s label is not recorded, and the target only its other label names was run by a sibling: no evidence, the branch still running is open', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('audit', async () => { await sleep(30); throw new Error('audit failed'); });
    h.during.set('prep', async () => { await sleep(150); throw new Error('prep failed'); });

    await start('dec_sibling', 'crm_invoice', 'i_sib_rec');
    await withoutDoor(() => settle(decide('i_sib_rec', 'approve', 'approver')));
    const rec = await settled('i_sib_rec', 'prep');
    expect(rec.run.status).toBe('failed');
    const order = rec.run.steps.filter((s: any) => !s.parentNodeId).map((s: any) => s.nodeId);
    expect(order.indexOf('dec'), 'the decision was logged before the sibling\'s audit').toBeLessThan(order.indexOf('audit'));
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('dec_sibling', 'crm_invoice', 'i_sib_door');
    await settle(decide('i_sib_door', 'approve', 'approver'));
    const door = await settled('i_sib_door', 'prep');

    for (const [id, first] of [['i_sib_door', door.first], ['i_sib_rec', rec.first]] as const) {
      expect(await field('crm_invoice', id), id).toBe('recalled');
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      expect(String((await timeline(String(first.id))).at(-1)![2]), `${id}: the open branch is named`).toMatch(/its branch at node 'prep'/);
    }
  });

  it('the flow\'s body cannot be read and the open branch has logged nothing: undetermined within the age bound, put back past it, never approved', async () => {
    const { start, decide, withoutDoor, settle, requestsOn, timeline, field } = helpers(h);
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    h.during.set('note', async () => { await sleep(30); throw new Error('note failed'); });
    h.during.set('late', async () => { await held; throw new Error('late failed'); });

    await start('fork_fail_both', 'crm_invoice', 'i_blind');
    await withoutDoor(() => settle(decide('i_blind', 'approve', 'approver')));
    const [first] = await requestsOn('i_blind');
    let run: any;
    for (let i = 0; i < 100 && run?.status !== 'failed'; i++) { await sleep(10); run = await h.automation.getRun(String(first.record_run_id)); }
    expect(run.status).toBe('failed');
    expect(run.steps.some((s: any) => s.nodeId === 'late'), 'the open branch has logged nothing').toBe(false);
    // The flow is no longer registered under the run's key or its name.
    const engine = h.automation as any;
    const [byKey, byName] = [engine.getRunFlow, engine.getFlow];
    engine.getRunFlow = () => null;
    engine.getFlow = async () => null;
    try {
      expect((await h.svc.reconcileMarkedApprovals()).judged, 'within the age bound').toEqual({ undetermined: 1 });
      expect(await field('crm_invoice', 'i_blind')).not.toBe('approved');
      const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
      for (const r of await requestsOn('i_blind')) {
        if (r.unjudged_since != null) await h.ql.update('sys_approval_request', { id: r.id, unjudged_since: past }, { context: SYS });
      }
      expect((await h.svc.reconcileMarkedApprovals()).judged, 'past the age bound').toEqual({ abandoned: 1 });
    } finally {
      engine.getRunFlow = byKey;
      engine.getFlow = byName;
      release();
    }
    expect(await field('crm_invoice', 'i_blind')).toBe('recalled');
    expect((await requestsOn('i_blind')).length, 'no later step opened').toBe(1);
    expect(String((await timeline(String(first.id))).at(-1)![2])).toMatch(/cannot be read/);
    await sleep(20);
  });

  it('a decision answers a label no edge carries, and the engine runs every edge: the branch still running is open', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('tidy', async () => { await sleep(30); throw new Error('tidy failed'); });
    h.during.set('prep', async () => { await sleep(150); throw new Error('prep failed'); });

    await start('dec_nodefault', 'crm_invoice', 'i_nodef_rec');
    await withoutDoor(() => settle(decide('i_nodef_rec', 'approve', 'approver')));
    const rec = await settled('i_nodef_rec', 'prep');
    expect(rec.run.status).toBe('failed');
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });

    await start('dec_nodefault', 'crm_invoice', 'i_nodef_door');
    await settle(decide('i_nodef_door', 'approve', 'approver'));
    const door = await settled('i_nodef_door', 'prep');

    for (const [id, first] of [['i_nodef_door', door.first], ['i_nodef_rec', rec.first]] as const) {
      expect(await field('crm_invoice', id), id).toBe('recalled');
      expect((await requestsOn(id)).length, `${id}: no later step opened`).toBe(1);
      expect(String((await timeline(String(first.id))).at(-1)![2]), `${id}: the open branch is named`).toMatch(/its branch at node 'prep'/);
    }
  });

  it('a decision\'s own conditional edge of the label it took reaches a target its other label names: the branch still running is open', async () => {
    const { start, decide, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('note', async () => { await sleep(40); throw new Error('note failed'); });
    h.during.set('prep', async () => { await sleep(150); throw new Error('prep failed'); });

    await start('dec_own_cond', 'crm_invoice', 'i_owncond');
    await settle(decide('i_owncond', 'approve', 'approver'));
    const door = await settled('i_owncond', 'prep');
    const order = door.run.steps.filter((s: any) => !s.parentNodeId).map((s: any) => s.nodeId);
    expect(order.indexOf('audit'), 'the conditional edge ran first').toBeGreaterThan(order.indexOf('dec'));
    expect(await field('crm_invoice', 'i_owncond'), 'the door').toBe('recalled');
    expect((await requestsOn('i_owncond')).length).toBe(1);
    expect(String((await timeline(String(door.first.id))).at(-1)![2])).toMatch(/its branch at node 'prep'/);
  });

  it('control of the cost: a decision\'s label is not recorded, so every group is read, and a branch that never ran is read as open: put back, not approved', async () => {
    const { start, decide, settle, requestsOn, timeline, field } = helpers(h);
    h.during.set('notify', async () => { await sleep(20); throw new Error('notify failed'); });

    await start('dec_low_notify', 'crm_invoice', 'i_cost');
    await settle(decide('i_cost', 'approve', 'approver'));
    const [first] = await requestsOn('i_cost');
    let run: any;
    for (let i = 0; i < 100 && run?.status !== 'failed'; i++) { await sleep(10); run = await h.automation.getRun(String(first.record_run_id)); }
    expect(run.status).toBe('failed');
    expect(run.steps.some((s: any) => s.nodeId === 'second'), 'the second step never ran').toBe(false);
    // ADR-0162 D5 tolerates the put-back (a resubmission); a decision's label
    // is not recorded, so `high` cannot be told apart from `low`.
    expect(await field('crm_invoice', 'i_cost')).toBe('recalled');
    expect((await requestsOn('i_cost')).length).toBe(1);
    expect(String((await timeline(String(first.id))).at(-1)![2])).toMatch(/its branch at node 'second'/);
  });

  it('control: two labels share a target, and the label not taken is no open branch: a rejection stays rejected', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('notify', async () => { await sleep(20); throw new Error('notify failed'); });

    await start('shared_notify', 'crm_invoice', 'i_shared_rec');
    await withoutDoor(() => settle(decide('i_shared_rec', 'reject', 'approver')));
    const rec = await settled('i_shared_rec', 'notify');
    expect(rec.run.status).toBe('failed');
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });

    await start('shared_notify', 'crm_invoice', 'i_shared_door');
    await settle(decide('i_shared_door', 'reject', 'approver'));
    const door = await settled('i_shared_door', 'notify');

    for (const [id, first] of [['i_shared_rec', rec.first], ['i_shared_door', door.first]] as const) {
      expect(await field('crm_invoice', id), id).toBe('rejected');
      expect((await requestsOn(id)).length).toBe(1);
      const lines = (await timeline(String(first.id))).map((a) => String(a[2] ?? ''));
      expect(lines.some((l) => /did not go on/.test(l)), `${id}: no put-back line`).toBe(false);
    }
  });

  it('control: a rejection routed to a refusing end stays rejected, while another taken branch is still open', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, timeline, field } = helpers(h);
    h.during.set('late', async () => { await sleep(60); throw new Error('late failed'); });

    for (const [id, door] of [['i_rr_rec', false], ['i_rr_door', true]] as const) {
      await start('reject_fork_refuse', 'crm_invoice', id);
      const reject = () => settle(decide(id, 'reject', 'approver'));
      if (door) await reject(); else await withoutDoor(reject);
      const { run, first } = await settled(id, 'late');
      expect(run.status, `${id}: the run was refused`).toBe('refused');
      const late = run.steps.find((s: any) => s.nodeId === 'late');
      expect(Date.parse(late.completedAt), `${id}: the branch through 'late' ended after the run`).toBeGreaterThan(Date.parse(run.completedAt));
      if (!door) expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(await field('crm_invoice', id), id).toBe('rejected');
      expect((await requestsOn(id)).length).toBe(1);
      const lines = (await timeline(String(first.id))).map((a) => String(a[2] ?? ''));
      expect(lines.some((l) => /did not go on/.test(l)), `${id}: no put-back line`).toBe(false);
    }
  });

  it('control: a step that routes by its decision is no fan-out: the branch it did not take is not open', async () => {
    const { start, decide, withoutDoor, settle, settled, requestsOn, field } = helpers(h);
    h.during.set('note', async () => { await sleep(30); throw new Error('note failed'); });

    await start('label_fail', 'crm_invoice', 'i_label_rec');
    await withoutDoor(() => settle(decide('i_label_rec', 'approve', 'approver')));
    const rec = await settled('i_label_rec', 'note');
    expect(rec.run.status).toBe('failed');
    expect(rec.run.steps.some((s: any) => s.nodeId === 'late'), 'the branch not taken never ran').toBe(false);
    expect((await h.svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });

    await start('label_fail', 'crm_invoice', 'i_label_door');
    await settle(decide('i_label_door', 'approve', 'approver'));
    await settled('i_label_door', 'note');

    expect(await field('crm_invoice', 'i_label_rec'), 'the reconciler').toBe('approved');
    expect(await field('crm_invoice', 'i_label_door'), 'the door').toBe('approved');
    for (const id of ['i_label_rec', 'i_label_door']) expect((await requestsOn(id)).length).toBe(1);
  });
});
