// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AutomationEngine, InMemorySuspendedRunStore } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as any;

const noopLogger = {
  info() {}, warn() {}, error() {}, debug() {},
};

/**
 * The accounts this suite routes `user` approver slots to: a `user` approver
 * holds a slot only when an account carries it (#27397), as does an
 * `expression` id (#27879), so the double's directory starts with them.
 */
const ROUTED_USERS = ['u1', 'u2', 'u3', 'u7', 'u8', 'u9', 'lead'];

/**
 * Tiny in-memory ObjectQL stand-in — supports the `where`-equality + `$in`
 * queries the approval service issues, enough to drive the node bridge.
 */
function makeFakeEngine(
  // [#10101] Optional name → object-definition map. When given, the fake
  // grows the `getSchema` the shared platform-row organization resolver
  // probes for; when omitted (every pre-#10101 caller) the fake has no
  // schema access and `openNodeRequest` keeps the acting-context fallback —
  // the documented degradation, exercised below rather than assumed.
  schemas?: Record<string, any>,
) {
  const tables = new Map<string, any[]>([['sys_user', ROUTED_USERS.map((id) => ({ id }))]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    tables,
    ...(schemas ? { getSchema: (name: string) => schemas[name] } : {}),
    async find(object: string, opts: any = {}) {
      const where = opts.where ?? opts.filter ?? {};
      let out = rows(object).filter(r => matches(r, where));
      if (opts.limit) out = out.slice(0, opts.limit);
      return out.map(r => ({ ...r }));
    },
    async insert(object: string, data: any) {
      rows(object).push({ ...data });
      return { ...data };
    },
    async update(object: string, idOrData: any) {
      const id = idOrData.id;
      const row = rows(object).find(r => r.id === id);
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

function registerDecisionFlow(engine: AutomationEngine, approvers: Array<{ type: string; value?: string }>, behavior?: 'first_response' | 'unanimous') {
  engine.registerFlow('deal_approval', {
    name: 'deal_approval',
    label: 'Deal Approval',
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'approve_step', type: 'approval', label: 'Manager Approval', config: { approvers, behavior } },
      { id: 'on_approved', type: 'mark', label: 'Approved' },
      { id: 'on_rejected', type: 'mark', label: 'Rejected' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'approve_step' },
      { id: 'e2', source: 'approve_step', target: 'on_approved', label: 'approve' },
      { id: 'e3', source: 'approve_step', target: 'on_rejected', label: 'reject' },
      { id: 'e4', source: 'on_approved', target: 'end' },
      { id: 'e5', source: 'on_rejected', target: 'end' },
    ],
  });
}

describe('Approval node bridge (ADR-0019)', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;
  const marks: string[] = [];

  beforeEach(() => {
    marks.length = 0;
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    // The contract `decide()` resumes via the attached automation surface.
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    // A terminal "mark" node records which branch ran.
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any) { marks.push(node.id); return { success: true }; },
    });
  });

  it('publishes an approval action descriptor that supports pause', () => {
    const descriptors = automation.getActionDescriptors();
    const approval = descriptors.find(d => d.type === 'approval');
    expect(approval).toBeDefined();
    expect(approval!.supportsPause).toBe(true);
    expect(approval!.category).toBe('human');
  });

  it('suspends the run on entry and opens a pending request', async () => {
    registerDecisionFlow(automation, [{ type: 'user', value: 'u1' }]);
    const result = await automation.execute('deal_approval', {
      object: 'crm_deal',
      record: { id: 'd1', amount: 100 },
      userId: 'submitter',
    });
    expect(result.status).toBe('paused');
    expect(result.runId).toBeDefined();
    expect(marks).toHaveLength(0);

    const requests = await fake.find('sys_approval_request', { where: { status: 'pending' } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      object_name: 'crm_deal', record_id: 'd1', flow_run_id: result.runId, flow_node_id: 'approve_step',
    });
    // Surfaced as a suspended run with the request id as correlation.
    const suspended = automation.listSuspendedRuns();
    expect(suspended[0]).toMatchObject({ nodeId: 'approve_step', correlation: requests[0].id });
  });

  it('carries the flow name + authored labels onto the request row', async () => {
    registerDecisionFlow(automation, [{ type: 'user', value: 'u1' }]);
    await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1', amount: 100 }, userId: 'submitter',
    });
    const [raw] = await fake.find('sys_approval_request', { where: { status: 'pending' } });
    // Engine-seeded `$flowName` (not the node id) names the source…
    expect(raw.process_name).toBe('flow:deal_approval');
    // …and authored labels ride the config snapshot for inbox display.
    const req = (await service.listRequests({ status: 'pending' }, { isSystem: true } as any))[0];
    expect(req.process_label).toBe('Deal Approval');
    expect(req.step_label).toBe('Manager Approval');
  });

  it('resumes down the approve branch on approval', async () => {
    registerDecisionFlow(automation, [{ type: 'user', value: 'u1' }]);
    const paused = await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter',
    });
    const request = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    const out = await service.decide(request.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);

    expect(out).toMatchObject({ finalized: true, decision: 'approve', resumed: true });
    expect(marks).toEqual(['on_approved']);
    expect(automation.listSuspendedRuns()).toHaveLength(0);

    const finalReq = (await fake.find('sys_approval_request', { where: { id: request.id } }))[0];
    expect(finalReq.status).toBe('approved');
    expect(paused.runId).toBeDefined();
  });

  // ── resume authorization gate (#3801) ───────────────────────────────
  //
  // `POST /automation/:name/runs/:runId/resume` reaches
  // `AutomationEngine.resume` with a caller-supplied signal. Before the gate,
  // the only thing between that route and the approvals rules was convention —
  // a comment in the showcase. These pin the enforcement.

  it('declares the approval node resumable only by its owning service', () => {
    const approval = automation.getActionDescriptors().find(d => d.type === 'approval');
    expect(approval!.resumeAuthority).toBe('service');
  });

  it('refuses a raw engine resume of an approval pause, leaving the request untouched', async () => {
    registerDecisionFlow(automation, [{ type: 'user', value: 'u1' }]);
    const paused = await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter',
    });
    const request = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    // Exactly the signal the resume route builds from `{ branchLabel }`.
    const refused = await automation.resume(paused.runId!, {
      branchLabel: 'approve', output: { decision: 'approve' },
    });

    expect(refused).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
    // The approve branch did NOT run…
    expect(marks).toHaveLength(0);
    // …the request is still pending, with no decision recorded…
    const stillPending = (await fake.find('sys_approval_request', { where: { id: request.id } }))[0];
    expect(stillPending.status).toBe('pending');
    const actions = await fake.find('sys_approval_action', { where: { request_id: request.id } });
    expect(actions.map((a: any) => a.action)).toEqual(['submit']);
    // …and the run is still parked, so the real decision can still land.
    expect(automation.listSuspendedRuns()).toHaveLength(1);

    const out = await service.decide(request.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
    expect(out).toMatchObject({ finalized: true, resumed: true });
    expect(marks).toEqual(['on_approved']);
  });

  it('resumes down the reject branch on rejection', async () => {
    registerDecisionFlow(automation, [{ type: 'user', value: 'u1' }]);
    await automation.execute('deal_approval', { object: 'crm_deal', record: { id: 'd1' } });
    const request = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    const out = await service.decide(request.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u1' }, SYSTEM_CTX);

    expect(out).toMatchObject({ finalized: true, decision: 'reject', resumed: true });
    expect(marks).toEqual(['on_rejected']);
  });

  it('holds a unanimous step until every approver acts, then resumes', async () => {
    registerDecisionFlow(automation, [
      { type: 'user', value: 'u1' },
      { type: 'user', value: 'u2' },
    ], 'unanimous');
    await automation.execute('deal_approval', { object: 'crm_deal', record: { id: 'd1' } });
    const request = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    const first = await service.decide(request.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
    expect(first.finalized).toBe(false);
    expect(first.resumed).toBe(false);
    expect(marks).toHaveLength(0);

    const second = await service.decide(request.id, { decision: 'approve', actorId: 'u2' }, SYSTEM_CTX);
    expect(second.finalized).toBe(true);
    expect(second.resumed).toBe(true);
    expect(marks).toEqual(['on_approved']);
  });

  it('rejects a decision from a non-approver', async () => {
    registerDecisionFlow(automation, [{ type: 'user', value: 'u1' }]);
    await automation.execute('deal_approval', { object: 'crm_deal', record: { id: 'd1' } });
    const request = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    await expect(
      service.decideNode(request.id, { decision: 'approve', actorId: 'intruder' }, { isSystem: false, positions: [], permissions: [] } as any),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  // ── #3447 P2: dynamic approvers end-to-end ────────────────────────
  //
  // The issue's headline scenario as one flow: the first approver PICKS the
  // next step's approvers in their decision, the next approval node resolves
  // them from `vars.*` at entry — no record-field detour, no snapshot staleness.

  it('decide outputs feed the NEXT approval node via vars.<nodeId>.<key> (#3447 P2)', async () => {
    automation.registerFlow('two_stage', {
      name: 'two_stage',
      label: 'Two Stage',
      type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'lead_review', type: 'approval', label: 'Lead Review',
          // A list answer needs `multiple: true`: a bare key takes one value since #28658.
          config: { approvers: [{ type: 'user', value: 'lead' }], decisionOutputs: [{ key: 'next_reviewers', multiple: true }] },
        },
        {
          id: 'co_sign', type: 'approval', label: 'Co-sign',
          config: {
            approvers: [{ type: 'expression', value: 'vars.lead_review.next_reviewers' }],
            behavior: 'unanimous',
          },
        },
        { id: 'on_approved', type: 'mark', label: 'Approved' },
        { id: 'on_rejected', type: 'mark', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'lead_review' },
        { id: 'e2', source: 'lead_review', target: 'co_sign', label: 'approve' },
        { id: 'e3', source: 'lead_review', target: 'on_rejected', label: 'reject' },
        { id: 'e4', source: 'co_sign', target: 'on_approved', label: 'approve' },
        { id: 'e5', source: 'co_sign', target: 'on_rejected', label: 'reject' },
      ],
    });

    const paused = await automation.execute('two_stage', {
      object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter',
    });
    expect(paused.status).toBe('paused');

    // The lead approves AND hands the co-reviewers to the flow.
    const first = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    await service.decide(first.id, {
      decision: 'approve', actorId: 'lead', outputs: { next_reviewers: ['u2', 'u3'] },
    }, SYSTEM_CTX);

    // The co-sign node resolved its slate from the lead's decision outputs.
    const second = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    expect(second).toBeDefined();
    expect(second.flow_node_id).toBe('co_sign');
    expect(String(second.pending_approvers).split(',').sort()).toEqual(['u2', 'u3']);
    expect(marks).toHaveLength(0);

    // Both picked reviewers sign off → the run completes down `approve`.
    await service.decide(second.id, { decision: 'approve', actorId: 'u2' }, SYSTEM_CTX);
    await service.decide(second.id, { decision: 'approve', actorId: 'u3' }, SYSTEM_CTX);
    expect(marks).toEqual(['on_approved']);
    expect(automation.listSuspendedRuns()).toHaveLength(0);
  });

  it('a typed user output naming no account is refused at the decision, and the run waits instead of stranding (#28658)', async () => {
    // The showcase dynamic approval's shape: stage 1 declares a typed, required
    // user list; stage 2 resolves it with `onEmptyApprovers: 'fail'`. A wrong
    // id used to be recorded as an approval and then strand the run at stage 2.
    automation.registerFlow('typed_two_stage', {
      name: 'typed_two_stage',
      label: 'Typed Two Stage',
      type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'lead_review', type: 'approval', label: 'Lead Review',
          config: {
            approvers: [{ type: 'user', value: 'lead' }],
            decisionOutputs: [{ key: 'next_reviewers', type: 'user', multiple: true, required: true }],
          },
        },
        {
          id: 'co_sign', type: 'approval', label: 'Co-sign',
          config: {
            approvers: [{ type: 'expression', value: 'vars.lead_review.next_reviewers' }],
            behavior: 'unanimous',
            onEmptyApprovers: 'fail',
          },
        },
        { id: 'on_approved', type: 'mark', label: 'Approved' },
        { id: 'on_rejected', type: 'mark', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'lead_review' },
        { id: 'e2', source: 'lead_review', target: 'co_sign', label: 'approve' },
        { id: 'e3', source: 'lead_review', target: 'on_rejected', label: 'reject' },
        { id: 'e4', source: 'co_sign', target: 'on_approved', label: 'approve' },
        { id: 'e5', source: 'co_sign', target: 'on_rejected', label: 'reject' },
      ],
    });
    await automation.execute('typed_two_stage', { object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter' });
    const first = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    for (const bad of [['usr_does_not_exist'], 'u2', ['u2', 'u2']]) {
      await expect(service.decide(first.id, {
        decision: 'approve', actorId: 'lead', outputs: { next_reviewers: bad },
      }, SYSTEM_CTX)).rejects.toThrow(/^VALIDATION_FAILED: `outputs\.next_reviewers`/);
    }
    // Nothing recorded: stage 1 still pending, no decision row, the run still waiting at stage 1.
    const stillFirst = (await fake.find('sys_approval_request', { where: { id: first.id } }))[0];
    expect(stillFirst.status).toBe('pending');
    expect((await fake.find('sys_approval_action', { where: { request_id: first.id } })).map((a: any) => a.action))
      .toEqual(['submit']);
    expect(automation.listSuspendedRuns()).toHaveLength(1);
    expect(marks).toHaveLength(0);

    // A valid pick goes through, and the run continues to completion.
    await service.decide(first.id, {
      decision: 'approve', actorId: 'lead', outputs: { next_reviewers: ['u2', 'u3'] },
    }, SYSTEM_CTX);
    const second = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    expect(second.flow_node_id).toBe('co_sign');
    expect(String(second.pending_approvers).split(',').sort()).toEqual(['u2', 'u3']);
    await service.decide(second.id, { decision: 'approve', actorId: 'u2' }, SYSTEM_CTX);
    await service.decide(second.id, { decision: 'approve', actorId: 'u3' }, SYSTEM_CTX);
    expect(marks).toEqual(['on_approved']);
    expect(automation.listSuspendedRuns()).toHaveLength(0);
  });

  it('expression current.* resolves against the LIVE row at node entry (#3447 P2)', async () => {
    fake.tables.set('crm_deal', [{ id: 'd1', reviewers: ['u7', 'u8'] }]);
    registerDecisionFlow(automation, [{ type: 'expression', value: 'current.reviewers' }], 'unanimous');
    // The trigger snapshot carries an EMPTY reviewers field — only the live
    // row names them, exactly the mid-flow-written-field shape of the issue.
    await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1', reviewers: [] }, userId: 'submitter',
    });
    const request = (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    expect(String(request.pending_approvers).split(',').sort()).toEqual(['u7', 'u8']);
  });

  it("onEmptyApprovers 'auto_approve' completes down the approve edge without suspending (#3447 P2)", async () => {
    automation.registerFlow('auto_ok', {
      name: 'auto_ok',
      label: 'Auto OK',
      type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'gate', type: 'approval', label: 'Gate',
          config: {
            // Present-but-empty (a missing key would fail loudly instead).
            approvers: [{ type: 'expression', value: 'trigger.reviewers' }],
            onEmptyApprovers: 'auto_approve',
          },
        },
        { id: 'on_approved', type: 'mark', label: 'Approved' },
        { id: 'on_rejected', type: 'mark', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'gate' },
        { id: 'e2', source: 'gate', target: 'on_approved', label: 'approve' },
        { id: 'e3', source: 'gate', target: 'on_rejected', label: 'reject' },
      ],
    });

    const result = await automation.execute('auto_ok', {
      object: 'crm_deal', record: { id: 'd1', reviewers: [] }, userId: 'submitter',
    });

    // No pause, no request row — the empty slate waved through, down `approve`
    // ONLY (the branchLabel wiring; unlabelled traversal would hit both marks).
    expect(result.status).not.toBe('paused');
    expect(marks).toEqual(['on_approved']);
    expect(await fake.find('sys_approval_request', {})).toHaveLength(0);
    expect(automation.listSuspendedRuns()).toHaveLength(0);
  });

  it('an expression referencing `record` fails the node loudly, not as an empty slate (#3447 P2)', async () => {
    registerDecisionFlow(automation, [{ type: 'expression', value: 'record.reviewers' }]);
    const result = await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1', reviewers: ['u1'] }, userId: 'submitter',
    });
    expect(result.success).toBe(false);
    expect(String(result.error ?? '')).toMatch(/current\.<field>|current\./);
    expect(await fake.find('sys_approval_request', {})).toHaveLength(0);
  });
});

