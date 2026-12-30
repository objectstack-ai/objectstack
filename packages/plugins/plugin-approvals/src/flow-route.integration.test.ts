// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#26668] The approvals get serves a request's own route, `flow_route`.
 *
 * ## The defect
 *
 * The single request read served one step list, `flow_steps`, built by walking
 * the flow from its start and taking the `approve` edge, else the `true` edge,
 * else the first edge. That is the flow's trunk, not the route the request
 * takes. A contract the gateway routed from the manager to the finance-only
 * rung (#26563, hotclm's `contract_approval`) was served the manager, the
 * joint legal + finance rung, the executive and the general manager, every one
 * `upcoming`, and its own rung was absent. The record panel and the request
 * page could only stop drawing the line.
 *
 * ## The rig
 *
 * A real `ObjectQL` over `SqlDriver` (better-sqlite3, in-memory, real DDL), the
 * real `AutomationEngine` with the built-in logic nodes, so the gateway is a
 * real `decision` node, and the real `ApprovalService` behind the real approval
 * node. Every request is opened by the engine and every decision resumes the
 * run, so the history the route reads is the history a deployment writes. The
 * clock ticks one second per read, so the run's requests open in order.
 *
 * ## What it pins
 *
 *  - off the trunk: the finance-only request is served the manager `done` and
 *    itself `current`, and the route stops `undecided` at the next gateway,
 *    with none of the trunk's rungs past it; `flow_steps` is served as before;
 *  - on a linear flow, a request on the trunk is served a route equal to its
 *    `flow_steps` at every step, ending `end`;
 *  - a gateway right after the current step is served `undecided`, never the
 *    trunk's branch, and a gateway ahead of a step the graph decides lets that
 *    step through;
 *  - a decided request ends its route at itself, `decided`;
 *  - [#35863] and carries `outcome`: a later request pending (step 2 of a
 *    two-step route), the approval ended with a later step's decision, or
 *    ended at the request itself; a pending request carries none; an
 *    approval inside a subflow is never served its child run's end, nor is a
 *    request whose snapshot does not say its run is a root run.
 *
 * ⚠️ Direction, predicted before running: every `flow_route` pin is RED on the
 * unfixed door (it served no such member); the `flow_steps` pins are green on
 * both sides on purpose: the trunk is served unchanged.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { createMemoryI18n, ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, AutomationServicePlugin, InMemorySuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { readsBatchItems } from './batch-items.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const SUBMITTER = 'u_sub';
const USERS = ['u_sub', 'u_mgr', 'u_legal', 'u_fin', 'u_exec', 'u_gm', 'u_dir'].map((id) => ({
  id, name: id, email: `${id}@example.com`,
}));

const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    email: { name: 'email', label: 'Email', type: 'text' as const },
  },
};
const contract = {
  name: 'crm_contract',
  label: 'Contract',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
    amount: { name: 'amount', label: 'Amount', type: 'number' as const },
    route_legal: { name: 'route_legal', label: 'Route Legal', type: 'boolean' as const },
    route_finance: { name: 'route_finance', label: 'Route Finance', type: 'boolean' as const },
  },
};

/** The plugin's own object definitions, as its manifest registers them. */
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: silent,
  };
  await new ApprovalsServicePlugin().init(ctx);
  return manifest.objects;
}

const step = (id: string, label: string, approver: string) =>
  ({ id, type: 'approval', label, config: { approvers: [{ type: 'user', value: approver }] } });

/**
 * hotclm's `contract_approval` shape (#26563): the manager, then a gateway to
 * the joint legal + finance rung, legal only, finance only, or none; then an
 * executive above 500000; then the general manager above 1000000. The trunk
 * takes every gateway's first (`true`) branch.
 */
const CONTRACT = {
  name: 'contract_approval', label: 'Contract Approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('manager_review', 'Manager', 'u_mgr'),
    { id: 'route', type: 'decision', label: 'Who reviews?' },
    step('legal_finance_joint', 'Legal + Finance', 'u_legal'),
    step('legal_only', 'Legal', 'u_legal'),
    step('finance_only', 'Finance', 'u_fin'),
    { id: 'exec_gate', type: 'decision', label: 'Above 500000?' },
    step('executive_signoff', 'Executive', 'u_exec'),
    { id: 'gm_gate', type: 'decision', label: 'Above 1000000?' },
    step('gm_signoff', 'General Manager', 'u_gm'),
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'manager_review' },
    { id: 'e2', source: 'manager_review', target: 'route', label: 'approve' },
    { id: 'e3', source: 'manager_review', target: 'no', label: 'reject' },
    { id: 'r1', source: 'route', target: 'legal_finance_joint', label: 'true', condition: 'record.route_legal == true && record.route_finance == true' },
    { id: 'r2', source: 'route', target: 'legal_only', label: 'legal', condition: 'record.route_legal == true && record.route_finance == false' },
    { id: 'r3', source: 'route', target: 'finance_only', label: 'finance', condition: 'record.route_legal == false && record.route_finance == true' },
    { id: 'r4', source: 'route', target: 'exec_gate', label: 'none', isDefault: true },
    { id: 'j1', source: 'legal_finance_joint', target: 'exec_gate', label: 'approve' },
    { id: 'j2', source: 'legal_finance_joint', target: 'no', label: 'reject' },
    { id: 'l1', source: 'legal_only', target: 'exec_gate', label: 'approve' },
    { id: 'l2', source: 'legal_only', target: 'no', label: 'reject' },
    { id: 'f1', source: 'finance_only', target: 'exec_gate', label: 'approve' },
    { id: 'f2', source: 'finance_only', target: 'no', label: 'reject' },
    { id: 'x1', source: 'exec_gate', target: 'executive_signoff', label: 'true', condition: 'record.amount > 500000' },
    { id: 'x2', source: 'exec_gate', target: 'gm_gate', label: 'false', isDefault: true },
    { id: 'x3', source: 'executive_signoff', target: 'gm_gate', label: 'approve' },
    { id: 'x4', source: 'executive_signoff', target: 'no', label: 'reject' },
    { id: 'g1', source: 'gm_gate', target: 'gm_signoff', label: 'true', condition: 'record.amount > 1000000' },
    { id: 'g2', source: 'gm_gate', target: 'ok', label: 'false', isDefault: true },
    { id: 'g3', source: 'gm_signoff', target: 'ok', label: 'approve' },
    { id: 'g4', source: 'gm_signoff', target: 'no', label: 'reject' },
  ],
};

/** No gateway: three steps one after another, the trunk is the route. */
const LINEAR = {
  name: 'contract_linear', label: 'Contract Linear', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('manager_review', 'Manager', 'u_mgr'),
    step('director_review', 'Director', 'u_dir'),
    step('gm_signoff', 'General Manager', 'u_gm'),
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'manager_review' },
    { id: 'e2', source: 'manager_review', target: 'director_review', label: 'approve' },
    { id: 'e3', source: 'manager_review', target: 'no', label: 'reject' },
    { id: 'e4', source: 'director_review', target: 'gm_signoff', label: 'approve' },
    { id: 'e5', source: 'director_review', target: 'no', label: 'reject' },
    { id: 'e6', source: 'gm_signoff', target: 'ok', label: 'approve' },
    { id: 'e7', source: 'gm_signoff', target: 'no', label: 'reject' },
  ],
};

/** [#35863] One approval, run as another flow's `subflow` body: a child run. */
const CHILD = {
  name: 'contract_child', label: 'Contract Child', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('legal_review', 'Legal', 'u_legal'),
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'c1', source: 'start', target: 'legal_review' },
    { id: 'c2', source: 'legal_review', target: 'ok', label: 'approve' },
    { id: 'c3', source: 'legal_review', target: 'no', label: 'reject' },
  ],
};

/** [#35863] The legal step in a child run, then the general manager in the root run. */
const HOSTED = {
  name: 'contract_hosted', label: 'Contract Hosted', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'legal', type: 'subflow', label: 'Legal subflow', config: { flowName: CHILD.name } },
    step('gm_signoff', 'General Manager', 'u_gm'),
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'h1', source: 'start', target: 'legal' },
    { id: 'h2', source: 'legal', target: 'gm_signoff' },
    { id: 'h3', source: 'gm_signoff', target: 'ok', label: 'approve' },
    { id: 'h4', source: 'gm_signoff', target: 'no', label: 'reject' },
  ],
};

/** [#35863] The manager in the root run, then the legal step in a child run, then the end. */
const REVIEWED_THEN_LEGAL = {
  name: 'contract_reviewed_then_legal', label: 'Contract Reviewed Then Legal', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('manager_review', 'Manager', 'u_mgr'),
    { id: 'legal', type: 'subflow', label: 'Legal subflow', config: { flowName: CHILD.name } },
    { id: 'done', type: 'end', label: 'Done' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'r1', source: 'start', target: 'manager_review' },
    { id: 'r2', source: 'manager_review', target: 'legal', label: 'approve' },
    { id: 'r3', source: 'manager_review', target: 'no', label: 'reject' },
    { id: 'r4', source: 'legal', target: 'done' },
  ],
};

/**
 * [#38838] One node fanning out over two UNCONDITIONAL edges to two approval
 * steps: the engine runs both targets together, both open a request, and only
 * the first holds the run's suspension — the second's decision never moves the
 * run. Refused at authoring now; the refusal is pinned at the publish door below.
 */
/** Each step's decision routed by its exact label, as the metadata door requires. */
const ROUTED_DECISIONS = [
  { id: 'f3', source: 'a_review', target: 'ok', label: 'approve' },
  { id: 'f4', source: 'a_review', target: 'no', label: 'reject' },
  { id: 'f5', source: 'b_review', target: 'ok', label: 'approve' },
  { id: 'f6', source: 'b_review', target: 'no', label: 'reject' },
];
const unconditionalFanOut = (name: string) => ({
  name, label: 'Fan out', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('a_review', 'A', 'u_mgr'),
    step('b_review', 'B', 'u_dir'),
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'f1', source: 'start', target: 'a_review' },
    { id: 'f2', source: 'start', target: 'b_review' },
    ...ROUTED_DECISIONS,
  ],
});

/**
 * [#38838] The same two steps behind a `decision`'s two conditioned edges: one is taken.
 * [#38875] Through a `decision`, not two edge conditions out of `start`: a
 * non-decision node takes every conditioned edge whose condition holds, one
 * after another, and a first branch that parks leaves the second untaken —
 * that shape is refused at publish (the describe at the foot of this file).
 */
const conditionalFanOut = (name: string) => {
  const base = unconditionalFanOut(name);
  return {
    ...base,
    nodes: [...base.nodes, { id: 'route', type: 'decision', label: 'Route' }],
    edges: [
      { id: 'f0', source: 'start', target: 'route' },
      { id: 'f1', source: 'route', target: 'a_review', condition: 'record.amount < 1000' },
      { id: 'f2', source: 'route', target: 'b_review', condition: 'record.amount >= 1000' },
      ...ROUTED_DECISIONS,
    ],
  };
};

