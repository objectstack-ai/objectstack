// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 Execution item 8] What a multi-step approval leaves on its status
 * mirror when it does not finish — measured as the code stands, before the
 * outcome is held back on a field the object closes on.
 *
 * The item's design note (ruling record 7210179412 on its card) was read, not
 * run, and its first build step is to pin four of its readings with tests.
 * This file is that step. Each test records the value the mirror field keeps,
 * which is what the later pieces of the item change on an object that declares
 * `closedStates`; the object here declares none, so every assertion below is
 * also the control those pieces keep: an object with no closed state behaves
 * as it does today.
 *
 *  - Reading 3: the door that records a decision is told about a parent run
 *    only where that parent STRANDED. A parent that was cancelled answers
 *    `RUN_NOT_FOUND` to the up-bubble, which is a `warn` line, and the door
 *    reports a clean resume with nothing behind it.
 *  - Reading 4: a node that fails after a decision ends the run `failed`; the
 *    engine answers `stranded`, and the door throws `RESUME_FAILED` with
 *    `repairable`. The decision stands, and no request is open.
 *  - Reading 5: a step that cannot open fails its node — `NO_APPROVERS` under
 *    `onEmptyApprovers: 'fail'`, `DUPLICATE_REQUEST` while another request is
 *    pending on the record. Unrouted, that is reading 4's strand; down a
 *    `fault` edge the run goes on and completes, with the step never asked.
 *  - Reading 6: `cancelRun` cancels one suspended run and touches no child. A
 *    parent parked at a `subflow` node is cancelled while its child's request
 *    is pending; the decision on the child is still admitted, the child
 *    completes, and the parent's next step is never asked.
 *
 * And reading 8 where it meets these: the dead-run sweep reads pending
 * requests only, so after each of these ends it changes nothing.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine, InMemorySuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { strandedDecisionDetails } from '@objectstack/types';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as any;

/** Records every level, so "only a warn line says so" is measurable. */
function recordingLogger() {
  const lines: Array<{ level: string; msg: string; meta?: unknown }> = [];
  const mk = (level: string) => (msg: string, meta?: unknown) => { lines.push({ level, msg, meta }); };
  const self: any = {
    lines,
    info: mk('info'), warn: mk('warn'), error: mk('error'), debug: mk('debug'),
    child() { return self; },
  };
  return self;
}

function makeFakeEngine() {
  const tables = new Map<string, any[]>();
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    tables,
    async find(object: string, opts: any = {}) {
      const where = opts.where ?? opts.filter ?? {};
      const out = rows(object).filter(r => matches(r, where));
      const start = opts.offset ?? 0;
      const page = typeof opts.limit === 'number' ? out.slice(start, start + opts.limit) : out.slice(start);
      return page.map(r => ({ ...r }));
    },
    async insert(object: string, data: any) { rows(object).push({ ...data }); return { ...data }; },
    async update(object: string, data: any, options?: any) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      const table = rows(object);
      if (dispatch.kind === 'multi') {
        let n = 0;
        for (let i = 0; i < table.length; i++) {
          if (matches(table[i], options?.where)) { table[i] = { ...table[i], ...data }; n++; }
        }
        return { updated: n };
      }
      const i = table.findIndex(r => r.id === dispatch.id);
      if (i >= 0) table[i] = { ...table[i], ...data };
      return i >= 0 ? { ...table[i] } : null;
    },
    async delete(object: string, options?: any) {
      const dispatch = assertEngineDeleteDispatch(options);
      const table = rows(object);
      if (dispatch.kind === 'multi') {
        const survivors = table.filter(r => !matches(r, options?.where));
        const deleted = table.length - survivors.length;
        table.splice(0, table.length, ...survivors);
        return { deleted };
      }
      const i = table.findIndex(r => r.id === dispatch.id);
      if (i >= 0) table.splice(i, 1);
      return { id: dispatch.id };
    },
  };
}

const MIRROR = 'approval_status';
const approvalStep = (id: string, approvers: unknown[], extra: Record<string, unknown> = {}) => ({
  id, type: 'approval', label: id, config: { approvers, approvalStatusField: MIRROR, ...extra },
});