// ─── Organization attribution on the request (cloud#1395, #10101) ────────────
//
// The cloud#1395 Option A ruling, implemented by #10101: a platform row's
// organization is the SUBJECT record's organization; actor context is the
// fallback, never the primary. `openNodeRequest` resolves it through the
// SHARED platform-row resolver (`@objectstack/metadata-core`) — the same
// precedence `sys_audit_log`'s writer stamps with — and the one resolved value
// feeds the request row, `sys_approval_action`, and the `sys_approval_approver`
// index ("all three move together").
//
// Why it matters (measured on cloud#1395, over HTTP): an approval opened with
// no acting organization LOCKED the record it was about while being invisible
// in every inbox, its owner's included — `buildRequestWhere` matches the wall
// by strict equality, so under a SYSTEM context the owner's match failed by
// the same failure as a stranger's. Every schedule / time-relative / api
// trigger produces exactly that context, by construction.
describe('openNodeRequest — organization attribution (cloud#1395, #10101)', () => {
  const DEAL_SCHEMA = { crm_deal: { fields: { id: {}, amount: {}, organization_id: {} } } };
  const openInput = (over: Record<string, unknown> = {}) => ({
    object: 'crm_deal', recordId: 'd1', runId: 'run_1', nodeId: 'approve_step',
    flowName: 'deal_approval',
    config: { approvers: [{ type: 'user' as const, value: 'u9' }], behavior: 'first_response' as const },
    record: { id: 'd1', amount: 100 },
    ...over,
  });

  it('stamps the SUBJECT record’s organization on the request, the action row AND the approver index — actor context present but not primary', async () => {
    const fake = makeFakeEngine(DEAL_SCHEMA);
    fake.tables.set('crm_deal', [{ id: 'd1', amount: 100, organization_id: 'org_subject' }]);
    const svc = new ApprovalService({ engine: fake as any, logger: noopLogger });

    await svc.openNodeRequest(openInput() as any, { userId: 'u1', tenantId: 'org_actor' } as any);

    const [req] = await fake.find('sys_approval_request', {});
    expect(req.organization_id, 'subject first — the cloud#1395 Option A ruling').toBe('org_subject');
    // Both directions pinned: the actor's organization is NOT what landed.
    expect(req.organization_id).not.toBe('org_actor');
    const actions = await fake.find('sys_approval_action', {});
    expect(actions.length).toBeGreaterThan(0);
    for (const a of actions) expect(a.organization_id).toBe('org_subject');
    const approvers = await fake.find('sys_approval_approver', {});
    expect(approvers.length).toBeGreaterThan(0);
    for (const a of approvers) expect(a.organization_id).toBe('org_subject');
  });

  it('a tenant-less open (the schedule / api trigger shape) resolves the subject organization instead of persisting NULL', async () => {
    const fake = makeFakeEngine(DEAL_SCHEMA);
    fake.tables.set('crm_deal', [{ id: 'd1', amount: 100, organization_id: 'org_subject' }]);
    const svc = new ApprovalService({ engine: fake as any, logger: noopLogger });

    // The measured defect's context: a flow run with no acting organization.
    await svc.openNodeRequest(openInput() as any, { isSystem: true } as any);

    const [req] = await fake.find('sys_approval_request', {});
    expect(req.organization_id).toBe('org_subject');
  });

  it('the live record is the first source; the trigger snapshot answers when the live read finds nothing', async () => {
    const fake = makeFakeEngine(DEAL_SCHEMA);
    // No crm_deal row seeded — loadLiveRecord falls back to input.record.
    const svc = new ApprovalService({ engine: fake as any, logger: noopLogger });

    await svc.openNodeRequest(
      openInput({ record: { id: 'd1', amount: 100, organization_id: 'org_snapshot' } }) as any,
      { userId: 'u1', tenantId: 'org_actor' } as any,
    );
    const [req] = await fake.find('sys_approval_request', {});
    expect(req.organization_id).toBe('org_snapshot');
  });

  it('the acting-context fallback still stands — pinned in BOTH directions (subject unresolvable ⇒ actor answers)', async () => {
    // ① the object has no organization column of its own
    const noColumn = makeFakeEngine({ crm_deal: { fields: { id: {}, amount: {} } } });
    noColumn.tables.set('crm_deal', [{ id: 'd1', amount: 100 }]);
    const svc1 = new ApprovalService({ engine: noColumn as any, logger: noopLogger });
    await svc1.openNodeRequest(openInput() as any, { userId: 'u1', tenantId: 'org_actor' } as any);
    expect((await noColumn.find('sys_approval_request', {}))[0].organization_id).toBe('org_actor');

    // ② an engine double with no getSchema at all (the pre-#10101 shape)
    const noSchema = makeFakeEngine();
    noSchema.tables.set('crm_deal', [{ id: 'd1', amount: 100, organization_id: 'org_subject' }]);
    const svc2 = new ApprovalService({ engine: noSchema as any, logger: noopLogger });
    await svc2.openNodeRequest(openInput() as any, { userId: 'u1', tenantId: 'org_actor' } as any);
    expect((await noSchema.find('sys_approval_request', {}))[0].organization_id).toBe('org_actor');

    // ③ tenant-less AND subject-less stays NULL — fabricating an acting
    // organization stays vetoed (cloud#1395 Option C)
    const neither = makeFakeEngine({ crm_deal: { fields: { id: {}, amount: {} } } });
    neither.tables.set('crm_deal', [{ id: 'd1', amount: 100 }]);
    const svc3 = new ApprovalService({ engine: neither as any, logger: noopLogger });
    await svc3.openNodeRequest(openInput() as any, { isSystem: true } as any);
    expect((await neither.find('sys_approval_request', {}))[0].organization_id).toBeNull();
  });

  it('⛔ pins the sys_api_key divergence: stamps the DECLARED active_organization_id, and never treats an ADR-0066 org FK as the stamp', async () => {
    // The credential table (#8287, commit 7901b2dd2): unwalled by necessity, rows still
    // ABOUT one organization under `tenancy.organizationField` — limb 0 wins
    // over the disabled-tenancy opt-out.
    const apiKey = makeFakeEngine({
      sys_api_key: {
        tenancy: { enabled: false, organizationField: 'active_organization_id' },
        fields: { id: {}, name: {}, user_id: {}, active_organization_id: {}, revoked: {} },
      },
    });
    apiKey.tables.set('sys_api_key', [{ id: 'key1', name: 'ci', active_organization_id: 'org_key' }]);
    const svc = new ApprovalService({ engine: apiKey as any, logger: noopLogger });
    await svc.openNodeRequest(
      openInput({ object: 'sys_api_key', recordId: 'key1', record: { id: 'key1' } }) as any,
      { userId: 'u1', tenantId: 'org_actor' } as any,
    );
    expect((await apiKey.find('sys_approval_request', {}))[0].organization_id).toBe('org_key');

    // The other half of not flattening ABOUT vs WALLED-BY: a platform-global
    // object (ADR-0066, `enabled: false`, NO organizationField) keeps its org
    // FK out of the stamp — the acting context answers, exactly as the audit
    // writer's limb 1 does.
    const globalObj = makeFakeEngine({
      sys_sso_provider: {
        tenancy: { enabled: false },
        fields: { id: {}, organization_id: {} },
      },
    });
    globalObj.tables.set('sys_sso_provider', [{ id: 'sso1', organization_id: 'org_fk' }]);
    const svc2 = new ApprovalService({ engine: globalObj as any, logger: noopLogger });
    await svc2.openNodeRequest(
      openInput({ object: 'sys_sso_provider', recordId: 'sso1', record: { id: 'sso1' } }) as any,
      { userId: 'u1', tenantId: 'org_actor' } as any,
    );
    expect((await globalObj.find('sys_approval_request', {}))[0].organization_id).toBe('org_actor');
  });
});