/**
 * [#38875] Two conditioned edges out of one non-decision node, both true: the
 * card's shape. The node takes them one after another; `a_review` parks the
 * run first, and on resume the run continues from `a_review`, never back at
 * `x1`, so `b_review` is never taken. Refused at publish now.
 */
const conditionedBranchesBothTrue = (name: string) => ({
  name, label: 'Conditioned branches', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'x1', type: 'assignment', label: 'X1', config: { assignments: { took_x1: 'yes' } } },
    step('a_review', 'A', 'u_mgr'),
    step('b_review', 'B', 'u_dir'),
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'c0', source: 'start', target: 'x1' },
    { id: 'c1', source: 'x1', target: 'a_review', condition: 'true' },
    { id: 'c2', source: 'x1', target: 'b_review', condition: 'true' },
    ...ROUTED_DECISIONS,
  ],
});

/** [#38875] The prescription: the branch that parks is the last one `x1` takes, so the one before it has run. */
const pausingBranchLast = (name: string) => ({
  name, label: 'Pausing branch last', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'x1', type: 'assignment', label: 'X1', config: { assignments: { took_x1: 'yes' } } },
    { id: 's_sync', type: 'assignment', label: 'Sync', config: { assignments: { took_sync: 'yes' } } },
    step('a_review', 'A', 'u_mgr'),
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
    { id: 'synced', type: 'end', label: 'Synced' },
  ],
  edges: [
    { id: 'c0', source: 'start', target: 'x1' },
    { id: 'c1', source: 'x1', target: 's_sync', condition: 'true' },
    { id: 'c2', source: 'x1', target: 'a_review', condition: 'true' },
    { id: 'c3', source: 's_sync', target: 'synced' },
    ...ROUTED_DECISIONS.slice(0, 2),
  ],
});

/** What `flow_steps` serves for every `contract_approval` request: its trunk. */
const CONTRACT_TRUNK = ['manager_review', 'legal_finance_joint', 'executive_signoff', 'gm_signoff'];

describe('[#26668] the approvals get serves the route a request takes, not the flow\'s trunk', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let now = Date.parse('2026-10-27T09:00:00.000Z');
  let seq = 0;

  /** Start `flow` on a fresh contract; answer the request it paused on. */
  const submit = async (flow: string, fields: Record<string, unknown>): Promise<any> => {
    const record = { id: `C_${++seq}`, title: `Contract ${seq}`, amount: 100, route_legal: false, route_finance: false, ...fields };
    await engine.insert('crm_contract', record, { context: SYSTEM } as any);
    const run = await automation.execute(flow, { object: 'crm_contract', record, userId: SUBMITTER } as any);
    expect(run.status, `${flow} paused on its first step`).toBe('paused');
    return pendingOn(record.id);
  };
  /** The one pending request on a contract, or `undefined`. */
  const pendingOn = async (recordId: string): Promise<any> => {
    const rows: any[] = await engine.find('sys_approval_request', {
      where: { record_id: recordId, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    expect(rows.length, `at most one pending request on ${recordId}`).toBeLessThanOrEqual(1);
    return rows[0];
  };
  /** `decider` approves `req`; answer the request the run paused on next. */
  const approve = async (req: any, decider: string): Promise<any> => {
    const out = await svc.decide(req.id, { decision: 'approve', actorId: decider }, asUser(decider));
    expect([out.finalized, out.resumed], `${decider} approved ${req.flow_node_id}`).toEqual([true, true]);
    return pendingOn(req.record_id);
  };
  /** `decider` rejects `req`; the run walks the `reject` edge to its end. */
  const reject = async (req: any, decider: string): Promise<void> => {
    const out = await svc.decide(req.id, { decision: 'reject', actorId: decider, comment: 'Not this quarter' }, asUser(decider));
    expect([out.finalized, out.resumed], `${decider} rejected ${req.flow_node_id}`).toEqual([true, true]);
    expect(await pendingOn(req.record_id), 'nothing pending after the rejection').toBeUndefined();
  };
  /** The get, as the submitter reads it. */
  const get = async (req: any): Promise<any> => svc.getRequest(req.id, asUser(SUBMITTER));
  const states = (steps: any[] | undefined) => (steps ?? []).map((s) => [s.id, s.state]);

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, contract, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-route-test', 'approvals-route-test');
    }
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);

    automation = new AutomationEngine(silent);
    // The gateways are `decision` nodes and the hosted case a `subflow`, built-ins
    // a bare engine starts without.
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      logger: silent,
    });
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
    automation.registerFlow(CONTRACT.name, CONTRACT as any);
    automation.registerFlow(LINEAR.name, LINEAR as any);
    automation.registerFlow(CHILD.name, CHILD as any);
    automation.registerFlow(HOSTED.name, HOSTED as any);
    automation.registerFlow(REVIEWED_THEN_LEGAL.name, REVIEWED_THEN_LEGAL as any);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the reported route, manager → finance only: the passed step and the current one, undecided past it', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    const finance = await approve(manager, 'u_mgr');
    expect(finance?.flow_node_id, 'the gateway sent the run to the finance-only rung').toBe('finance_only');

    const row = await get(finance);
    // The defect, as measured: the trunk names every rung but this one, all upcoming.
    expect(states(row.flow_steps)).toEqual(CONTRACT_TRUNK.map((id) => [id, 'upcoming']));
    expect(row.flow_route).toEqual({
      steps: [
        { id: 'manager_review', label: 'Manager', state: 'done' },
        { id: 'finance_only', label: 'Finance', state: 'current' },
      ],
      ahead: 'undecided',
    });
  });

  it('at the first step, a gateway right after it is served undecided, never the trunk\'s branch', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    const row = await get(manager);
    expect(states(row.flow_steps)).toEqual(CONTRACT_TRUNK.map((id, i) => [id, i === 0 ? 'current' : 'upcoming']));
    expect(row.flow_route).toEqual({
      steps: [{ id: 'manager_review', label: 'Manager', state: 'current' }],
      ahead: 'undecided',
    });
  });

  it('a branch that rejoins the trunk: legal only, then the executive above 500000', async () => {
    const manager = await submit(CONTRACT.name, { amount: 750000, route_legal: true });
    const legal = await approve(manager, 'u_mgr');
    expect(legal?.flow_node_id).toBe('legal_only');
    const executive = await approve(legal, 'u_legal');
    expect(executive?.flow_node_id).toBe('executive_signoff');

    const row = await get(executive);
    // The trunk shows its own branch, the joint rung, as passed: a rung this run never visited.
    expect(states(row.flow_steps)).toEqual([
      ['manager_review', 'done'], ['legal_finance_joint', 'done'], ['executive_signoff', 'current'], ['gm_signoff', 'upcoming'],
    ]);
    expect(states(row.flow_route.steps)).toEqual([
      ['manager_review', 'done'], ['legal_only', 'done'], ['executive_signoff', 'current'],
    ]);
    expect(row.flow_route.ahead).toBe('undecided');
  });

  it('a decided request ends its route at itself; at the last step, the outcome says the approval ended', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    const finance = await approve(manager, 'u_mgr');
    await approve(finance, 'u_fin');

    const row = await get(finance);
    expect(row.status).toBe('approved');
    expect(row.flow_route).toEqual({
      steps: [
        { id: 'manager_review', label: 'Manager', state: 'done' },
        { id: 'finance_only', label: 'Finance', state: 'done' },
      ],
      ahead: 'decided',
      // [#35863] Both gateways past the finance rung fall through to the end: no later request.
      outcome: { status: 'approved', ended: true },
    });
  });

  it('[#35863] a request decided at step 1 of a two-step route: the outcome says step 2 is pending, then that the approval ended there', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    const finance = await approve(manager, 'u_mgr');

    const before = await get(manager);
    expect(before.flow_route).toEqual({
      steps: [{ id: 'manager_review', label: 'Manager', state: 'done' }],
      ahead: 'decided',
      outcome: { step: { id: 'finance_only', label: 'Finance' }, status: 'pending', ended: false },
    });

    await reject(finance, 'u_fin');
    const after = await get(manager);
    expect(after.flow_route.outcome).toEqual({ step: { id: 'finance_only', label: 'Finance' }, status: 'rejected', ended: true });
  });

  it('[#35863] a request rejected at the first step: the outcome says the approval ended there, rejected', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    await reject(manager, 'u_mgr');

    const row = await get(manager);
    expect(row.flow_route).toEqual({
      steps: [{ id: 'manager_review', label: 'Manager', state: 'current' }],
      ahead: 'decided',
      outcome: { status: 'rejected', ended: true },
    });
  });

  it('[#35863] an approval inside a subflow: its child run\'s end is not served as the end of the record\'s approval', async () => {
    const legal = await submit(HOSTED.name, {});
    expect(legal?.flow_node_id).toBe('legal_review');
    expect(legal.flow_run_id, 'the legal step runs in a child run').toBeTruthy();
    const gm = await approve(legal, 'u_legal');
    // The child run completed; the root run went on to the general manager under its own run id.
    expect(gm?.flow_node_id).toBe('gm_signoff');
    expect(gm.flow_run_id).not.toBe(legal.flow_run_id);
    expect((await automation.getRun(legal.flow_run_id))?.status, 'the child run itself has ended').toBe('completed');

    const row = await get(legal);
    expect(row.status).toBe('approved');
    expect(row.flow_route.ahead).toBe('decided');
    // Nothing later in the child run, and the child's end is not the approval's: no outcome.
    expect('outcome' in row.flow_route).toBe(false);

    // The root run's own last request: the run completed, but its flow starts a child run, whose
    // requests are not among this run's rows, so the approval is not known to have ended here.
    await approve(gm, 'u_gm');
    expect((await automation.getRun(gm.flow_run_id))?.status, 'the root run itself has ended').toBe('completed');
    expect('outcome' in (await get(gm)).flow_route).toBe(false);
  });

  it('[#35863] a later step in a child run: the root run\'s end is not served as "ended here" for the request before it', async () => {
    const manager = await submit(REVIEWED_THEN_LEGAL.name, {});
    expect(manager?.flow_node_id).toBe('manager_review');
    const legal = await approve(manager, 'u_mgr');
    expect(legal?.flow_node_id).toBe('legal_review');
    expect(legal.flow_run_id, 'the legal step runs in a child run').not.toBe(manager.flow_run_id);

    // Legal rejects; the child run ends and the root run walks on to its end.
    await reject(legal, 'u_legal');
    expect((await automation.getRun(manager.flow_run_id))?.status, 'the root run has ended').toBe('completed');

    // The root run's rows hold only the manager's request. "The approval ended here, approved"
    // would be wrong twice: it went on to legal, and legal's rejection was the last decision.
    const row = await get(manager);
    expect(row.status).toBe('approved');
    expect(row.flow_route).toEqual({
      steps: [{ id: 'manager_review', label: 'Manager', state: 'done' }],
      ahead: 'decided',
    });
  });

  it('[#35863] a flow edited after the run is not judged by the edit: the run\'s own body hosted a subflow', async () => {
    // The run's body: the manager, then legal in a child run. Registered under its own name so the edit below touches no other pin.
    const name = 'contract_edited_after_run';
    automation.registerFlow(name, { ...REVIEWED_THEN_LEGAL, name } as any);
    await new Promise((r) => setTimeout(r, 5)); // registered strictly before the run starts
    const manager = await submit(name, {});
    const legal = await approve(manager, 'u_mgr');
    expect(legal.flow_run_id, 'the legal step runs in a child run').not.toBe(manager.flow_run_id);
    await reject(legal, 'u_legal');
    expect((await automation.getRun(manager.flow_run_id))?.status, 'the root run has ended').toBe('completed');
    expect('outcome' in (await get(manager)).flow_route).toBe(false);

    // The flow is edited to drop its subflow, under the SAME version number: the body armed now hosts no child run.
    const { nodes, edges } = REVIEWED_THEN_LEGAL;
    automation.registerFlow(name, {
      ...REVIEWED_THEN_LEGAL, name,
      nodes: nodes.filter((n) => n.id !== 'legal'),
      edges: [...edges.filter((e) => e.source !== 'legal' && e.target !== 'legal'), { id: 'r5', source: 'manager_review', target: 'done', label: 'approve' }],
    } as any);
    // Still no outcome: the run ran the body with the subflow, and legal's rejection was the last decision.
    const row = await get(manager);
    expect(row.flow_route).toEqual({ steps: [{ id: 'manager_review', label: 'Manager', state: 'done' }], ahead: 'decided' });

    // A run started on the edited body does end at the manager: "ended" is judged by the body a run ran.
    await new Promise((r) => setTimeout(r, 5));
    const next = await submit(name, {});
    await approve(next, 'u_mgr');
    expect((await get(next)).flow_route.outcome).toEqual({ status: 'approved', ended: true });
  });

  it('[#35863] a rollback re-arms an older body: a run of the newer one is not judged by it', async () => {
    const name = 'contract_rolled_back';
    const { nodes, edges } = REVIEWED_THEN_LEGAL;
    // Version 1 has no subflow; version 2, the one the run runs, adds legal in a child run.
    automation.registerFlow(name, {
      ...REVIEWED_THEN_LEGAL, name, version: 1,
      nodes: nodes.filter((n) => n.id !== 'legal'),
      edges: [...edges.filter((e) => e.source !== 'legal' && e.target !== 'legal'), { id: 'r5', source: 'manager_review', target: 'done', label: 'approve' }],
    } as any);
    automation.registerFlow(name, { ...REVIEWED_THEN_LEGAL, name, version: 2 } as any);
    await new Promise((r) => setTimeout(r, 5));
    const manager = await submit(name, {});
    const legal = await approve(manager, 'u_mgr');
    await reject(legal, 'u_legal');
    expect((await automation.getRun(manager.flow_run_id))?.status, 'the root run has ended').toBe('completed');

    // Version 1 armed again: a body with no subflow, registered before the run started, but not the body it ran.
    automation.rollbackFlow(name, 1);
    expect('outcome' in (await get(manager)).flow_route).toBe(false);
  });

  it('[#35863] a request whose snapshot does not say its run is a root run is never served "ended"', async () => {
    const manager = await submit(LINEAR.name, {});
    const director = await approve(manager, 'u_mgr');
    const gm = await approve(director, 'u_dir');
    await approve(gm, 'u_gm');
    expect((await get(gm)).flow_route.outcome).toEqual({ status: 'approved', ended: true });

    // As a request opened before the stamp reads: the run ended, but it is not known to be the root run.
    const [stored]: any[] = await engine.find('sys_approval_request', { where: { id: gm.id }, context: SYSTEM } satisfies EngineQueryOptions);
    const cfg = JSON.parse(stored.node_config_json);
    expect(cfg.__runRoot, 'the approval node stamps a root run').toBe(true);
    delete cfg.__runRoot;
    await engine.update('sys_approval_request', { id: gm.id, node_config_json: JSON.stringify(cfg) }, { context: SYSTEM } as any);
    expect('outcome' in (await get(gm)).flow_route).toBe(false);
    // An earlier request of the same run keeps its own stamp: it still says the approval went on and ended.
    expect((await get(manager)).flow_route.outcome).toEqual({ step: { id: 'gm_signoff', label: 'General Manager' }, status: 'approved', ended: true });
  });

  it('[#35863] a pending request is never served an outcome', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    const row = await get(manager);
    expect('outcome' in row.flow_route).toBe(false);
  });

  it('on a linear flow the trunk is the route: at every step the route equals flow_steps, ending at the flow\'s end', async () => {
    let req = await submit(LINEAR.name, {});
    for (const [node, decider] of [['manager_review', 'u_mgr'], ['director_review', 'u_dir'], ['gm_signoff', 'u_gm']] as const) {
      expect(req?.flow_node_id).toBe(node);
      const row = await get(req);
      expect(row.flow_route.steps, `at ${node}`).toEqual(row.flow_steps);
      expect(row.flow_route.ahead, `at ${node}`).toBe('end');
      if (node !== 'gm_signoff') req = await approve(req, decider);
    }
  });

  it('the list read serves no route, as it serves no flow_steps', async () => {
    const manager = await submit(CONTRACT.name, { amount: 250000, route_finance: true });
    const rows = await svc.listRequests({ object: 'crm_contract', recordId: manager.record_id }, asUser(SUBMITTER));
    expect(rows.map((r: any) => [r.id, 'flow_route' in r, 'flow_steps' in r])).toEqual([[manager.id, false, false]]);
  });
});