/**
 * Two approval steps with a `mark` node between them. `step2` is the caller's,
 * and `fault` adds a `fault` edge from it to the end.
 */
function twoStepFlow(step2: Record<string, unknown>, opts: { fault?: boolean } = {}) {
  return {
    name: 'two_step', label: 'Two steps', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      approvalStep('step1', [{ type: 'user', value: 'u1' }]),
      { id: 'between', type: 'mark', label: 'Between the steps' },
      step2,
      { id: 'done', type: 'mark', label: 'Done' },
      { id: 'rejected', type: 'mark', label: 'Rejected' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'step1' },
      { id: 'e2', source: 'step1', target: 'between', label: 'approve' },
      { id: 'e3', source: 'step1', target: 'rejected', label: 'reject' },
      { id: 'e4', source: 'between', target: 'step2' },
      { id: 'e5', source: 'step2', target: 'done', label: 'approve' },
      { id: 'e6', source: 'step2', target: 'rejected', label: 'reject' },
      { id: 'e7', source: 'done', target: 'end' },
      { id: 'e8', source: 'rejected', target: 'end' },
      ...(opts.fault ? [{ id: 'f1', source: 'step2', target: 'end', type: 'fault' }] : []),
    ],
  };
}

/** Another approval of the same record: one step. */
const OTHER_APPROVAL = {
  name: 'other_approval', label: 'Other approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    approvalStep('other_step', [{ type: 'user', value: 'u9' }]),
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'x1', source: 'start', target: 'other_step' },
    { id: 'x2', source: 'other_step', target: 'end' },
  ],
};

/** A one-step approval, hosted by {@link PARENT}'s `subflow` node. */
const CHILD = {
  name: 'child_approval', label: 'Child approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    approvalStep('child_step', [{ type: 'user', value: 'u1' }]),
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'c1', source: 'start', target: 'child_step' },
    { id: 'c2', source: 'child_step', target: 'end', label: 'approve' },
    { id: 'c3', source: 'child_step', target: 'end', label: 'reject' },
  ],
};

/** The parent: its first step is the child's, its second its own. */
const PARENT = {
  name: 'parent_approval', label: 'Parent approval', type: 'autolaunched',
  nodes: [
    { id: 'pstart', type: 'start', label: 'Start' },
    { id: 'sub', type: 'subflow', label: 'First step, in a child', config: { flowName: 'child_approval', outputVariable: 'subOut' } },
    approvalStep('parent_step', [{ type: 'user', value: 'u2' }]),
    { id: 'pend', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'p1', source: 'pstart', target: 'sub' },
    { id: 'p2', source: 'sub', target: 'parent_step' },
    { id: 'p3', source: 'parent_step', target: 'pend' },
  ],
};