// ─── Service-written snapshot keys cannot be seeded from authored config ─────
//
// A request's node snapshot (`node_config_json`) is the authored node config
// plus keys only the service writes. Three of them carry who a continuation
// runs as: the stranded-continuation journal (`__strandedContinuation`, which
// `continueRestoredRun` replays with its `resumedBy` / `deciderCredential` /
// `chainEndedBy`), and those members as bare names. `openNodeRequest` copies
// the config it is handed into the snapshot and deletes only the agent-chain
// keys, so what keeps the others out is the node's config contract: a closed
// object, which refuses an undeclared key when the flow is registered and
// again when the executor parses the config, so no request opens with one.
// The two agent-chain keys are pinned beside them as the control the service
// also strips.
describe('approval node config — service-written snapshot keys cannot be authored', () => {
  const SEEDED: Record<string, unknown> = {
    __strandedContinuation: {
      decision: 'approve', branchLabel: 'approve', output: { decision: 'approve' },
      resumedBy: 'u9', deciderCredential: 'session',
    },
    resumedBy: 'u9',
    deciderCredential: 'session',
    chainEndedBy: 'session',
    __agentChain: [{ agent: 'a1' }],
    __agentChainEnded: true,
  };

  let automation: AutomationEngine;
  let fake: ReturnType<typeof makeFakeEngine>;

  beforeEach(() => {
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    const service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
  });

  function registerSeededFlow(extra: Record<string, unknown>) {
    automation.registerFlow('seeded_gate', {
      name: 'seeded_gate', label: 'Seeded gate', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: [{ type: 'user', value: 'u1' }], ...extra } },
        { id: 'on_approved', type: 'mark', label: 'Approved' },
        { id: 'on_rejected', type: 'mark', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'gate' },
        { id: 'e2', source: 'gate', target: 'on_approved', label: 'approve' },
        { id: 'e3', source: 'gate', target: 'on_rejected', label: 'reject' },
      ],
    } as any);
  }

  it('the same flow without a seeded key opens its request (control)', async () => {
    registerSeededFlow({});
    const result = await automation.execute('seeded_gate', {
      object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter',
    });
    expect(result.status).toBe('paused');
    expect(await fake.find('sys_approval_request', {})).toHaveLength(1);
  });

  it.each(Object.keys(SEEDED))('a node config naming `%s` is refused and opens no request', async (key) => {
    let refusal: unknown;
    try {
      registerSeededFlow({ [key]: SEEDED[key] });
    } catch (err) {
      refusal = err;
    }
    // Refused at registration, on the node's config, naming the key.
    const issues = (refusal as { issues?: Array<{ path: unknown[]; message: string }> } | undefined)?.issues ?? [];
    const onKey = issues.filter((i) => i.path.join('.') === `nodes.1.config.${key}`);
    expect(onKey).toHaveLength(1);
    expect(onKey[0].message).toContain(`\`${key}\``);
    // And nothing runs: no flow was registered, so no request opened.
    await automation.execute('seeded_gate', { object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter' }).catch(() => undefined);
    expect(await fake.find('sys_approval_request', {})).toHaveLength(0);
    expect(automation.listSuspendedRuns()).toHaveLength(0);
  });

  // Registration is not the only way a flow reaches the engine (a stored flow
  // armed at rest, a direct caller), so the executor's own parse is the gate
  // `openNodeRequest` sits behind: it is its only caller.
  it.each(Object.keys(SEEDED))('the approval executor refuses a config naming `%s` before any request opens', async (key) => {
    const engine = new AutomationEngine(noopLogger as any);
    const executors: Array<{ type: string; execute: (...args: any[]) => Promise<any> }> = [];
    const register = engine.registerNodeExecutor.bind(engine);
    (engine as any).registerNodeExecutor = (executor: any) => { executors.push(executor); return register(executor); };
    const engineDouble = makeFakeEngine();
    const service = new ApprovalService({ engine: engineDouble as any, logger: noopLogger });
    service.attachAutomation(engine);
    registerApprovalNode(engine, service, noopLogger);
    const approval = executors.find((e) => e.type === 'approval')!;

    const result = await approval.execute(
      { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: [{ type: 'user', value: 'u1' }], [key]: SEEDED[key] } },
      new Map<string, unknown>([['$runId', 'run_1'], ['$record', { id: 'd1' }]]),
      { object: 'crm_deal', userId: 'submitter' },
    );

    expect(result.success).toBe(false);
    // The refusal names the key (its wording is the contract's, not pinned here).
    expect(String(result.error)).toContain(`\`${key}\``);
    expect(await engineDouble.find('sys_approval_request', {})).toHaveLength(0);
  });
});