/**
 * "Ended" is judged against the content of the body the run ran, as its
 * durable run row records it, not against this process's registrations.
 *
 * The rig is the one above, plus a durable suspended-run store shared by
 * every engine here: a second engine on the same store is a restart, or a
 * second replica. Every pin reads a request whose root run has ended.
 *
 * ⚠️ Direction, measured on the registration-time witness this replaces: the
 * restart and same-content re-registration pins were RED there (`outcome`
 * absent: the body armed now was registered after the run started), and the
 * two pins for a body the run did not run were RED the other way (`ended:
 * true` served for the edited body). The controls are green on both.
 */
describe('the approval-ended witness is the content of the body the run ran, durable across restarts', () => {
  let engine: ObjectQL;
  let store: InMemorySuspendedRunStore;
  let now = Date.parse('2026-11-30T09:00:00.000Z');
  let seq = 0;

  /** An engine over the shared store, with the built-ins, the approval node and `flows` registered. */
  const bootEngine = (svc: ApprovalService, ...flows: any[]): AutomationEngine => {
    const automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    automation.setSuspendedRunStore(store);
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
    for (const flow of flows) automation.registerFlow(flow.name, flow);
    return automation;
  };
  /** The get, as the submitter reads it, through `svc`. */
  const read = async (svc: ApprovalService, req: any): Promise<any> => svc.getRequest(req.id, asUser(SUBMITTER));
  const newService = (): ApprovalService => new ApprovalService({
    engine: engine as any,
    clock: { now: () => new Date(now += 1000) },
    logger: silent,
  });
  const pendingOn = async (recordId: string): Promise<any> => {
    const rows: any[] = await engine.find('sys_approval_request', {
      where: { record_id: recordId, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    return rows[0];
  };
  const submit = async (automation: AutomationEngine, flow: string): Promise<any> => {
    const record = { id: `D_${++seq}`, title: `Contract D${seq}`, amount: 100, route_legal: false, route_finance: false };
    await engine.insert('crm_contract', record, { context: SYSTEM } as any);
    const run = await automation.execute(flow, { object: 'crm_contract', record, userId: SUBMITTER } as any);
    expect(run.status, `${flow} paused on its first step`).toBe('paused');
    return pendingOn(record.id);
  };
  const decide = async (svc: ApprovalService, req: any, decider: string, decision: 'approve' | 'reject'): Promise<any> => {
    const out = await svc.decide(req.id, { decision, actorId: decider, ...(decision === 'reject' ? { comment: 'Not this quarter' } : {}) }, asUser(decider));
    expect([out.finalized, out.resumed], `${decider} ${decision}d ${req.flow_node_id}`).toEqual([true, true]);
    return pendingOn(req.record_id);
  };
  /** LINEAR under its own name: no child run anywhere, so "ended" turns on the witness alone. */
  const linear = (name: string) => ({ ...LINEAR, name });
  /** The manager, then legal in a child run: the body a run must not be judged by once edited away. */
  const hosting = (name: string, version: number) => ({ ...REVIEWED_THEN_LEGAL, name, version });
  /** The same flow edited to drop its child run. */
  const dropped = (name: string, version: number) => {
    const { nodes, edges } = REVIEWED_THEN_LEGAL;
    return {
      ...REVIEWED_THEN_LEGAL, name, version,
      nodes: nodes.filter((n) => n.id !== 'legal'),
      edges: [...edges.filter((e) => e.source !== 'legal' && e.target !== 'legal'), { id: 'r5', source: 'manager_review', target: 'done', label: 'approve' }],
    };
  };
  /** A three-step linear run walked to its end on `automation`: its last request, decided. */
  const runLinearToEnd = async (svc: ApprovalService, automation: AutomationEngine, name: string): Promise<any> => {
    const manager = await submit(automation, name);
    const director = await decide(svc, manager, 'u_mgr', 'approve');
    const gm = await decide(svc, director, 'u_dir', 'approve');
    expect(await decide(svc, gm, 'u_gm', 'approve'), 'nothing pending at the end').toBeUndefined();
    expect((await automation.getRun(gm.flow_run_id))?.status, 'the run has ended').toBe('completed');
    return gm;
  };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, contract, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-witness-test', 'approvals-witness-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);
  });

  beforeEach(() => {
    store = new InMemorySuspendedRunStore();
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('a run, then a restart that registers the same body again: the read still serves "ended"', async () => {
    const svc = newService();
    const name = 'witness_restart';
    const first = bootEngine(svc, linear(name));
    const gm = await runLinearToEnd(svc, first, name);
    expect((await read(svc, gm)).flow_route.outcome).toEqual({ status: 'approved', ended: true });

    // The restart: a new engine over the same store, nothing of the run in memory, the body registered after the run.
    const second = bootEngine(svc, linear(name));
    expect(await second.getRunFlowChecksum(gm.flow_run_id), 'the run\'s identity is read off its durable row').toMatch(/^sha256:/);
    expect((await read(svc, gm)).flow_route.outcome).toEqual({ status: 'approved', ended: true });
  });

  it('a run, then the same content registered again in the same process: the read still serves "ended"', async () => {
    const svc = newService();
    const name = 'witness_reregistered';
    const automation = bootEngine(svc, linear(name));
    const gm = await runLinearToEnd(svc, automation, name);
    automation.registerFlow(name, linear(name) as any);
    expect((await read(svc, gm)).flow_route.outcome).toEqual({ status: 'approved', ended: true });
  });

  it('a rollback made before the run started and undone after it: the body armed again is not the one the run ran', async () => {
    const svc = newService();
    const name = 'witness_rollback_undone';
    // Version 1 hosts the legal child run; version 2, the newest registration, drops it.
    const automation = bootEngine(svc, CHILD, hosting(name, 1), dropped(name, 2));
    automation.rollbackFlow(name, 1);
    await new Promise((r) => setTimeout(r, 5)); // every registration strictly before the run starts
    const manager = await submit(automation, name);
    const legal = await decide(svc, manager, 'u_mgr', 'approve');
    expect(legal.flow_run_id, 'the run ran version 1: legal is a child run').not.toBe(manager.flow_run_id);
    await decide(svc, legal, 'u_legal', 'reject');
    expect((await automation.getRun(manager.flow_run_id))?.status, 'the root run has ended').toBe('completed');

    // Version 2 armed again, by the rollback undone: no new registration, registered before the run started.
    automation.rollbackFlow(name, 2);
    expect(automation.getFlowVersionHistory(name).at(-1)?.definition, 'the armed body is the newest registration').toBe(await automation.getFlow(name));
    // Not "the approval ended here, approved": it went on to legal, whose rejection was the last decision.
    expect((await read(svc, manager)).flow_route).toEqual({
      steps: [{ id: 'manager_review', label: 'Manager', state: 'done' }],
      ahead: 'decided',
    });
  });

  it('two replicas: the reading one registered an edit before the run started on the other, which ran the older body', async () => {
    const runner = newService();
    const reader = newService();
    const name = 'witness_replicas';
    // The reader holds the edit (no child run) before the run starts; the runner still holds the older body.
    const readerEngine = bootEngine(reader, dropped(name, 2));
    const runnerEngine = bootEngine(runner, CHILD, hosting(name, 1));
    await new Promise((r) => setTimeout(r, 5)); // the reader's registration strictly before the run starts
    const manager = await submit(runnerEngine, name);
    const legal = await decide(runner, manager, 'u_mgr', 'approve');
    await decide(runner, legal, 'u_legal', 'reject');
    expect((await runnerEngine.getRun(manager.flow_run_id))?.status, 'the root run has ended').toBe('completed');

    expect(Date.parse(readerEngine.getFlowVersionHistory(name).at(-1)!.createdAt), 'the reader registered its body before the run started')
      .toBeLessThan(Date.parse((await readerEngine.getRun(manager.flow_run_id))!.startedAt));
    expect((await read(reader, manager)).flow_route).toEqual({
      steps: [{ id: 'manager_review', label: 'Manager', state: 'done' }],
      ahead: 'decided',
    });
    // CONTROL: the runner, which holds the body the run ran, serves the same: the run hosts a child run.
    expect('outcome' in (await read(runner, manager)).flow_route).toBe(false);
  });

  it('[#38838] CONTROL: a conditional fan-out (one edge taken) still registers, and its one request resumes the run', async () => {
    // The shape the fan-out refusal below must leave alone: the conditions out
    // of one node are evaluated one after another, so one branch runs, one
    // request opens, and that request's decision moves the run to its end.
    const svc = newService();
    const name = 'witness_conditional_fan_out';
    const automation = bootEngine(svc, conditionalFanOut(name));
    const a = await submit(automation, name);
    const opened: any[] = await engine.find('sys_approval_request', {
      where: { flow_run_id: a.flow_run_id }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    expect(opened.map((r) => [r.flow_node_id, r.status])).toEqual([['a_review', 'pending']]);
    expect(await decide(svc, a, 'u_mgr', 'approve'), 'nothing pending after the one decision').toBeUndefined();
    expect((await automation.getRun(a.flow_run_id))?.status, 'the decision moved the run to its end').toBe('completed');
  });

  it('[#38875] CONTROL: the branch that parks taken LAST, every earlier true branch has run, and the decision ends the run', async () => {
    // The prescription the refusal at the foot of this file gives, run on the
    // real engine: `s_sync` runs before `a_review` parks, one request opens,
    // and its decision moves the run to its end.
    const svc = newService();
    const name = 'witness_pausing_branch_last';
    const automation = bootEngine(svc, pausingBranchLast(name));
    const a = await submit(automation, name);
    expect(a.flow_node_id).toBe('a_review');
    expect(await decide(svc, a, 'u_mgr', 'approve'), 'nothing pending after the one decision').toBeUndefined();
    const run = await automation.getRun(a.flow_run_id);
    expect(run?.status, 'the decision moved the run to its end').toBe('completed');
    expect(run?.steps.filter((s) => s.status === 'success').map((s) => s.nodeId), 'the earlier true branch ran')
      .toEqual(expect.arrayContaining(['x1', 's_sync', 'a_review']));
  });

  it('CONTROL: a run of the edited body itself, read on a replica that holds that body, serves "ended"', async () => {
    const runner = newService();
    const reader = newService();
    const name = 'witness_replicas_same';
    const readerEngine = bootEngine(reader, dropped(name, 2));
    const runnerEngine = bootEngine(runner, dropped(name, 2));
    const manager = await submit(runnerEngine, name);
    expect(await decide(runner, manager, 'u_mgr', 'approve'), 'nothing pending at the end').toBeUndefined();
    expect(await readerEngine.getRunFlowChecksum(manager.flow_run_id)).toBe(readerEngine.getFlowBodyChecksum(await readerEngine.getFlow(name)));
    expect((await read(reader, manager)).flow_route.outcome).toEqual({ status: 'approved', ended: true });
  });
});

/**
 * [#38838] A node fanning out to two approval steps over unconditional edges is
 * refused at save and publish, the authoring-time half of the limit #3267 ruled 禁 for a
 * region body: a durable pause where the run cannot park. Measured before the
 * rule on this file's own rig: the flow registered and ran, ONE run held two
 * `pending` requests, only the first held the run's suspension, and deciding
 * the second answered `RESUME_TARGET_LOST`. The rule lives in the flow schema
 * (`flow-concurrent-pause.ts`, beside the region rule), so every door that
 * parses a flow refuses it; pinned here at the metadata door a Studio save and
 * publish reach, with the ADR-0112 envelope, and at `registerFlow`.
 *
 * ⚠️ Direction, measured: on the unfixed schema the active save, the draft
 * save and the registration below all succeed (RED); the control is green on both.
 * The read-side guard for a sibling request (`routeOutcome` measures "later"
 * from the decision) keeps its own unit pin in `approval-route.test.ts`.
 */
describe('[#38838] a fan-out to two approval steps is refused at publish', () => {
  const PKG = 'app.crm';
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let protocol: any;

  // ONE kernel for the describe (#38976): a cold `kernel.bootstrap()` per case
  // pushed the first case past vitest's 5 s default on loaded CI shards. The
  // cases share it safely: each saves under its own flow name and reads back
  // only that name; the refusals write nothing, and the one write (the
  // control's publish) is a row no other case reads.
  beforeAll(() => boot(), 30_000);
  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  /** Real kernel, real ObjectQL engine and metadata protocol, real automation engine, the real approvals plugin. */
  async function boot() {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new ApprovalsServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    protocol = kernel.getService('protocol');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    (ql.registry as any).installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'crm' }, 'authored');
    await ql.syncSchemas();
  }
  const activeRows = async (name: string) =>
    ((await ql.find('sys_metadata', { where: { type: 'flow', name }, context: { isSystem: true } })) as any[])
      .filter((r) => r.state === 'active');
  const refusalText = (err: any) => JSON.stringify({ message: err?.message, issues: err?.issues ?? err?.details });
  const LEAD = 'Node `start` fans out to concurrent branches that each reach a node that parks the run';

  it('an active save is refused with 422 INVALID_METADATA, naming the fan-out and both branches', async () => {
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'fan_out_active', item: unconditionalFanOut('fan_out_active'), packageId: PKG,
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    expect(refusalText(err)).toContain(LEAD);
    expect(refusalText(err)).toContain('edge `f2` (`start` → `b_review`) reaches `b_review` (`approval`)');
    expect(await activeRows('fan_out_active')).toEqual([]);
  });

  it('a draft save is refused too: the flow schema is judged at every save, a draft included', async () => {
    // Measured: the schema half of the door runs on a draft (only the author-time
    // lint waits for the promotion), so this never reaches the publish step.
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'fan_out_draft', item: unconditionalFanOut('fan_out_draft'), packageId: PKG, mode: 'draft',
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    expect(refusalText(err)).toContain(LEAD);
    expect(await ql.find('sys_metadata', { where: { type: 'flow', name: 'fan_out_draft' }, context: { isSystem: true } })).toEqual([]);
  });

  it('the engine refuses to register it, so a stored copy never runs either', () => {
    const automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    expect(() => automation.registerFlow('fan_out_engine', unconditionalFanOut('fan_out_engine'))).toThrow(LEAD);
  });

  it('CONTROL: the conditional fan-out (one edge taken) publishes', async () => {
    const out = await protocol.saveMetaItem({
      type: 'flow', name: 'fan_out_conditional', item: conditionalFanOut('fan_out_conditional'), packageId: PKG,
    });
    expect(out.success).toBe(true);
    expect(await activeRows('fan_out_conditional')).toHaveLength(1);
  });
});

/**
 * [#38875] A node whose conditioned out-edges both hold, the first leading to
 * an approval, is refused at save and publish — the sequential twin of the
 * fan-out refusal above, by the same ruling. Measured before the rule on the
 * witness rig: the flow registered and ran, `a_review` opened and parked the
 * run, `b_review` never opened, and after `a_review`'s decision the run
 * completed with `b_review` never run, no error anywhere. The rule lives
 * beside the fan-out rule (`flow-concurrent-pause.ts`), so every door that
 * parses a flow refuses it; pinned here at the metadata door with the ADR-0112
 * envelope, and at `registerFlow`.
 *
 * ⚠️ Direction, measured: on a spec built without the rule the active save,
 * the draft save and the registration below all succeed (RED); the control is
 * green on both.
 */
describe('[#38875] a branch that parks the run, taken before a sibling, is refused at publish', () => {
  const PKG = 'app.crm';
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let protocol: any;

  // ONE kernel for the describe (#38976): a cold `kernel.bootstrap()` per case
  // pushed the first case past vitest's 5 s default on loaded CI shards. The
  // cases share it safely: each saves under its own flow name and reads back
  // only that name; the refusals write nothing, and the one write (the
  // control's publish) is a row no other case reads.
  beforeAll(() => boot(), 30_000);
  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  /** Real kernel, real ObjectQL engine and metadata protocol, real automation engine, the real approvals plugin. */
  async function boot() {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new ApprovalsServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    protocol = kernel.getService('protocol');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    (ql.registry as any).installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'crm' }, 'authored');
    await ql.syncSchemas();
  }
  const rows = async (name: string) =>
    (await ql.find('sys_metadata', { where: { type: 'flow', name }, context: { isSystem: true } })) as any[];
  const refusalText = (err: any) => JSON.stringify({ message: err?.message, issues: err?.issues ?? err?.details });
  const LEAD = 'Node `x1` takes edge `c1` (`x1` → `a_review`) before `c2` (`x1` → `b_review`)';

  it('an active save is refused with 422 INVALID_METADATA, naming the node, the parking branch and the untaken edge', async () => {
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'branches_active', item: conditionedBranchesBothTrue('branches_active'), packageId: PKG,
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    expect(refusalText(err)).toContain(LEAD);
    expect(refusalText(err)).toContain('reaches `a_review` (`approval`), a node that parks the run');
    expect(await rows('branches_active')).toEqual([]);
  });

  it('a draft save is refused too: the flow schema is judged at every save, a draft included', async () => {
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'branches_draft', item: conditionedBranchesBothTrue('branches_draft'), packageId: PKG, mode: 'draft',
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    expect(refusalText(err)).toContain(LEAD);
    expect(await rows('branches_draft')).toEqual([]);
  });

  it('the engine refuses to register it, so a stored copy never runs either', () => {
    const automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    expect(() => automation.registerFlow('branches_engine', conditionedBranchesBothTrue('branches_engine'))).toThrow(LEAD);
  });

  it('CONTROL: the branch that parks taken last publishes', async () => {
    const out = await protocol.saveMetaItem({
      type: 'flow', name: 'branches_last', item: pausingBranchLast('branches_last'), packageId: PKG,
    });
    expect(out.success).toBe(true);
    expect((await rows('branches_last')).filter((r) => r.state === 'active')).toHaveLength(1);
  });
});

