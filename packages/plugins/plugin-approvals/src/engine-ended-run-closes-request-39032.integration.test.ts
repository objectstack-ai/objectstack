// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39032] When the ENGINE fails or cancels a run that holds an approval
 * pause, the request that pause opened is closed: no pending request is left
 * whose decision can never resume its run (the invariant of #38876).
 *
 * ## The defect, measured on this rig before the change
 *
 * The approval node opens a `sys_approval_request` and parks the run on it.
 * Three engine paths then end that run without a decision:
 *
 *  - the branch refusal (`branch-suspension-refusal.ts`): an approval beside
 *    a `subflow` whose child parks on its own approval fails the parent run,
 *    and cancels the child run;
 *  - the region refusal: a `subflow` inside a `loop` body whose child parks
 *    fails the parent at the region boundary, and cancels the child run;
 *  - `cancelRun`, the engine's own terminal cancel of a parked run.
 *
 * Each left every request it had opened `pending`, the approver's inbox
 * listing it, and a decision on it answered `RESUME_TARGET_LOST`: nothing
 * told the approvals plugin the run its request waits on was gone, until the
 * dead-run sweep's next pass.
 *
 * ## What it pins
 *
 * The request is closed the way the dead-run sweep closes one (`recalled`, an
 * audit row naming the run and how it ended, the approver index emptied, the
 * record's approval field put back), at the moment the engine ends the run;
 * a decision on it is then refused as on any closed request, never with
 * `RESUME_TARGET_LOST`. Controls: a decision that resumes the run, and a
 * submitter's recall, each write exactly the rows they wrote before.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, InMemorySuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const SUBMITTER = 'u_sub';
const USERS = ['u_sub', 'u_mgr', 'u_legal'].map((id) => ({ id, name: id, email: `${id}@example.com` }));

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
    approval_status: { name: 'approval_status', label: 'Approval Status', type: 'text' as const },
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

const step = (id: string, approver: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], lockRecord: false, approvalStatusField: 'approval_status' },
});

/** One approval, run as a `subflow` body: the child parks on it. */
const PARKING_CHILD = {
  name: 'ended_run_parking_child', label: 'Parking child', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('c_review', 'u_legal'),
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'c1', source: 'start', target: 'c_review' },
    { id: 'c2', source: 'c_review', target: 'ok', label: 'approve' },
    { id: 'c3', source: 'c_review', target: 'no', label: 'reject' },
  ],
};
const call = (id: string) => ({ id, type: 'subflow', label: `Call ${id}`, config: { flowName: PARKING_CHILD.name } });

/** The branch refusal's shape: `start` fans out to `a_review` and to `sub`, whose child parks. */
const FAN_OUT = {
  name: 'ended_run_fan_out', label: 'Fan out', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('a_review', 'u_mgr'),
    call('sub'),
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
    { id: 'sub_done', type: 'end', label: 'Sub done' },
  ],
  edges: [
    { id: 'f1', source: 'start', target: 'a_review' },
    { id: 'f2', source: 'start', target: 'sub' },
    { id: 'f3', source: 'a_review', target: 'ok', label: 'approve' },
    { id: 'f4', source: 'a_review', target: 'no', label: 'reject' },
    { id: 'f5', source: 'sub', target: 'sub_done' },
  ],
};

/** A child that parks on a one-hour timer `wait`: no approval of its own. */
const TIMER_CHILD = {
  name: 'ended_run_timer_child', label: 'Timer child', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'c_hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } },
    { id: 'held', type: 'end', label: 'Held' },
  ],
  edges: [
    { id: 't1', source: 'start', target: 'c_hold' },
    { id: 't2', source: 'c_hold', target: 'held' },
  ],
};

/**
 * [#39465] The fan-out of an approval beside a `subflow` whose child parks on
 * a timer: the run keeps ONE of the two pauses, and the approval's is the one
 * it may never store, so the engine's release of the run's stored pause never
 * reaches it.
 */
const FAN_OUT_TIMER = {
  name: 'ended_run_fan_out_timer', label: 'Fan out beside a timer', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('a_review', 'u_mgr'),
    { id: 'sub', type: 'subflow', label: 'Call sub', config: { flowName: TIMER_CHILD.name } },
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
    { id: 'sub_done', type: 'end', label: 'Sub done' },
  ],
  edges: [
    { id: 'w1', source: 'start', target: 'a_review' },
    { id: 'w2', source: 'start', target: 'sub' },
    { id: 'w3', source: 'a_review', target: 'ok', label: 'approve' },
    { id: 'w4', source: 'a_review', target: 'no', label: 'reject' },
    { id: 'w5', source: 'sub', target: 'sub_done' },
  ],
};