// ─── The day an `expression` approver names (ADR-0053 D-D1 item 16) ──────────
//
// `today()` in the expression is the day in the zone the engine seeded on the
// run, which the flow's own conditions read. Every slate an expression is
// resolved into is resolved as the step opens its request: the step's
// `approvers`, its `fallbackApprovers`, and the same two on a step a decision
// reaches (the resumed segment). A later act on the request reads the slate it
// opened on. The clock stands at 2026-10-02 01:00 in Shanghai.
describe('an `expression` approver names the day in the run\'s zone', () => {
  const SHANGHAI = 'Asia/Shanghai';
  const ON_UTC_DAY = 'u1';
  const ON_LOCAL_DAY = 'u2';
  const BY_DAY = { type: 'expression', value: `isoDate(today()) == '2026-10-02' ? '${ON_LOCAL_DAY}' : '${ON_UTC_DAY}'` };

  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;
  let warnings: string[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T17:00:00.000Z') });
    warnings = [];
    const logger = { ...noopLogger, warn: (line: string) => { warnings.push(String(line)); } };
    automation = new AutomationEngine(logger as any);
    fake = makeFakeEngine();
    service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
  });
  afterEach(() => { vi.useRealTimers(); });

  /** start → each step in turn, down `approve` → done. */
  const registerSteps = (...configs: Array<Record<string, unknown>>) => {
    const ids = configs.map((_c, i) => `step_${i + 1}`);
    automation.registerFlow('by_day', {
      name: 'by_day', label: 'By day', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        ...configs.map((config, i) => ({ id: ids[i], type: 'approval', label: ids[i], config })),
        { id: 'done', type: 'mark', label: 'Done' },
      ],
      edges: [
        { id: 'e0', source: 'start', target: ids[0] },
        ...ids.flatMap((id, i) => [
          { id: `a${i}`, source: id, target: ids[i + 1] ?? 'done', label: 'approve' },
          { id: `r${i}`, source: id, target: 'done', label: 'reject' },
        ]),
      ],
    } as any);
  };
  const run = async () => {
    const result = await automation.execute('by_day', {
      object: 'crm_deal', record: { id: 'd1', nobody: '' }, userId: 'lead', tenantId: 'org_1',
    } as any);
    expect(result.status, JSON.stringify(result)).toBe('paused');
  };
  const pending = async () => (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];

  it.each([
    [SHANGHAI, ON_LOCAL_DAY],
    ['UTC', ON_UTC_DAY],
  ])('%s: the step\'s approvers and its fallback approvers are the day\'s', async (timezone, approver) => {
    automation.setTimezoneResolver(() => timezone);
    registerSteps({ approvers: [BY_DAY] });
    await run();
    expect((await pending()).pending_approvers).toBe(approver);

    fake.tables.set('sys_approval_request', []);
    registerSteps({
      approvers: [{ type: 'expression', value: 'trigger.nobody' }],
      onEmptyApprovers: 'fallback', fallbackApprovers: [BY_DAY],
    });
    await run();
    expect((await pending()).pending_approvers).toBe(approver);
  });

  it('a step a decision reaches reads the zone of the segment it opens in', async () => {
    let timezone: string | undefined;
    automation.setTimezoneResolver(() => timezone);
    registerSteps({ approvers: [{ type: 'user', value: 'lead' }] }, { approvers: [BY_DAY] });
    await run();
    timezone = SHANGHAI;
    await service.decide((await pending()).id, { decision: 'approve', actorId: 'lead' }, SYSTEM_CTX);
    const second = await pending();
    expect([second.flow_node_id, second.pending_approvers]).toEqual(['step_2', ON_LOCAL_DAY]);
  });

  it('no later act chooses again: a reassignment and a decision on the next day keep the slate the request opened on', async () => {
    automation.setTimezoneResolver(() => SHANGHAI);
    registerSteps({
      approvers: [BY_DAY, { type: 'user', value: 'lead' }, { type: 'user', value: 'u3' }], behavior: 'unanimous',
    });
    await run();
    const { id } = await pending();
    const groups = () => pending().then((row) => Object.keys(JSON.parse(row.node_config_json).__approverGroups).sort());
    expect(await groups()).toEqual(['lead', ON_LOCAL_DAY, 'u3'].sort());

    // From here the expression would name the other person.
    vi.setSystemTime(new Date('2026-10-03T17:00:00.000Z'));
    automation.setTimezoneResolver(() => undefined);
    await service.decide(id, { decision: 'approve', actorId: 'lead' }, SYSTEM_CTX);
    expect(String((await pending()).pending_approvers).split(',').sort()).toEqual([ON_LOCAL_DAY, 'u3'].sort());
    await service.reassign(id, { actorId: 'u3', to: 'u7' }, { ...SYSTEM_CTX, userId: 'u3' });
    expect(String((await pending()).pending_approvers).split(',').sort()).toEqual([ON_LOCAL_DAY, 'u7'].sort());
    await service.decide(id, { decision: 'approve', actorId: 'u7' }, SYSTEM_CTX);
    const last = await service.decide(id, { decision: 'approve', actorId: ON_LOCAL_DAY }, SYSTEM_CTX);
    expect(last.finalized).toBe(true);
  });

  it('a zone that cannot be read is UTC, by the engine\'s one rule: the step opens and the engine\'s log says so', async () => {
    automation.setTimezoneResolver(() => { throw new Error('settings are down'); });
    registerSteps({ approvers: [BY_DAY] });
    await run();
    expect((await pending()).pending_approvers).toBe(ON_UTC_DAY);
    expect(warnings.filter((line) => line.includes('time zone'))).toHaveLength(1);
  });
});

