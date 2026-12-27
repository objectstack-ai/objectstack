// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A decision admission — the check the service that owns an approval step
 * runs BEFORE a decision on it is recorded (ruling record 7344644972, option
 * A; `decision-admission.ts`).
 *
 * ## The defect, as the hosted cloud measured it
 *
 * The owning flow enforced "only a platform administrator decides this" in a
 * node after the approval. An organization administrator, admitted by the
 * override on a slate that names no platform slot, approved: `decideNode`
 * recorded the decision, the resume reached the owning node, the node refused,
 * and the door answered `500 RESUME_FAILED` with the request reading
 * `approved` and the submitter told nothing. The CONTROL block below drives
 * that shape on a real engine with no admission registered — it is unchanged
 * by this card, because the rule had nowhere else to live.
 *
 * ## What is pinned
 *
 *  1. A refusal answers `FORBIDDEN` (status 403, the prefix the approvals
 *     doors map) with the check's `userMessage`, and the door that was
 *     asked records NOTHING: every stored row is byte-equal before and
 *     after, the request is still pending on its slate, the run is still
 *     parked, and the door notifies no one — for an override approve, a slot
 *     holder's reject and a send-back.
 *  2. An admitted decision behaves exactly as without the check: recorded,
 *     resumed, the owning node runs, the submitter is told.
 *  3. A check that throws fails closed: its throw reaches the caller as
 *     thrown, and the door records nothing.
 *  4. The check is asked with the request's facts and the decider's, and
 *     only for the flow it was registered under; one owner per flow.
 *  5. A send-back is asked as what it records: `revise`, or `reject` once
 *     the step's revision budget is spent (that arm records a reject and
 *     resumes the reject edge). The SLA sweep's auto-decision is asked too,
 *     and the sweep is a route with a trail of its own: its `escalate`
 *     marker is written before it asks, and a refused auto-decision leaves a
 *     "not applied" `comment` line and takes the `notify` action (the
 *     pending approvers, and the submitter unless `notifySubmitter: false`).
 *  6. A recall is asked too, as `recall` (ruling record 7447207335, letter A):
 *     for the submitter, the override and a system context, on `pending` and
 *     on `returned`. A refusal is the same 403 with nothing written by the
 *     door; an admission and a flow with no check recall as before.
 *
 * "Records nothing" and "notifies no one" are the DOORS' holds (`decideNode`,
 * `sendBack`, `recall`), as ADR-0019's 2026-12-20 addendum scopes them. What
 * a route writes around the door is not pinned here, except the sweep's
 * (item 5): the action link consumes its single-use token before it asks
 * and gives it back when the decision fails and the request still waits on
 * its slot (#42847), and the action door's invocation audit records the
 * refused call.
 */

import { describe, it, expect } from 'vitest';
import { AutomationEngine, InMemorySuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import type { ApprovalDecisionAdmissionInput, ApprovalDecisionRefusal } from '@objectstack/spec/contracts';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';

const noopLogger: any = { info() {}, warn() {}, error() {}, debug() {} };
noopLogger.child = () => noopLogger;

/** The one person the owning flow's rule accepts. */
const PLATFORM_ADMIN = 'u_platform';
/** A slot holder on the review step. */
const REVIEWER = 'u_reviewer';
/** An organization administrator of the request's organization, holding no slot. */
const ORG_ADMIN = { userId: 'u_org_admin', tenantId: 'org1', positions: [], permissions: ['organization_admin'] } as any;
const asUser = (userId: string) => ({ userId, tenantId: 'org1', positions: [], permissions: [] }) as any;

const RULE = 'Only a platform administrator decides a listing review.';
const USER_TEXT = '只有平台管理员可以审核上架申请，请到「上架审核」列表处理。';

/** In-memory ObjectQL stand-in holding every table the approvals service writes. */
function makeFakeEngine() {
  // A `user` approver holds a slot only when an account carries it.
  const tables = new Map<string, any[]>([['sys_user', [REVIEWER, PLATFORM_ADMIN, 'u_submitter', ORG_ADMIN.userId].map(id => ({ id }))]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    // The read door's participant probe asks one `$or`, as the real engine composes it.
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
      const out = rows(object).filter(r => matches(r, where));
      const start = opts.offset ?? 0;
      const page = typeof opts.limit === 'number' ? out.slice(start, start + opts.limit) : out.slice(start);
      return page.map(r => ({ ...r }));
    },
    async insert(object: string, data: any) { for (const row of [data].flat()) rows(object).push({ ...row }); return Array.isArray(data) ? data.map((row) => ({ ...row })) : { ...data }; },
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
        const keep = table.filter(r => !matches(r, options?.where));
        const n = table.length - keep.length;
        tables.set(object, keep);
        return { deleted: n };
      }
      const i = table.findIndex(r => r.id === (dispatch as any).id);
      if (i >= 0) table.splice(i, 1);
      return { id: (dispatch as any).id };
    },
  };
}