/** Holds one `load` of a run until the case lets it go: a remote store's round trip, in flight. */
class HoldableStore extends InMemorySuspendedRunStore {
  private held: { runId: string; reached: () => void; open: Promise<void> } | undefined;
  holdNextLoad(runId: string): { reached: Promise<void>; release: () => void } {
    let reached!: () => void;
    let release!: () => void;
    const reachedP = new Promise<void>((r) => { reached = r; });
    const open = new Promise<void>((r) => { release = r; });
    this.held = { runId, reached, open };
    return { reached: reachedP, release };
  }
  override async load(runId: string) {
    const held = this.held;
    if (held !== undefined && held.runId === runId) {
      this.held = undefined;
      held.reached();
      await held.open;
    }
    return super.load(runId);
  }
}

/**
 * [#38876] A branch whose `subflow` / `map` child parks, where the run cannot
 * park, fails the run loud at run time — the shapes the two parse rules above
 * cannot see, because a `subflow` / `map` pauses only when the child flow it
 * names does (ruling D: not judged by type). The engine half is
 * `branch-suspension-refusal.ts` in `service-automation`, the region refusal's
 * twin: the run is failed with a named refusal and each child run a refused
 * node parked is cancelled.
 *
 * Measured before the change on this rig, through `registerFlow` + execute:
 *  - CONCURRENT, a fan-out to an approval and a `subflow` whose child parks on
 *    its own approval: two pending requests, two suspensions. Decided parent
 *    first, the parent completed on its own decision and the work after the
 *    `subflow` never ran; decided child first, the child's completion consumed
 *    the parent's approval pause, the parent completed, and the parent's own
 *    request stayed `pending` with a decision answering `RESUME_TARGET_LOST`.
 *  - SEQUENTIAL, an earlier true conditioned edge into that `subflow` beside a
 *    later true conditioned edge to a synchronous step: the child's request
 *    opened and decided, the run completed, the later step never ran.
 * Both now fail at execute with the refusal, and no run is left parked.
 *
 * ⚠️ Direction, measured: against a `service-automation` dist built without the
 * change every refusal case below is RED (the run answers `paused`); the
 * controls are green on both.
 */
