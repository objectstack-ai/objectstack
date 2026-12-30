// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rule: a decision is taken only when the approval step has a branch for it;
 * otherwise it is refused before anything is recorded. A resubmit is judged
 * the same way, on the revise window it leaves. A recall with no `reject`
 * branch is recorded, and ends the runs that waited on the request.
 *
 * A real AutomationEngine runs every flow here; only the data engine is an
 * in-memory stand-in.
 */

import { describe, it, expect, vi } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { branchesNotNaming, WAITING_REQUEST_FLOW } from './approval-service/decision-branch.js';
import { registerApprovalNode } from './approval-node.js';
import { recordHeldByLockingApproval } from './lifecycle-hooks.js';
import { ApprovalsTranslations } from './translations/index.js';
import { approvalMessages as messages } from './translations/messages.js';
import { readsBatchItems } from './batch-items.testkit.js';

const asUser = (userId: string) => ({ isSystem: false, userId, positions: [], permissions: [] }) as any;

type Edge = { target: string; label?: string; type?: string; isDefault?: boolean; condition?: string };
const APPROVE: Edge = { target: 'yes', label: 'approve' };
const REJECT: Edge = { target: 'no', label: 'reject' };
const REVISE: Edge = { target: 'window', label: 'revise' };
const PLAIN: Edge = { target: 'yes' };
const FAULT: Edge = { target: 'no', label: 'reject', type: 'fault' };

/** In-memory ObjectQL stand-in: equality/$in/$ne/$or where, orderBy, limit; update/delete dispatch as the engine does. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', ['u1', 'u2'].map((id) => ({ id }))]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k === '$or') return v.some((w: any) => matches(row, w));
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in v) return v.$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in v) return row[k] !== v.$ne;
    return row[k] === v;
  });
  return {
    async find(object: string, opts: any = {}) {
      let out = rows(object).filter((r) => matches(r, opts.where ?? {}));
      for (const ord of [...(opts.orderBy ?? [])].reverse()) {
        const dir = ord.order === 'desc' ? -1 : 1;
        out = [...out].sort((a, b) => (a[ord.field] < b[ord.field] ? -dir : a[ord.field] > b[ord.field] ? dir : 0));
      }
      const start = opts.offset ?? 0;
      return out.slice(start, typeof opts.limit === 'number' ? start + opts.limit : undefined).map((r) => ({ ...r }));
    },
    async insert(object: string, data: any) { rows(object).push({ ...data }); return { ...data }; },
    async update(object: string, data: any, options?: any) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      const hit = rows(object).filter((r) => (dispatch.kind === 'multi' ? matches(r, options?.where) : r.id === dispatch.id));
      for (const row of hit) Object.assign(row, data);
      return dispatch.kind === 'multi' ? { updated: hit.length } : hit[0] ? { ...hit[0] } : null;
    },
    async delete(object: string, options?: any) {
      const dispatch = assertEngineDeleteDispatch(options);
      const table = rows(object);
      const keep = table.filter((r) => !(dispatch.kind === 'multi' ? matches(r, options?.where) : r.id === dispatch.id));
      const deleted = table.length - keep.length;
      table.splice(0, table.length, ...keep);
      return dispatch.kind === 'multi' ? { deleted } : { id: dispatch.id };
    },
  };
}

/** An approval step `review` with the given out-edges, and a revise window whose way back carries `windowLabel`. */
function signoff(edges: Edge[], config: Record<string, unknown> = {}, windowEdges: Edge[] = [{ target: 'review', label: 'resubmit' }]) {
  const revises = edges.some((e) => e.target === 'window');
  return {
    name: 'signoff', label: 'Sign-off', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }], ...config } },
      { id: 'yes', type: 'mark', label: 'Yes' },
      { id: 'no', type: 'mark', label: 'No' },
      ...(revises ? [{ id: 'window', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting revision' }] : []),
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'review' },
      ...edges.map((e, i) => ({ id: `r${i}`, source: 'review', ...e })),
      ...(revises ? windowEdges.map((e, i) => ({ id: `w${i}`, source: 'window', ...(e.target === 'review' ? { type: 'back' } : {}), ...e })) : []),
    ],
  } as any;
}