/** The region refusal's shape: a `loop` body holding a `subflow` whose child parks. */
const IN_REGION = {
  name: 'ended_run_in_region', label: 'In a region', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'box', type: 'loop', label: 'Box',
      config: { collection: [1], iteratorVariable: 'item', body: { nodes: [call('step')], edges: [] } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e0', source: 'start', target: 'box' },
    { id: 'e1', source: 'box', target: 'end' },
  ],
};

/** A lone approval: the run parks on it. */
const LONE = {
  name: 'ended_run_lone', label: 'Lone approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('a_review', 'u_mgr'),
    { id: 'ok', type: 'end', label: 'Ok' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'l1', source: 'start', target: 'a_review' },
    { id: 'l2', source: 'a_review', target: 'ok', label: 'approve' },
    { id: 'l3', source: 'a_review', target: 'no', label: 'reject' },
  ],
};

describe('[#39032] a run the engine fails or cancels closes the approval request it parked on', () => {
  let engine: ObjectQL;
  let seq = 0;
  let now = Date.parse('2026-12-03T09:00:00.000Z');

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, contract, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-ended-run-test', 'approvals-ended-run-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);
  }, 30_000);
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const bootEngine = () => {
    const svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(now += 1000) }, logger: silent });
    const automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    automation.setSuspendedRunStore(new InMemorySuspendedRunStore());
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
    for (const flow of [PARKING_CHILD, FAN_OUT, IN_REGION, LONE, TIMER_CHILD, FAN_OUT_TIMER]) automation.registerFlow(flow.name, flow as any);
    return { svc, automation };
  };
  const execute = async (automation: AutomationEngine, flow: string) => {
    const record = { id: `E_${++seq}`, title: `Contract E${seq}` };
    await engine.insert('crm_contract', record, { context: SYSTEM } as any);
    const result: any = await automation.execute(flow, { object: 'crm_contract', record, userId: SUBMITTER } as any);
    return { record, result };
  };
  const requests = async (recordId: string): Promise<any[]> =>
    (await engine.find('sys_approval_request', { where: { record_id: recordId }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
  const actions = async (requestId: string): Promise<any[]> =>
    (await engine.find('sys_approval_action', { where: { request_id: requestId }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
  const approvalStatus = async (recordId: string) =>
    ((await engine.find('crm_contract', { where: { id: recordId }, context: SYSTEM } satisfies EngineQueryOptions)) as any[])[0]?.approval_status;
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  /** The run once it has left `paused` (3 s at most): a fan-out answers at its first pause, the refusal may land after. */
  const settled = async (automation: AutomationEngine, runId: string) => {
    let run: any = await automation.getRun(runId);
    for (let i = 0; i < 300 && run?.status === 'paused'; i++) {
      await tick();
      run = await automation.getRun(runId);
    }
    return run;
  };
  /** Every request on the record, once none is `pending` any more (3 s at most). */
  const closedRequests = async (recordId: string) => {
    let rows = await requests(recordId);
    for (let i = 0; i < 300 && rows.some((r) => r.status === 'pending'); i++) {
      await tick();
      rows = await requests(recordId);
    }
    return rows;
  };
  /** A request closed for its ended run: `recalled`, nobody pending, one audit row naming the run and how it ended. */
  const expectClosedForEndedRun = async (row: any, how: 'failed' | 'cancelled') => {
    expect(row.status, `request ${row.flow_node_id}`).toBe('recalled');
    expect(row.pending_approvers ?? null, 'nobody is asked any more').toBeNull();
    const recalls = (await actions(row.id)).filter((a) => a.action === 'recall');
    expect(recalls, 'one audit row closes it').toHaveLength(1);
    expect(recalls[0].actor_id ?? null, 'no person closed it').toBeNull();
    expect(String(recalls[0].comment)).toContain(`owning flow run ${row.flow_run_id} is ${how}`);
  };
  /** What the decision door answers `decider` on request `id`: the refusal's text, or `undefined` when it decided. */
  const decisionRefusal = async (svc: ApprovalService, id: string, decider: string) =>
    svc.decide(id, { decision: 'approve', actorId: decider }, asUser(decider)).then(
      () => undefined, (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
  /**
   * A decision on a closed request is refused as on any closed request (the
   * CONTROL recall below reads the same answer): a former approver no longer
   * reads a request that asks nothing of them, so the door answers
   * `REQUEST_NOT_FOUND`, never the lost run's `RESUME_TARGET_LOST`.
   */
  const expectDecisionRefusedAsClosed = async (svc: ApprovalService, row: any, decider: string) => {
    const refusal = await decisionRefusal(svc, row.id, decider);
    expect(refusal, 'the decision is refused').toBeDefined();
    expect(refusal).not.toContain('RESUME_TARGET_LOST');
    expect(refusal).toBe(`REQUEST_NOT_FOUND: ${row.id}`);
  };

  it('the branch refusal: the parent\'s request and the cancelled child\'s request are both closed, and their decisions refused as closed', async () => {
    const { svc, automation } = bootEngine();
    const { record, result } = await execute(automation, FAN_OUT.name);
    const run = await settled(automation, result.runId);
    expect(run?.status, 'the engine failed the run').toBe('failed');
    expect(String(run?.error)).toContain('durable pause on concurrent branches');

    const rows = await closedRequests(record.id);
    const parent = rows.find((r) => r.flow_node_id === 'a_review');
    const child = rows.find((r) => r.flow_node_id === 'c_review');
    expect(parent, 'the parent opened its request before the refusal').toBeDefined();
    expect(child, 'the child opened its request before the refusal').toBeDefined();
    expect((await automation.getRun(child.flow_run_id))?.status, 'the child run').toBe('cancelled');
    await expectClosedForEndedRun(parent, 'failed');
    await expectClosedForEndedRun(child, 'cancelled');
    expect(await approvalStatus(record.id), 'the record\'s approval field follows').not.toBe('pending');
    await expectDecisionRefusedAsClosed(svc, parent, 'u_mgr');
    await expectDecisionRefusedAsClosed(svc, child, 'u_legal');
  });

  it('[#39465] the branch refusal beside a timer child: the approval pause the run never stored is released, and its request closed', async () => {
    const { svc, automation } = bootEngine();
    const { record, result } = await execute(automation, FAN_OUT_TIMER.name);
    const run = await settled(automation, result.runId);
    expect(run?.status, 'the engine failed the run').toBe('failed');
    expect(String(run?.error)).toContain('durable pause on concurrent branches');

    const rows = await closedRequests(record.id);
    expect(rows.map((r) => r.flow_node_id), 'the only request is the parent\'s').toEqual(['a_review']);
    const [parent] = rows;
    expect(parent.flow_run_id, 'opened by the run the engine failed').toBe(result.runId);
    await expectClosedForEndedRun(parent, 'failed');
    expect(await approvalStatus(record.id), 'the record\'s approval field follows').not.toBe('pending');
    await expectDecisionRefusedAsClosed(svc, parent, 'u_mgr');
  });

  it('the region refusal: the child run it cancels closes its request, and its decision is refused as closed', async () => {
    const { svc, automation } = bootEngine();
    const { record, result } = await execute(automation, IN_REGION.name);
    expect(result.success, 'the engine failed the run at the region').toBe(false);
    expect(String(result.error)).toContain('durable pause inside a structured region');

    const [child] = await closedRequests(record.id);
    expect(child?.flow_node_id).toBe('c_review');
    expect((await automation.getRun(child.flow_run_id))?.status, 'the child run').toBe('cancelled');
    await expectClosedForEndedRun(child, 'cancelled');
    expect(await approvalStatus(record.id)).not.toBe('pending');
    await expectDecisionRefusedAsClosed(svc, child, 'u_legal');
  });

  it('the engine\'s cancelRun of a run parked at an approval closes its request', async () => {
    const { svc, automation } = bootEngine();
    const { record, result } = await execute(automation, LONE.name);
    expect(result.status).toBe('paused');
    expect(await automation.cancelRun(result.runId, 'an operator stopped it')).toBe(true);

    const [row] = await closedRequests(record.id);
    await expectClosedForEndedRun(row, 'cancelled');
    expect(await approvalStatus(record.id)).not.toBe('pending');
    await expectDecisionRefusedAsClosed(svc, row, 'u_mgr');
  });

  it('CONTROL: a decision resumes the run, and its request is decided, with no recall written', async () => {
    const { svc, automation } = bootEngine();
    const { record, result } = await execute(automation, LONE.name);
    expect(result.status).toBe('paused');
    const [row] = await requests(record.id);
    const out = await svc.decide(row.id, { decision: 'approve', actorId: 'u_mgr' }, asUser('u_mgr'));
    expect([out.finalized, out.resumed]).toEqual([true, true]);
    expect((await automation.getRun(result.runId))?.status).toBe('completed');
    const [after] = await requests(record.id);
    expect(after.status).toBe('approved');
    expect((await actions(row.id)).map((a) => a.action)).not.toContain('recall');
  });

  it('CONTROL: a submitter\'s recall writes its one recall row, and the run\'s end adds none', async () => {
    const { svc, automation } = bootEngine();
    const { record, result } = await execute(automation, LONE.name);
    expect(result.status).toBe('paused');
    const [row] = await requests(record.id);
    await svc.recall(row.id, { actorId: SUBMITTER }, asUser(SUBMITTER));
    const [after] = await requests(record.id);
    expect(after.status).toBe('recalled');
    const recalls = (await actions(row.id)).filter((a) => a.action === 'recall');
    expect(recalls).toHaveLength(1);
    expect(recalls[0].actor_id).toBe(SUBMITTER);
    expect(await decisionRefusal(svc, row.id, 'u_mgr'), 'the door\'s answer on a closed request').toBe(`REQUEST_NOT_FOUND: ${row.id}`);
  });
});