describe('[#38876] a branch whose subflow child parks, where the run cannot park, fails the run at run time', () => {
  let engine: ObjectQL;
  let seq = 0;
  let now = Date.parse('2026-12-02T09:00:00.000Z');

  // ONE engine for the describe (#38976's lesson: a cold boot per case pushed
  // the first case past vitest's default on loaded shards). Each case boots its
  // own AutomationEngine over a fresh suspended-run store and runs its own flow
  // name on its own record, so the cases share only the object tables.
  beforeAll(() => boot(), 30_000);
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  async function boot() {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, contract, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-branch-pause-test', 'approvals-branch-pause-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);
  }

  /** A fresh engine with the built-ins, the approval node and `flows` registered: the door a published flow reaches. */
  const bootEngine = (...flows: any[]) => bootEngineOver(new InMemorySuspendedRunStore(), ...flows);
  const bootEngineOver = (store: InMemorySuspendedRunStore, ...flows: any[]) => {
    const svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(now += 1000) }, logger: silent });
    const errors: string[] = [];
    const automation = new AutomationEngine({ ...silent, error: (m: unknown) => { errors.push(String(m)); } });
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    automation.setSuspendedRunStore(store);
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
    readsBatchItems(automation);
    // `delay` finishes after 40 ms: it decides which branch of a fan-out settles first.
    automation.registerNodeExecutor({
      type: 'delay',
      descriptor: defineActionDescriptor({ type: 'delay', version: '1.0.0', name: 'Delay' }),
      async execute() {
        await new Promise((r) => setTimeout(r, 40));
        return { success: true };
      },
    } as any);
    // `gate` waits until the case opens it: it puts a decision inside the window before a late branch settles.
    let openGate!: () => void;
    const gateOpen = new Promise<void>((r) => { openGate = r; });
    automation.registerNodeExecutor({
      type: 'gate',
      descriptor: defineActionDescriptor({ type: 'gate', version: '1.0.0', name: 'Gate' }),
      async execute() {
        await gateOpen;
        return { success: true };
      },
    } as any);
    for (const flow of flows) automation.registerFlow(flow.name, flow);
    return { svc, automation, openGate, errors };
  };
  const execute = async (automation: AutomationEngine, flow: string) => {
    const record = { id: `B_${++seq}`, title: `Contract B${seq}`, amount: 100, route_legal: false, route_finance: false };
    await engine.insert('crm_contract', record, { context: SYSTEM } as any);
    const result: any = await automation.execute(flow, { object: 'crm_contract', record, userId: SUBMITTER } as any);
    return { record, result };
  };
  const requests = async (recordId: string): Promise<any[]> =>
    (await engine.find('sys_approval_request', { where: { record_id: recordId }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
  const decidePending = async (svc: ApprovalService, recordId: string, nodeId: string, decider: string) => {
    const [row] = (await requests(recordId)).filter((r) => r.flow_node_id === nodeId && r.status === 'pending');
    expect(row, `${nodeId} is pending`).toBeDefined();
    const out = await svc.decide(row.id, { decision: 'approve', actorId: decider }, asUser(decider));
    expect([out.finalized, out.resumed], `${decider} approved ${nodeId}`).toEqual([true, true]);
  };
  const ranNodes = async (automation: AutomationEngine, runId: string) =>
    ((await automation.getRun(runId))?.steps ?? []).filter((s) => s.status === 'success').map((s) => s.nodeId);
  /** The refused run: failed, every run it started cancelled, nothing left parked. */
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  /**
   * The refused run: `failed` with `lead`, every run it started no longer parked.
   * A fan-out answers at its first pause, so a refusal that arrives after it
   * fails the run that already answered `paused`: read its record once it
   * leaves `paused` (3 s at most).
   */
  const expectRefused = async (automation: AutomationEngine, recordId: string, result: any, lead: string) => {
    let run: any = result;
    for (let i = 0; i < 300 && run?.status === 'paused'; i++) {
      await tick();
      run = await automation.getRun(result.runId);
    }
    expect(run?.status).toBe('failed');
    expect(run?.error).toContain(lead);
    const runs = [...new Set((await requests(recordId)).map((r) => String(r.flow_run_id)))];
    expect(runs.length, 'the requests the run opened before it was refused').toBeGreaterThan(0);
    for (const runId of runs) {
      let parked = true;
      for (let i = 0; i < 300 && parked; i++) {
        parked = await automation.hasSuspendedRun(runId);
        if (parked) await tick();
      }
      expect(parked, `run ${runId} is not left parked`).toBe(false);
    }
    return { runs, error: String(run.error) };
  };

  /** One approval, run as the `subflow` / `map` body: the child parks on it. */
  const PARKING_CHILD = {
    name: 'branch_parking_child', label: 'Parking child', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      step('c_review', 'C', 'u_legal'),
      { id: 'ok', type: 'end', label: 'Ok' },
      { id: 'no', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'c1', source: 'start', target: 'c_review' },
      { id: 'c2', source: 'c_review', target: 'ok', label: 'approve' },
      { id: 'c3', source: 'c_review', target: 'no', label: 'reject' },
    ],
  };
  /** A second child that parks on a timer `wait` rather than an approval. */
  const WAITING_CHILD = {
    name: 'branch_waiting_child', label: 'Waiting child', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } },
      { id: 'ok', type: 'end', label: 'Ok' },
    ],
    edges: [
      { id: 'w1', source: 'start', target: 'hold' },
      { id: 'w2', source: 'hold', target: 'ok' },
    ],
  };
  const call = (id: string, type: 'subflow' | 'map' = 'subflow', child = PARKING_CHILD.name) => ({
    id, type, label: `Call ${id}`,
    config: { flowName: child, ...(type === 'map' ? { collection: { dialect: 'cel', source: '[{"id": record.id}]' }, itemObject: 'crm_contract' } : {}) },
  });
  const assign = (id: string) => ({ id, type: 'assignment', label: id, config: { assignments: { [`ran_${id}`]: 'yes' } } });

  /** CONCURRENT: `start` fans out to `a_review` and to `sub`, whose child parks; `s_after` follows `sub`. */
  const fanOutToApprovalAndCall = (name: string, type: 'subflow' | 'map' = 'subflow') => ({
    name, label: 'Fan out to a call', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      step('a_review', 'A', 'u_mgr'),
      call('sub', type),
      assign('s_after'),
      { id: 'ok', type: 'end', label: 'Ok' },
      { id: 'no', type: 'end', label: 'Rejected' },
      { id: 'sub_done', type: 'end', label: 'Sub done' },
    ],
    edges: [
      { id: 'f1', source: 'start', target: 'a_review' },
      { id: 'f2', source: 'start', target: 'sub' },
      { id: 'f3', source: 'a_review', target: 'ok', label: 'approve' },
      { id: 'f4', source: 'a_review', target: 'no', label: 'reject' },
      { id: 'f5', source: 'sub', target: 's_after' },
      { id: 'f6', source: 's_after', target: 'sub_done' },
    ],
  });
  /** CONCURRENT, no pausing node in the parent at all: two calls whose children both park (an approval, a wait). */
  const fanOutToTwoCalls = (name: string) => ({
    name, label: 'Fan out to two calls', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      call('sub_a'),
      call('sub_b', 'subflow', WAITING_CHILD.name),
      { id: 'a_done', type: 'end', label: 'A done' },
      { id: 'b_done', type: 'end', label: 'B done' },
    ],
    edges: [
      { id: 'f1', source: 'start', target: 'sub_a' },
      { id: 'f2', source: 'start', target: 'sub_b' },
      { id: 'f3', source: 'sub_a', target: 'a_done' },
      { id: 'f4', source: 'sub_b', target: 'b_done' },
    ],
  });
  /** SEQUENTIAL: `x1` takes `c1` into `sub` (child parks), then `c2` to `s_sync`; `second` is `c2`'s condition. */
  const callBeforeConditionedSibling = (name: string, second = 'true', callFirst = true) => {
    const c1 = { id: 'c1', source: 'x1', target: 'sub', condition: 'true' };
    const c2 = { id: 'c2', source: 'x1', target: 's_sync', condition: second };
    return {
      name, label: 'Call before a sibling', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        assign('x1'),
        call('sub'),
        assign('s_sync'),
        { id: 'ok', type: 'end', label: 'Ok' },
        { id: 'synced', type: 'end', label: 'Synced' },
      ],
      edges: [
        { id: 'c0', source: 'start', target: 'x1' },
        ...(callFirst ? [c1, c2] : [c2, c1]),
        { id: 'c3', source: 'sub', target: 'ok' },
        { id: 'c4', source: 's_sync', target: 'synced' },
      ],
    };
  };
  /** SEQUENTIAL: `x1`'s `isDefault` edge into `sub` (no condition held), beside an unconditional edge to `s_sync`. */
  const defaultCallBesideUnconditional = (name: string) => ({
    name, label: 'Default call', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      assign('x1'),
      call('sub'),
      assign('s_sync'),
      { id: 'ok', type: 'end', label: 'Ok' },
      { id: 'synced', type: 'end', label: 'Synced' },
    ],
    edges: [
      { id: 'c0', source: 'start', target: 'x1' },
      { id: 'c1', source: 'x1', target: 'sub', isDefault: true },
      { id: 'c2', source: 'x1', target: 's_sync' },
      { id: 'c3', source: 'sub', target: 'ok' },
      { id: 'c4', source: 's_sync', target: 'synced' },
    ],
  });

  /**
   * The reviewer's M1: `start` fans out to `a_review` and to `x1`, whose
   * earlier true edge enters `sub` (child parks) before a later true edge to
   * `s_sync`. `slowApproval` puts a `delay` in front of `a_review`, so the
   * refusal on `x1`'s side arrives first.
   */
  const approvalBesideSequential = (name: string, slowApproval = false) => ({
    name, label: 'Approval beside a sequential call', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      ...(slowApproval ? [{ id: 'slow', type: 'delay', label: 'Slow' }] : []),
      step('a_review', 'A', 'u_mgr'),
      assign('x1'),
      call('sub'),
      assign('s_sync'),
      { id: 'ok', type: 'end', label: 'Ok' },
      { id: 'no', type: 'end', label: 'Rejected' },
      { id: 'sub_done', type: 'end', label: 'Sub done' },
      { id: 'synced', type: 'end', label: 'Synced' },
    ],
    edges: [
      ...(slowApproval
        ? [{ id: 'm0', source: 'start', target: 'slow' }, { id: 'm1', source: 'slow', target: 'a_review' }]
        : [{ id: 'm1', source: 'start', target: 'a_review' }]),
      { id: 'm2', source: 'start', target: 'x1' },
      { id: 'c1', source: 'x1', target: 'sub', condition: 'true' },
      { id: 'c2', source: 'x1', target: 's_sync', condition: 'true' },
      { id: 'm3', source: 'a_review', target: 'ok', label: 'approve' },
      { id: 'm4', source: 'a_review', target: 'no', label: 'reject' },
      { id: 'm5', source: 'sub', target: 'sub_done' },
      { id: 'm6', source: 's_sync', target: 'synced' },
    ],
  });

  /**
   * The approval rig's re-park and resume-wins shapes: `start` fans out to
   * `a_review` and, behind a `gate`, to a late branch whose child parks on a
   * timer. `twoStages` puts `b_review` after `a_review`'s approval, so the
   * decision on `a_review` parks the run again; `sequential` makes the late
   * branch the refused sequential shape (`x1`'s true edge into the call before
   * a true edge to `s_sync`) instead of a call that simply suspends.
   */
  const approvalBesideGatedLate = (name: string, twoStages: boolean, sequential: boolean) => ({
    name, label: 'Approval beside a gated late branch', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      step('a_review', 'A', 'u_mgr'),
      ...(twoStages ? [step('b_review', 'B', 'u_fin')] : []),
      { id: 'late', type: 'gate', label: 'Late' },
      ...(sequential ? [assign('x1'), assign('s_sync'), { id: 'synced', type: 'end', label: 'Synced' }] : []),
      call('sub', 'subflow', WAITING_CHILD.name),
      { id: 'ok', type: 'end', label: 'Ok' },
      { id: 'no', type: 'end', label: 'Rejected' },
      { id: 'sub_done', type: 'end', label: 'Sub done' },
    ],
    edges: [
      { id: 'r1', source: 'start', target: 'a_review' },
      ...(twoStages
        ? [
          { id: 'r2', source: 'a_review', target: 'b_review', label: 'approve' },
          { id: 'r3', source: 'b_review', target: 'ok', label: 'approve' },
          { id: 'r4', source: 'b_review', target: 'no', label: 'reject' },
        ]
        : [{ id: 'r2', source: 'a_review', target: 'ok', label: 'approve' }]),
      { id: 'r5', source: 'a_review', target: 'no', label: 'reject' },
      { id: 'l0', source: 'start', target: 'late' },
      ...(sequential
        ? [
          { id: 'l1', source: 'late', target: 'x1' },
          { id: 'c1', source: 'x1', target: 'sub', condition: 'true' },
          { id: 'c2', source: 'x1', target: 's_sync', condition: 'true' },
          { id: 'c4', source: 's_sync', target: 'synced' },
        ]
        : [{ id: 'l1', source: 'late', target: 'sub' }]),
      { id: 'c3', source: 'sub', target: 'sub_done' },
    ],
  });
  /** Poll until no run is parked (3 s at most); answers what is still parked. */
  const parkedAfterSettling = async (automation: AutomationEngine) => {
    let parked = await automation.listSuspendedRunsDurable();
    for (let i = 0; i < 300 && parked.length > 0; i++) {
      await tick();
      parked = await automation.listSuspendedRunsDurable();
    }
    return parked;
  };
  const LEFT = 'had already left that pause';

  const CONCURRENT = "durable pause on concurrent branches: node 'start' runs its unconditional out-edges together";

  it('CONCURRENT, an approval beside a subflow whose child parks: the run fails naming both, and the child run is cancelled', async () => {
    const { automation } = bootEngine(PARKING_CHILD, fanOutToApprovalAndCall('branch_fan_out_subflow'));
    const { record, result } = await execute(automation, 'branch_fan_out_subflow');
    const { error } = await expectRefused(automation, record.id, result, CONCURRENT);
    expect(error).toContain("node 'a_review'");
    expect(error).toContain("node 'sub' (sub-flow 'branch_parking_child')");
    const [child] = (await requests(record.id)).filter((r) => r.flow_node_id === 'c_review');
    expect((await automation.getRun(child.flow_run_id))?.status, 'the child run the subflow parked').toBe('cancelled');
  });

  it('CONCURRENT, the same through a `map`: refused the same way, the item run cancelled', async () => {
    const { automation } = bootEngine(PARKING_CHILD, fanOutToApprovalAndCall('branch_fan_out_map', 'map'));
    const { record, result } = await execute(automation, 'branch_fan_out_map');
    const { error } = await expectRefused(automation, record.id, result, CONCURRENT);
    expect(error).toContain("node 'sub' (sub-flow 'branch_parking_child')");
    const [child] = (await requests(record.id)).filter((r) => r.flow_node_id === 'c_review');
    expect((await automation.getRun(child.flow_run_id))?.status, 'the item run the map parked').toBe('cancelled');
  });

  it('CONCURRENT, two subflows whose children both park: refused naming both, both child runs cancelled', async () => {
    const { automation } = bootEngine(PARKING_CHILD, WAITING_CHILD, fanOutToTwoCalls('branch_fan_out_two_calls'));
    const { record, result } = await execute(automation, 'branch_fan_out_two_calls');
    const { runs: [approvalChild], error } = await expectRefused(automation, record.id, result, CONCURRENT);
    expect(error).toContain("(sub-flow 'branch_parking_child')");
    expect(error).toContain("(sub-flow 'branch_waiting_child')");
    expect((await automation.getRun(approvalChild))?.status, 'the approval child run').toBe('cancelled');
    let parked = (await automation.listSuspendedRunsDurable()).map((r) => r.flowName);
    for (let i = 0; i < 300 && parked.length > 0; i++) {
      await tick();
      parked = (await automation.listSuspendedRunsDurable()).map((r) => r.flowName);
    }
    expect(parked, 'neither child is left parked, the timer child included').toEqual([]);
  });

  it('SEQUENTIAL, a true conditioned edge into a subflow whose child parks, before a later true sibling: refused, the sibling named', async () => {
    const { automation } = bootEngine(PARKING_CHILD, callBeforeConditionedSibling('branch_sequential_conditioned'));
    const { record, result } = await execute(automation, 'branch_sequential_conditioned');
    const { runs: [child], error } = await expectRefused(automation, record.id, result, "durable pause before a later branch: node 'x1' took edge 'c1'");
    expect(error).toContain("node 'sub' (sub-flow 'branch_parking_child') suspended on that branch");
    expect(error).toContain("edge 'c2' ('x1' → 's_sync')");
    expect((await automation.getRun(child))?.status).toBe('cancelled');
  });

  it('SEQUENTIAL, an isDefault edge into that subflow beside an unconditional sibling: refused, the sibling named', async () => {
    const { automation } = bootEngine(PARKING_CHILD, defaultCallBesideUnconditional('branch_sequential_default'));
    const { record, result } = await execute(automation, 'branch_sequential_default');
    const { error } = await expectRefused(automation, record.id, result, "durable pause before a later branch: node 'x1' took edge 'c1'");
    expect(error).toContain("edge 'c2' ('x1' → 's_sync')");
  });

  it.each([
    ['the approval parks first, the refusal arrives after and fails the parked run', false],
    ['the refusal arrives first and fails the run at execute; the approval opens after', true],
  ] as const)('M1, an approval beside `x1`, whose true edge enters the subflow before a later true edge (%s)', async (_order, slowApproval) => {
    const name = `branch_m1_${slowApproval ? 'refusal_first' : 'approval_first'}`;
    const { automation } = bootEngine(PARKING_CHILD, approvalBesideSequential(name, slowApproval));
    const { record, result } = await execute(automation, name);
    expect(result.status, 'either the run parked on the approval or it failed at once').toMatch(/^(paused|failed)$/);
    if (slowApproval) expect(result.status).toBe('failed');
    else expect(result.status).toBe('paused');
    await tick(80); // the slow approval opens its request in the refusal-first order
    const { runs, error } = await expectRefused(automation, record.id, result, "durable pause before a later branch: node 'x1' took edge 'c1'");
    expect(error).toContain("edge 'c2' ('x1' → 's_sync')");
    const [child] = (await requests(record.id)).filter((r) => r.flow_node_id === 'c_review');
    expect((await automation.getRun(child.flow_run_id))?.status, 'the child run the subflow parked').toBe('cancelled');
    for (const runId of runs) {
      expect(await ranNodes(automation, runId), 'the later edge never ran').not.toContain('s_sync');
    }
  });

  it.each([
    ['a late branch that suspends', false],
    ['a late branch refused as sequential', true],
  ] as const)('RE-PARK: `a_review` approved parks the run at `b_review`, then %s: the run is left there, and `b_review` decides it', async (_late, sequential) => {
    const name = `branch_repark_${sequential ? 'sequential' : 'concurrent'}`;
    const { svc, automation, openGate, errors } = bootEngine(WAITING_CHILD, approvalBesideGatedLate(name, true, sequential));
    const { record, result } = await execute(automation, name);
    expect(result.status).toBe('paused');
    await decidePending(svc, record.id, 'a_review', 'u_mgr');
    expect((await automation.getRun(result.runId))?.status, 'parked again, at b_review').toBe('paused');
    openGate();
    for (let i = 0; i < 300 && !errors.some((m) => m.includes(LEFT)); i++) await tick();
    expect(errors.filter((m) => m.includes(result.runId)), 'judged once, and the run left alone').toEqual([expect.stringContaining(LEFT)]);
    expect((await automation.getRun(result.runId))?.status).toBe('paused');
    await decidePending(svc, record.id, 'b_review', 'u_fin');
    expect((await automation.getRun(result.runId))?.status, 'b_review\'s decision ends the run').toBe('completed');
    expect(await parkedAfterSettling(automation), 'the late timer child is not left parked').toEqual([]);
  });

  it('`b_review` decided while the late watch\'s read of the run is out: the decision waits for it instead of being refused, and resumes the run', async () => {
    const store = new HoldableStore();
    const { svc, automation, openGate, errors } = bootEngineOver(store, WAITING_CHILD, approvalBesideGatedLate('branch_decided_in_window', true, false));
    const { record, result } = await execute(automation, 'branch_decided_in_window');
    expect(result.status).toBe('paused');
    await decidePending(svc, record.id, 'a_review', 'u_mgr');
    expect((await automation.getRun(result.runId))?.status, 'parked again, at b_review').toBe('paused');
    const read = store.holdNextLoad(result.runId);
    openGate();
    await read.reached; // the watch holds the run's gate, its read of the run is out
    const [row] = (await requests(record.id)).filter((r) => r.flow_node_id === 'b_review' && r.status === 'pending');
    expect(row, 'b_review is pending').toBeDefined();
    const deciding = svc.decide(row.id, { decision: 'approve', actorId: 'u_fin' }, asUser('u_fin'));
    await tick(50);
    read.release();
    const out = await deciding;
    expect([out.finalized, out.resumed], 'recorded AND resumed').toEqual([true, true]);
    for (let i = 0; i < 300 && !errors.some((m) => m.includes(LEFT)); i++) await tick();
    expect(errors.filter((m) => m.includes(result.runId)), 'judged once, and the run left alone').toEqual([expect.stringContaining(LEFT)]);
    expect((await automation.getRun(result.runId))?.status, 'b_review\'s decision ended the run').toBe('completed');
    expect(await parkedAfterSettling(automation), 'the late timer child is not left parked').toEqual([]);
  });

  it('RESUME WINS: `a_review` approved ends the run before the late branch suspends; it stays completed, the late child cancelled', async () => {
    const { svc, automation, openGate, errors } = bootEngine(WAITING_CHILD, approvalBesideGatedLate('branch_resume_wins', false, false));
    const { record, result } = await execute(automation, 'branch_resume_wins');
    expect(result.status).toBe('paused');
    await decidePending(svc, record.id, 'a_review', 'u_mgr');
    expect((await automation.getRun(result.runId))?.status).toBe('completed');
    openGate();
    for (let i = 0; i < 300 && !errors.some((m) => m.includes(LEFT)); i++) await tick();
    expect(errors.filter((m) => m.includes(result.runId))).toEqual([
      expect.stringContaining('the child run that branch parked was cancelled'),
    ]);
    expect((await automation.getRun(result.runId))?.status).toBe('completed');
    expect(await parkedAfterSettling(automation)).toEqual([]);
  });

  it('CONTROL: one pausing branch (the subflow) beside a synchronous one parks, and the child\'s decision runs the work after it', async () => {
    const flow: any = fanOutToApprovalAndCall('branch_fan_out_one_pause');
    flow.nodes = flow.nodes.map((n: any) => (n.id === 'a_review' ? assign('a_review') : n));
    flow.edges = flow.edges.filter((e: any) => e.id !== 'f4').map((e: any) => (e.id === 'f3' ? { id: 'f3', source: 'a_review', target: 'ok' } : e));
    const { svc, automation } = bootEngine(PARKING_CHILD, flow);
    const { record, result } = await execute(automation, 'branch_fan_out_one_pause');
    expect(result.status).toBe('paused');
    await decidePending(svc, record.id, 'c_review', 'u_legal');
    const parentRunId = result.runId;
    expect((await automation.getRun(parentRunId))?.status).toBe('completed');
    expect(await ranNodes(automation, parentRunId)).toEqual(expect.arrayContaining(['a_review', 'sub', 's_after']));
  });

  it('CONTROL: the subflow branch taken LAST parks after its sibling has run, and the decision ends the run', async () => {
    const { svc, automation } = bootEngine(PARKING_CHILD, callBeforeConditionedSibling('branch_sequential_last', 'true', false));
    const { record, result } = await execute(automation, 'branch_sequential_last');
    expect(result.status).toBe('paused');
    await decidePending(svc, record.id, 'c_review', 'u_legal');
    const parentRunId = result.runId;
    expect((await automation.getRun(parentRunId))?.status).toBe('completed');
    expect(await ranNodes(automation, parentRunId)).toEqual(expect.arrayContaining(['x1', 's_sync', 'sub']));
  });

  it('CONTROL: a later sibling whose condition does not hold at the pause is no lost branch: the run parks and completes', async () => {
    const { svc, automation } = bootEngine(PARKING_CHILD, callBeforeConditionedSibling('branch_sequential_untaken', 'false'));
    const { record, result } = await execute(automation, 'branch_sequential_untaken');
    expect(result.status).toBe('paused');
    await decidePending(svc, record.id, 'c_review', 'u_legal');
    const parentRunId = result.runId;
    expect((await automation.getRun(parentRunId))?.status).toBe('completed');
    expect(await ranNodes(automation, parentRunId)).not.toContain('s_sync');
  });
  /**
   * The ARMING door (maintainer ruling 「38876 选 A」, record 7336647907): the
   * same shapes, record-triggered, are declined when the trigger activates
   * them and the child they call is already registered and can park, so no
   * run opens a request the refusal above would strand. The engine asks the
   * spec's fan-out / sequential readings (`flow-concurrent-pause.ts`) with a
   * call whose child can park counted as a pausing node. Each flow here still
   * registers; it is left unarmed with `unboundCause`
   * `suspending_subflow_on_branch`. The run-time refusal above stays the door
   * for a child that registers, or starts to park, after the caller armed.
   */
  describe('[#38876] the arming door: the same shapes are declined at trigger activation when the child in hand parks', () => {
    const triggered = <F extends { nodes: Array<Record<string, unknown>> }>(flow: F): F => ({
      ...flow,
      nodes: flow.nodes.map((n) => (n.id === 'start'
        ? { ...n, config: { objectName: 'crm_contract', triggerType: 'record-after-create' } }
        : n)),
    });
    const arming = (...flows: any[]) => {
      const { automation } = bootEngine();
      const bound = new Set<string>();
      automation.registerTrigger({
        type: 'record_change',
        start(binding: { flowName: string }) { bound.add(binding.flowName); },
        stop(flowName: string) { bound.delete(flowName); },
      } as any);
      for (const flow of flows) automation.registerFlow(flow.name, flow);
      const row = (name: string) => automation.getFlowRuntimeStates().find((s) => s.name === name);
      return { bound, row };
    };
    const SHAPES: Array<[string, () => any]> = [
      ['CONCURRENT, an approval beside a subflow', () => fanOutToApprovalAndCall('arm_fan_out_subflow')],
      ['CONCURRENT, an approval beside a map', () => fanOutToApprovalAndCall('arm_fan_out_map', 'map')],
      ['CONCURRENT, two subflows', () => fanOutToTwoCalls('arm_fan_out_two_calls')],
      ['SEQUENTIAL, a conditioned edge into the subflow before a conditioned sibling', () => callBeforeConditionedSibling('arm_sequential_conditioned')],
      ['SEQUENTIAL, an isDefault edge into the subflow beside an unconditional sibling', () => defaultCallBesideUnconditional('arm_sequential_default')],
    ];

    it.each(SHAPES)('%s: registered, not armed, `suspending_subflow_on_branch`', (_shape, make) => {
      const flow = triggered(make());
      const { bound, row } = arming(PARKING_CHILD, WAITING_CHILD, flow);
      expect(bound.has(flow.name)).toBe(false);
      expect(row(flow.name)).toMatchObject({ enabled: true, bound: false, unboundCause: 'suspending_subflow_on_branch' });
      expect(row(flow.name)?.reason).toContain("calls child flow 'branch_");
    });

    it.each(SHAPES)('CONTROL, %s, with no child registered: armed (the run-time door stays)', (_shape, make) => {
      const flow = triggered(make());
      const { bound, row } = arming(flow);
      expect(bound.has(flow.name)).toBe(true);
      expect(row(flow.name)?.unboundCause).toBeUndefined();
    });

    it.each(SHAPES)('CONTROL, %s, whose children run straight through: armed', (_shape, make) => {
      const flow = triggered(make());
      const through = (name: string) => ({
        name, label: name, type: 'autolaunched',
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'ok', type: 'end', label: 'Ok' }],
        edges: [{ id: 't1', source: 'start', target: 'ok' }],
      });
      const { bound } = arming(through(PARKING_CHILD.name), through(WAITING_CHILD.name), flow);
      expect(bound.has(flow.name)).toBe(true);
    });
  });
});