/**
 * The names an `expression` approver reads as `vars` are nested by this
 * plugin's own walk. No name reaches a prototype, by the rule the engine's walk
 * follows (`scope-key-segments.ts` in `@objectstack/service-automation`, pinned
 * there by `cel-scope-key-segments.test.ts`).
 */
describe('the names an approver expression reads: no name reaches a prototype', () => {
  const PROBE = 'approvalNamesProbe';
  /** What a fresh object of this process inherits under {@link PROBE}. */
  const inherited = () => ({} as Record<string, unknown>)[PROBE];

  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>)[PROBE];
  });

  /** The nested names an approval step hands its request, for a run holding `names`. */
  async function namesFor(names: Array<[name: string, value: unknown]>): Promise<Record<string, any>> {
    let step: any;
    let handed: any;
    registerApprovalNode(
      { registerNodeExecutor(executor: any) { if (executor.type === 'approval') step = executor; } } as any,
      { async openNodeRequest(input: any) { handed = input; return { id: 'req' }; } } as any,
      noopLogger,
    );
    const config = { approvers: [{ type: 'user', value: 'u1' }] };
    const variables = new Map<string, unknown>([['$runId', 'run_1'], ...names]);
    const result = await step.execute({ id: 'step', type: 'approval', config }, variables, { object: 'crm_deal', record: { id: 'd1' } });
    expect(result).toMatchObject({ success: true, suspend: true });
    return handed.variables;
  }

  it.each([
    ['at its head', '__proto__'],
    ['at its head, with a part below', `__proto__.${PROBE}`],
    ['below a step', `step.__proto__.${PROBE}`],
    ['below a value the run holds', `record.__proto__.${PROBE}`],
    ['at its end', 'step.__proto__'],
  ])('a name with a __proto__ part %s binds nothing, and its siblings bind', async (_where, name) => {
    const vars = await namesFor([['record', { id: 'd1' }], [name, { [PROBE]: true }], ['step.result', 5]]);
    expect(inherited()).toBeUndefined();
    expect(vars).toEqual({ $runId: 'run_1', record: { id: 'd1' }, step: { result: 5 } });
    expect(Object.getPrototypeOf(vars.record)).toBe(Object.prototype);
    expect(vars[PROBE]).toBeUndefined();
    expect(vars.step[PROBE]).toBeUndefined();
  });

  it('every container made for a name has no prototype, so a constructor or prototype part is an ordinary one', async () => {
    const vars = await namesFor([['step.a.b', 1], [`other.constructor.prototype.${PROBE}`, 1]]);
    for (const container of [vars, vars.step, vars.step.a, vars.other, vars.other.constructor]) {
      expect(Object.getPrototypeOf(container)).toBeNull();
    }
    expect(vars.other.constructor.prototype[PROBE]).toBe(1);
    expect(inherited()).toBeUndefined();
  });

  it('a run holding such a name opens its step, and the approver expression reads the ordinary names', async () => {
    const automation = new AutomationEngine(noopLogger as any);
    const fake = makeFakeEngine();
    const service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerFlow('names', {
      name: 'names', label: 'Names', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'step', type: 'approval', label: 'Step', config: { approvers: [{ type: 'expression', value: 'vars.route.owner' }] } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'step' },
        { id: 'e2', source: 'step', target: 'end', label: 'approve' },
      ],
    });
    const record = { id: 'd1', 'route.owner': 'lead', [`__proto__.${PROBE}`]: true };
    const result = await automation.execute('names', { object: 'crm_deal', record, userId: 'u9' });
    expect(result.status, JSON.stringify(result)).toBe('paused');
    expect(inherited()).toBeUndefined();
    expect((await fake.find('sys_approval_request'))[0].pending_approvers).toBe('lead');
  });
});