const OUTER = {
  name: 'outer', label: 'Outer', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'signoff' } },
    { id: 'after', type: 'mark', label: 'After' },
  ],
  edges: [{ id: 'o1', source: 'start', target: 'call' }, { id: 'o2', source: 'call', target: 'after' }],
} as any;

const BATCH = {
  name: 'batch', label: 'Batch', type: 'autolaunched',
  variables: [{ name: 'items', type: 'list', isInput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'each', type: 'map', label: 'Each', config: {
        collection: { dialect: 'cel', source: 'items' }, flowName: 'signoff', itemObject: 'task', outputVariable: 'results',
      },
    },
    { id: 'after', type: 'mark', label: 'After' },
  ],
  edges: [{ id: 'b1', source: 'start', target: 'each' }, { id: 'b2', source: 'each', target: 'after' }],
} as any;

function boot() {
  const data = makeFakeEngine();
  let now = Date.parse('2026-10-30T00:00:00Z');
  const ran: string[] = [];
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const i18n = createMemoryI18n();
  for (const [locale, pack] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, pack as any);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const service = new ApprovalService({
    engine: data as any, logger, clock: { now: () => new Date((now += 1000)) }, i18nServiceSource: () => i18n,
  });
  const automation = new AutomationEngine(quiet as any);
  readsBatchItems(automation);
  installBuiltinNodes(automation, { logger: quiet, getService() { throw new Error('none'); } } as any);
  registerApprovalNode(automation, service, quiet as any);
  automation.registerNodeExecutor({
    type: 'mark', async execute(node: any) { ran.push(node.id); return { success: true }; },
  } as never);
  service.attachAutomation(automation as any);

  const requests = () => data.find('sys_approval_request', { orderBy: [{ field: 'created_at', order: 'asc' }] });
  return {
    data, service, automation, logger, ran, requests,
    advance: (ms: number) => { now += ms; },
    parked: () => automation.listSuspendedRuns().map((r) => r.nodeId),
    timeline: async () => (await data.find('sys_approval_action')).map((a: any) => a.action),
    /** Everything a door could have written, or moved. */
    state: async () => ({
      requests: await requests(),
      actions: await data.find('sys_approval_action'),
      slots: await data.find('sys_approval_approver'),
      records: await data.find('task'),
      runs: automation.listSuspendedRuns(),
      ran: [...ran],
    }),
    async open(flow: any, launch: { flow?: string; params?: any } = {}) {
      automation.registerFlow('signoff', flow);
      automation.registerFlow('outer', OUTER);
      automation.registerFlow('batch', BATCH);
      const out = await automation.execute(launch.flow ?? 'signoff', {
        object: 'task', record: { id: 't1' }, userId: 'submitter', ...(launch.params ? { params: launch.params } : {}),
      } as never);
      expect(out.status, 'the run waits on the approval').toBe('paused');
      return (await requests())[0] as any;
    },
  };
}

type World = ReturnType<typeof boot>;

/** The door refuses for want of `branch`, and leaves everything as it was. */
async function expectRefused(world: World, branch: string, call: () => Promise<unknown>) {
  const before = await world.state();
  const err: any = await call().then(() => undefined, (e) => e);
  expect(err, 'the door refused').toBeInstanceOf(Error);
  expect(err.message).toMatch(/^VALIDATION_FAILED: /);
  expect(err.message).toContain(`has no '${branch}' out-edge`);
  expect(err.message).toContain(WAITING_REQUEST_FLOW);
  expect(err.userMessage).toBe(messages.en.approvalActionNoNextStep);
  expect(await world.state()).toEqual(before);
}