/** The owning service's node: it applies the decision only when its decider is the platform administrator. */
const OWNER_FINALIZE = 'owner.finalize';

/**
 * start → review (approval) → approve/reject: owner.finalize → end, and a
 * revise edge to the revise window.
 */
const REVIEW_FLOW = {
  name: 'listing_review',
  label: 'Listing Review',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'review', type: 'approval', label: 'Review',
      config: {
        approvers: [{ type: 'user', value: REVIEWER }, { type: 'user', value: PLATFORM_ADMIN }],
        behavior: 'first_response', lockRecord: false },
    },
    { id: 'finalize_approved', type: OWNER_FINALIZE, label: 'Approve', config: { decision: 'approve' } },
    { id: 'finalize_rejected', type: OWNER_FINALIZE, label: 'Reject', config: { decision: 'reject' } },
    { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e_start', source: 'start', target: 'review' },
    { id: 'e_approve', source: 'review', target: 'finalize_approved', label: 'approve' },
    { id: 'e_reject', source: 'review', target: 'finalize_rejected', label: 'reject' },
    { id: 'e_revise', source: 'review', target: 'wait_revision', label: 'revise' },
    { id: 'e_back', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
    { id: 'e_fa', source: 'finalize_approved', target: 'end' },
    { id: 'e_fr', source: 'finalize_rejected', target: 'end' },
  ],
};

/** The same steps under another name: no admission is registered for it. */
const OTHER_FLOW = { ...REVIEW_FLOW, name: 'other_review', label: 'Other Review' };

/**
 * @param reviewConfig extra keys for the review step's config (`maxRevisions`,
 *   `escalation`), on {@link REVIEW_FLOW} only.
 * @param opts.ownerAppliesAny the owning node applies a decision whoever made it
 *   (the SLA sweep's included), for a control in which the resume succeeds.
 */
