// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39121; seat ruling 7338495013, follow-up of #38985] An approval step in a
 * child run opens no request when a run above it has already ended.
 *
 * #38985 made a step refuse to open on its OWN run once that run had ended
 * while another branch went on. A step inside a child run (a `subflow` body or
 * a `map` item) reads the child's run, which is live: when a sibling branch of
 * the parent failed and ended the parent, the child still reached the step,
 * opened a request and notified its approver, for a tree nothing will resume
 * (measured on main: `second` opened and `approver2` was told; the engine then
 * cancelled the child and closed the request `recalled`).
 *
 * The step now also reads the run's parent and root: one whose log reads a
 * terminal end and that holds no pause (or logged a step past its end) ended
 * the tree, and the step refuses as #38985's does.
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
/** Declares no closed state: no fan-out judge runs, the step puts the record back. */
const memo = { name: 'crm_memo', label: 'Memo', fields: { name: text('name'), approval_status: statusField } };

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
const decided = (a: string, b: string) => [edge(a, b, 'approve'), edge(a, 'end', 'reject')];
const sub = (id: string, flowName: string) => ({ id, type: 'subflow', label: id, config: { flowName } });
const each = (id: string, flowName: string) =>
  ({ id, type: 'map', label: id, config: { collection: { dialect: 'cel', source: '[1]' }, flowName } });
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });


const FLOWS = [
  // The child the card names: a node that takes its time, then the approval step `second`.
  flow('child_slow_ask', [mark('slow'), step('second', 'approver2')],
    [edge('start', 'slow'), edge('slow', 'second'), ...decided('second', 'end')]),
  // A child that only calls that child: the step's parent is live, its root is not.
  flow('child_wrap', [sub('inner', 'child_slow_ask')], [edge('start', 'inner'), edge('inner', 'end')]),
  // `fork` fans out: `note` fails and ends the run; `mid` reaches `second` in a child run after that.
  flow('fork_sub', [mark('fork'), mark('note'), sub('mid', 'child_slow_ask')],
    [edge('start', 'fork'), edge('fork', 'note'), edge('fork', 'mid'), edge('note', 'end'), edge('mid', 'end')]),
  flow('fork_map', [mark('fork'), mark('note'), each('mid', 'child_slow_ask')],
    [edge('start', 'fork'), edge('fork', 'note'), edge('fork', 'mid'), edge('note', 'end'), edge('mid', 'end')]),
  flow('fork_deep', [mark('fork'), mark('note'), sub('mid', 'child_wrap')],
    [edge('start', 'fork'), edge('fork', 'note'), edge('fork', 'mid'), edge('note', 'end'), edge('mid', 'end')]),
  // The card's flow: `first` is decided by the parent itself, then the fan-out.
  flow('first_then_fork_sub', [step('first', 'approver'), mark('fork'), mark('note'), sub('mid', 'child_slow_ask')],
    [edge('start', 'first'), ...decided('first', 'fork'),
      edge('fork', 'note'), edge('fork', 'mid'), edge('note', 'end'), edge('mid', 'end')]),
  // Controls: no fan-out. The child's two steps under a parent parked on it.
  flow('child_two_steps', [step('first', 'approver'), step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
  flow('parent_parks', [sub('mid', 'child_two_steps')], [edge('start', 'mid'), edge('mid', 'end')]),
];

describe('[#39121] an approval step in a child run opens no request once a run above it has ended', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  /** What runs while a node of type `mark` executes, by id. */
  let during: Map<string, () => Promise<void>>;
  let notices: Array<{ topic: string; audience: string[] }>;

  afterEach(async () => { try { await kernel?.shutdown(); } catch { /* noop */ } });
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
    for (const def of [memo, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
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
      async execute(node: any) { await during.get(node.id)?.(); return { success: true }; },
    });
    for (const f of FLOWS) automation.registerFlow(f.name, f as any);
  });

  const read = async (id: string) => (await ql.find('crm_memo', { where: { id }, context: SYS }))[0];
  const requestsOn = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS })) as any[];
  const steps = async (id: string) => (await requestsOn(id)).map((r) => `${r.flow_node_id}:${r.status}`);
  const start = async (name: string, id: string) => {
    await ql.insert('crm_memo', { id, name: id, organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } });
    return automation.execute(name, { object: 'crm_memo', record: await read(id), userId: 'owner' } as any) as Promise<any>;
  };
  const told = (who: string) => notices.filter((n) => n.topic === 'approval.requested' && n.audience.includes(who)).length;
  const asPerson = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
  const decide = async (id: string, actorId: string) =>
    svc.decide(String((await requestsOn(id)).find((r) => r.status === 'pending').id), { decision: 'approve', actorId } as any, asPerson(actorId))
      .then(() => undefined, () => undefined);
  /** `note` fails after 30 ms; the child reaches `second` at about 120 ms. */
  const failNote = () => {
    during.set('note', async () => { await sleep(30); throw new Error('note failed'); });
    during.set('slow', () => sleep(120));
  };
  /** The `child_slow_ask` run once it has logged `second`. */
  const childAtSecond = async () => {
    for (let i = 0; i < 100; i++) {
      const runs: any[] = await automation.listRuns('child_slow_ask');
      const child = runs.find((r) => r?.steps?.some((x: any) => x.nodeId === 'second'));
      if (child) return child;
      await sleep(20);
    }
    throw new Error('the child run never logged `second`');
  };
  const recalls = async (requestId: string) =>
    (await ql.find('sys_approval_action', { where: { request_id: requestId, action: 'recall' }, context: SYS }) as any[]);

  for (const [name, shape] of [
    ['fork_sub', 'a `subflow` body'],
    ['fork_map', 'a `map` item'],
    ['fork_deep', 'a `subflow` body two levels down: its parent is live, its root is not'],
  ] as const) {
    it(`the parent's sibling branch failed: \`second\` in ${shape} opens no request and tells no one`, async () => {
      const id = `m_${name}`;
      failNote();
      const res = await start(name, id);
      expect(res.status).toBe('failed');
      const child = await childAtSecond();
      await sleep(50);
      const root: any = (await automation.listRuns(name))[0];

      // The refusal: the step fails, on the child's own log.
      const second = child.steps.find((x: any) => x.nodeId === 'second');
      expect(second.status, 'the step answers a failed step, as #38985\'s refusal does').toBe('failure');
      expect(await steps(id), 'no request row for `second`').toEqual([]);
      expect(told('approver2'), 'the approver of `second` is not asked').toBe(0);
      expect([root.status, root.error], 'the refusal does not replace how the root ended').toEqual(['failed', 'note failed']);
      expect(await svc.releaseDeadRunRequests(), 'nothing is left for the dead-run sweep').toEqual({ scanned: 0, released: 0 });
      expect((await read(id)).approval_status, 'no approval was ever opened: the record is untouched').toBe('draft');
    });
  }

  it('the card\'s flow: the parent decided `first`, then failed; the child\'s `second` opens nothing and the record ends recalled', async () => {
    const id = 'm_first';
    await start('first_then_fork_sub', id);
    expect(await steps(id)).toEqual(['first:pending']);
    failNote();
    await decide(id, 'approver');
    const firstRaw = (await requestsOn(id))[0];
    expect(firstRaw.status).toBe('approved');
    await childAtSecond();
    await sleep(50);
    const rootId = String(firstRaw.root_run_id);
    const root: any = await automation.getRun(rootId);

    expect([root.status, root.error]).toEqual(['failed', 'note failed']);
    expect(await steps(id), 'no request row for `second`').toEqual(['first:approved']);
    expect(told('approver2')).toBe(0);
    expect((await read(id)).approval_status, 'abandoned, never approved').toBe('recalled');
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 0, released: 0 });
    const rows = await recalls(String(firstRaw.id));
    expect(rows.map((r) => [r.actor_id ?? null, r.step_name]), 'one put-back, as the sweep writes it').toEqual([[null, 'first']]);
    expect(rows[0].comment, 'the put-back names the run that ended: the root, not the live child').toContain(rootId);
  });

  it('control: a child under a parent still parked on it opens its later step as before', async () => {
    const id = 'm_parked';
    expect((await start('parent_parks', id)).status).toBe('paused');
    await decide(id, 'approver');

    expect(await steps(id)).toEqual(['first:approved', 'second:pending']);
    expect(told('approver2')).toBe(1);
    expect((await read(id)).approval_status).toBe('pending');
  });

  it('a parent whose log reads an end but that still holds its pause is not ended: the step opens', async () => {
    // The shape a restored strand that parked again on this child leaves on
    // another replica or after a restart: its old terminal row answers its
    // log, and the pause it parked on is live.
    const id = 'm_restored';
    expect((await start('parent_parks', id)).status).toBe('paused');
    const parentId = String((await automation.listRuns('parent_parks'))[0].id);
    expect(await automation.hasSuspendedRun(parentId)).toBe(true);
    const real = automation.getRun.bind(automation);
    const past = new Date(Date.now() - 60_000).toISOString();
    (automation as any).getRun = async (runId: string, options?: { strict?: boolean }) =>
      (runId === parentId && new Error().stack?.includes('approval-node.ts')
        ? { id: runId, status: 'failed', completedAt: past, steps: [{ nodeId: 'start', status: 'success', completedAt: past }] }
        : real(runId, options));
    await decide(id, 'approver');

    expect(await steps(id)).toEqual(['first:approved', 'second:pending']);
    expect(told('approver2')).toBe(1);
  });

  it('an engine that cannot say whether the parent holds a pause opens the step as before', async () => {
    (automation as any).hasSuspendedRun = undefined;
    const id = 'm_unasked';
    failNote();
    await start('fork_sub', id);
    await childAtSecond();
    await sleep(50);

    // Opened, then closed by the engine's own cancel of the child: the state on main.
    expect(await steps(id)).toEqual(['second:recalled']);
    expect(told('approver2')).toBe(1);
  });
});