const decide = (w: World, id: string, decision: 'approve' | 'reject', by = 'u1') =>
  w.service.decide(id, { decision, actorId: by, comment: 'x' }, asUser(by));

describe('the decision names the branch, and only the approvals service takes it', () => {
  // A condition beside the labels: which of two `reject` edges a reject follows.
  const EDGES: Edge[] = [APPROVE, { ...REJECT, condition: 'true' }, { target: 'yes', label: 'reject', condition: 'false' }];

  for (const [decision, ran] of [['approve', ['yes']], ['reject', ['no']]] as const) {
    it(`${decision}: a caller's own resume is refused and the run waits for the decision, which follows its branch`, async () => {
      const w = boot();
      const req = await w.open(signoff(EDGES));
      const runId = w.automation.listSuspendedRuns()[0]!.runId;
      for (const signal of [
        {}, { branchLabel: decision }, { output: { decision } }, { variables: { decision } },
        JSON.parse('{"objectstack.automation.resume.serviceAuthority":true,"engineBuilt":true}'),
      ]) {
        expect(await w.automation.resume(runId, signal)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
      }
      expect(w.parked()).toEqual(['review']);
      expect(w.ran).toEqual([]);

      expect(await decide(w, req.id, decision)).toMatchObject({ finalized: true, resumed: true });
      expect(w.ran).toEqual(ran);
      expect(w.parked()).toEqual([]);
    });
  }
});

describe('a decision is taken only when the approval step has a branch for it', () => {
  const shapes: Array<{ name: string; edges: Edge[]; approve: string[] | null; reject: string[] | null }> = [
    { name: 'approve only', edges: [APPROVE], approve: ['yes'], reject: null },
    { name: 'reject only', edges: [REJECT], approve: null, reject: ['no'] },
    { name: 'approve and reject', edges: [APPROVE, REJECT], approve: ['yes'], reject: ['no'] },
    { name: 'one edge with no label', edges: [PLAIN], approve: ['yes'], reject: ['yes'] },
    { name: 'no edge', edges: [], approve: [], reject: [] },
    { name: 'approve and a fault edge labelled reject', edges: [APPROVE, FAULT], approve: ['yes'], reject: null },
    { name: 'a fault edge alone', edges: [FAULT], approve: [], reject: [] },
    { name: 'reject and an edge with no label', edges: [REJECT, PLAIN], approve: null, reject: ['no'] },
  ];
  for (const shape of shapes) {
    for (const decision of ['approve', 'reject'] as const) {
      const ran = shape[decision];
      it(`${shape.name}: ${decision} is ${ran ? 'taken' : 'refused with nothing recorded'}`, async () => {
        const w = boot();
        const req = await w.open(signoff(shape.edges));
        if (!ran) {
          await expectRefused(w, decision, () => decide(w, req.id, decision));
          return;
        }
        expect(await decide(w, req.id, decision)).toMatchObject({ finalized: true, resumed: true });
        expect((await w.requests())[0].status).toBe(decision === 'approve' ? 'approved' : 'rejected');
        expect(w.ran).toEqual(ran);
        expect(w.parked()).toEqual([]);
      });
    }
  }

  it('after a refusal the request takes the decision the step has a branch for', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]));
    await expectRefused(w, 'reject', () => decide(w, req.id, 'reject'));
    expect(await decide(w, req.id, 'approve')).toMatchObject({ resumed: true });
    expect(w.ran).toEqual(['yes']);
  });

  it('a vote that does not finish the step is judged too', async () => {
    const w = boot();
    const req = await w.open(signoff([REJECT], {
      approvers: [{ type: 'user', value: 'u1' }, { type: 'user', value: 'u2' }], behavior: 'unanimous',
    }));
    await expectRefused(w, 'approve', () => decide(w, req.id, 'approve'));
  });

  it('decideNode answers as decide does', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]));
    await expectRefused(w, 'reject', () => w.service.decideNode(req.id, { decision: 'reject', actorId: 'u1' }, asUser('u1')));
  });

  it('the refusal is told in the reader\'s language', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]));
    await expect(w.service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'x' }, { ...asUser('u1'), locale: 'zh-CN' }))
      .rejects.toMatchObject({ userMessage: messages['zh-CN'].approvalActionNoNextStep });
  });

  it('the flow the waiting run goes on in decides, not one published since', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]));
    w.automation.registerFlow('signoff', signoff([APPROVE, REJECT]));
    await expectRefused(w, 'reject', () => decide(w, req.id, 'reject'));

    const other = boot();
    const waiting = await other.open(signoff([APPROVE, REJECT]));
    other.automation.registerFlow('signoff', signoff([APPROVE]));
    expect(await decide(other, waiting.id, 'reject')).toMatchObject({ resumed: true });
    expect(other.ran).toEqual(['no']);
  });

  it('while the flow cannot be read the decision goes on, told once at warn', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REJECT]));
    vi.spyOn(w.automation, 'suspendedRunFlow').mockRejectedValue(new Error('store offline'));
    expect(await decide(w, req.id, 'reject')).toMatchObject({ resumed: true });
    const told = w.logger.warn.mock.calls.filter(([line]) => String(line).includes('could not read the flow'));
    expect(told).toHaveLength(1);
    expect(told[0][1]).toMatchObject({ request: req.id, branch: 'reject', error: 'store offline' });
  });
});