function boot(reviewConfig: Record<string, unknown> = {}, opts: { ownerAppliesAny?: boolean } = {}) {
  const data = makeFakeEngine();
  data.tables.set('listing', [{ id: 'l1', status: 'pending_review' }]);
  let t = Date.parse('2026-12-02T00:00:00Z');
  const service = new ApprovalService({ engine: data as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
  /** Move the service's clock forward, for the SLA sweep. */
  const advance = (ms: number) => { t += ms; };
  const automation = new AutomationEngine(noopLogger, new InMemorySuspendedRunStore());
  installBuiltinNodes(automation, { logger: noopLogger, getService: (n: string) => (n === 'data' ? data : undefined) } as any);
  registerApprovalNode(automation, service, noopLogger);
  const finalized: string[] = [];
  automation.registerNodeExecutor({
    type: OWNER_FINALIZE,
    async execute(node: any, _vars: unknown, context: any) {
      if (!opts.ownerAppliesAny && context?.userId !== PLATFORM_ADMIN) {
        return { success: false, error: `owner.finalize: ${RULE}`, innerRefusal: { code: 'PERMISSION_DENIED', message: RULE }, userMessage: USER_TEXT };
      }
      finalized.push(String(node.config?.decision));
      return { success: true };
    },
  } as never);
  const review = {
    ...REVIEW_FLOW,
    nodes: REVIEW_FLOW.nodes.map(n => (n.id === 'review' ? { ...n, config: { ...n.config, ...reviewConfig } } : n)),
  };
  for (const flow of [review, OTHER_FLOW]) automation.registerFlow(flow.name, flow as never);
  service.attachAutomation(automation);
  const emits: Array<{ topic: string }> = [];
  service.attachMessaging({ async emit(input: any) { emits.push(input); } } as never);
  return { data, service, automation, finalized, emits, advance };
}

type Env = ReturnType<typeof boot>;

/** Start `flow` for the listing, and hand back the pending request. */
async function park(env: Env, flow = REVIEW_FLOW.name) {
  const started = await env.automation.execute(flow, {
    object: 'listing', record: { id: 'l1', status: 'pending_review' }, userId: 'u_submitter', organizationId: 'org1',
  } as never);
  expect((started as any).status, 'the run parks').toBe('paused');
  const req = (await env.data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  expect(req?.flow_run_id, 'the request names the run it gates').toBeTruthy();
  // The organization the request is filed under, for the override arm.
  await env.data.update('sys_approval_request', { id: req.id, organization_id: 'org1' }, { context: {} });
  env.emits.length = 0;
  return { ...req, organization_id: 'org1' };
}

/** Every stored row, for "nothing was recorded" (the double opens an empty table on a read; that stores nothing). */
const snapshot = (env: Env) => JSON.stringify(
  [...env.data.tables.entries()].filter(([, rows]) => rows.length > 0).sort(([a], [b]) => a.localeCompare(b)),
);

/** The check the owning service registers: the platform administrator alone decides. */
const platformAdminOnly = (seen: ApprovalDecisionAdmissionInput[] = []) => ({
  flow: REVIEW_FLOW.name,
  check(input: ApprovalDecisionAdmissionInput): ApprovalDecisionRefusal | undefined {
    seen.push(input);
    return input.actorId === PLATFORM_ADMIN ? undefined : { userMessage: USER_TEXT, message: RULE };
  },
});

/** The thrown refusal's envelope: code, status, the user's text and the English rule. */
async function refusalOf(p: Promise<unknown>) {
  const err: any = await p.then(() => { throw new Error('expected the decision to be refused'); }, (e) => e);
  return err;
}

async function expectNothingRecorded(env: Env, req: any, before: string) {
  expect(JSON.parse(snapshot(env)), 'every stored row is unchanged').toEqual(JSON.parse(before));
  const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
  expect(now.status, 'the request is still pending').toBe('pending');
  expect(now.pending_approvers, 'on the slate it had').toBe(req.pending_approvers);
  expect(env.automation.listSuspendedRuns().map((r: any) => r.runId), 'the run is still parked').toContain(req.flow_run_id);
  expect(env.emits, 'no one is notified').toEqual([]);
  expect(env.finalized, 'the owning node never ran').toEqual([]);
}

describe('decision admission — the owning service refuses before the decision is recorded', () => {
  describe('CONTROL — with no admission, the owning node can only refuse after the record (the measured defect)', () => {
    it('an override approval answers RESUME_FAILED and leaves the request reading approved, the submitter untold', async () => {
      const env = boot();
      const req = await park(env);
      const err = await refusalOf(env.service.decide(req.id, { decision: 'approve', actorId: ORG_ADMIN.userId }, ORG_ADMIN));
      expect(String(err.message)).toMatch(/^RESUME_FAILED/);
      const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(now.status, 'decided, though the owning flow refused it').toBe('approved');
      expect(env.emits.map(e => e.topic)).not.toContain('approval.approved');
      expect(env.finalized).toEqual([]);
    });
  });

  it('an override approval the check refuses: 403 FORBIDDEN with the userMessage, nothing recorded, still pending', async () => {
    const env = boot();
    const seen: ApprovalDecisionAdmissionInput[] = [];
    env.service.registerDecisionAdmission(platformAdminOnly(seen));
    const req = await park(env);
    const before = snapshot(env);

    const err = await refusalOf(env.service.decide(req.id, { decision: 'approve', actorId: ORG_ADMIN.userId }, ORG_ADMIN));
    expect(err.code).toBe('FORBIDDEN');
    expect(err.status).toBe(403);
    expect(String(err.message)).toMatch(/^FORBIDDEN: /);
    expect(err.userMessage).toBe(USER_TEXT);
    expect(String(err.message)).toContain(RULE);
    await expectNothingRecorded(env, req, before);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      requestId: req.id, flow: REVIEW_FLOW.name, packageId: null, nodeId: 'review', runId: req.flow_run_id,
      object: 'listing', recordId: 'l1', organizationId: 'org1', submitterId: 'u_submitter',
      decision: 'approve', actorId: ORG_ADMIN.userId, viaOverride: true,
    });
    expect(seen[0]!.context).toBe(ORG_ADMIN);
  });

  it('a slot holder\'s rejection the check refuses: the same refusal, nothing recorded', async () => {
    const env = boot();
    const seen: ApprovalDecisionAdmissionInput[] = [];
    env.service.registerDecisionAdmission(platformAdminOnly(seen));
    const req = await park(env);
    const before = snapshot(env);

    const err = await refusalOf(env.service.decide(
      req.id, { decision: 'reject', actorId: REVIEWER, comment: 'not ready for listing' }, asUser(REVIEWER),
    ));
    expect(err.code).toBe('FORBIDDEN');
    expect(err.status).toBe(403);
    expect(err.userMessage).toBe(USER_TEXT);
    await expectNothingRecorded(env, req, before);
    expect(seen[0]).toMatchObject({ decision: 'reject', actorId: REVIEWER, viaOverride: false, comment: 'not ready for listing' });
  });

  it('a send-back the check refuses: the same refusal, asked as `revise`, nothing recorded', async () => {
    const env = boot();
    const seen: ApprovalDecisionAdmissionInput[] = [];
    env.service.registerDecisionAdmission(platformAdminOnly(seen));
    const req = await park(env);
    const before = snapshot(env);

    const err = await refusalOf(env.service.sendBack(req.id, { actorId: REVIEWER, comment: 'fix the icon' }, asUser(REVIEWER)));
    expect(err.code).toBe('FORBIDDEN');
    expect(err.status).toBe(403);
    expect(err.userMessage).toBe(USER_TEXT);
    await expectNothingRecorded(env, req, before);
    expect(seen[0]).toMatchObject({ decision: 'revise', actorId: REVIEWER, viaOverride: false });
  });

  describe('a send-back past its revision budget records a reject, so it is asked as `reject`', () => {
    /** "Anyone on the slate may send back; only the platform administrator rejects." */
    const sendBackOnly = (seen: ApprovalDecisionAdmissionInput[]) => ({
      flow: REVIEW_FLOW.name,
      check(input: ApprovalDecisionAdmissionInput): ApprovalDecisionRefusal | undefined {
        seen.push(input);
        return input.decision === 'reject' && input.actorId !== PLATFORM_ADMIN ? { userMessage: USER_TEXT, message: RULE } : undefined;
      },
    });

    it('the budget spent: the check that refuses a reject refuses the send-back, nothing recorded', async () => {
      const env = boot({ maxRevisions: 0 });
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission(sendBackOnly(seen));
      const req = await park(env);
      const before = snapshot(env);

      const err = await refusalOf(env.service.sendBack(req.id, { actorId: REVIEWER, comment: 'fix the icon' }, asUser(REVIEWER)));
      expect(err).toMatchObject({ code: 'FORBIDDEN', status: 403, userMessage: USER_TEXT });
      await expectNothingRecorded(env, req, before);
      expect(seen.map(i => i.decision)).toEqual(['reject']);
    });

    it('CONTROL — budget left: the same check admits the send-back, asked as `revise`, and the request is returned', async () => {
      const env = boot({ maxRevisions: 3 });
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission(sendBackOnly(seen));
      const req = await park(env);

      const sent = await env.service.sendBack(req.id, { actorId: REVIEWER, comment: 'fix the icon' }, asUser(REVIEWER));
      expect(sent.request.status).toBe('returned');
      expect(sent.autoRejected).toBeUndefined();
      expect(seen.map(i => i.decision)).toEqual(['revise']);
    });
  });

  describe("[#39155, ruling 7447189384] an SLA auto-decision that leaves the request pending takes the `notify` action", () => {
    const SLA = { enabled: true, timeoutHours: 1, action: 'auto_approve' } as const;
    const rowsOf = async (env: Env, req: any) => env.data.find('sys_approval_action', { where: { request_id: req.id } });
    const sweep = async (env: Env) => { env.advance(2 * 3600_000); await env.service.runEscalations(); };

    it('refused by the owning service: still pending, the marker then a "not applied" line, approvers and submitter told', async () => {
      const env = boot({ escalation: { ...SLA, notifySubmitter: true } });
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission(platformAdminOnly(seen));
      const req = await park(env);

      // The sweep isolates a throwing request (it logs and moves on), so it answers normally.
      await sweep(env);
      expect(seen).toHaveLength(1);
      // The sweep decides under a system context, which holds no slot and is admitted by the
      // override arm: `viaOverride` is the arm taken, exactly what the action row would record.
      expect(seen[0]).toMatchObject({ decision: 'approve', actorId: null, viaOverride: true });
      expect(seen[0]!.context.isSystem).toBe(true);

      const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(now.status, 'the request is still pending').toBe('pending');
      expect(now.pending_approvers, 'on the slate it had').toBe(req.pending_approvers);
      expect(env.automation.listSuspendedRuns().map((r: any) => r.runId), 'the run is still parked').toContain(req.flow_run_id);
      expect(env.finalized).toEqual([]);

      const rows = await rowsOf(env, req);
      expect(rows.map((a: any) => a.action), 'no decision is recorded').not.toContain('approve');
      // The single-shot marker is first and unchanged (ADR-0042 §1); the log is append-only,
      // so what the sweep did instead is a system line after it.
      const at = rows.findIndex((a: any) => a.action === 'escalate');
      expect(rows.filter((a: any) => a.action === 'escalate')).toHaveLength(1);
      expect(rows[at]).toMatchObject({ comment: 'auto_approve', actor_id: null });
      expect(rows[at + 1]).toMatchObject({ action: 'comment', actor_id: null });
      expect(rows[at + 1].comment).toBe(
        `SLA escalation auto_approve — not applied: the service that owns flow '${REVIEW_FLOW.name}' refused this approve `
        + `decision before it was recorded: ${RULE} Nothing was recorded and the request is still pending. `
        + 'The pending approvers were kept and notified.',
      );

      // The `notify` action: the pending approvers, then the submitter, told the action taken was `notify`.
      const notices = env.emits.filter((e: any) => e.topic === 'approval.sla_breached') as any[];
      expect(notices.map((e) => e.audience)).toEqual([String(req.pending_approvers).split(','), ['u_submitter']]);
      expect(notices[1].keyedText.params.action).toBe('notify');
      expect(env.emits.map((e) => e.topic), 'no decision outcome is told').not.toContain('approval.approved');

      // Single-shot: the next sweep does not ask again and tells no one again.
      const told = env.emits.length;
      await sweep(env);
      expect(seen).toHaveLength(1);
      expect(env.emits).toHaveLength(told);
      expect((await rowsOf(env, req)).length).toBe(rows.length);
    });

    it('a required decision output it cannot fill: the same fallback, the reason named', async () => {
      const env = boot({
        escalation: { ...SLA, notifySubmitter: true },
        decisionOutputs: [{ key: 'tier', type: 'text', required: true }],
      }, { ownerAppliesAny: true });
      const req = await park(env);
      await sweep(env);

      const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(now.status).toBe('pending');
      const rows = await rowsOf(env, req);
      const line = rows.find((a: any) => a.action === 'comment' && a.actor_id == null);
      expect(line?.comment).toMatch(/^SLA escalation auto_approve — not applied: decision output\(s\) `tier` are required to approve/);
      expect(line?.comment).toMatch(/The pending approvers were kept and notified\.$/);
      expect(env.emits.filter((e: any) => e.topic === 'approval.sla_breached').map((e: any) => e.audience))
        .toEqual([String(req.pending_approvers).split(','), ['u_submitter']]);
      expect(env.finalized).toEqual([]);
    });

    it('`notifySubmitter: false` keeps the submitter out of it: only the approvers are told', async () => {
      const env = boot({ escalation: { ...SLA, notifySubmitter: false } });
      env.service.registerDecisionAdmission(platformAdminOnly());
      const req = await park(env);
      await sweep(env);
      expect(env.emits.filter((e: any) => e.topic === 'approval.sla_breached').map((e: any) => e.audience))
        .toEqual([String(req.pending_approvers).split(',')]);
    });

    it('CONTROL — a decision recorded before its resume failed is decided: no fallback, no line, no notice', async () => {
      // No admission: the decision is recorded, then the owning node refuses the sweep's context.
      const env = boot({ escalation: { ...SLA, notifySubmitter: true } });
      const req = await park(env);
      await sweep(env);
      const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(now.status, 'decided, as before this change').toBe('approved');
      const rows = await rowsOf(env, req);
      expect(rows.some((a: any) => String(a.comment ?? '').includes('not applied'))).toBe(false);
      expect(env.emits.map((e: any) => e.topic), 'the throw skips every notice, as it always did').not.toContain('approval.sla_breached');
    });

    it('CONTROL — an applied auto-decision is unchanged: decided, the owning node runs, no line, the submitter told `auto_approve`', async () => {
      const env = boot({ escalation: { ...SLA, notifySubmitter: true } }, { ownerAppliesAny: true });
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission({ flow: REVIEW_FLOW.name, check(input) { seen.push(input); return undefined; } });
      const req = await park(env);
      await sweep(env);
      expect(seen).toHaveLength(1);
      const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(now.status).toBe('approved');
      expect(env.finalized).toEqual(['approve']);
      const rows = await rowsOf(env, req);
      expect(rows.filter((a: any) => a.action === 'escalate').map((a: any) => a.comment)).toEqual(['auto_approve']);
      expect(rows.some((a: any) => String(a.comment ?? '').includes('not applied'))).toBe(false);
      const notices = env.emits.filter((e: any) => e.topic === 'approval.sla_breached') as any[];
      expect(notices.map((e) => e.audience), 'the approvers are not told: it was decided').toEqual([['u_submitter']]);
      expect(notices[0].keyedText.params.action).toBe('auto_approve');
    });
  });

  it('an admitted decision is unchanged: recorded, resumed, the owning node runs, the submitter is told', async () => {
    const env = boot();
    env.service.registerDecisionAdmission(platformAdminOnly());
    const req = await park(env);

    const out = await env.service.decide(req.id, { decision: 'approve', actorId: PLATFORM_ADMIN }, asUser(PLATFORM_ADMIN));
    expect(out).toMatchObject({ finalized: true, resumed: true, decision: 'approve' });
    expect(out.request.status).toBe('approved');
    expect(env.finalized).toEqual(['approve']);
    expect(env.emits.map(e => e.topic)).toContain('approval.approved');
  });

  it('an async check is awaited: a promised refusal refuses, a promised admission admits', async () => {
    const env = boot();
    env.service.registerDecisionAdmission({
      flow: REVIEW_FLOW.name,
      check: async (input) => (input.decision === 'reject' ? { userMessage: USER_TEXT } : undefined),
    });
    const req = await park(env);
    const before = snapshot(env);
    const err = await refusalOf(env.service.decide(req.id, { decision: 'reject', actorId: REVIEWER, comment: 'no' }, asUser(REVIEWER)));
    expect(err).toMatchObject({ code: 'FORBIDDEN', status: 403, userMessage: USER_TEXT });
    await expectNothingRecorded(env, req, before);
  });

  it('a check that throws fails closed: the throw reaches the caller as thrown, nothing recorded', async () => {
    const env = boot();
    const fault = Object.assign(new Error('directory unreachable'), { name: 'DirectoryError' });
    env.service.registerDecisionAdmission({ flow: REVIEW_FLOW.name, check() { throw fault; } });
    const req = await park(env);
    const before = snapshot(env);

    const err = await refusalOf(env.service.decide(req.id, { decision: 'approve', actorId: REVIEWER }, asUser(REVIEWER)));
    expect(err).toBe(fault);
    await expectNothingRecorded(env, req, before);
  });

  it('a non-nullish answer that is not a refusal object refuses — fail closed, no userMessage', async () => {
    for (const answer of [false, 'no', 0] as const) {
      const env = boot();
      env.service.registerDecisionAdmission({ flow: REVIEW_FLOW.name, check: () => answer as never });
      const req = await park(env);
      const before = snapshot(env);
      const err = await refusalOf(env.service.decide(req.id, { decision: 'approve', actorId: REVIEWER }, asUser(REVIEWER)));
      expect(err, `answer ${JSON.stringify(answer)}`).toMatchObject({ code: 'FORBIDDEN', status: 403 });
      expect('userMessage' in err).toBe(false);
      await expectNothingRecorded(env, req, before);
    }
  });

  it('a refusal with no usable userMessage still refuses, carrying none', async () => {
    const env = boot();
    env.service.registerDecisionAdmission({ flow: REVIEW_FLOW.name, check: () => ({ userMessage: '   ' }) });
    const req = await park(env);
    const before = snapshot(env);
    const err = await refusalOf(env.service.decide(req.id, { decision: 'approve', actorId: REVIEWER }, asUser(REVIEWER)));
    expect(err).toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect('userMessage' in err).toBe(false);
    await expectNothingRecorded(env, req, before);
  });

  it('only the flow it was registered under is asked', async () => {
    const env = boot();
    const seen: ApprovalDecisionAdmissionInput[] = [];
    env.service.registerDecisionAdmission(platformAdminOnly(seen));
    const req = await park(env, OTHER_FLOW.name);
    const out = await env.service.decide(req.id, { decision: 'approve', actorId: PLATFORM_ADMIN }, asUser(PLATFORM_ADMIN));
    expect(out.request.status).toBe('approved');
    expect(seen).toEqual([]);
  });

  it('one owner per flow: a second registration throws and the first stands; the disposer removes only its own', async () => {
    const env = boot();
    const first = platformAdminOnly();
    const dispose = env.service.registerDecisionAdmission(first);
    expect(() => env.service.registerDecisionAdmission({ flow: REVIEW_FLOW.name, check: () => undefined }))
      .toThrow(/already has a decision admission/);
    expect(() => env.service.registerDecisionAdmission({ flow: ' ', check: () => undefined } as never)).toThrow(TypeError);
    expect(() => env.service.registerDecisionAdmission({ flow: 'x' } as never)).toThrow(TypeError);

    const req = await park(env);
    await expect(env.service.decide(req.id, { decision: 'approve', actorId: REVIEWER }, asUser(REVIEWER)))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    dispose();
    // Removed: the decision is recorded, and the owning node refuses AFTER it — the CONTROL shape again.
    await expect(env.service.decide(req.id, { decision: 'approve', actorId: REVIEWER }, asUser(REVIEWER)))
      .rejects.toThrow(/^RESUME_FAILED/);
  });
  describe('[ruling 7447207335, letter A] a recall is asked as `recall`, whoever recalls', () => {
    /** A recall reaches the review step's open request: the submitter, the override, a system context. */
    const SYSTEM = { isSystem: true } as any;

    /** The owner's rule: only the platform administrator decides, and no one withdraws. */
    const noWithdrawal = (seen: ApprovalDecisionAdmissionInput[]) => ({
      flow: REVIEW_FLOW.name,
      check(input: ApprovalDecisionAdmissionInput): ApprovalDecisionRefusal | undefined {
        seen.push(input);
        return input.decision === 'recall' ? { userMessage: USER_TEXT, message: RULE } : undefined;
      },
    });

    const recallers = [
      { who: 'the submitter', actorId: 'u_submitter', ctx: asUser('u_submitter'), actor: 'u_submitter', viaOverride: false },
      { who: 'an organization administrator by the override', actorId: ORG_ADMIN.userId, ctx: ORG_ADMIN, actor: ORG_ADMIN.userId, viaOverride: true },
      { who: 'a system context', actorId: 'system', ctx: SYSTEM, actor: null, viaOverride: true },
    ] as const;

    for (const r of recallers) {
      it(`${r.who}: refused 403 FORBIDDEN with the userMessage, nothing written, still pending, the run parked`, async () => {
        const env = boot();
        const seen: ApprovalDecisionAdmissionInput[] = [];
        env.service.registerDecisionAdmission(noWithdrawal(seen));
        const req = await park(env);
        const before = snapshot(env);

        const err = await refusalOf(env.service.recall(req.id, { actorId: r.actorId, comment: 'withdrawn' }, r.ctx));
        expect(err).toMatchObject({ code: 'FORBIDDEN', status: 403, userMessage: USER_TEXT });
        expect(String(err.message)).toMatch(/^FORBIDDEN: /);
        expect(String(err.message)).toContain(RULE);
        await expectNothingRecorded(env, req, before);

        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({
          requestId: req.id, flow: REVIEW_FLOW.name, nodeId: 'review', runId: req.flow_run_id,
          object: 'listing', recordId: 'l1', organizationId: 'org1', submitterId: 'u_submitter',
          decision: 'recall', actorId: r.actor, viaOverride: r.viaOverride, comment: 'withdrawn',
        });
        expect(seen[0]!.context).toBe(r.ctx);
      });
    }

    it('a recall the check admits is unchanged: recalled, the reject edge resumed, asked once as `recall`', async () => {
      const env = boot({}, { ownerAppliesAny: true });
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission({ flow: REVIEW_FLOW.name, check(input) { seen.push(input); return undefined; } });
      const req = await park(env);

      const out = await env.service.recall(req.id, { actorId: 'u_submitter' }, asUser('u_submitter'));
      expect(out).toMatchObject({ resumed: true });
      expect(out.request.status).toBe('recalled');
      expect(env.finalized, 'the owning node ran on the reject edge').toEqual(['reject']);
      expect(seen.map(i => i.decision)).toEqual(['recall']);
      const actions = await env.data.find('sys_approval_action', { where: { request_id: req.id } });
      expect(actions.map((a: any) => a.action)).toContain('recall');
    });

    it('CONTROL — a flow with no check: the recall is recorded and resumed as before', async () => {
      const env = boot({}, { ownerAppliesAny: true });
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission(noWithdrawal(seen));
      const req = await park(env, OTHER_FLOW.name);

      const out = await env.service.recall(req.id, { actorId: 'u_submitter' }, asUser('u_submitter'));
      expect(out).toMatchObject({ resumed: true });
      expect(out.request.status).toBe('recalled');
      expect(env.finalized).toEqual(['reject']);
      expect(seen, 'another flow\'s check is not asked').toEqual([]);
    });

    it('a recall from the revision window is asked too: refused, the request stays returned and the run parked', async () => {
      const env = boot();
      const seen: ApprovalDecisionAdmissionInput[] = [];
      env.service.registerDecisionAdmission(noWithdrawal(seen));
      const req = await park(env);
      const sent = await env.service.sendBack(req.id, { actorId: REVIEWER, comment: 'fix the icon' }, asUser(REVIEWER));
      expect(sent.request.status).toBe('returned');
      const parked = env.automation.listSuspendedRuns().map((x: any) => x.runId);
      expect(parked).toContain(req.flow_run_id);
      env.emits.length = 0;
      const before = snapshot(env);

      const err = await refusalOf(env.service.recall(req.id, { actorId: 'u_submitter' }, asUser('u_submitter')));
      expect(err).toMatchObject({ code: 'FORBIDDEN', status: 403, userMessage: USER_TEXT });
      expect(JSON.parse(snapshot(env)), 'every stored row is unchanged').toEqual(JSON.parse(before));
      const now = (await env.data.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(now.status, 'still in its revision window').toBe('returned');
      expect(env.automation.listSuspendedRuns().map((x: any) => x.runId), 'the run is not cancelled').toEqual(parked);
      expect(env.emits).toEqual([]);
      expect(seen.map(i => i.decision)).toEqual(['revise', 'recall']);
      expect(seen[1]).toMatchObject({ actorId: 'u_submitter', viaOverride: false });
    });
  });
});
