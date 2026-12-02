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
 *     doors map) with the check's `userMessage`, and records NOTHING: every
 *     stored row is byte-equal before and after, the request is still
 *     pending on its slate, the run is still parked, and no one is notified
 *     — for an override approve, a slot holder's reject and a send-back.
 *  2. An admitted decision behaves exactly as without the check: recorded,
 *     resumed, the owning node runs, the submitter is told.
 *  3. A check that throws fails closed: its throw reaches the caller as
 *     thrown, and nothing is recorded.
 *  4. The check is asked with the request's facts and the decider's, and
 *     only for the flow it was registered under; one owner per flow.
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

function boot() {
  const data = makeFakeEngine();
  data.tables.set('listing', [{ id: 'l1', status: 'pending_review' }]);
  let t = Date.parse('2026-12-02T00:00:00Z');
  const service = new ApprovalService({ engine: data as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
  const automation = new AutomationEngine(noopLogger, new InMemorySuspendedRunStore());
  installBuiltinNodes(automation, { logger: noopLogger, getService: (n: string) => (n === 'data' ? data : undefined) } as any);
  registerApprovalNode(automation, service, noopLogger);
  const finalized: string[] = [];
  automation.registerNodeExecutor({
    type: OWNER_FINALIZE,
    async execute(node: any, _vars: unknown, context: any) {
      if (context?.userId !== PLATFORM_ADMIN) {
        return { success: false, error: `owner.finalize: ${RULE}`, innerRefusal: { code: 'PERMISSION_DENIED', message: RULE }, userMessage: USER_TEXT };
      }
      finalized.push(String(node.config?.decision));
      return { success: true };
    },
  } as never);
  for (const flow of [REVIEW_FLOW, OTHER_FLOW]) automation.registerFlow(flow.name, flow as never);
  service.attachAutomation(automation);
  const emits: Array<{ topic: string }> = [];
  service.attachMessaging({ async emit(input: any) { emits.push(input); } } as never);
  return { data, service, automation, finalized, emits };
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
});