describe('[ADR-0162 item 8] an approval that does not finish, as the mirror stands today (readings 3–6)', () => {
  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  let logger: ReturnType<typeof recordingLogger>;
  let marks: string[];
  let throwOn: Record<string, string | undefined>;
  let onMark: Record<string, (() => Promise<void>) | undefined>;

  beforeEach(() => {
    marks = [];
    throwOn = {};
    onMark = {};
    logger = recordingLogger();
    data = makeFakeEngine();
    data.tables.set('crm_deal', [{ id: 'd1', amount: 100, [MIRROR]: 'draft' }]);
    data.tables.set('sys_user', ['submitter', 'u1', 'u2', 'u9'].map((id) => ({ id, email: `${id}@example.test` })));
    service = new ApprovalService({ engine: data as any, logger });
  });

  function boot(...flows: Array<Record<string, any>>) {
    const automation = new AutomationEngine(logger, new InMemorySuspendedRunStore());
    installBuiltinNodes(automation, { logger, getService() { throw new Error('none'); } } as any);
    registerApprovalNode(automation, service, logger);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any) {
        const boom = throwOn[node.id];
        if (boom) throw new Error(boom);
        await onMark[node.id]?.();
        marks.push(node.id);
        return { success: true };
      },
    } as never);
    for (const flow of flows) automation.registerFlow(flow.name, flow as never);
    service.attachAutomation(automation);
    return automation;
  }

  const submit = async (automation: AutomationEngine, flow: string) =>
    (await automation.execute(flow, { object: 'crm_deal', record: { id: 'd1', amount: 100 }, userId: 'submitter' } as never)) as any;
  const mirrorField = () => data.tables.get('crm_deal')![0][MIRROR];
  const requests = async () =>
    (await data.find('sys_approval_request', {})).map((r: any) => ({ step: r.flow_node_id, status: r.status }));
  const firstPending = async () => (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  const stepLog = async (automation: AutomationEngine, runId: string) =>
    ((await automation.getRun(runId)) as any)?.steps?.map((s: any) => [s.nodeId, s.status]) ?? [];
  const approveFirst = async () => {
    const req = await firstPending();
    return service
      .decide(req.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX)
      .then((r) => ({ ok: true as const, r }), (e: Error) => ({ ok: false as const, e }));
  };
  /** Reading 8: the dead-run sweep reads pending requests only, so here it changes nothing. */
  const sweepChangesNothing = async () => {
    const before = { field: mirrorField(), requests: await requests() };
    await service.releaseDeadRunRequests();
    expect({ field: mirrorField(), requests: await requests() }, 'the sweep reads pending requests only').toEqual(before);
  };

  it('reading 4: a node that fails after a decision strands the run; the decision stands and the field keeps `approved`', async () => {
    throwOn.between = 'the node between the steps failed';
    const automation = boot(twoStepFlow(approvalStep('step2', [{ type: 'user', value: 'u2' }])));
    const run = await submit(automation, 'two_step');
    expect(mirrorField()).toBe('pending');

    const outcome = await approveFirst();

    expect(outcome.ok, 'the decision door throws').toBe(false);
    const err = outcome.ok ? (undefined as never) : outcome.e;
    expect(err.message).toMatch(/^RESUME_FAILED/);
    expect(strandedDecisionDetails(err)).toEqual({ finalized: true, decision: 'approve', runId: run.runId, repairable: true });
    expect((await automation.getRun(run.runId))?.status).toBe('failed');
    expect(await stepLog(automation, run.runId)).toEqual([['start', 'success'], ['step1', 'success'], ['between', 'failure']]);
    expect(await requests(), 'the second step was never asked').toEqual([{ step: 'step1', status: 'approved' }]);
    expect(mirrorField(), 'the value the field keeps').toBe('approved');
    await sweepChangesNothing();
    expect((await automation.restoreConsumedSuspension(run.runId, { requestedBy: 'ops' })).restored, 'an operator can put the pause back').toBe(true);
  });

  describe('reading 5: a later step that cannot open fails its node', () => {
    const emptySlate = () => approvalStep('step2', [{ type: 'field', value: 'reviewer_id' }], { onEmptyApprovers: 'fail' });

    it('on an empty slate under `fail`, unrouted: the run strands at the step, and the field keeps `approved`', async () => {
      const automation = boot(twoStepFlow(emptySlate()));
      const run = await submit(automation, 'two_step');

      const outcome = await approveFirst();

      expect(outcome.ok).toBe(false);
      const err = outcome.ok ? (undefined as never) : outcome.e;
      expect(strandedDecisionDetails(err)).toEqual({ finalized: true, decision: 'approve', runId: run.runId, repairable: true });
      expect((await automation.getRun(run.runId))?.status).toBe('failed');
      const steps = ((await automation.getRun(run.runId)) as any).steps;
      expect(steps.at(-1)).toMatchObject({ nodeId: 'step2', status: 'failure' });
      expect(steps.at(-1).error.message).toContain('NO_APPROVERS');
      expect(await requests()).toEqual([{ step: 'step1', status: 'approved' }]);
      expect(mirrorField(), 'the value the field keeps').toBe('approved');
      await sweepChangesNothing();
    });

    it('on an empty slate, down a `fault` edge to the end: the run completes with the step never asked, and the field keeps `approved`', async () => {
      const automation = boot(twoStepFlow(emptySlate(), { fault: true }));
      const run = await submit(automation, 'two_step');

      const outcome = await approveFirst();

      expect(outcome.ok, 'the door answers a clean resume').toBe(true);
      const answer = outcome.ok ? outcome.r : (undefined as never);
      expect(answer.resumed).toBe(true);
      expect(answer.resumeError).toBeUndefined();
      expect(answer.resumeFailure).toBeUndefined();
      expect((await automation.getRun(run.runId))?.status).toBe('completed');
      expect(await stepLog(automation, run.runId), 'the failure is in the step log, which is all that says so')
        .toEqual([['start', 'success'], ['step1', 'success'], ['between', 'success'], ['step2', 'failure']]);
      expect(marks, 'neither the approved nor the rejected branch ran').toEqual(['between']);
      expect(await requests()).toEqual([{ step: 'step1', status: 'approved' }]);
      expect(mirrorField(), 'the value the field keeps').toBe('approved');
      await sweepChangesNothing();
    });

    for (const fault of [false, true]) {
      it(`while another approval's request is pending on the record${fault ? ', down a `fault` edge' : ', unrouted'}: the field keeps that approval's \`pending\``, async () => {
        const automation = boot(twoStepFlow(approvalStep('step2', [{ type: 'user', value: 'u2' }]), { fault }), OTHER_APPROVAL);
        // Between the two steps, another approval of the same record opens:
        // the first step's request is no longer pending, so nothing stops it.
        onMark.between = async () => {
          expect((await submit(automation, 'other_approval')).status).toBe('paused');
        };
        const run = await submit(automation, 'two_step');

        const outcome = await approveFirst();

        expect(outcome.ok).toBe(fault);
        expect((await automation.getRun(run.runId))?.status).toBe(fault ? 'completed' : 'failed');
        const steps = ((await automation.getRun(run.runId)) as any).steps;
        expect(steps.at(-1)).toMatchObject({ nodeId: 'step2', status: 'failure' });
        expect(steps.at(-1).error.message).toContain('DUPLICATE_REQUEST');
        expect(await requests()).toEqual([{ step: 'step1', status: 'approved' }, { step: 'other_step', status: 'pending' }]);
        expect(mirrorField(), "the value the field keeps: the other approval's").toBe('pending');
      });
    }
  });

  it('readings 3 and 6: a parent cancelled above a pending child; the decision is admitted, the door reports a clean resume, and the field keeps `approved`', async () => {
    const automation = boot(CHILD, PARENT);
    const parent = await submit(automation, 'parent_approval');
    expect(parent.status, 'the parent parks at its subflow node').toBe('paused');
    const req = await firstPending();
    const childRunId = String(req.flow_run_id);
    expect(childRunId, 'the request names the child run').not.toBe(parent.runId);
    expect(req.root_run_id, "the request's approval is the parent's run").toBe(parent.runId);
    expect(mirrorField()).toBe('pending');

    // Reading 6: the cancel reaches the parent and touches no child.
    expect(await automation.cancelRun(parent.runId, 'operator')).toBe(true);
    expect((await automation.getRun(parent.runId))?.status).toBe('cancelled');
    expect(await automation.hasSuspendedRun(childRunId), 'the child is still parked').toBe(true);
    expect((await firstPending())?.id, "the child's request is still pending").toBe(req.id);

    const outcome = await approveFirst();

    // Reading 3: the decision is admitted, because the liveness check asks
    // about the request's own run, and the door is told nothing of the parent.
    expect(outcome.ok).toBe(true);
    const answer = outcome.ok ? outcome.r : (undefined as never);
    expect(answer.finalized).toBe(true);
    expect(answer.resumed).toBe(true);
    expect(answer.resumeError).toBeUndefined();
    expect(answer.resumeFailure, 'only a stranded parent is told to the door').toBeUndefined();
    expect((await automation.getRun(childRunId))?.status).toBe('completed');
    expect((await automation.getRun(parent.runId))?.status).toBe('cancelled');
    const bubble = logger.lines.filter((l: any) => String(l.msg).includes(`resuming parent '${parent.runId}' failed`));
    expect(bubble.map((l: any) => l.level), 'one warn line is all that says so').toEqual(['warn']);
    expect(logger.lines.filter((l: any) => l.level === 'error')).toEqual([]);
    expect(await requests(), "the parent's step was never asked").toEqual([{ step: 'child_step', status: 'approved' }]);
    expect(mirrorField(), 'the value the field keeps').toBe('approved');
    await sweepChangesNothing();
  });
});