describe('a send-back past the revision limit is a reject, and is judged as one', () => {
  it('with no reject branch it is refused with nothing recorded', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REVISE], { maxRevisions: 0 }));
    await expectRefused(w, 'reject', () => w.service.sendBack(req.id, { actorId: 'u1', comment: 'x' }, asUser('u1')));
  });

  it('with one it rejects', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REJECT, REVISE], { maxRevisions: 0 }));
    await w.service.sendBack(req.id, { actorId: 'u1', comment: 'x' }, asUser('u1'));
    expect((await w.requests())[0].status).toBe('rejected');
    expect(w.ran).toEqual(['no']);
  });

  it('within the limit it asks for no reject branch', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REVISE]));
    await w.service.sendBack(req.id, { actorId: 'u1', comment: 'x' }, asUser('u1'));
    expect((await w.requests())[0].status).toBe('returned');
    expect(w.parked()).toEqual(['window']);
  });
});

describe('a resubmit is taken only when the revise window has a branch for it', () => {
  const sentBack = async (windowEdges: Edge[]) => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REJECT, REVISE], {}, windowEdges));
    await w.service.sendBack(req.id, { actorId: 'u1', comment: 'x' }, asUser('u1'));
    return { w, req, resubmit: () => w.service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter')) };
  };

  it('with another label only it is refused with nothing recorded', async () => {
    const { w, resubmit } = await sentBack([{ target: 'review', label: 'again' }]);
    await expectRefused(w, 'resubmit', resubmit);
  });

  for (const [name, edge] of [['the resubmit label', { target: 'review', label: 'resubmit' }], ['no label', { target: 'review' }]] as const) {
    it(`with ${name} it opens the next round`, async () => {
      const { w, resubmit } = await sentBack([edge]);
      await resubmit();
      expect((await w.requests()).map((r: any) => r.status)).toEqual(['returned', 'pending']);
      expect(w.parked()).toEqual(['review']);
    });
  }
});