/**
 * [#38837] A run in flight across a publish that relabels its flow's nodes
 * (a package flow's override, an edit) names its steps the way its own
 * requests do.
 *
 * ## The defect
 *
 * The run parked on the body it started on and resumes on it, so its requests
 * store that body's node labels: the request read serves `step_label` from
 * the base. But `flow_route` and `flow_steps` named every step from the body
 * armed NOW, the relabelled one, so one read named the step being decided two
 * ways.
 *
 * ## The rule
 *
 * Unless the run provably ran the armed body (`ranArmedBody`, the witness the
 * route's "ended" already stands on), a step one of the run's requests stored
 * a label for is named by that stored label. A run that did run the armed
 * body is named as before.
 *
 * ⚠️ Direction, predicted before the fix: the in-flight and finished pins are
 * RED on the unfixed read (the relabelled names served); the control, a run of
 * the relabelled body itself, is green on both sides.
 */
describe('[#38837] a run in flight across a relabel names its steps by the labels its own requests stored', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let now = Date.parse('2026-12-08T09:00:00.000Z');
  let seq = 0;

  const pendingOn = async (recordId: string): Promise<any> => {
    const rows: any[] = await engine.find('sys_approval_request', {
      where: { record_id: recordId, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    return rows[0];
  };
  const submit = async (flow: string): Promise<any> => {
    const record = { id: `R_${++seq}`, title: `Contract R${seq}`, amount: 100, route_legal: false, route_finance: false };
    await engine.insert('crm_contract', record, { context: SYSTEM } as any);
    const run = await automation.execute(flow, { object: 'crm_contract', record, userId: SUBMITTER } as any);
    expect(run.status, `${flow} paused on its first step`).toBe('paused');
    return pendingOn(record.id);
  };
  const approve = async (req: any, decider: string): Promise<any> => {
    const out = await svc.decide(req.id, { decision: 'approve', actorId: decider }, asUser(decider));
    expect([out.finalized, out.resumed], `${decider} approved ${req.flow_node_id}`).toEqual([true, true]);
    return pendingOn(req.record_id);
  };
  const get = async (req: any): Promise<any> => svc.getRequest(req.id, asUser(SUBMITTER));
  const named = (steps: any[] | undefined) => (steps ?? []).map((s) => [s.id, s.label]);

  /** LINEAR under its own name: Manager, Director, General Manager. */
  const base = (name: string) => ({ ...LINEAR, name });
  /** The same graph, every approval step relabelled: the override a publish arms. */
  const relabelled = (name: string) => ({
    ...LINEAR, name,
    nodes: LINEAR.nodes.map((n) => (n.type === 'approval' ? { ...n, label: `${n.label} (override)` } : n)),
  });

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, contract, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-relabel-test', 'approvals-relabel-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);

    automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      logger: silent,
    });
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('pending at the second step after the relabel: the route and the steps name the passed and the current step as the requests do', async () => {
    const name = 'relabel_in_flight_pending';
    automation.registerFlow(name, base(name) as any);
    const manager = await submit(name);
    const director = await approve(manager, 'u_mgr');
    automation.registerFlow(name, relabelled(name) as any);

    const row = await get(director);
    expect(row.step_label, 'the request names its own step by the body its run ran').toBe('Director');
    expect(named(row.flow_route.steps).slice(0, 2)).toEqual([['manager_review', 'Manager'], ['director_review', 'Director']]);
    expect(row.flow_route.steps.slice(0, 2).map((s: any) => s.state)).toEqual(['done', 'current']);
    expect(named(row.flow_steps).slice(0, 2)).toEqual([['manager_review', 'Manager'], ['director_review', 'Director']]);
  });

  it('finished on the body it started on after the relabel: every step its requests stored is named by that label', async () => {
    const name = 'relabel_in_flight_finished';
    automation.registerFlow(name, base(name) as any);
    const manager = await submit(name);
    const director = await approve(manager, 'u_mgr');
    automation.registerFlow(name, relabelled(name) as any);
    const gm = await approve(director, 'u_dir');
    expect(gm.current_step_label, 'the run resumed on the body it started on').toBe('General Manager');
    expect(await approve(gm, 'u_gm'), 'nothing pending at the end').toBeUndefined();
    expect((await automation.getRun(gm.flow_run_id))?.status, 'the run has ended').toBe('completed');

    const last = await get(gm);
    expect(named(last.flow_route.steps)).toEqual([
      ['manager_review', 'Manager'], ['director_review', 'Director'], ['gm_signoff', 'General Manager'],
    ]);
    expect(named(last.flow_steps)).toEqual([
      ['manager_review', 'Manager'], ['director_review', 'Director'], ['gm_signoff', 'General Manager'],
    ]);
    expect((await get(manager)).flow_route.outcome?.step, 'where the approval went, by the label its request stored')
      .toEqual({ id: 'gm_signoff', label: 'General Manager' });
  });

  it('CONTROL: a run of the relabelled body itself is named by the relabelled labels, pending and finished', async () => {
    const name = 'relabel_run_of_override';
    automation.registerFlow(name, base(name) as any);
    automation.registerFlow(name, relabelled(name) as any);
    const manager = await submit(name);
    const director = await approve(manager, 'u_mgr');
    const pending = await get(director);
    expect(named(pending.flow_route.steps)).toEqual([
      ['manager_review', 'Manager (override)'], ['director_review', 'Director (override)'], ['gm_signoff', 'General Manager (override)'],
    ]);
    expect(named(pending.flow_steps)).toEqual(named(pending.flow_route.steps));

    const gm = await approve(director, 'u_dir');
    await approve(gm, 'u_gm');
    const last = await get(gm);
    expect(last.flow_route.outcome, 'the run provably ran the armed body').toEqual({ status: 'approved', ended: true });
    expect(named(last.flow_route.steps)).toEqual(named(pending.flow_route.steps));
    expect(named(last.flow_steps)).toEqual(named(pending.flow_route.steps));
  });

  /**
   * The steps ahead: no request of the run has reached them, so nothing is
   * stored for them, and the waiting run's own body is the only thing that
   * names them (`stepLineBody`). The override below also changes the graph:
   * it drops the general manager and puts a gateway to an executive after the
   * director, so a route drawn from it is wrong in its steps and its end, not
   * only in its names.
   *
   * Direction, predicted before the fix: the pins marked RED fail on the read
   * that drew the steps ahead from the armed body; the fallback, list and
   * finished cases are green on both sides.
   */
  const reshaped = (name: string) => ({
    ...LINEAR, name,
    nodes: [
      ...relabelled(name).nodes.filter((n) => n.id !== 'gm_signoff'),
      { id: 'exec_gate', type: 'decision', label: 'Above 500000?' },
      step('executive_signoff', 'Executive', 'u_exec'),
    ],
    edges: [
      ...LINEAR.edges.filter((e) => !['e4', 'e6', 'e7'].includes(e.id)),
      { id: 'n1', source: 'director_review', target: 'exec_gate', label: 'approve' },
      { id: 'n2', source: 'exec_gate', target: 'executive_signoff', label: 'true', condition: 'record.amount > 500000' },
      { id: 'n3', source: 'exec_gate', target: 'ok', label: 'false', isDefault: true },
      { id: 'n4', source: 'executive_signoff', target: 'ok', label: 'approve' },
      { id: 'n5', source: 'executive_signoff', target: 'no', label: 'reject' },
    ],
  });
  const OWN_STEPS = [['manager_review', 'Manager'], ['director_review', 'Director'], ['gm_signoff', 'General Manager']];

  it('[#40337] RED before: every step of a waiting run, reached or ahead, and the end of its route come from its own body', async () => {
    const name = 'reshape_in_flight_ahead';
    automation.registerFlow(name, base(name) as any);
    const manager = await submit(name);
    automation.registerFlow(name, reshaped(name) as any);

    // At the first step, both later steps are ahead.
    const first = await get(manager);
    expect(named(first.flow_route.steps)).toEqual(OWN_STEPS);
    expect(first.flow_route.steps.map((s: any) => s.state)).toEqual(['current', 'upcoming', 'upcoming']);
    expect(first.flow_route.ahead).toBe('end');
    expect(first.flow_steps).toEqual(first.flow_route.steps);

    const director = await approve(manager, 'u_mgr');
    const second = await get(director);
    expect(named(second.flow_route.steps)).toEqual(OWN_STEPS);
    expect(second.flow_route.steps.map((s: any) => s.state)).toEqual(['done', 'current', 'upcoming']);
    expect(second.flow_route.ahead).toBe('end');
    expect(second.flow_steps).toEqual(second.flow_route.steps);

    // The passed request of the same waiting run: its steps are the run's too.
    const passed = await get(manager);
    expect(named(passed.flow_steps)).toEqual(OWN_STEPS);
    expect(passed.flow_route.outcome).toEqual({ step: { id: 'director_review', label: 'Director' }, status: 'pending', ended: false });

    // The route it was served is the one it takes.
    const gm = await approve(director, 'u_dir');
    expect([gm.flow_node_id, gm.current_step_label]).toEqual(['gm_signoff', 'General Manager']);
  });

  it('[#40337] a run started on the override is drawn from the override, beside one still waiting on the base', async () => {
    const name = 'reshape_two_runs';
    automation.registerFlow(name, base(name) as any);
    const older = await submit(name);
    automation.registerFlow(name, reshaped(name) as any);
    const newer = await submit(name);

    expect(named((await get(older)).flow_route.steps)).toEqual(OWN_STEPS);
    const row = await get(newer);
    expect(named(row.flow_route.steps)).toEqual([['manager_review', 'Manager (override)'], ['director_review', 'Director (override)']]);
    expect(row.flow_route.ahead).toBe('undecided');
  });

  it('[#40337] a label in the reader\'s language pack still comes first, on a step ahead as on a reached one', async () => {
    const name = 'reshape_reader_pack';
    automation.registerFlow(name, base(name) as any);
    const manager = await submit(name);
    automation.registerFlow(name, reshaped(name) as any);

    const i18n = createMemoryI18n();
    i18n.loadTranslations('zh-CN', { flows: { [name]: { approvals: { manager_review: { label: '经理' }, gm_signoff: { label: '总经理' } } } } } as any);
    const localized = new ApprovalService({ engine: engine as any, logger: silent, i18nServiceSource: () => i18n as any });
    localized.attachAutomation(automation as any);
    const row: any = await localized.getRequest(manager.id, { ...asUser(SUBMITTER), locale: 'zh-CN' });
    expect(named(row.flow_route.steps)).toEqual([['manager_review', '经理'], ['director_review', 'Director'], ['gm_signoff', '总经理']]);
    expect(named(row.flow_steps)).toEqual(named(row.flow_route.steps));
  });

  it('[#40337] a run whose own body cannot be read is drawn from the armed body, and the read never fails', async () => {
    const name = 'reshape_unreadable';
    automation.registerFlow(name, base(name) as any);
    const manager = await submit(name);
    automation.registerFlow(name, reshaped(name) as any);

    const spy = vi.spyOn(automation, 'suspendedRunFlow').mockRejectedValue(new Error('store down'));
    try {
      const row = await get(manager);
      expect(spy).toHaveBeenCalledWith(manager.flow_run_id);
      expect(row.step_label).toBe('Manager');
      expect(named(row.flow_route.steps)).toEqual([['manager_review', 'Manager'], ['director_review', 'Director (override)']]);
      expect(row.flow_route.ahead).toBe('undecided');
    } finally {
      spy.mockRestore();
    }
  });

  it('[#40337] a list read asks the engine for no waiting run body', async () => {
    const name = 'reshape_list';
    automation.registerFlow(name, base(name) as any);
    await submit(name);
    const spies = [vi.spyOn(automation, 'suspendedRunFlow'), vi.spyOn(automation, 'suspendedRunFlows')];
    try {
      const rows = await svc.listRequests({ status: 'pending' } as any, asUser(SUBMITTER));
      expect(rows.length, 'the list served the pending requests').toBeGreaterThan(0);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('[#40337] a finished run of the older body is never "ended", though its override starts no child run', async () => {
    const name = 'reshape_finished';
    automation.registerFlow(name, base(name) as any);
    const manager = await submit(name);
    automation.registerFlow(name, reshaped(name) as any);
    const director = await approve(manager, 'u_mgr');
    const gm = await approve(director, 'u_dir');
    expect(await approve(gm, 'u_gm')).toBeUndefined();
    expect((await get(gm)).flow_route).toEqual({
      steps: OWN_STEPS.map(([id, label]) => ({ id, label, state: 'done' })), ahead: 'decided',
    });
  });
});
