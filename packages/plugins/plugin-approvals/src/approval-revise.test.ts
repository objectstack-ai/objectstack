// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0044 send-back-for-revision matrix:
 *
 *   multi-round (1→2→3) × unanimous (send-back clears partial approvals) ×
 *   lock states (locked → unlocked → re-locked) × recall crossing the revise
 *   window × maxRevisions overflow auto-reject × flows with no revise edge.
 *
 * Drives the REAL automation engine (back-edge re-entry) against the approval
 * service with an in-memory ObjectQL stand-in — the same harness as
 * approval-node.test.ts, extended with orderBy support (assertLatestForRun
 * sorts by created_at) and a ticking clock (rounds must not share timestamps).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AutomationEngine, registerScreenNodes } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { admittedSessionOf } from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook, APPROVALS_HOOK_PACKAGE } from './lifecycle-hooks.js';
import { celEngine } from '@objectstack/formula';
import { SysApprovalRequest } from './sys-approval-request.object.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as any;

/**
 * The signed-in caller. An approval action is recorded against the
 * AUTHENTICATED caller (#3800), so each call below presents the context of the
 * person it names — an identity-less context can no longer act by naming one.
 */
const asUser = (userId: string) =>
  ({ isSystem: false, userId, positions: [], permissions: [] }) as any;