describe('a recall needs no reject branch', () => {
  const recall = (w: World, id: string) => w.service.recall(id, { actorId: 'submitter' }, asUser('submitter'));

  it('with one the run goes on down it', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REJECT]));
    expect(await recall(w, req.id)).toMatchObject({ request: { status: 'recalled' }, resumed: true });
    expect(w.ran).toEqual(['no']);
    expect(w.parked()).toEqual([]);
  });

  /** What the run log of every run such a recall cancels says. */
  const reasonFor = (requestId: string) =>
    `approval request ${requestId} was recalled, and its step 'review' has no 'reject' out-edge for the recall to go on`;
  const runLog = async (w: World, runId: string) => {
    const run: any = await w.automation.getRun(runId);
    return { status: run?.status, error: run?.error };
  };

  for (const [name, edges] of [
    ['approve only', [APPROVE]], ['approve and revise', [APPROVE, REVISE]], ['one edge with no label', [PLAIN]],
    ['an edge with no label and a fault edge', [PLAIN, FAULT]],
  ] as const) {
    it(`with none (${name}) the run is cancelled, follows no other branch and says why in its run log`, async () => {
      const w = boot();
      const req = await w.open(signoff([...edges]));
      const out = await recall(w, req.id);
      expect(out).toMatchObject({ request: { status: 'recalled' }, resumed: false });
      expect(out.resumeError).toBeUndefined();
      expect(await w.timeline()).toEqual(['submit', 'recall']);
      expect(await runLog(w, req.flow_run_id)).toEqual({ status: 'cancelled', error: reasonFor(req.id) });
      expect(w.ran).toEqual([]);
      expect(w.parked()).toEqual([]);
    });
  }

  it('on a step with no out-edge the run ends there', async () => {
    const w = boot();
    const req = await w.open(signoff([]));
    expect(await recall(w, req.id)).toMatchObject({ request: { status: 'recalled' }, resumed: true });
    expect((await w.automation.getRun(req.flow_run_id))?.status).toBe('completed');
  });

  it('with none the record is unlocked', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]));
    const locked = () => recordHeldByLockingApproval(w.data as any, 'task', 't1');
    expect(await locked()).toBe(true);
    await recall(w, req.id);
    expect(await locked()).toBe(false);
  });

  it('with none, inside a subflow, the run that called it is cancelled for the same reason', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]), { flow: 'outer' });
    expect(w.parked().sort()).toEqual(['call', 'review']);
    const runs = w.automation.listSuspendedRuns().map((r) => r.runId);
    expect(runs).toContain(req.flow_run_id);
    const out = await recall(w, req.id);
    expect(out).toMatchObject({ request: { status: 'recalled' }, resumed: false });
    expect(out.resumeError).toBeUndefined();
    for (const id of runs) expect(await runLog(w, id)).toEqual({ status: 'cancelled', error: reasonFor(req.id) });
    expect(w.ran).toEqual([]);
    expect(w.parked()).toEqual([]);
  });

  it('with none, on an item of a batch, the batch goes on to its next item', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]), { flow: 'batch', params: { items: [{ id: 't1' }, { id: 't2' }] } });
    const out = await recall(w, req.id);
    expect(out).toMatchObject({ request: { status: 'recalled' }, resumed: false });
    expect(out.resumeError).toBeUndefined();
    const next = (await w.requests()).find((r: any) => r.status === 'pending') as any;
    expect(next?.record_id).toBe('t2');
    await decide(w, next.id, 'approve');
    expect(w.ran).toEqual(['yes', 'after']);
    expect(w.parked()).toEqual([]);
  });

  it('while the flow cannot be read it is refused with nothing recorded, and taken once it reads', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REJECT]));
    const unread = vi.spyOn(w.automation, 'suspendedRunFlow').mockRejectedValue(new Error('store offline'));
    const before = await w.state();
    await expect(recall(w, req.id)).rejects.toThrow(/^INVALID_STATE: .*could not be read\. Nothing was recorded\./);
    expect(await w.state()).toEqual(before);
    expect(w.logger.warn.mock.calls.filter(([line]) => String(line).includes('the recall is refused'))).toHaveLength(1);
    unread.mockRestore();
    expect(await recall(w, req.id)).toMatchObject({ request: { status: 'recalled' }, resumed: true });
    expect(w.ran).toEqual(['no']);
  });

  for (const [name, end] of [
    ['no run is waiting', async (w: World, id: string) => { await w.data.update('sys_approval_request', { id, flow_run_id: 'run_gone' }); }],
    ['the waiting run can never resume', async (w: World) => { w.automation.unregisterFlow('signoff'); }],
  ] as const) {
    it(`where ${name} it is recorded and the record is unlocked`, async () => {
      const w = boot();
      const req = await w.open(signoff([APPROVE]));
      await end(w, req.id);
      expect(await w.automation.suspendedRunFlow((await w.requests())[0].flow_run_id)).toBeUndefined();
      expect(await recall(w, req.id)).toMatchObject({ request: { status: 'recalled' }, resumed: false });
      expect(await recordHeldByLockingApproval(w.data as any, 'task', 't1')).toBe(false);
      expect(w.ran).toEqual([]);
    });
  }

  it('a run that could not be ended is named on the answer', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE]));
    vi.spyOn(w.automation, 'cancelRun').mockRejectedValue(new Error('store offline'));
    const out = await recall(w, req.id);
    expect(out).toMatchObject({ request: { status: 'recalled' }, resumed: false });
    expect(out.resumeError).toContain(`'${req.flow_run_id}'`);
    expect(w.logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('an SLA auto-decision is judged by the same rule', () => {
  const overdue = async (edges: Edge[], action: string) => {
    const w = boot();
    await w.open(signoff(edges, { escalation: { enabled: true, timeoutHours: 1, action } }));
    w.advance(2 * 3_600_000);
    return w;
  };
  const refusals = (w: World) => w.logger.error.mock.calls.filter(([line]) => String(line).includes('no branch for it'));

  for (const [action, edges, branch] of [['auto_reject', [APPROVE], 'reject'], ['auto_approve', [REJECT], 'approve']] as const) {
    it(`${action} with no ${branch} branch leaves the request pending, says so on the timeline and logs one error over two sweeps`, async () => {
      const w = await overdue([...edges], action);
      await w.service.runEscalations();
      await w.service.runEscalations();
      expect((await w.requests())[0].status).toBe('pending');
      expect(w.parked()).toEqual(['review']);
      expect(w.ran).toEqual([]);
      expect(await w.timeline()).toEqual(['submit', 'escalate', 'comment']);
      expect(refusals(w)).toHaveLength(1);
      expect(refusals(w)[0][2]).toMatchObject({ node: 'review', missingBranch: branch });
    });
  }

  it('auto_reject with a reject branch rejects and logs no error', async () => {
    const w = await overdue([APPROVE, REJECT], 'auto_reject');
    await w.service.runEscalations();
    expect((await w.requests())[0].status).toBe('rejected');
    expect(w.ran).toEqual(['no']);
    expect(refusals(w)).toEqual([]);
  });
});

describe('an approval step needs an out-edge labelled reject for a rejection to take its own path', () => {
  const RULE = "An approval step needs an out-edge labelled 'reject' for a rejection to take its own path.";
  const REMEDY = "Give the step an out-edge labelled 'approve' and one labelled 'reject', and publish the flow.";
  const told = (warn: { mock: { calls: unknown[][] } }, what: string) =>
    warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes(RULE) && line.includes(what));

  /** The approvals plugin started on `automation`, its `kernel:bootstrapped` hooks left to the case. */
  async function started() {
    const w = boot();
    const hooks: Record<string, Array<() => unknown>> = {};
    const warn = vi.fn();
    await new ApprovalsServicePlugin({ disableAutoHooks: true }).start({
      hook: (name: string, fn: () => unknown) => { (hooks[name] ??= []).push(fn); },
      getService: (name: string) => {
        if (name === 'objectql') return w.data;
        if (name === 'automation') return w.automation;
        throw new Error(`no service '${name}'`);
      },
      registerService() {},
      logger: { info() {}, warn, error() {}, debug() {} },
    } as any);
    return { ...w, warn, bootstrapped: async () => { for (const fn of hooks['kernel:bootstrapped'] ?? []) await fn(); } };
  }

  for (const [name, edges] of [['an edge with no label', [PLAIN]], ['approve only', [APPROVE]]] as const) {
    it(`once the server has started, a registered flow without one (${name}) is told once, with its flow, step and remedy`, async () => {
      const w = await started();
      w.automation.registerFlow('signoff', signoff([...edges]));
      expect(told(w.warn, 'signoff')).toEqual([]);
      await w.bootstrapped();
      await w.bootstrapped();
      expect(told(w.warn, "flow 'signoff', approval step 'review'")).toHaveLength(1);
      expect(told(w.warn, REMEDY)).toHaveLength(1);
    });
  }

  for (const [name, edges] of [['a reject label', [APPROVE, REJECT]], ['no out-edge', []]] as const) {
    it(`a flow whose step has ${name} is not told`, async () => {
      const w = await started();
      w.automation.registerFlow('signoff', signoff([...edges]));
      await w.bootstrapped();
      expect(told(w.warn, 'signoff')).toEqual([]);
    });
  }

  it('a flow registered later is told when its step first opens', async () => {
    const w = await started();
    await w.bootstrapped();
    w.automation.registerFlow('signoff', signoff([PLAIN]));
    for (const id of ['t1', 't2']) {
      await w.automation.execute('signoff', { object: 'task', record: { id }, userId: 'submitter' } as never);
    }
    expect(told(w.warn, "flow 'signoff', approval step 'review'")).toHaveLength(1);
  });

  const on = (decision: string) => ({ dialect: 'cel', source: `review.decision == '${decision}'` });
  const route = (conditions: unknown[]) => ({ id: 'route', type: 'decision', label: 'Route', config: { conditions } });
  const given = (label: string, decision: string) => ({ label, expression: on(decision).source });
  const routed: Array<{ name: string; nodes?: any[]; edges: any[]; reject: string[] }> = [
    { name: 'a step that nothing routes after', edges: [{ source: 'review', target: 'yes' }], reject: ['yes'] },
    {
      name: 'a decision node on approve and reject', nodes: [route([given('ok', 'approve'), given('rejected', 'reject')])],
      edges: [{ source: 'review', target: 'route' }, { source: 'route', target: 'yes', label: 'ok' }, { source: 'route', target: 'no', label: 'rejected' }],
      reject: ['no'],
    },
    {
      name: 'a decision node on approve with a default', nodes: [route([given('ok', 'approve')])],
      edges: [{ source: 'review', target: 'route' }, { source: 'route', target: 'yes', label: 'ok' }, { source: 'route', target: 'no', isDefault: true }],
      reject: ['no'],
    },
    {
      name: 'two edges with a condition', reject: ['no'],
      edges: [{ source: 'review', target: 'yes', condition: on('approve') }, { source: 'review', target: 'no', condition: on('reject') }],
    },
    {
      name: 'an edge with a condition and a default', reject: ['no'],
      edges: [{ source: 'review', target: 'yes', condition: on('approve') }, { source: 'review', target: 'no', isDefault: true }],
    },
    { name: 'one edge with a condition', edges: [{ source: 'review', target: 'yes', condition: on('approve') }], reject: [] },
  ];
  for (const shape of routed) {
    const flow = () => {
      const base = signoff([]);
      return {
        ...base, nodes: [...base.nodes, ...(shape.nodes ?? [])],
        edges: [...base.edges, ...shape.edges.map((e, i) => ({ id: `x${i}`, ...e }))],
      };
    };
    it(`no labels, ${shape.name}: a decision goes on along the edges, and a rejection is told with its request`, async () => {
      const approved = boot();
      await decide(approved, (await approved.open(flow())).id, 'approve');
      expect(approved.ran).toEqual(['yes']);
      expect(told(approved.logger.warn, 'the rejection of request')).toEqual([]);

      const w = boot();
      const req = await w.open(flow());
      expect(await decide(w, req.id, 'reject')).toMatchObject({ finalized: true, resumed: true });
      expect(w.ran).toEqual(shape.reject);
      expect((await w.requests())[0].status).toBe('rejected');
      const lines = told(w.logger.warn, `the rejection of request '${req.id}'`);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("in flow 'signoff', approval step 'review'");
      expect(lines[0]).toContain(REMEDY);
    });
  }

  it('an SLA rejection along an edge with no label is told too', async () => {
    const w = boot();
    const req = await w.open(signoff([PLAIN], { escalation: { enabled: true, timeoutHours: 1, action: 'auto_reject' } }));
    w.advance(2 * 3_600_000);
    await w.service.runEscalations();
    expect((await w.requests())[0].status).toBe('rejected');
    expect(told(w.logger.warn, `the rejection of request '${req.id}'`)).toHaveLength(1);
  });

  it('a rejection down its own edge is not told', async () => {
    const w = boot();
    const req = await w.open(signoff([APPROVE, REJECT]));
    await decide(w, req.id, 'reject');
    expect(told(w.logger.warn, 'reject')).toEqual([]);
  });
});