/**
 * One table of cases for the two walks that turn a run's flat names into nested
 * ones: the engine's, whose scope a condition reads, and this plugin's, whose
 * `vars` an `expression` approver reads. The rules are stated in
 * `scope-key-segments.ts` of `@objectstack/service-automation`; this plugin does
 * not depend on it, so the table is what keeps the two alike.
 */
describe('the names an approver expression reads are the ones a condition reads', () => {
  type Names = Array<[name: string, value: unknown]>;
  const CASES: Array<[rule: string, names: Names, nested: Record<string, unknown>]> = [
    ['a dotted name nests', [['step.result', 5], ['step.a.b', 1]], { step: { result: 5, a: { b: 1 } } }],
    ['a dotted name is read over the held object it names a part of', [['row', { a: 1, b: 2 }], ['row.b', 3]], { row: { a: 1, b: 3 } }],
    ['a number is an ordinary part where no list is held', [['step.7', 'x']], { step: { 7: 'x' } }],
    ['a list takes a position it has', [['tags', ['a', 'b']], ['tags.1', 'z']], { tags: ['a', 'z'] }],
    ['a list takes the position right after its end', [['tags', ['a']], ['tags.1', 'z']], { tags: ['a', 'z'] }],
    ['a list takes positions one after the other', [['tags', []], ['tags.0', 'x'], ['tags.1', 'y']], { tags: ['x', 'y'] }],
    ['a list takes no position further on', [['tags', ['a']], ['tags.2', 'z']], { tags: ['a'] }],
    ['a skipped name leaves its siblings bound', [['tags', ['a']], ['tags.40', 'z'], ['tags.0', 'b'], ['n', 1]], { tags: ['b'], n: 1 }],
    ['a position inside a list leads on', [['rows', [{ a: 1 }]], ['rows.0.b', 2]], { rows: [{ a: 1, b: 2 }] }],
    ['the position right after the end leads on', [['rows', [{ a: 1 }]], ['rows.1.b', 2]], { rows: [{ a: 1 }, { b: 2 }] }],
    ['a position further on leads nowhere', [['rows', [{ a: 1 }]], ['rows.2.b', 2]], { rows: [{ a: 1 }] }],
    ['a list inside a held object follows the rule', [['row', { tags: ['a'] }], ['row.tags.1', 'b'], ['row.tags.9', 'c']], { row: { tags: ['a', 'b'] } }],
    ['a list inside a list follows the rule', [['grid', [[1]]], ['grid.0.1', 2], ['grid.0.9', 3]], { grid: [[1, 2]] }],
    ['a word is no position', [['tags', ['a']], ['tags.first', 'z'], ['tags.first.b', 'z']], { tags: ['a'] }],
    ['the length is no position', [['tags', ['a', 'b']], ['tags.length', 9]], { tags: ['a', 'b'] }],
    ['only the plain decimal spelling is a position', [['tags', ['a']], ['tags.01', 'z'], ['tags.-0', 'z'], ['tags.1e0', 'z'], ['tags.', 'z']], { tags: ['a'] }],
    ['a name with a skipped part binds nothing', [['step.result', 1], ['__proto__.zzNames', 1], ['step.__proto__.zzNames', 1], ['step.$answered', {}]], { step: { result: 1 } }],
  ];

  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>).zzNames;
  });

  /** The nested names a condition or a computed value of the engine reads as `vars`. */
  function engineNames(variables: Map<string, unknown>): unknown {
    return new AutomationEngine(noopLogger as any).evaluateValueEnvelope({ dialect: 'cel', source: 'vars' }, variables, 'names');
  }

  /** The nested names an approval step hands its request. */
  async function approvalNames(variables: Map<string, unknown>): Promise<unknown> {
    return (await requestFor(variables)).variables;
  }

  /** What an approval step hands the service for a run holding `variables`. */
  async function requestFor(variables: Map<string, unknown>): Promise<any> {
    let step: any;
    let handed: any;
    registerApprovalNode(
      { registerNodeExecutor(executor: any) { if (executor.type === 'approval') step = executor; } } as any,
      { async openNodeRequest(input: any) { handed = input; return { id: 'req' }; } } as any,
      noopLogger,
    );
    const config = { approvers: [{ type: 'user', value: 'u1' }] };
    const result = await step.execute({ id: 'step', type: 'approval', config }, variables, { object: 'crm_deal', record: { id: 'd1' } });
    expect(result).toMatchObject({ success: true, suspend: true });
    return handed;
  }

  it.each(CASES)('%s', async (_rule, names, nested) => {
    const variables = new Map<string, unknown>([['$runId', 'run_1'], ...structuredClone(names)]);
    const before = structuredClone([...variables]);
    const expected = { $runId: 'run_1', ...nested };
    expect(await approvalNames(variables)).toEqual(expected);
    expect(engineNames(variables)).toEqual(expected);
    expect([...variables]).toEqual(before);
    expect(({} as Record<string, unknown>).zzNames).toBeUndefined();
  });

  it('a large number in a name leaves the list as long as its values, in both', async () => {
    const variables = () => new Map<string, unknown>([['$runId', 'run_1'], ['tags', ['a']], ['tags.1000000', 'z']]);
    expect(((await approvalNames(variables())) as any).tags.length).toBe(1);
    expect((engineNames(variables()) as any).tags.length).toBe(1);
  });

  it('a name of `record` is a name of the request\'s record while `record` holds the record the run started with', async () => {
    const row = { id: 'd1' };
    const names = (record: unknown) => new Map<string, unknown>([
      ['$runId', 'run_1'], ['$record', row], ['record', record], ['record.band', 'high'],
    ]);
    expect((await requestFor(names(row))).record).toEqual({ id: 'd1', band: 'high' });
    expect((await requestFor(names({ ...row }))).record).toEqual({ id: 'd1', band: 'high' });
    expect((await requestFor(names({ id: 'other' }))).record).toEqual({ id: 'd1' });
    expect(row).toEqual({ id: 'd1' });
  });

  it('a step that opens writes nothing into the run, and its request reads the names the flow assigned', async () => {
    const automation = new AutomationEngine(noopLogger as any);
    const fake = makeFakeEngine();
    const service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    let run: Map<string, unknown> | undefined;
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any, variables: Map<string, unknown>) {
        if (node.id === 'assign') variables.set('record.owner', 'lead');
        run = variables;
        return { success: true };
      },
    } as any);
    automation.registerFlow('names', {
      name: 'names', label: 'Names', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'assign', type: 'mark', label: 'Assign' },
        { id: 'step', type: 'approval', label: 'Step', config: { approvers: [{ type: 'expression', value: 'vars.record.owner' }, { type: 'expression', value: 'trigger.owner' }] } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'assign' },
        { id: 'e2', source: 'assign', target: 'step' },
        { id: 'e3', source: 'step', target: 'end', label: 'approve' },
      ],
    });
    const record = { id: 'd1', tags: ['a'], 'tags.1': 'b', 'tags.1000': 'c' };
    const before = structuredClone(record);
    const result = await automation.execute('names', { object: 'crm_deal', record, userId: 'u9' });

    expect(result.status, JSON.stringify(result)).toBe('paused');
    const [request] = await fake.find('sys_approval_request');
    // Both approver expressions read the name the run was given …
    expect(request.pending_approvers).toBe('lead,lead');
    // … and the run's own values are the ones it held before the step.
    expect(run?.get('tags')).toEqual(['a']);
    expect(run?.get('record')).toEqual(before);
    expect(run?.get('$record')).toEqual(before);
    // … while the request's own record carries what the flow assigned under it.
    expect(JSON.parse(request.payload_json)).toEqual({ ...before, owner: 'lead' });
  });

  it.each([
    ['held in memory', undefined],
    ['read back from a store', new InMemorySuspendedRunStore()],
  ])('every approval step of a run reads the names assigned before it, before and after a pause alike (%s)', async (_how, store) => {
    const automation = new AutomationEngine(noopLogger as any, store);
    const fake = makeFakeEngine();
    const service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any, variables: Map<string, unknown>) {
        if (node.id === 'assign_first') variables.set('record.first', 'u1');
        if (node.id === 'assign_second') variables.set('record.second', 'u2');
        return { success: true };
      },
    } as any);
    const step = (id: string, value: string) => ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'expression', value }] } });
    automation.registerFlow('two_steps', {
      name: 'two_steps', label: 'Two steps', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'assign_first', type: 'mark', label: 'Assign' },
        step('step_1', 'trigger.first'),
        { id: 'assign_second', type: 'mark', label: 'Assign' },
        step('step_2', "trigger.first == 'u1' ? trigger.second : 'u9'"),
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'assign_first' },
        { id: 'e2', source: 'assign_first', target: 'step_1' },
        { id: 'e3', source: 'step_1', target: 'assign_second', label: 'approve' },
        { id: 'e4', source: 'assign_second', target: 'step_2' },
        { id: 'e5', source: 'step_2', target: 'end', label: 'approve' },
      ],
    });
    const record = { id: 'd1', tags: ['a'] };
    const started = await automation.execute('two_steps', { object: 'crm_deal', record, userId: 'u9' });
    expect(started.status, JSON.stringify(started)).toBe('paused');
    const opened = async (node: string) => (await fake.find('sys_approval_request', { where: { flow_node_id: node } }))[0];

    const first = await opened('step_1');
    expect(first.pending_approvers).toBe('u1');
    expect(JSON.parse(first.payload_json)).toEqual({ ...record, first: 'u1' });

    await service.decide(first.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
    const second = await opened('step_2');
    expect(second.pending_approvers).toBe('u2');
    expect(JSON.parse(second.payload_json)).toEqual({ ...record, first: 'u1', second: 'u2' });
  });

  it('an approval step reads the names assigned after a pause that is no approval', async () => {
    const automation = new AutomationEngine(noopLogger as any);
    const fake = makeFakeEngine();
    const service = new ApprovalService({ engine: fake as any, logger: noopLogger });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({
      type: 'hold',
      descriptor: { type: 'hold', supportsPause: true, resumeAuthority: 'any' },
      async execute() { return { success: true, suspend: true, correlation: 'hold' }; },
    } as any);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(_node: any, variables: Map<string, unknown>) {
        variables.set('record.band', 'u2');
        return { success: true };
      },
    } as any);
    automation.registerFlow('after_hold', {
      name: 'after_hold', label: 'After hold', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'hold', type: 'hold', label: 'Hold' },
        { id: 'assign', type: 'mark', label: 'Assign' },
        { id: 'step', type: 'approval', label: 'Step', config: { approvers: [{ type: 'expression', value: 'trigger.band' }] } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'hold' },
        { id: 'e2', source: 'hold', target: 'assign' },
        { id: 'e3', source: 'assign', target: 'step' },
        { id: 'e4', source: 'step', target: 'end', label: 'approve' },
      ],
    });
    const started = await automation.execute('after_hold', { object: 'crm_deal', record: { id: 'd1', band: 'u1' }, userId: 'u9' });
    expect(started.status, JSON.stringify(started)).toBe('paused');
    expect(await fake.find('sys_approval_request')).toHaveLength(0);

    const resumed = await automation.resume(started.runId!);
    expect(resumed.status, JSON.stringify(resumed)).toBe('paused');
    const [request] = await fake.find('sys_approval_request');
    expect(request.pending_approvers).toBe('u2');
    expect(JSON.parse(request.payload_json)).toEqual({ id: 'd1', band: 'u2' });
  });
});