const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * The accounts this suite routes `user` approver slots to: a `user` approver
 * holds a slot only when an account carries it (#27397), so the double's
 * directory starts with them.
 */
const ROUTED_USERS = ['u1', 'u2'];

/** In-memory ObjectQL stand-in: equality/$in where, orderBy, limit. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', ROUTED_USERS.map((id) => ({ id }))]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    // The participant probe behind the read door asks "acted on it" as one
    // `$or` (the person, or a slot they act under) — the real engine composes it.
    if (k === '$or') return (v as any[]).some((sub) => matches(row, sub));
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    tables,
    async find(object: string, opts: any = {}) {
      const where = opts.where ?? opts.filter ?? {};
      let out = rows(object).filter(r => matches(r, where));
      for (const ord of [...(opts.orderBy ?? [])].reverse()) {
        // Canonical SortNode key only (spec/data/query.zod.ts): the real
        // engine strips an unknown `direction:` key and defaults to asc, so
        // the mock must too — honoring both keys masks wrong-key sorts.
        const dir = ord.order === 'desc' ? -1 : 1;
        out = [...out].sort((a, b) => (a[ord.field] < b[ord.field] ? -dir : a[ord.field] > b[ord.field] ? dir : 0));
      }
      if (opts.limit) out = out.slice(0, opts.limit);
      return out.map(r => ({ ...r }));
    },
    async insert(object: string, data: any) {
      rows(object).push({ ...data });
      return { ...data };
    },
    async update(object: string, idOrData: any) {
      const row = rows(object).find(r => r.id === idOrData.id);
      if (row) Object.assign(row, idOrData);
      return row ? { ...row } : null;
    },
    async delete(object: string, opts: any = {}) {
      const where = opts.where ?? {};
      const list = rows(object);
      for (let i = list.length - 1; i >= 0; i--) if (matches(list[i], where)) list.splice(i, 1);
      return { affected: 1 };
    },
  };
}

describe('Send back for revision (ADR-0044)', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;
  const marks: string[] = [];

  beforeEach(() => {
    marks.length = 0;
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    // Ticking clock: every read advances 1s, so rounds never share created_at
    // (assertLatestForRun orders by it).
    let t = Date.parse('2026-06-12T00:00:00Z');
    service = new ApprovalService({
      engine: fake as any,
      logger: noopLogger,
      clock: { now: () => new Date((t += 1000)) },
    });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any) { marks.push(node.id); return { success: true }; },
    });
    // Signal-flavor wait stand-in: suspends until an external resume — the
    // same contract as the built-in wait node's non-timer path. Still here
    // because the LEGACY revise shape (#3823) is a wait, and one case below
    // pins that send-back now refuses it.
    automation.registerNodeExecutor({
      type: 'wait',
      async execute(node: any) { return { success: true, suspend: true, correlation: `wait:${node.id}` }; },
    });
    // The real screen executor, for the "approve → screen stays UI-resumable"
    // case: the revise window's service ownership must not leak onto other
    // pauses downstream of an approval.
    registerScreenNodes(automation, { logger: noopLogger } as any);
  });

  function registerReviseFlow(opts?: {
    maxRevisions?: number;
    behavior?: 'first_response' | 'unanimous';
    approvers?: Array<{ type: string; value?: string }>;
    /** [#31696] Ship it as this package's flow. */
    packageId?: string;
  }) {
    automation.registerFlow('expense_approval', {
      name: 'expense_approval',
      label: 'Expense Approval',
      type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'review', type: 'approval', label: 'Manager Review',
          config: {
            approvers: opts?.approvers ?? [{ type: 'user', value: 'u1' }],
            behavior: opts?.behavior,
            ...(opts?.maxRevisions !== undefined ? { maxRevisions: opts.maxRevisions } : {}),
          },
        },
        // The revise window is its own service-owned node type (#3823) — a
        // plain `wait` here is raw-resumable and no longer accepted.
        { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
        { id: 'on_approved', type: 'mark', label: 'Approved' },
        { id: 'on_rejected', type: 'mark', label: 'Rejected' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'on_approved', label: 'approve' },
        { id: 'e3', source: 'review', target: 'on_rejected', label: 'reject' },
        { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
        // The cycle-closing back-edge (ADR-0044): resubmit re-enters the approval node.
        { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
        { id: 'e6', source: 'on_approved', target: 'end' },
        { id: 'e7', source: 'on_rejected', target: 'end' },
      ],
    }, opts?.packageId ? { source: 'package', packageId: opts.packageId, holder: opts.packageId } : undefined);
  }

  async function startFlow() {
    const paused = await automation.execute('expense_approval', {
      object: 'fin_expense', record: { id: 'x1', amount: 900 }, userId: 'submitter',
    });
    expect(paused.status).toBe('paused');
    const [req] = await fake.find('sys_approval_request', { where: { status: 'pending' } });
    return { runId: paused.runId!, req };
  }

  const pendingReq = async () => (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  const actionsOf = async (requestId: string) =>
    (await fake.find('sys_approval_action', { where: { request_id: requestId } })).map((a: any) => a.action);

  it('registers a revise flow with a declared back-edge (cycle allowed)', () => {
    expect(() => registerReviseFlow()).not.toThrow();
  });

  it('full round trip: send back → returned + wait → resubmit → round 2 → approve', async () => {
    registerReviseFlow();
    const { runId, req } = await startFlow();

    const sent = await service.sendBack(req.id, { actorId: 'u1', comment: 'fix the totals' }, asUser('u1'));
    expect(sent.resumed).toBe(true);
    expect(sent.autoRejected).toBeUndefined();
    expect(sent.request.status).toBe('returned');
    expect(marks).toHaveLength(0);

    // The run is paused at the wait point, not terminal.
    expect(automation.listSuspendedRuns()).toMatchObject([{ runId, nodeId: 'wait_revision' }]);
    expect(await actionsOf(req.id)).toEqual(['submit', 'revise']);

    const re = await service.resubmit(req.id, { actorId: 'submitter', comment: 'totals fixed' }, asUser('submitter'));
    expect(re.resumed).toBe(true);
    expect(await actionsOf(req.id)).toEqual(['submit', 'revise', 'resubmit']);

    // Round 2: a NEW pending request on the same (run, node), round stamped.
    const round2 = await pendingReq();
    expect(round2.id).not.toBe(req.id);
    expect(round2).toMatchObject({ flow_run_id: runId, flow_node_id: 'review' });
    expect((await service.getRequest(round2.id, SYSTEM_CTX))?.round).toBe(2);
    expect(automation.listSuspendedRuns()).toMatchObject([{ runId, nodeId: 'review' }]);

    // Round 2 approval completes the flow down the approve branch.
    const out = await service.decide(round2.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
    expect(out).toMatchObject({ finalized: true, resumed: true });
    expect(marks).toEqual(['on_approved']);
    expect(automation.listSuspendedRuns()).toHaveLength(0);
  });

  it('multi-round: two send-backs stamp rounds 2 and 3', async () => {
    registerReviseFlow();
    const { req } = await startFlow();
    expect((await service.getRequest(req.id, SYSTEM_CTX))?.round).toBeUndefined(); // round 1

    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    const round2 = await pendingReq();
    expect((await service.getRequest(round2.id, SYSTEM_CTX))?.round).toBe(2);

    await service.sendBack(round2.id, { actorId: 'u1' }, asUser('u1'));
    await service.resubmit(round2.id, { actorId: 'submitter' }, asUser('submitter'));
    const round3 = await pendingReq();
    expect((await service.getRequest(round3.id, SYSTEM_CTX))?.round).toBe(3);
  });

  it('maxRevisions overflow auto-rejects instead of returning', async () => {
    registerReviseFlow({ maxRevisions: 1 });
    const { req } = await startFlow();

    // Send-back #1 fits the budget.
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    const round2 = await pendingReq();

    // Send-back #2 exceeds it → auto-reject, flow takes the reject branch.
    const out = await service.sendBack(round2.id, { actorId: 'u1', comment: 'still wrong' }, asUser('u1'));
    expect(out.autoRejected).toBe(true);
    expect(out.resumed).toBe(true);
    expect(out.request.status).toBe('rejected');
    expect(marks).toEqual(['on_rejected']);
    // The trail preserves the approver's actual intent before the auto-reject.
    expect(await actionsOf(round2.id)).toEqual(['submit', 'revise', 'reject']);
    const acts = await fake.find('sys_approval_action', { where: { request_id: round2.id, action: 'reject' } });
    expect(acts[0].comment).toMatch(/revision limit \(1\) exceeded/i);
  });

  it('every act that continues the run hands over the session that admitted its caller', async () => {
    const resume = vi.spyOn(automation, 'resume');
    const by = (userId: string, sessionId: string) =>
      ({ ...asUser(userId), [Symbol.for('objectstack.core.admittedSession')]: { sessionId, userId } });
    const round = async (act: (id: string) => Promise<unknown>) => act((await pendingReq()).id);

    registerReviseFlow({ maxRevisions: 1 });
    const { req } = await startFlow();
    await round((id) => service.sendBack(id, { actorId: 'u1' }, by('u1', 'send back')));
    await service.resubmit(req.id, { actorId: 'submitter' }, by('submitter', 'resubmit'));
    await round((id) => service.sendBack(id, { actorId: 'u1' }, by('u1', 'send back past the limit')));
    await startFlow();
    await round((id) => service.decide(id, { decision: 'approve', actorId: 'u1' }, by('u1', 'approve')));
    await startFlow();
    await round((id) => service.recall(id, { actorId: 'submitter' }, by('submitter', 'recall')));
    await startFlow();
    await round((id) => service.decide(id, { decision: 'approve', actorId: 'u1' }, asUser('u1')));

    expect(resume.mock.calls.map(([, signal]) => admittedSessionOf(signal)?.sessionId))
      .toEqual(['send back', 'resubmit', 'send back past the limit', 'approve', 'recall', undefined]);
  });

  it('maxRevisions 0 disables send-back (immediate auto-reject)', async () => {
    registerReviseFlow({ maxRevisions: 0 });
    const { req } = await startFlow();
    const out = await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    expect(out.autoRejected).toBe(true);
    expect(marks).toEqual(['on_rejected']);
  });

  it('rejects send-back when the flow has no revise out-edge', async () => {
    automation.registerFlow('no_revise', {
      name: 'no_revise', label: 'No Revise', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'end', label: 'approve' },
        { id: 'e3', source: 'review', target: 'end', label: 'reject' },
      ],
    });
    await automation.execute('no_revise', { object: 'fin_expense', record: { id: 'x2' }, userId: 'submitter' });
    const req = await pendingReq();

    await expect(service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'))).rejects.toThrow(/no 'revise' out-edge/);
    // Nothing moved: still pending, no revise audit row.
    expect((await fake.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('pending');
    expect(await actionsOf(req.id)).toEqual(['submit']);
  });

  // [#42272] Send back is offered only where the door takes it: the served
  // `viewer.can_send_back` is the door's own `assertReviseEdge` answer for a
  // current approver, and the refusal a caller still meets speaks to them.
  describe('Send back is offered only where the flow takes it (#42272)', () => {
    function registerApproveRejectFlow(name: string, revise?: { type: string }) {
      automation.registerFlow(name, {
        name, label: name, type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
          ...(revise ? [{ id: 'rework', type: revise.type, label: 'Rework' }] : []),
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'review' },
          { id: 'e2', source: 'review', target: 'end', label: 'approve' },
          { id: 'e3', source: 'review', target: 'end', label: 'reject' },
          ...(revise ? [{ id: 'e4', source: 'review', target: 'rework', label: 'revise' }] : []),
        ],
      });
    }
    const canSendBack = async (id: string, ctx: any) => ({
      got: (await service.getRequest(id, ctx))?.viewer?.can_send_back,
      listed: (await service.listRequests({ object: 'fin_expense' }, ctx)).find((r) => r.id === id)?.viewer?.can_send_back,
    });

    it('a flow with no revise out-edge: the approver is served false, and the refusal is a sentence for them', async () => {
      registerApproveRejectFlow('approve_reject');
      await automation.execute('approve_reject', { object: 'fin_expense', record: { id: 'x3' }, userId: 'submitter' });
      const req = await pendingReq();
      expect(await canSendBack(req.id, asUser('u1'))).toEqual({ got: false, listed: false });

      const refused = await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1')).then(() => undefined, (e) => e);
      // The developer's English is unchanged; the end user's half rides `userMessage`.
      expect(String(refused?.message)).toMatch(/^VALIDATION_FAILED: approval node 'review' has no 'revise' out-edge/);
      expect(refused?.userMessage).toBe('This approval step cannot be sent back for revision. Approve or reject it instead.');
      expect((await fake.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('pending');
    });

    it('a revise edge into a node other than approval_revise: served false, as the door refuses it', async () => {
      registerApproveRejectFlow('revise_into_mark', { type: 'mark' });
      await automation.execute('revise_into_mark', { object: 'fin_expense', record: { id: 'x4' }, userId: 'submitter' });
      const req = await pendingReq();
      expect(await canSendBack(req.id, asUser('u1'))).toEqual({ got: false, listed: false });
      const refused = await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1')).then(() => undefined, (e) => e);
      expect(String(refused?.message)).toMatch(/^VALIDATION_FAILED: approval node 'review' has a 'revise' out-edge into node 'rework'/);
      expect(refused?.userMessage).toBe('This approval step cannot be sent back for revision. Approve or reject it instead.');
    });

    it('a revisable step: the approver is served true and the door takes it; no one else is served true', async () => {
      registerReviseFlow();
      const { req } = await startFlow();
      expect(await canSendBack(req.id, asUser('u1'))).toEqual({ got: true, listed: true });
      // The submitter is not an approver: Send back is not theirs.
      expect(await canSendBack(req.id, asUser('submitter'))).toEqual({ got: false, listed: false });
      const sent = await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
      expect(sent.request.status).toBe('returned');
      // Off `pending`, the approver holds no slot: false again.
      expect((await service.getRequest(req.id, asUser('u1')))?.viewer?.can_send_back).toBe(false);
    });
  });

  it('unanimous: one send-back finalizes immediately and round 2 reopens the full slate', async () => {
    registerReviseFlow({
      behavior: 'unanimous',
      approvers: [{ type: 'user', value: 'u1' }, { type: 'user', value: 'u2' }],
    });
    const { req } = await startFlow();

    // u1 approves — request holds for u2.
    const first = await service.decide(req.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
    expect(first.finalized).toBe(false);

    // u2 sends back instead: finalizes despite u1's earlier approval.
    const sent = await service.sendBack(req.id, { actorId: 'u2', comment: 'rework' }, asUser('u2'));
    expect(sent.request.status).toBe('returned');

    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    const round2 = await pendingReq();
    // Fresh slate: BOTH approvers pending again — prior approvals are stale.
    expect((round2.pending_approvers as string).split(',').sort()).toEqual(['u1', 'u2']);
  });

  it('lock lifecycle: locked while pending, unlocked in the revise window, re-locked on resubmit', async () => {
    registerReviseFlow();
    const { req } = await startFlow();

    // Bind the real lock hook against a hook-capturing engine facade.
    let hook: ((ctx: any) => Promise<void>) | undefined;
    bindApprovalLockHook({
      registerHook: (_e: string, h: any) => { hook = h; },
      unregisterHooksByPackage: () => 0,
      find: fake.find.bind(fake),
    } as any, noopLogger);
    expect(hook).toBeDefined();
    const editAttempt = () => hook!({
      object: 'fin_expense',
      input: { id: 'x1', data: { amount: 1200 } },
      session: { isSystem: false, positions: [] },
    });

    await expect(editAttempt()).rejects.toThrow(/RECORD_LOCKED/);          // pending → locked
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    await expect(editAttempt()).resolves.toBeUndefined();                  // returned → unlocked
    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    await expect(editAttempt()).rejects.toThrow(/RECORD_LOCKED/);          // round 2 pending → re-locked
  });

  it('viewer.can_override drops on `returned`, which is what keeps the recall override arm pending-only (#12716)', async () => {
    // `sys_approval_request`'s `approval_recall` action ORs in
    // `record.viewer.can_override`, spelled exactly like its three siblings and
    // with no status test of its own. What makes that arm pending-only is not
    // the predicate — it is `attachViewers`, which ANDs the status in when it
    // COMPUTES the flag. `action-predicate-sparse-face.test.ts` pins the
    // predicate half against fixture viewer blocks; this pins the half those
    // fixtures stand for, against a genuinely `returned` row produced by the
    // real send-back path. Without it, "pending-only" would be a property of
    // hand-written fixtures rather than of the service.
    //
    // Relaxing the flag is also not available as a fix: it feeds the three
    // sibling predicates too, and THEIR endpoints are pending-only
    // (`decideNode`, and reassign via `loadPendingRow`), so widening it would
    // put those three buttons on statuses their services refuse.
    registerReviseFlow();
    const { req } = await startFlow();
    // A platform admin with no tenant scope: `loadRequest` narrows by the
    // CALLER's org, and this harness's requests carry none.
    const ADMIN = { isSystem: false, userId: 'root', positions: [], permissions: ['admin_full_access'] } as any;

    // Positive control first — the same actor, same request, on `pending`.
    const whilePending = await service.getRequest(req.id, ADMIN);
    expect(whilePending!.status).toBe('pending');
    expect(whilePending!.viewer!.can_override).toBe(true);

    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));

    const whileReturned = await service.getRequest(req.id, ADMIN);
    expect(whileReturned!.status).toBe('returned');
    expect(whileReturned!.viewer!.can_override).toBe(false);
  });

  it('recall crossing the revise window cancels the run (returned → recalled)', async () => {
    registerReviseFlow();
    const { runId, req } = await startFlow();
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));

    // Only the submitter may abandon the revision.
    await expect(service.recall(req.id, { actorId: 'u1' }, asUser('u1'))).rejects.toThrow(/FORBIDDEN/);

    const out = await service.recall(req.id, { actorId: 'submitter' }, asUser('submitter'));
    expect(out.request.status).toBe('recalled');
    expect(out.resumed).toBe(false);
    // The run was terminally cancelled, not resumed down any branch.
    expect(automation.listSuspendedRuns()).toHaveLength(0);
    expect(marks).toHaveLength(0);
    const log = (await automation.listRuns('expense_approval'))[0];
    expect(log.status).toBe('cancelled');
    expect(log.id).toBe(runId);

    // The window is closed: resubmit is no longer possible.
    await expect(service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/INVALID_STATE/);
  });

  describe('the #3424 override reaches `pending` only — override-recall of a `returned` request is refused (#12775)', () => {
    // Maintainer ruling 2026-09-02 (via the director seat): the status-blind
    // override short-circuit in `recall` is re-scoped to `pending`, spelled
    // exactly as `attachViewers` computes `viewer.can_override`, so the gate,
    // the `isOverrideActor` doc block and the viewer flag agree at one point.
    // Before, the short-circuit sat above ADR-0044's widened state check and
    // admitted an override actor on `returned` too — a reach no UI ever
    // offered (the flag is ANDed with `status === 'pending'` where it is
    // computed) and no pin ever held. The narrowing is deliberate and
    // declared as a behaviour change in the package changeset; this block is
    // the pin on it, with its reverse checks.
    //
    // Both #3424 override postures are exercised. This harness's requests
    // carry no organization: a tenant admin qualifies as an override actor on
    // them only where no wall stands (`isOverrideActor`, ADR-0131 D1; this
    // service has no tenancy posture, so none does), and — as the
    // `can_override` pin above notes — `loadRequest` narrows by the CALLER's
    // org, so neither context carries a `tenantId` (the ADR-0095 `posture` is
    // the tenant-admin signal here). Neither is the submitter, who is
    // `submitter`.
    const PLATFORM_ADMIN = { isSystem: false, userId: 'root', positions: [], permissions: ['admin_full_access'] } as any;
    const TENANT_ADMIN = { isSystem: false, userId: 'org_owner', posture: 'TENANT_ADMIN', positions: [], permissions: [] } as any;
    /**
     * `@objectstack/rest`'s `handleApprovalError` derives 403 + the ADR-0112
     * wire code `FORBIDDEN` from this prefix and strips it off the body — the
     * prefix IS the status/code contract at the service seam.
     */
    const WIRE_CODE = /^FORBIDDEN:\s/;
    const NOT_SUBMITTER = `FORBIDDEN: ${BUILTIN_OPERATION_MESSAGES.en.approval_recall_not_submitter}`;
    const refusalOf = (p: Promise<unknown>) => p.then(() => null, (e: any) => e);

    /** A pending request on `x1`, with the REAL record-lock hook bound. */
    async function pendingRequest() {
      registerReviseFlow();
      const { runId, req } = await startFlow();
      let hook: ((ctx: any) => Promise<void>) | undefined;
      bindApprovalLockHook({
        registerHook: (_e: string, h: any) => { hook = h; },
        unregisterHooksByPackage: () => 0,
        find: fake.find.bind(fake),
      } as any, noopLogger);
      expect(hook).toBeDefined();
      const editAttempt = () => hook!({
        object: 'fin_expense',
        input: { id: 'x1', data: { amount: 1200 } },
        session: { isSystem: false, positions: [] },
      });
      return { runId, req, editAttempt };
    }

    /** The same request, sent back by its approver: `returned`, unlocked (ADR-0044). */
    async function returnedRequest() {
      const opened = await pendingRequest();
      await service.sendBack(opened.req.id, { actorId: 'u1' }, asUser('u1'));
      const row = await service.getRequest(opened.req.id, SYSTEM_CTX);
      expect(row!.status).toBe('returned');
      return opened;
    }

    const runStatus = async () => (await automation.listRuns('expense_approval'))[0].status;

    it('the narrowing: an override actor is refused on `returned` with the non-submitter refusal, and nothing moves', async () => {
      const { req, editAttempt } = await returnedRequest();
      await expect(editAttempt()).resolves.toBeUndefined();         // returned → unlocked (ADR-0044)
      const runBefore = await runStatus();

      for (const [label, actor, actorId] of [['platform admin', PLATFORM_ADMIN, 'root'], ['tenant admin', TENANT_ADMIN, 'org_owner']] as const) {
        // The viewer flag the gate now agrees with, read by the same actor.
        const seen = await service.getRequest(req.id, actor);
        expect(seen!.status, label).toBe('returned');
        expect(seen!.viewer!.can_override, label).toBe(false);

        const err = await refusalOf(service.recall(req.id, { actorId, comment: 'rescue' }, actor));
        expect(err, label).toBeInstanceOf(Error);
        // The EXISTING non-submitter refusal, envelope and sentence: the
        // `FORBIDDEN:` prefix is what REST maps to 403 + code `FORBIDDEN`;
        // the sentence is the operation catalog's (#11993). No new code.
        expect(err.message, label).toMatch(WIRE_CODE);
        expect(err.message, label).toBe(NOT_SUBMITTER);
      }

      // Nothing moved: status, the action ledger, the record lock, the run.
      const after = await service.getRequest(req.id, SYSTEM_CTX);
      expect(after!.status).toBe('returned');
      expect(await actionsOf(req.id)).not.toContain('recall');
      await expect(editAttempt()).resolves.toBeUndefined();         // still unlocked — the refusal touched no lock
      expect(await runStatus()).toBe(runBefore);
      expect(await runStatus()).not.toBe('cancelled');
      // The window is still open for its owner.
      await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
      const round2 = await pendingReq();
      expect(round2.id).not.toBe(req.id);
      expect((await service.getRequest(round2.id, SYSTEM_CTX))?.round).toBe(2);
    });

    it('reverse check: the same override actor still recalls the same request while `pending`, and the flag says so', async () => {
      const { req, editAttempt } = await pendingRequest();
      await expect(editAttempt()).rejects.toThrow(/RECORD_LOCKED/);   // pending → locked
      const seen = await service.getRequest(req.id, PLATFORM_ADMIN);
      expect(seen!.status).toBe('pending');
      expect(seen!.viewer!.can_override).toBe(true);

      const out = await service.recall(req.id, { actorId: 'root', comment: 'unstaffed role' }, PLATFORM_ADMIN);
      expect(out.request.status).toBe('recalled');
      expect(out.resumed).toBe(true);                                   // resumed down the reject branch
      expect(await actionsOf(req.id)).toContain('recall');
      await expect(editAttempt()).resolves.toBeUndefined();            // the #3424 release still happens
    });

    it('reverse check (tenant admin): admitted on `pending` too — the narrowing is about status, not posture', async () => {
      const { req, editAttempt } = await pendingRequest();
      await expect(editAttempt()).rejects.toThrow(/RECORD_LOCKED/);   // pending → locked
      // The viewer flag the gate agrees with, read by the tenant admin itself.
      const seen = await service.getRequest(req.id, TENANT_ADMIN);
      expect(seen!.viewer!.can_override).toBe(true);

      const out = await service.recall(req.id, { actorId: 'org_owner' }, TENANT_ADMIN);
      expect(out.request.status).toBe('recalled');
      expect(out.resumed).toBe(true);                                   // resumed down the reject branch
      expect(await actionsOf(req.id)).toContain('recall');
      await expect(editAttempt()).resolves.toBeUndefined();            // the #3424 release still happens
    });

    it("the submitter's own revise-window recall is untouched (ADR-0044)", async () => {
      const { runId, req } = await returnedRequest();
      const out = await service.recall(req.id, { actorId: 'submitter', comment: 'never mind' }, asUser('submitter'));
      expect(out.request.status).toBe('recalled');
      expect(out.resumed).toBe(false);                                  // terminally cancelled, not resumed
      expect(out.runId).toBe(runId);
      expect(await runStatus()).toBe('cancelled');
      expect(await actionsOf(req.id)).toContain('recall');
    });

    it('control: a non-submitter without the override is refused on `returned` exactly as before — same envelope, same sentence', async () => {
      const { req } = await returnedRequest();
      // The approver who sent it back: not the submitter, holds no override.
      const plain = await refusalOf(service.recall(req.id, { actorId: 'u1' }, asUser('u1')));
      expect(plain).toBeInstanceOf(Error);
      expect(plain.message).toMatch(WIRE_CODE);
      expect(plain.message).toBe(NOT_SUBMITTER);
      // The override actor's refusal on `returned` is byte-identical to it:
      // the narrowing added no refusal shape, it routed one more caller
      // through the existing one.
      const admin = await refusalOf(service.recall(req.id, { actorId: 'root' }, PLATFORM_ADMIN));
      expect(admin.message).toBe(plain.message);
      expect((await service.getRequest(req.id, SYSTEM_CTX))!.status).toBe('returned');
      expect(await actionsOf(req.id)).not.toContain('recall');
    });
  });

  it('refuses resubmit while another pending request collides on the record (run stays resumable)', async () => {
    registerReviseFlow();
    const { runId, req } = await startFlow();
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));

    // Simulate a record-change trigger re-firing off an edit made inside the
    // revise window: a second, unrelated run opened its own pending request.
    await fake.insert('sys_approval_request', {
      id: 'areq_collider', object_name: 'fin_expense', record_id: 'x1',
      status: 'pending', flow_run_id: 'run_other', flow_node_id: 'review',
      submitter_id: 'submitter', process_name: 'flow:expense_approval',
      created_at: new Date().toISOString(),
    });

    await expect(service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/DUPLICATE_REQUEST/);
    // The refusal happened BEFORE the suspension was consumed — clearing the
    // collision makes the same resubmit succeed.
    expect(automation.listSuspendedRuns().some(r => r.runId === runId)).toBe(true);
    await fake.delete('sys_approval_request', { where: { id: 'areq_collider' } });
    const re = await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    expect(re.resumed).toBe(true);
  });

  it('a superseded returned request can neither resubmit again nor be recalled', async () => {
    registerReviseFlow();
    const { req } = await startFlow();
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));

    // Round 2 is the live frontier; the round-1 row is history.
    await expect(service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/supersedes/);
    await expect(service.recall(req.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/supersedes/);
  });

  it('the page reads the doors\' rule: a superseded returned request offers neither Recall nor Resubmit (#41042)', async () => {
    registerReviseFlow();
    const { req } = await startFlow();
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    const visible = (name: string, row: any) => {
      const action = (SysApprovalRequest.actions ?? []).find((a: any) => a.name === name) as any;
      const source = typeof action.visible === 'string' ? action.visible : action.visible.source;
      const r = celEngine.evaluate({ dialect: 'cel', source }, { record: row, user: { id: 'submitter' } });
      return r.ok ? r.value : `FAULT ${r.error.message}`;
    };
    const both = (row: any) => [visible('approval_recall', row), visible('approval_resubmit', row)];

    // Control: the live returned request offers both, and the doors admit them.
    const live: any = await service.getRequest(req.id, asUser('submitter'));
    expect(live.viewer.superseded).toBe(false);
    expect(both(live)).toEqual([true, true]);

    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    // Superseded: both doors refuse, and both reads hide both buttons.
    const one: any = await service.getRequest(req.id, asUser('submitter'));
    const listed: any = (await service.listRequests({}, asUser('submitter'))).find((r) => r.id === req.id);
    for (const row of [one, listed]) {
      expect(row.status).toBe('returned');
      expect(row.viewer.superseded).toBe(true);
      expect(both(row)).toEqual([false, false]);
    }
    // Round 2 is not superseded, and keeps Recall.
    const round2: any = await service.getRequest((await pendingReq()).id, asUser('submitter'));
    expect(round2.viewer.superseded).toBe(false);
    expect(visible('approval_recall', round2)).toBe(true);
  });

  it('the list answers each run as its door does: two returned requests of two runs, one superseded and one live (#41042)', async () => {
    registerReviseFlow();
    const { req: a } = await startFlow();
    const pausedB = await automation.execute('expense_approval', {
      object: 'fin_expense', record: { id: 'x2', amount: 700 }, userId: 'submitter',
    });
    expect(pausedB.status).toBe('paused');
    const [b] = await fake.find('sys_approval_request', { where: { status: 'pending', record_id: 'x2' } });
    // Run A: sent back and resubmitted, so its round-1 row is superseded.
    await service.sendBack(a.id, { actorId: 'u1' }, asUser('u1'));
    await service.resubmit(a.id, { actorId: 'submitter' }, asUser('submitter'));
    // Run B: sent back only, so its returned row is still the run's newest.
    await service.sendBack(b.id, { actorId: 'u1' }, asUser('u1'));

    const listed: any[] = await service.listRequests({}, asUser('submitter'));
    const returned = listed.filter((r) => r.status === 'returned');
    expect(returned.map((r) => [r.id, r.viewer.superseded]).sort()).toEqual([[a.id, true], [b.id, false]].sort());
    // Each answer is the door's: A refused as superseded, B admitted.
    await expect(service.resubmit(a.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/supersedes/);
    expect((await service.resubmit(b.id, { actorId: 'submitter' }, asUser('submitter'))).resumed).toBe(true);
  });

  /**
   * [#42184] A flow stored before the fan-out refusal (`flow-concurrent-pause.ts`)
   * is armed `at-rest`, so one node may still lead to two approval steps. `a` is
   * sent back before the slower branch reaches `b`: `b` opens on the same run,
   * newer, while the run stands in `a`'s revise window. The engine closes `b`
   * (it cannot park there); before the fix both doors then refused `a` as
   * superseded for good, with the run parked and nothing able to move it.
   */
  describe('a parallel branch does not supersede a returned request (#42184, #42873)', () => {
    const approval = (id: string) => ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: 'u1' }] } });
    const edge = (source: string, target: string, label?: string, type?: string) =>
      ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
    const submitter = asUser('submitter');

    /**
     * `a` returned with its run in the window, and the slower branch's request
     * opened after it: on its own step `b`, or on `a` too (#42873).
     */
    async function returnedBesideSibling(step: 'a' | 'b' = 'b') {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => { open = resolve; });
      automation.registerNodeExecutor({
        type: 'gate', async execute() { await gate; return { success: true }; },
      });
      const flow = {
        name: 'stored_fan_out', label: 'Stored fan-out', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' }, approval('a'), ...(step === 'b' ? [approval('b')] : []),
          { id: 'slow', type: 'gate', label: 'Slow' },
          { id: 'window', type: APPROVAL_REVISE_NODE_TYPE, label: 'Window' },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          edge('start', 'a'), edge('start', 'slow'), edge('slow', step),
          edge('a', 'end', 'approve'), edge('a', 'end', 'reject'), edge('a', 'window', 'revise'),
          edge('window', 'a', 'resubmit', 'back'),
          ...(step === 'b' ? [edge('b', 'end', 'approve'), edge('b', 'end', 'reject')] : []),
        ],
      };
      // No new flow of this shape is accepted; a stored one arms with a finding.
      expect(() => automation.registerFlow(flow.name, flow)).toThrow(/fans out to concurrent branches/);
      automation.registerFlow(flow.name, flow, undefined, { posture: 'at-rest' });

      const paused = await automation.execute(flow.name, {
        object: 'fin_expense', record: { id: 'x1', amount: 900 }, userId: 'submitter',
      });
      expect(paused.status).toBe('paused');
      const a = await pendingReq();
      expect(a.flow_node_id).toBe('a');
      await service.sendBack(a.id, { actorId: 'u1' }, asUser('u1'));
      open();
      const siblings = () => fake.find('sys_approval_request', { where: { flow_run_id: a.flow_run_id, id: { $ne: a.id } } });
      await vi.waitFor(async () => { expect((await siblings()).map((r: any) => r.status)).toEqual(['recalled']); });
      const [b] = await siblings();
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId: a.flow_run_id, nodeId: 'window' }]);
      return { a, b, runId: a.flow_run_id as string };
    }

    /** What the get and the list serve for `id`. */
    const served = async (id: string) => [
      ((await service.getRequest(id, submitter)) as any).viewer.superseded,
      ((await service.listRequests({}, submitter)).find((r) => r.id === id) as any).viewer.superseded,
    ];

    it('the returned request, older than its sibling, is resubmitted into its next round', async () => {
      const { a, b, runId } = await returnedBesideSibling();
      expect(String(b.created_at) > String(a.created_at), 'the sibling is the newer row').toBe(true);
      expect(await served(a.id)).toEqual([false, false]);

      expect((await service.resubmit(a.id, { actorId: 'submitter' }, submitter)).resumed).toBe(true);
      expect(await pendingReq()).toMatchObject({ flow_run_id: runId, flow_node_id: 'a' });
      // Its own next round does supersede it, on both doors and both reads.
      expect(await served(a.id)).toEqual([true, true]);
      await expect(service.resubmit(a.id, { actorId: 'submitter' }, submitter)).rejects.toThrow(/supersedes/);
      await expect(service.recall(a.id, { actorId: 'submitter' }, submitter)).rejects.toThrow(/supersedes/);
    });

    it('and is recalled from its revise window, which ends the run', async () => {
      const { a, runId } = await returnedBesideSibling();
      const out = await service.recall(a.id, { actorId: 'submitter' }, submitter);
      expect(out.request.status).toBe('recalled');
      expect((await automation.getRun(runId))?.status).toBe('cancelled');
    });

    it('a second branch into the SAME step: the returned request is resubmitted into its next round (#42873)', async () => {
      const { a, b, runId } = await returnedBesideSibling('a');
      expect(b, 'newer, on the same step, closed by nobody as it opened').toMatchObject({ flow_node_id: 'a', status: 'recalled' });
      expect(String(b.created_at) > String(a.created_at)).toBe(true);
      expect(await served(a.id)).toEqual([false, false]);

      expect((await service.resubmit(a.id, { actorId: 'submitter' }, submitter)).resumed).toBe(true);
      const next = await pendingReq();
      expect(next).toMatchObject({ flow_run_id: runId, flow_node_id: 'a' });
      // A real later round supersedes it, on both doors and both reads.
      expect(await served(a.id)).toEqual([true, true]);
      await expect(service.resubmit(a.id, { actorId: 'submitter' }, submitter)).rejects.toThrow(/supersedes/);
      await expect(service.recall(a.id, { actorId: 'submitter' }, submitter)).rejects.toThrow(/supersedes/);
      // And that round decides the run.
      await service.decide(next.id, { decision: 'approve', actorId: 'u1' }, asUser('u1'));
      expect((await automation.getRun(runId))?.status).toBe('completed');
    });

    it('a second branch into the SAME step: the returned request is recalled, which ends the run (#42873)', async () => {
      const { a, runId } = await returnedBesideSibling('a');
      expect((await service.recall(a.id, { actorId: 'submitter' }, submitter)).request.status).toBe('recalled');
      expect((await automation.getRun(runId))?.status).toBe('cancelled');
    });

    it.each([['before', 'areq_0'], ['after', 'areq_z']])(
      'the two stamped the same instant, the returned id sorting %s: still live', async (_side, id) => {
        const { a, b } = await returnedBesideSibling();
        const stored = fake.tables.get('sys_approval_request')!;
        Object.assign(stored.find((r) => r.id === a.id)!, { id, created_at: b.created_at });
        expect(await served(id)).toEqual([false, false]);
        expect((await service.resubmit(id, { actorId: 'submitter' }, submitter)).resumed).toBe(true);
      });

    it('CONTROL: a later step still supersedes, whether past the next round or before it', async () => {
      // `second` sends its record back to `first`: the resubmit of `second`'s
      // request opens a round of ANOTHER step.
      automation.registerFlow('back_to_first', {
        name: 'back_to_first', label: 'Back to first', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' }, approval('first'), approval('second'),
          { id: 'window', type: APPROVAL_REVISE_NODE_TYPE, label: 'Window' },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          edge('start', 'first'), edge('first', 'second', 'approve'), edge('first', 'end', 'reject'),
          edge('first', 'window', 'revise'), edge('second', 'window', 'revise'),
          edge('second', 'end', 'approve'), edge('second', 'end', 'reject'),
          edge('window', 'first', 'resubmit', 'back'),
        ],
      });
      await automation.execute('back_to_first', {
        object: 'fin_expense', record: { id: 'x1', amount: 900 }, userId: 'submitter',
      });
      const first1 = await pendingReq();
      await service.sendBack(first1.id, { actorId: 'u1' }, asUser('u1'));
      await service.resubmit(first1.id, { actorId: 'submitter' }, submitter);
      await service.decide((await pendingReq()).id, { decision: 'approve', actorId: 'u1' }, asUser('u1'));
      const second = await pendingReq();
      expect(second.flow_node_id).toBe('second');
      expect(await served(first1.id), 'round 1 of `first`, the run now at `second`').toEqual([true, true]);

      await service.sendBack(second.id, { actorId: 'u1' }, asUser('u1'));
      expect(await served(second.id), 'the live returned request').toEqual([false, false]);
      await service.resubmit(second.id, { actorId: 'submitter' }, submitter);
      expect((await pendingReq()).flow_node_id).toBe('first');
      expect(await served(second.id), 'the run went on at `first`').toEqual([true, true]);
      await expect(service.recall(second.id, { actorId: 'submitter' }, submitter)).rejects.toThrow(/supersedes/);
    });
  });

  it('enforces the actor matrix: only pending approvers send back, only the submitter resubmits', async () => {
    registerReviseFlow();
    const { req } = await startFlow();

    // No participant, so no reader of the request: answered as for a missing id.
    await expect(service.sendBack(req.id, { actorId: 'intruder' }, asUser('intruder'))).rejects.toThrow(/^REQUEST_NOT_FOUND: /);
    await expect(service.sendBack(req.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/FORBIDDEN/);

    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    await expect(service.resubmit(req.id, { actorId: 'u1' }, asUser('u1'))).rejects.toThrow(/FORBIDDEN/);
    // Resubmit only applies to returned requests — a pending one rejects.
    const fresh = await startFlowSecondRecord();
    await expect(service.resubmit(fresh.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/INVALID_STATE/);
  });

  /** A second record's pending request, to probe resubmit-on-pending. */
  async function startFlowSecondRecord() {
    await automation.execute('expense_approval', {
      object: 'fin_expense', record: { id: 'x9', amount: 50 }, userId: 'submitter',
    });
    const rows = await fake.find('sys_approval_request', { where: { status: 'pending', record_id: 'x9' } });
    return rows[0];
  }

  it('status mirror follows the rounds when approvalStatusField is configured', async () => {
    automation.registerFlow('mirrored_flow', {
      name: 'mirrored_flow', label: 'Mirrored Flow', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'review', type: 'approval', label: 'Review',
          config: { approvers: [{ type: 'user', value: 'u1' }], approvalStatusField: 'approval_status' },
        },
        { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'end', label: 'approve' },
        { id: 'e3', source: 'review', target: 'end', label: 'reject' },
        { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
        { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
      ],
    });
    await fake.insert('fin_expense', { id: 'm1', approval_status: null });
    await automation.execute('mirrored_flow', { object: 'fin_expense', record: { id: 'm1' }, userId: 'submitter' });
    const req = await pendingReq();
    const mirror = async () => (await fake.find('fin_expense', { where: { id: 'm1' } }))[0].approval_status;

    expect(await mirror()).toBe('pending');
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    expect(await mirror()).toBe('returned');
    await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
    expect(await mirror()).toBe('pending'); // round 2 re-mirrors
  });

  /**
   * #3823 — the revise window is a SERVICE-OWNED pause.
   *
   * Demonstrated on `main` before this changed (issue comment, 2026-07-28): with
   * the window parked on an ordinary `wait`, a raw `resume(runId)` — empty body,
   * any caller — walked the resubmit back-edge into the approval node. Round 2
   * opened with no `resubmit` audit row and no submitter check; and when another
   * request was pending on the record, the re-entry failed AFTER the engine had
   * consumed the suspension, killing the run for good.
   *
   * Reverse verification: re-typing `wait_revision` back to `wait` in this
   * describe's flow makes every case below fail — the raw resume succeeds, round
   * 2 opens, and the collision case leaves zero suspended runs. The refusal is
   * the node TYPE's doing, so the type is the only thing that has to change to
   * see it.
   */
  describe('the revise window is service-owned (#3823)', () => {
    it('declares resumeAuthority: service on the revise-window node type', () => {
      const descriptor = automation.getActionDescriptors().find(d => d.type === APPROVAL_REVISE_NODE_TYPE);
      expect(descriptor).toMatchObject({
        type: APPROVAL_REVISE_NODE_TYPE,
        resumeAuthority: 'service',
        supportsPause: true,
      });
      // `isAsync: true` stood alongside those two until #6748 retired it
      // (ADR-0049, zero readers). Asserted as ABSENT rather than dropped: the
      // line above is `toMatchObject`, which would go on passing if the key
      // came back, and the point of the retirement is that the descriptor
      // publishes ONE spelling of "this type can suspend".
      expect(descriptor).not.toHaveProperty('isAsync');
      // The generic `wait` stays open to its external producer — this fix must
      // not gate every author-placed wait in the system.
      expect(automation.getActionDescriptors().find(d => d.type === 'wait')?.resumeAuthority)
        .not.toBe('service');
    });

    it('refuses a raw resume of a run parked in the revise window', async () => {
      registerReviseFlow();
      const { runId, req } = await startFlow();
      await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId, nodeId: 'wait_revision' }]);

      // The demonstrated bypass, verbatim: empty body, no service marker.
      const out = await automation.resume(runId);
      expect(out).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
      expect(out.error).toMatch(/only its owning service may resume/);

      // Nothing moved: no round 2, no audit row, the window still open.
      expect(await pendingReq()).toBeUndefined();
      expect(await actionsOf(req.id)).toEqual(['submit', 'revise']);
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId, nodeId: 'wait_revision' }]);

      // …and the legitimate door still works.
      const re = await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
      expect(re.resumed).toBe(true);
      expect(await actionsOf(req.id)).toEqual(['submit', 'revise', 'resubmit']);
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId, nodeId: 'review' }]);
    });

    it('a raw resume can no longer destroy the run when a pending request collides', async () => {
      registerReviseFlow();
      const { runId, req } = await startFlow();
      await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));

      // A record-change trigger re-fired off an edit made inside the window.
      await fake.insert('sys_approval_request', {
        id: 'areq_collider', object_name: 'fin_expense', record_id: 'x1',
        status: 'pending', flow_run_id: 'run_other', flow_node_id: 'review',
        submitter_id: 'submitter', process_name: 'flow:expense_approval',
        created_at: new Date().toISOString(),
      });

      // `resubmit` refuses BEFORE consuming the suspension (already pinned
      // above); the raw resume used to go around that guard and consume it.
      const out = await automation.resume(runId);
      expect(out).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
      expect(automation.listSuspendedRuns().some(r => r.runId === runId)).toBe(true);
      expect((await fake.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('returned');

      // Clear the collision and the approval is still resolvable — the run was
      // never consumed, so the revise window is still there to resubmit from.
      await fake.delete('sys_approval_request', { where: { id: 'areq_collider' } });
      const re = await service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'));
      expect(re.resumed).toBe(true);
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId, nodeId: 'review' }]);
    });

    it('refuses send-back into a bare wait node before anything mutates (legacy ADR-0044 D3 shape)', async () => {
      automation.registerFlow('legacy_revise', {
        name: 'legacy_revise', label: 'Legacy Revise', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
          // The shape ADR-0044 D3 originally prescribed. "Bare" here means the
          // node TYPE — a plain `wait` where the revise window must be an
          // `approval_revise` node — and that is what this case is about. The
          // `waitEventConfig` is not optional decoration: a `wait` node with no
          // block stopped parsing when the contract began requiring it, so
          // without this the flow never registers and the send-back refusal
          // below would be measuring a flow that does not exist.
          {
            id: 'wait_revision', type: 'wait', label: 'Awaiting Revision',
            waitEventConfig: { eventType: 'signal', signalName: 'revision_submitted' },
          },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'review' },
          { id: 'e2', source: 'review', target: 'end', label: 'approve' },
          { id: 'e3', source: 'review', target: 'end', label: 'reject' },
          { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
          { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
        ],
      });
      const paused = await automation.execute('legacy_revise', {
        object: 'fin_expense', record: { id: 'x7' }, userId: 'submitter',
      });
      const req = await pendingReq();

      await expect(service.sendBack(req.id, { actorId: 'u1' }, asUser('u1')))
        .rejects.toThrow(/revise window must be an 'approval_revise' node/);

      // Refused before any mutation: still pending, no `revise` audit row, and
      // the run is still parked on the approval — so the request stays
      // decidable (approve / reject) while the flow's metadata is fixed.
      expect((await fake.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('pending');
      expect(await actionsOf(req.id)).toEqual(['submit']);
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId: paused.runId, nodeId: 'review' }]);
    });

    it('leaves an approve-branch screen resumable through the generic route', async () => {
      automation.registerFlow('approve_then_screen', {
        name: 'approve_then_screen', label: 'Approve then Screen', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
          {
            id: 'collect', type: 'screen', label: 'Collect Shipping',
            config: { title: 'Shipping', fields: [{ name: 'carrier', label: 'Carrier', type: 'text' }] },
          },
          { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
          { id: 'done', type: 'mark', label: 'Done' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'review' },
          { id: 'e2', source: 'review', target: 'collect', label: 'approve' },
          { id: 'e3', source: 'review', target: 'done', label: 'reject' },
          { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
          { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
          { id: 'e6', source: 'collect', target: 'done' },
        ],
      });
      const paused = await automation.execute('approve_then_screen', {
        object: 'fin_expense', record: { id: 'x8' }, userId: 'submitter',
      });
      const req = await pendingReq();
      const out = await service.decide(req.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
      expect(out).toMatchObject({ finalized: true, resumed: true });

      // The run is now parked on the SCREEN, which the UI owns…
      expect(automation.listSuspendedRuns()).toMatchObject([{ runId: paused.runId, nodeId: 'collect' }]);
      // …and a plain resume — the flow runner's, no service marker — advances it.
      const advanced = await automation.resume(paused.runId!, { variables: { carrier: 'DHL' } });
      expect(advanced.success).toBe(true);
      expect(advanced.code).toBeUndefined();
      expect(marks).toEqual(['done']);
      expect(automation.listSuspendedRuns()).toHaveLength(0);
    });
  });

  describe('[#31696] a request reads its flow from its own slot once a second package ships the name (ADR-0150 D8 row R7)', () => {
    const P1 = 'com.acme.alpha';
    const P2 = 'com.acme.beta';
    /** P2's flow of the name: no review node, so reading it in place of P1's refuses the send-back. */
    const shipP2 = () => automation.registerFlow('expense_approval', {
      name: 'expense_approval', label: 'Beta Expense', type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    }, { source: 'package', packageId: P2, holder: P2 });
    const open = async (recordId: string, slotted = false) => {
      const ctx = { object: 'fin_expense', record: { id: recordId }, userId: 'submitter' };
      const paused = slotted ? await automation.executeSlot(P1, 'expense_approval', ctx) : await automation.execute('expense_approval', ctx);
      expect(paused.status).toBe('paused');
      return (await fake.find('sys_approval_request', { where: { record_id: recordId } }))[0];
    };

    it('requests opened before and after the second package ships it carry P1, and send-back, the read and resubmit answer as before', async () => {
      registerReviseFlow({ packageId: P1 });
      const [before, returned] = [await open('x1'), await open('x2')];
      await service.sendBack(returned.id, { actorId: 'u1' }, asUser('u1'));
      shipP2();
      await expect(automation.getFlow('expense_approval')).rejects.toThrow(P2);
      const after = await open('x3', true);
      expect([before.process_package, after.process_package]).toEqual([P1, P1]);

      for (const req of [before, after]) {
        const read: any = await service.getRequest(req.id, SYSTEM_CTX);
        expect(read.flow_steps.map((s: any) => s.label)).toContain('Manager Review');
        expect(read.flow_route).toBeDefined();
        expect((await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'))).request.status).toBe('returned');
      }
      expect((await service.resubmit(returned.id, { actorId: 'submitter' }, asUser('submitter'))).resumed).toBe(true);
    });

    it('a request naming no package reads through its run; with no run to read either, the send-back keeps the refusal naming both', async () => {
      registerReviseFlow({ packageId: P1 });
      const [byRun, control] = [await open('x1'), await open('x2')];
      shipP2();
      await fake.update('sys_approval_request', { id: byRun.id, process_package: null });
      await fake.update('sys_approval_request', { id: control.id, process_package: null, flow_run_id: 'run_nobody' });
      expect((await service.sendBack(byRun.id, { actorId: 'u1' }, asUser('u1'))).request.status).toBe('returned');
      const refused = service.sendBack(control.id, { actorId: 'u1' }, asUser('u1'));
      await expect(refused).rejects.toThrow(P1);
      await expect(refused).rejects.toThrow(P2);
      expect((await fake.find('sys_approval_request', { where: { id: control.id } }))[0].status).toBe('pending');
    });
  });

  describe('[#32647] a request whose stamped package withdrew never reads another package\'s flow of that name (ADR-0150 D8 row R7)', () => {
    const P1 = 'com.acme.alpha';
    const P2 = 'com.acme.beta';
    const FLOW = 'expense_approval';
    // The loader's set (ADR-0126 §7.2), as the automation plugin attaches it:
    // a slot's package ships its flow, so the queue door's package is readable.
    beforeEach(() => automation.setPackagedFlowSource((name: string, packageId?: string) => {
      const slots = automation.getFlowSlots(name);
      return packageId ?? (slots.length === 1 ? slots[0].packageId ?? undefined : undefined);
    }));
    /**
     * P2's flow of the name: a full revise flow under its own labels, so every
     * door that read it in place of P1's would ANSWER (the moved answers are
     * then visible as answers, not as refusals that happen to match).
     */
    const shipP2 = () => automation.registerFlow(FLOW, {
      name: FLOW, label: 'Beta Expense', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'review', type: 'approval', label: 'Beta Review', config: { approvers: [{ type: 'user', value: 'u2' }] } },
        { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Beta Revision' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'end', label: 'approve' },
        { id: 'e3', source: 'review', target: 'end', label: 'reject' },
        { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
        { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
      ],
    }, { source: 'package', packageId: P2, holder: P2 });
    const open = async (recordId: string, slotted: boolean) => {
      const ctx = { object: 'fin_expense', record: { id: recordId }, userId: 'submitter' };
      const paused = slotted ? await automation.executeSlot(P1, FLOW, ctx) : await automation.execute(FLOW, ctx);
      expect(paused.status).toBe('paused');
      return (await fake.find('sys_approval_request', { where: { record_id: recordId } }))[0];
    };
    const stored = async (id: string) => (await fake.find('sys_approval_request', { where: { id } }))[0];
    /** The four doors that read the request's flow, each answered as data (a refusal is its error's code and message). */
    const doors = async (req: any) => {
      const raw = await stored(req.id);
      const settle = async (p: Promise<any>) => p.then((v) => ({ ok: v }), (e: any) => ({
        code: e?.code, status: e?.status, message: String(e?.message),
        refusal: e?.refusal && { reason: e.refusal.reason, qualifier: e.refusal.callerPackageId, candidates: e.refusal.candidates },
      }));
      const read: any = await service.getRequest(req.id, SYSTEM_CTX);
      return {
        steps: read.flow_steps?.map((s: any) => s.label),
        route: read.flow_route === undefined ? undefined : 'present',
        // The resubmit door: which revise window a stranded resubmit continues (ADR-0044).
        resubmitWindow: await settle((service as any).runs.expectedPauseNode(raw, { decision: 'resubmit', what: 'the resubmit' }, req.id, raw.flow_run_id)
          .then((n: any) => n.nodeId)),
        // The queue door: the package a step's queue name is read from (ADR-0150 D3).
        queuePackage: (service as any).runs.flowPackageOf(await (service as any).runs.requestFlowKey(raw)),
        sendBack: await settle(service.sendBack(req.id, { actorId: 'u1' }, asUser('u1')).then((out) => out.request.status)),
        status: (await stored(req.id)).status,
      };
    };

    it('withdrawn beside a second holder: every door refuses or reads no flow, naming every holder, and nothing is written (FROM: P2\'s flow)', async () => {
      registerReviseFlow({ packageId: P1 });
      shipP2();
      const req = await open('x1', true);
      expect(req.process_package).toBe(P1);
      automation.withdrawFlowSlot(P1, FLOW);
      // P2 now holds the name alone, under the bare key the bare read serves.
      expect((await automation.getFlow(FLOW))?.label).toBe('Beta Expense');

      const answered = await doors(req);
      expect(answered).toMatchObject({
        steps: undefined, route: undefined, queuePackage: null, status: 'pending',
        resubmitWindow: { code: 'RESOURCE_CONFLICT', status: 409 },
        sendBack: { code: 'RESOURCE_CONFLICT', status: 409 },
      });
      for (const refused of [answered.sendBack, answered.resubmitWindow] as any[]) {
        expect(refused.refusal).toEqual({ reason: 'not-held-by-qualifier', qualifier: P1, candidates: [{ kind: 'package', packageId: P2 }] });
        expect([refused.message.includes(P1), refused.message.includes(P2)]).toEqual([true, true]);
      }
      expect(await actionsOf(req.id)).toEqual(['submit']);
    });

    it('install, open, uninstall, another package installs the name: the run\'s key is the bare name again and still reads no other package\'s flow', async () => {
      registerReviseFlow({ packageId: P1 });
      const req = await open('x1', false);
      expect(req.process_package).toBe(P1);
      automation.withdrawFlowSlot(P1, FLOW);

      // CONTROL: no package holds the name: the doors answer as for a deleted flow, as on `main`.
      const gone = await doors(req);
      expect(gone).toMatchObject({ steps: undefined, route: undefined, queuePackage: null, status: 'pending' });
      expect([(gone.sendBack as any).refusal, (gone.sendBack as any).message]).toEqual([undefined, expect.stringMatching(/^VALIDATION_FAILED:/)]);
      expect([(gone.resubmitWindow as any).refusal, (gone.resubmitWindow as any).message]).toEqual([undefined, expect.stringMatching(/^INVALID_STATE:/)]);

      shipP2();
      expect(automation.flowSlotKey(P2, FLOW)).toBe(FLOW);
      const answered = await doors(req);
      expect(answered).toMatchObject({
        steps: undefined, route: undefined, queuePackage: null, status: 'pending',
        resubmitWindow: { code: 'RESOURCE_CONFLICT', status: 409 },
        sendBack: { code: 'RESOURCE_CONFLICT', status: 409 },
      });
      expect((answered.sendBack as any).refusal).toEqual({ reason: 'not-held-by-qualifier', qualifier: P1, candidates: [{ kind: 'package', packageId: P2 }] });
      expect(await actionsOf(req.id)).toEqual(['submit']);
    });

    it('CONTROL: a request whose stamped package still holds the name reads its own flow at every door, beside a second holder and alone', async () => {
      registerReviseFlow({ packageId: P1 });
      const lone = await open('x1', false);
      const loneAnswer = await doors(lone);
      shipP2();
      const shared = await open('x2', true);
      const sharedAnswer = await doors(shared);
      for (const answer of [loneAnswer, sharedAnswer]) {
        expect(answer).toMatchObject({
          steps: ['Manager Review'], route: 'present', queuePackage: P1,
          resubmitWindow: { ok: 'wait_revision' }, sendBack: { ok: 'returned' }, status: 'returned',
        });
      }
    });
  });

  // `viewer.can_send_back` asks the send-back door's flow check once per row
  // the caller may decide, so what that check reads is paid per row of an inbox.
  // [#43126] The runs are read once for the page, so no row reads its own.
  describe('[#42344, #43126] an inbox page reads its runs once, and none of them row by row', () => {
    const P1 = 'com.acme.alpha';
    const P2 = 'com.acme.beta';
    const FLOW = 'expense_approval';
    /** A flow of the name with no `revise` edge: reading it answers `can_send_back: false`, where the revise flow answers `true`. */
    const registerPlainFlow = (packageId?: string) => automation.registerFlow(FLOW, {
      name: FLOW, label: 'Plain Expense', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'manager_review', type: 'approval', label: 'Plain Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'manager_review' },
        { id: 'e2', source: 'manager_review', target: 'end', label: 'approve' },
        { id: 'e3', source: 'manager_review', target: 'end', label: 'reject' },
      ],
    }, ...(packageId ? [{ source: 'package' as const, packageId, holder: packageId }] : []));
    const open = async (recordId: string, packageId?: string) => {
      const ctx = { object: 'fin_expense', record: { id: recordId }, userId: 'submitter' };
      const paused = packageId ? await automation.executeSlot(packageId, FLOW, ctx) : await automation.execute(FLOW, ctx);
      expect(paused.status).toBe('paused');
      return (await fake.find('sys_approval_request', { where: { record_id: recordId } }))[0];
    };
    /** A request opened before the package stamp existed names no package. */
    const unstamp = (id: string) => fake.update('sys_approval_request', { id, process_package: null });
    /** One inbox read by the approver: each row's `can_send_back`, the runs it read one by one, and its reads for the whole page. */
    const inbox = async () => {
      const suspension = vi.spyOn(automation, 'suspensionOf');
      const run = vi.spyOn(automation, 'getRun');
      const alone = vi.spyOn(automation, 'suspendedRunFlow');
      const page = vi.spyOn(automation, 'suspendedRunFlows');
      try {
        const rows = await service.listRequests({ object: 'fin_expense' }, asUser('u1'));
        expect(rows.every((r) => r.viewer?.can_act === true)).toBe(true);
        return {
          canSendBack: Object.fromEntries(rows.map((r) => [r.record_id, r.viewer?.can_send_back])),
          runReads: suspension.mock.calls.length + run.mock.calls.length + alone.mock.calls.length,
          pageReads: page.mock.calls.length,
        };
      } finally {
        for (const spy of [suspension, run, alone, page]) spy.mockRestore();
      }
    };

    it('a flow authored in the deployment: a page of 12 decidable requests reads its runs once, and every row is answered', async () => {
      registerReviseFlow();
      for (let i = 0; i < 12; i += 1) await open(`x${i}`);
      const page = await inbox();
      expect(Object.values(page.canSendBack)).toEqual(Array(12).fill(true));
      expect([page.runReads, page.pageReads]).toEqual([0, 1]);
    });

    it('a run filed under a withdrawn package\'s key, the name since authored in the deployment: the deployment\'s flow answers', async () => {
      registerReviseFlow({ packageId: P1 });
      registerPlainFlow(P2);
      const req = await open('x1', P1);
      await unstamp(req.id);
      expect((await automation.suspensionOf(req.flow_run_id))?.flowName).toBe(`${P1}/${FLOW}`);
      automation.withdrawFlowSlot(P1, FLOW);
      automation.withdrawFlowSlot(P2, FLOW);
      registerReviseFlow();
      expect(automation.getFlowSlots(FLOW)).toEqual([{ packageId: null, name: FLOW }]);
      expect(await inbox()).toEqual({ canSendBack: { x1: true }, runReads: 0, pageReads: 1 });
    });

    it('CONTROL: two packages hold the name: a request naming no package is still answered by its own run\'s flow', async () => {
      registerReviseFlow({ packageId: P1 });
      registerPlainFlow(P2);
      for (const [id, pkg] of [['x1', P1], ['x2', P2]]) await unstamp((await open(id, pkg)).id);
      expect(await inbox()).toEqual({ canSendBack: { x1: true, x2: false }, runReads: 0, pageReads: 1 });
    });

    it('CONTROL: one package holds the name: a request naming no package is answered from the page\'s read', async () => {
      registerReviseFlow({ packageId: P1 });
      await unstamp((await open('x1')).id);
      expect(await inbox()).toEqual({ canSendBack: { x1: true }, runReads: 0, pageReads: 1 });
    });

    it('CONTROL: the stamped package withdrew: not offered, whoever holds the name now', async () => {
      registerReviseFlow({ packageId: P1 });
      expect((await open('x1')).process_package).toBe(P1);
      automation.withdrawFlowSlot(P1, FLOW);
      registerReviseFlow();
      expect(await inbox()).toEqual({ canSendBack: { x1: false }, runReads: 0, pageReads: 1 });
    });

    it('CONTROL: the bare read refuses the name of the one package-less slot: the run still decides', async () => {
      registerReviseFlow();
      const [, unread] = [await open('x1'), await open('x2')];
      await fake.update('sys_approval_request', { id: unread.id, flow_run_id: 'run_nobody' });
      // The registry holds the name under two packages, neither of them armed here.
      const refused = {
        status: 'refused' as const, reason: 'ambiguous-in-environment' as const, type: 'flow' as const, name: FLOW, callerPackageId: null,
        candidates: [{ kind: 'package' as const, packageId: P1 }, { kind: 'package' as const, packageId: P2 }], message: `${P1} and ${P2} hold it`,
      };
      automation.setFlowNameResolver(() => refused);
      await expect(automation.getFlow(FLOW)).rejects.toThrow(P1);
      // The run nobody waits under is looked up among the ended ones, on its own.
      expect(await inbox()).toEqual({ canSendBack: { x1: true, x2: false }, runReads: 1, pageReads: 1 });
    });
  });

  // A send-back moves the waiting run down a branch of the flow body that run
  // goes on in, so that body is the one the door judges, serves
  // `viewer.can_send_back` from, and identifies the revise window by, whichever
  // version of the flow is registered now.
  describe('send-back is judged on the flow body the waiting run goes on in', () => {
    const FLOW = 'expense_approval';
    /** The flow with or without its revise window, and with or without a second approval after `approve`. */
    const register = (shape: { revise: boolean; second?: boolean; window?: string }) => {
      const window = shape.window ?? 'wait_revision';
      const approval = (id: string, user: string) =>
        ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: user }] } });
      automation.registerFlow(FLOW, {
        name: FLOW, label: 'Expense Approval', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          approval('review', 'u1'),
          { id: 'on_approved', type: 'mark', label: 'Approved' },
          { id: 'on_rejected', type: 'mark', label: 'Rejected' },
          ...(shape.second ? [approval('second_review', 'u2')] : []),
          ...(shape.revise ? [{ id: window, type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' }] : []),
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'review' },
          { id: 'e2', source: 'review', target: 'on_approved', label: 'approve' },
          { id: 'e3', source: 'review', target: 'on_rejected', label: 'reject' },
          ...(shape.second
            ? [
              { id: 'e4', source: 'on_approved', target: 'second_review' },
              { id: 'e5', source: 'second_review', target: 'end', label: 'approve' },
              { id: 'e6', source: 'second_review', target: 'end', label: 'reject' },
            ]
            : [{ id: 'e4', source: 'on_approved', target: 'end' }]),
          { id: 'e7', source: 'on_rejected', target: 'end' },
          ...(shape.revise
            ? [
              { id: 'e8', source: 'review', target: window, label: 'revise' },
              { id: 'e9', source: window, target: 'review', label: 'resubmit', type: 'back' },
            ]
            : []),
        ],
      });
    };
    /** What the approver is served: by the single read, and by the list. */
    const offered = async (id: string) => [
      (await service.getRequest(id, asUser('u1')))?.viewer?.can_send_back,
      (await service.listRequests({ object: 'fin_expense' }, asUser('u1'))).find((r) => r.id === id)?.viewer?.can_send_back,
    ];
    /** Nothing was recorded and nothing ran: the request, its trail and the run stand as they stood. */
    const expectUntouched = async (id: string, runId: string) => {
      expect((await fake.find('sys_approval_request', { where: {} })).map((r: any) => [r.id, r.status])).toEqual([[id, 'pending']]);
      expect(await actionsOf(id)).toEqual(['submit']);
      expect(marks).toEqual([]);
      expect(await automation.hasSuspendedRun(runId)).toBe(true);
    };
    /** Send back, resubmit, and find round two waiting on the same step. */
    const expectRoundTrip = async (id: string, runId: string) => {
      const sent = await service.sendBack(id, { actorId: 'u1', comment: 'rework' }, asUser('u1'));
      expect([sent.request.status, sent.resumed]).toEqual(['returned', true]);
      expect(marks).toEqual([]);
      expect((await automation.suspensionOf(runId))?.nodeId).toBe('wait_revision');
      expect((await service.resubmit(id, { actorId: 'submitter' }, asUser('submitter'))).resumed).toBe(true);
      expect(await pendingReq()).toMatchObject({ flow_node_id: 'review', flow_run_id: runId });
      expect(marks).toEqual([]);
    };

    for (const second of [false, true]) {
      const where = second ? 'a step that leads to a second approval' : 'a single approval';
      it(`the run's body has no revise branch (${where}): not offered, refused, nothing recorded, and the approver still decides`, async () => {
        register({ revise: false, second });
        const { runId, req } = await startFlow();
        register({ revise: true, second });

        expect(await offered(req.id)).toEqual([false, false]);
        await expect(service.sendBack(req.id, { actorId: 'u1', comment: 'rework' }, asUser('u1')))
          .rejects.toThrow(/no 'revise' out-edge.* as long as that version can still be found, and in the registered flow otherwise\./);
        await expectUntouched(req.id, runId);

        expect((await service.decide(req.id, { decision: 'approve', actorId: 'u1' }, asUser('u1'))).resumed).toBe(true);
        expect(marks).toEqual(['on_approved']);
      });
    }

    it('the run\'s body has a revise branch: offered, taken, and resubmitted into round two', async () => {
      register({ revise: true });
      const { runId, req } = await startFlow();
      register({ revise: false });
      expect(await offered(req.id)).toEqual([true, true]);
      await expectRoundTrip(req.id, runId);
    });

    it('CONTROL: one version with a revise branch: offered, taken, and resubmitted into round two', async () => {
      register({ revise: true });
      const { runId, req } = await startFlow();
      expect(await offered(req.id)).toEqual([true, true]);
      await expectRoundTrip(req.id, runId);
    });

    it('CONTROL: one version without a revise branch: not offered, refused, nothing recorded', async () => {
      register({ revise: false });
      const { runId, req } = await startFlow();
      expect(await offered(req.id)).toEqual([false, false]);
      await expect(service.sendBack(req.id, { actorId: 'u1', comment: 'rework' }, asUser('u1')))
        .rejects.toThrow(/no 'revise' out-edge/);
      await expectUntouched(req.id, runId);
    });

    it('a run whose flow body cannot be read: not offered, refused INVALID_STATE, nothing recorded, and taken once it reads', async () => {
      register({ revise: true });
      const { runId, req } = await startFlow();
      const unread = vi.spyOn(automation, 'suspendedRunFlow').mockRejectedValue(new Error('store down'));
      const unreadPage = vi.spyOn(automation, 'suspendedRunFlows').mockRejectedValue(new Error('store down'));
      try {
        expect(await offered(req.id)).toEqual([false, false]);
        const refusal = await service.sendBack(req.id, { actorId: 'u1', comment: 'rework' }, asUser('u1'))
          .then(() => null, (e: Error) => e.message);
        expect(refusal).toMatch(/^INVALID_STATE: .*could not be read\. Nothing was recorded\./);
        expect(refusal, 'the store\'s own words stay in the log').not.toContain('store down');
        await expectUntouched(req.id, runId);
      } finally {
        unread.mockRestore();
        unreadPage.mockRestore();
      }
      await expectRoundTrip(req.id, runId);
    });

    it('an engine without the reads: judged on the registered flow, and said once per service', async () => {
      const warned = vi.spyOn(noopLogger, 'warn');
      for (const read of ['suspendedRunFlow', 'suspendedRunFlows']) Object.defineProperty(automation, read, { value: undefined, configurable: true });
      try {
        register({ revise: true });
        const { req } = await startFlow();
        expect(await offered(req.id)).toEqual([true, true]);
        expect(await offered(req.id)).toEqual([true, true]);
        expect((warned.mock.calls as unknown[][]).filter(([message]) => /has no `suspendedRunFlow`/.test(String(message)))).toHaveLength(1);
      } finally {
        for (const read of ['suspendedRunFlow', 'suspendedRunFlows']) delete (automation as any)[read];
        warned.mockRestore();
      }
    });

    describe('continuing a restored resubmit names the window of the same body', () => {
      /** A returned request whose resubmit stranded, its pause put back at the revise window. */
      const restoredResubmit = async (now: Parameters<typeof register>[0]) => {
        register({ revise: true });
        const { runId, req } = await startFlow();
        await service.sendBack(req.id, { actorId: 'u1', comment: 'rework' }, asUser('u1'));
        const insert = fake.insert.bind(fake);
        const failing = vi.spyOn(fake, 'insert').mockImplementation(async (object: string, data: any) => {
          if (object === 'sys_approval_request') throw new Error('injected insert failure');
          return insert(object, data);
        });
        await expect(service.resubmit(req.id, { actorId: 'submitter' }, asUser('submitter'))).rejects.toThrow(/^RESUME_FAILED/);
        failing.mockRestore();
        register(now);
        expect((await automation.restoreConsumedSuspension(runId, { requestedBy: 'ops' })).restored).toBe(true);
        return { runId, id: req.id };
      };

      for (const [name, now] of [
        ['CONTROL: the same version', { revise: true }],
        ['a version without the window', { revise: false }],
        ['a version that names the window otherwise', { revise: true, window: 'rework' }],
      ] as const) {
        it(`${name} is registered: continued, and round two opens`, async () => {
          const { runId, id } = await restoredResubmit(now);
          expect(await service.continueRestoredRun(id)).toMatchObject({ resumed: true, runId, decision: 'resubmit' });
          expect(await pendingReq()).toMatchObject({ flow_node_id: 'review', flow_run_id: runId });
          expect(marks).toEqual([]);
        });
      }

      it('a run whose flow body cannot be read: refused INVALID_STATE, and the run stays parked at its window', async () => {
        const { runId, id } = await restoredResubmit({ revise: true });
        const unread = vi.spyOn(automation, 'suspendedRunFlow').mockRejectedValue(new Error('store down'));
        try {
          await expect(service.continueRestoredRun(id)).rejects.toThrow(/^INVALID_STATE: .*could not be read/);
        } finally {
          unread.mockRestore();
        }
        expect((await automation.suspensionOf(runId))?.nodeId).toBe('wait_revision');
        expect(await pendingReq()).toBeUndefined();
      });
    });
  });
});