describe('branchesNotNaming: the labels that are there when none of them is the one asked for', () => {
  const read = (edges: unknown[], branch: string) =>
    branchesNotNaming({ edges: edges.map((e: any) => ({ source: 'n', target: 'x', ...e })) }, 'n', branch);
  it.each([
    ['another label', [{ label: 'approve' }], 'reject', ['approve']],
    ['each label once', [{ label: 'approve' }, { label: 'approve' }, { label: 'revise' }], 'reject', ['approve', 'revise']],
    ['the label itself', [{ label: 'reject' }, { label: 'approve' }], 'reject', undefined],
    ['no edge', [], 'reject', undefined],
    ['no label', [{}, { label: '' }], 'reject', undefined],
    ['a label beside an edge with none', [{}, { label: 'approve' }], 'reject', ['approve']],
    ['a fault edge is not a branch', [{ label: 'reject', type: 'fault' }, { label: 'approve' }], 'reject', ['approve']],
    ['a fault edge alone', [{ label: 'approve', type: 'fault' }], 'reject', undefined],
    ['an edge of another node', [{ source: 'm', label: 'approve' }], 'reject', undefined],
    ['the default edge is the default branch', [{ label: 'approve' }, { isDefault: true }], 'default', undefined],
    ['the default edge is no other branch', [{ label: 'approve' }, { isDefault: true }], 'reject', ['approve']],
    ['default with no default edge', [{ label: 'approve' }], 'default', ['approve']],
    ['case is kept', [{ label: 'Reject' }], 'reject', ['Reject']],
  ])('%s', (_name, edges, branch, labels) => {
    expect(read(edges, branch)).toEqual(labels);
  });
  it.each([
    ['an edge with no label is no branch', [{}], []],
    ['another label', [{}, { label: 'approve' }], ['approve']],
    ['the label itself', [{}, { label: 'reject' }], undefined],
    ['a fault edge is not counted', [{ label: 'reject', type: 'fault' }], undefined],
    ['no edge', [], undefined],
  ])('asked for a labelled branch: %s', (_name, edges, labels) => {
    expect(branchesNotNaming({ edges: edges.map((e) => ({ source: 'n', ...e })) }, 'n', 'reject', true)).toEqual(labels);
  });
  it('a body with no edges reads as no branches', () => {
    expect(branchesNotNaming(undefined, 'n', 'reject')).toBeUndefined();
    expect(branchesNotNaming({}, 'n', 'reject')).toBeUndefined();
  });
});
