// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A restored approval suspension can be DECIDED again, not only cancelled
 * (#15389).
 *
 * ## The reported dead end
 *
 * `AutomationEngine.restoreConsumedSuspension` is the platform's repair verb
 * for a run stranded mid-resume: it puts the consumed pause back and answers
 * *"the run is resumable again; re-issue the continuation"*. For an `approval`
 * suspension nobody could re-issue it:
 *
 *  - every approvals door that stamps the resume marker — `decide`, `recall`,
 *    `sendBack`, `resubmit` — guards on a `pending` request, and the row is
 *    terminal, written by the very call that stranded the run;
 *  - the generic engine door refuses, because the `approval` node declares
 *    `resumeAuthority: 'service'` (#3801).
 *
 * So the only remaining verb was `cancelRun`, which discards the branch's
 * downstream work. A repair that advertises a follow-up the platform then
 * refuses is worse than one that declines up front.
 *
 * ## The mechanism, named
 *
 * ⭐ The restored suspension lacks NOTHING. PIN 2 measures a `resumeAuthority`
 * -marked resume walking the restored pause to completion — the engine side is
 * whole. What was missing is an ISSUER on the approvals side: the authority to
 * stamp the marker lives only behind those four `pending` guards. That is why
 * the repair is a new approvals verb and not an engine change.
 *
 * ## What the fix must not do
 *
 * ⛔ Not re-open the request row (that would let a decided request be decided
 * again — a permission-boundary change triage reserved for a ruling). ⛔ Not
 * relax `resumeAuthority: 'service'`. ⛔ Not touch `ApprovalDecisionResult`,
 * whose shape is under an open ruling on #15556. PIN 3 asserts all four
 * `pending` guards still stand and the row is untouched.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine, InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore, installBuiltinNodes, resolveRunDataContext } from '@objectstack/service-automation';
// [#4550] The engine double below routes its write verbs through ObjectQL's OWN
// dispatch predicates rather than a hand-mirrored copy.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { APPROVAL_DECIDER_CREDENTIAL, RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { strandedDecisionDetails } from '@objectstack/types';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { registerApprovalReviseNode } from './approval-revise-node.js';
import { readsBatchItems } from './batch-items.testkit.js';
import { continuationDelegationOf, MAX_PARENT_CHAIN_HOPS } from './approval-service/decision-delegation.js';
import { bindRecordDeleteCancelHook } from './lifecycle-hooks.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as any;
const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * The accounts this suite routes `user` approver slots to: a `user` approver
 * holds a slot only when an account carries it (#27397), so the double's
 * directory starts with them.
 */
const ROUTED_USERS = ['u1', 'u2'];

/** In-memory ObjectQL stand-in for the approvals tables. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', ROUTED_USERS.map((id) => ({ id }))]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  // ⭐ The lever that makes a REAL strand reachable from a test: fail the very
  // next insert into one table, once. The approval node's executor opens the
  // next round by inserting a `sys_approval_request`, so failing that insert
  // strands the resume the same way the card's own reject-branch throw does —
  // `RESUME_FAILED` with `repairable: true`, the suspension already consumed.
  // Set to a table name; the first insert into it throws and clears the lever.
  let failNextInsertOn: string | undefined;
  const matches = (row: any, where: any) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    tables,
    set failNextInsert(object: string | undefined) { failNextInsertOn = object; },
    get failNextInsert() { return failNextInsertOn; },
    async find(object: string, opts: any = {}) {
      const where = opts.where ?? opts.filter ?? {};
      const out = rows(object).filter(r => matches(r, where));
      // ⚠️ `orderBy` is honoured, and that is load-bearing rather than polish:
      // `assertLatestForRun` selects the newest request with
      // `orderBy [{field:'created_at', order:'desc'}], limit 1`. A double that
      // ignored it returned the OLDEST row, so the guard passed on every input
      // and a pin naming it would have measured nothing — the phantom-check
      // shape. SortNode's key is `order`, not `direction` (spec/data/query.zod.ts).
      if (Array.isArray(opts.orderBy)) {
        for (const sort of [...opts.orderBy].reverse()) {
          const field = sort?.field;
          if (!field) continue;
          const dir = sort?.order === 'desc' ? -1 : 1;
          out.sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * dir);
        }
      }
      // The caller's bound is honoured by PRESENCE, never truthiness.
      const start = opts.offset ?? 0;
      const page = typeof opts.limit === 'number' ? out.slice(start, start + opts.limit) : out.slice(start);
      return page.map(r => ({ ...r }));
    },
    async insert(object: string, data: any) {
      if (failNextInsertOn === object) {
        failNextInsertOn = undefined;
        throw new Error(`injected one-shot insert failure on ${object}`);
      }
      rows(object).push({ ...data }); return { ...data };
    },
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

const DEAL_APPROVAL = {
  name: 'deal_approval', label: 'Deal Approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'approve_step', type: 'approval', label: 'Manager Approval',
      config: { approvers: [{ type: 'user', value: 'u1' }] } },
    { id: 'on_approved', type: 'mark', label: 'Approved' },
    { id: 'mark_rejected', type: 'mark', label: 'Rejected' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'approve_step' },
    { id: 'e2', source: 'approve_step', target: 'on_approved', label: 'approve' },
    { id: 'e3', source: 'approve_step', target: 'mark_rejected', label: 'reject' },
    { id: 'e4', source: 'on_approved', target: 'end' },
    { id: 'e5', source: 'mark_rejected', target: 'end' },
  ],
};

/** The card's own failing node text: the reject branch writes to a gone record. */
const DOWNSTREAM_FAILURE =
  'update_record(crm_leave_request) failed: Record 9SEmlyRfw8D9-J7Z not found';

/**
 * TWO approval nodes in sequence. The run parks at `a2` after `a1` is decided,
 * so `a1`'s terminal request coexists with a live pause that is NOT its own —
 * the shape that separates "a pause exists on this run" from "this request's
 * pause is back".
 */
const TWO_STEP = {
  name: 'two_step', label: 'Two Step', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'a1', type: 'approval', label: 'Manager', config: { approvers: [{ type: 'user', value: 'u1' }] } },
    { id: 'a2', type: 'approval', label: 'Finance', config: { approvers: [{ type: 'user', value: 'u2' }] } },
    { id: 'done', type: 'mark', label: 'Done' },
    { id: 'nope', type: 'mark', label: 'Nope' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'a1' },
    { id: 'e2', source: 'a1', target: 'a2', label: 'approve' },
    { id: 'e3', source: 'a1', target: 'nope', label: 'reject' },
    { id: 'e4', source: 'a2', target: 'done', label: 'approve' },
    { id: 'e5', source: 'a2', target: 'nope', label: 'reject' },
    { id: 'e6', source: 'done', target: 'end' },
    { id: 'e7', source: 'nope', target: 'end' },
  ],
};

/** ADR-0044 revise window: send-back parks the run at a node the approval request never gated. */
const REVISE_FLOW = {
  name: 'revise_flow', label: 'Revise Flow', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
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
    { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
    { id: 'e6', source: 'on_approved', target: 'end' },
    { id: 'e7', source: 'on_rejected', target: 'end' },
  ],
};

describe('#15389 — a restored approval suspension has an issuer again', () => {
  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  let marks: string[];
  let rejectBranchThrows: string | undefined;

  /** One live process: real engine, real approval node, real approvals service. */
  function boot() {
    const automation = new AutomationEngine(noopLogger as any, new InMemorySuspendedRunStore());
    registerApprovalNode(automation, service, noopLogger as any);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any) {
        if (node.id === 'mark_rejected' && rejectBranchThrows) throw new Error(rejectBranchThrows);
        marks.push(node.id);
        return { success: true };
      },
    } as never);
    automation.registerFlow('deal_approval', DEAL_APPROVAL as never);
    automation.registerFlow('two_step', TWO_STEP as never);
    automation.registerFlow('revise_flow', REVISE_FLOW as never);
    service.attachAutomation(automation);
    return automation;
  }

  beforeEach(() => {
    marks = []; rejectBranchThrows = undefined;
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
  });

  async function park(automation: AutomationEngine) {
    await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1', amount: 100 }, userId: 'submitter',
    } as never);
    return (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  }

  const rowOf = async (id: string) =>
    (await data.find('sys_approval_request', { where: { id } }))[0];

  /** Strand a reject decision, then re-arm its pause. Returns the request row. */
  async function strandThenRestore(automation: AutomationEngine) {
    rejectBranchThrows = DOWNSTREAM_FAILURE;
    const req = await park(automation);
    const err = await service
      .decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    // The strand the card starts from, and the repairable stamp #13807 added.
    expect(err?.message).toMatch(/^RESUME_FAILED/);
    expect(strandedDecisionDetails(err)?.repairable).toBe(true);
    expect(await automation.hasSuspendedRun(req.flow_run_id)).toBe(false);

    const restored = await automation.restoreConsumedSuspension(
      req.flow_run_id, { requestedBy: 'ops', reason: 'record recreated' },
    );
    expect(restored.restored, 'the re-arm itself works — this card is about what follows').toBe(true);
    expect(restored.reason).toMatch(/re-issue the continuation/);
    expect(await automation.hasSuspendedRun(req.flow_run_id), 'the pause really is back').toBe(true);
    return req;
  }

  it('PIN 1 — the reported dead end: restored, and every issuer but cancelRun refuses', async () => {
    const automation = boot();
    const req = await strandThenRestore(automation);
    const runId = req.flow_run_id;

    // ── The approvals doors: all guard on `pending`, and the row is terminal.
    const decideAgain = await service
      .decide(req.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u1' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(decideAgain?.message).toBe('INVALID_STATE: request is rejected');

    const recallIt = await service
      .recall(req.id, { actorId: 'submitter' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(recallIt, 'recall is refused too — it is an issuer of the same kind').toBeTruthy();
    expect(recallIt?.message).toMatch(/INVALID_STATE|FORBIDDEN/);

    // ── The generic engine door: refused by the #3801 `resumeAuthority` gate.
    const generic: any = await automation.resume(runId, { branchLabel: 'reject' } as never);
    expect(generic.success).toBe(false);
    expect(generic.code).toBe('PERMISSION_DENIED');
    expect(generic.error).toMatch(/only its owning service may resume/);

    // ── The pause is still there through all of it.
    expect(await automation.hasSuspendedRun(runId)).toBe(true);

    // ── The only verb the card found: cancel. It works, and it is a loss —
    // `mark_rejected` never ran.
    expect(await automation.cancelRun(runId)).toBe(true);
    expect(marks, 'the reject branch never happened — what cancelling costs').toEqual([]);

    // ── ⭐ THE MECHANISM, measured without any of this card's own code.
    // A SECOND stranded-and-restored run (so the cancel above is undisturbed),
    // driven with the very resume the doors would have issued — marker stamped,
    // straight at the engine. It COMPLETES. So the restored suspension lacks
    // nothing and the `resumeAuthority` gate is not in the way: what is missing
    // is an ISSUER permitted to stamp that marker, and the four `pending`
    // guards are the only thing standing between an operator and this call.
    // That is why the repair belongs on the approvals side, not in the engine.
    const other = await strandThenRestore(automation);
    rejectBranchThrows = undefined;
    const marked: any = await automation.resume(other.flow_run_id, {
      branchLabel: 'reject',
      output: { decision: 'reject', requestId: other.id },
      [RESUME_AUTHORITY_SERVICE]: true,
    } as never);
    expect(marked.success, 'the re-armed pause IS resumable — the engine side is whole').toBe(true);
    expect(marks, 'and the branch the cancel would have discarded runs').toEqual(['mark_rejected']);
  });

  it('PIN 2 — the fix: the recorded decision is re-issued and the flow completes', async () => {
    const automation = boot();
    const req = await strandThenRestore(automation);
    const runId = req.flow_run_id;

    // The operator fixed what the node choked on; the decision itself stands.
    rejectBranchThrows = undefined;

    const out = await service.continueRestoredRun(req.id, {
      requestedBy: 'ops', reason: 'record recreated, re-issuing the reject branch',
    });

    expect(out.resumed, 'the continuation the restore asked for, finally issuable').toBe(true);
    expect(out.runId).toBe(runId);
    expect(out.decision).toBe('reject');
    expect(out.branchLabel).toBe('reject');
    // The failing door stashed the literal signal it sent, so this is a
    // byte-for-byte re-issue rather than an inference.
    expect(out.source).toBe('journal');
    expect(out.resumeError).toBeUndefined();

    // ⭐ The branch's downstream work — the thing cancelling discards — RAN.
    expect(marks).toEqual(['mark_rejected']);
    expect(await automation.hasSuspendedRun(runId), 'the pause was consumed by the continuation').toBe(false);
    expect((await automation.getRun(runId))?.status).toBe('completed');

    // And `restoreConsumedSuspension` now refuses, for the healthy reason.
    expect((await automation.restoreConsumedSuspension(runId)).refusal).toBe('RUN_COMPLETED');
  });

  it('PIN 3 — it replays the decision and rewrites NOTHING: the four `pending` guards stand', async () => {
    const automation = boot();
    const req = await strandThenRestore(automation);
    const before = await rowOf(req.id);
    rejectBranchThrows = undefined;

    await service.continueRestoredRun(req.id);

    const after = await rowOf(req.id);
    expect(after.status, 'still terminal — the request was NOT re-opened').toBe('rejected');
    expect(after.completed_at).toBe(before.completed_at);
    expect(after.pending_approvers).toBe(before.pending_approvers);

    // No audit row was minted for the replay: `sys_approval_action.action` is a
    // closed contract vocabulary (`APPROVAL_ACTION_KINDS`), and a repair is not
    // a new approval action. The trail still reads exactly one `reject`.
    const actions = (await data.find('sys_approval_action', { where: { request_id: req.id } }))
      .map((a: any) => a.action);
    expect(actions.filter((a: string) => a === 'reject')).toHaveLength(1);

    // ⛔ POPULATION: all FOUR `pending`-guarded doors, each asserted here by
    // name. The earlier revision of this pin asserted `decide` alone while its
    // prose claimed all four — a pin cited for a wider population than its
    // cases, which is the shape that lets a real regression through.
    const refusals = {
      decide: await service.decide(req.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX)
        .then(() => null, (e: Error) => e.message),
      recall: await service.recall(req.id, { actorId: 'submitter' }, SYSTEM_CTX)
        .then(() => null, (e: Error) => e.message),
      sendBack: await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX)
        .then(() => null, (e: Error) => e.message),
      resubmit: await service.resubmit(req.id, { actorId: 'submitter' } as any, SYSTEM_CTX)
        .then(() => null, (e: Error) => e.message),
    };
    expect(refusals.decide).toBe('INVALID_STATE: request is rejected');
    expect(refusals.recall, 'recall refuses a terminal row').toMatch(/INVALID_STATE|FORBIDDEN/);
    expect(refusals.sendBack, 'send-back refuses a terminal row').toMatch(/INVALID_STATE|FORBIDDEN/);
    expect(refusals.resubmit, 'resubmit refuses a non-returned row').toMatch(/INVALID_STATE|FORBIDDEN/);
  });

  it('PIN 6 — GUARD 1 (superseded): a terminal request cannot drive a pause its run moved on to', async () => {
    // POPULATION: two approval nodes in sequence, `a1` decided and `a2` live.
    // Before this guard, request 1's continuation walked a2's `approve` edge
    // and completed the run while request 2 sat `pending` with no decision.
    const automation = boot();
    await automation.execute('two_step', {
      object: 'crm_deal', record: { id: 'd9', amount: 5 }, userId: 'submitter',
    } as never);
    const req1 = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    await service.decide(req1.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);

    const req2 = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    expect(req2.id, 'the run moved on to a SECOND approval').not.toBe(req1.id);
    expect(await automation.hasSuspendedRun(req1.flow_run_id), 'a pause exists on the run').toBe(true);

    const refused = await service.continueRestoredRun(req1.id).then(() => null, (e: Error) => e);
    // Two identity guards independently reject this shape; the pin asserts the
    // OUTCOME and names which one spoke, rather than pretending to isolate.
    expect(refused?.message).toMatch(/^INVALID_STATE: (a newer approval request supersedes this one|run '.*' is parked at node 'a2')/);

    // ⭐ The point of the refusal: a2's pending approval was NOT advanced.
    const after = (await data.find('sys_approval_request', { where: { id: req2.id } }))[0];
    expect(after.status, 'still awaiting a real decision').toBe('pending');
    expect(marks, 'and no downstream node ran').toEqual([]);
    expect(await automation.hasSuspendedRun(req1.flow_run_id)).toBe(true);

    // GUARD 1 IN ISOLATION. The shape above is also caught by guard 3, so the
    // supersede check is driven on its own here: a newer row on the SAME node,
    // with `created_at` controlled so the ordering is the thing under test and
    // not the clock's resolution.
    await data.insert('sys_approval_request', {
      id: 'areq_newer', flow_run_id: req1.flow_run_id, flow_node_id: 'a1',
      status: 'pending', created_at: '2099-01-01T00:00:00.000Z', node_config_json: '{}',
    });
    const superseded = await service.continueRestoredRun(req1.id).then(() => null, (e: Error) => e);
    expect(superseded?.message, 'guard 1, driven and asserted alone')
      .toBe('INVALID_STATE: a newer approval request supersedes this one');
  });

  it('PIN 7 — GUARD 1 + GUARD 3: a pause this outcome was not issued at, and a plain retry', async () => {
    // POPULATION (a) — GUARD 3, the send-back rebuild. A `returned` request
    // (NOT `recalled`: a `recalled` row is refused by `resolveRecordedContinuation`
    // before any guard runs, so it can never reach guard 3 on the rebuild path)
    // whose run is parked at the revise window. Its recorded outcome is the
    // send-back, which was issued at the approval node and LANDED.
    //
    // ⚠️ NOTHING here was re-armed and nothing was refused: the send-back
    // succeeded, so the pause now at the revise window is an ordinary fresh
    // one that this verb was simply pointed at. The refusal's wording says
    // exactly that — the pause it was ASKED to continue is not the one the
    // outcome was ISSUED AT — because an earlier wording ("this re-armed pause
    // is not the one that outcome was refused on") presumed a re-arm and a
    // refusal that this population does not contain.
    // Before this guard the verb issued `revise` there.
    const automation = boot();
    await automation.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd7', amount: 3 }, userId: 'submitter',
    } as never);
    const rev = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    await service.sendBack(rev.id, { actorId: 'u1', comment: 'fix it' } as any, SYSTEM_CTX);
    expect((await rowOf(rev.id)).status, 'the row is `returned`').toBe('returned');

    const parked = await automation.listSuspendedRunsDurable();
    expect(parked.find(r => r.runId === rev.flow_run_id)?.nodeId,
      'the run is parked at the revise window, not at the approval node').toBe('wait_revision');

    const refusedNode = await service.continueRestoredRun(rev.id).then(() => null, (e: Error) => e);
    // ⚠️ The message must name the node the send-back was ISSUED FROM, which is
    // the approval node — not merely "this request's own node", a phrase that
    // was wrong for the one signal issued from somewhere else (population (c)).
    expect(refusedNode?.message).toMatch(
      /is parked at node 'wait_revision', but the send-back on request .* was issued from its own approval node 'review'/,
    );
    const rounds = await data.find('sys_approval_request', { where: { flow_run_id: rev.flow_run_id } });
    expect(rounds, '⭐ no new pending round was opened').toHaveLength(1);

    // POPULATION (b) — GUARD 1, a plain RETRY of the verb, driven end to end
    // through its own designed flow. This is the ordinary shape of using an
    // operator tool, not a hostile construction: the first call consumes the
    // re-armed pause and the run advances to the NEXT approval node; a second
    // call must not walk that node's pending pause.
    //
    // ⚠️ This replaces a construction that never reached guards 1–3 at all: it
    // set `rejectBranchThrows` for a flow with no `mark_rejected` node, never
    // decided anything, restored a suspension that was never consumed, and then
    // asserted a refusal that was only `request is pending`. It passed on every
    // input — a pin whose condition is unreachable is worse than no pin. The
    // strand below is real, and the lever that produces it is asserted consumed.
    const second = boot();
    await second.execute('two_step', {
      object: 'crm_deal', record: { id: 'd8', amount: 4 }, userId: 'submitter',
    } as never);
    const r1 = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    expect(r1.flow_node_id, 'parked at the FIRST approval node').toBe('a1');

    // Strand a1's approve continuation: the resume walks the approve edge into
    // `a2`, whose executor opens round 2 by inserting a request — and that
    // insert fails, once.
    data.failNextInsert = 'sys_approval_request';
    const strand = await service
      .decide(r1.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(strand?.message, 'a REAL strand, the state this verb exists to repair').toMatch(/^RESUME_FAILED/);
    expect(strandedDecisionDetails(strand)?.repairable).toBe(true);
    expect(data.failNextInsert, 'the injected failure actually fired and was consumed').toBeUndefined();
    expect(await second.hasSuspendedRun(r1.flow_run_id), 'the suspension was consumed by the resume').toBe(false);
    expect(await data.find('sys_approval_request', { where: { flow_run_id: r1.flow_run_id } }),
      'round 2 never opened — the insert is what failed').toHaveLength(1);

    const rearmed = await second.restoreConsumedSuspension(r1.flow_run_id, { requestedBy: 'ops' });
    expect(rearmed.restored, 'the pause is back at a1').toBe(true);

    // ── The FIRST call is ASSERTED, never discarded. Discarding it is what hid
    // the previous version of this pin: a rejected promise assigned to a name
    // nothing reads is indistinguishable from a resolved one.
    const first = await service.continueRestoredRun(r1.id, { requestedBy: 'ops' });
    expect(first.resumed, '⭐ the first call is the one that must work').toBe(true);
    expect(first.source, 'the failing door journalled the signal it was carrying').toBe('journal');
    expect(first.decision).toBe('approve');
    const round2 = (await data.find('sys_approval_request', {
      where: { flow_run_id: r1.flow_run_id, status: 'pending' },
    }))[0];
    expect(round2?.flow_node_id, 'the run advanced to the SECOND approval node').toBe('a2');
    expect((await second.listSuspendedRunsDurable()).find(r => r.runId === r1.flow_run_id)?.nodeId,
      'and parked there — a live pause that is NOT r1\'s').toBe('a2');

    // ── The RETRY. r1 is terminal and superseded; a2's pause is somebody
    // else's. Guard 1 refuses before the pause is ever read.
    const retry = await service.continueRestoredRun(r1.id).then(() => null, (e: Error) => e);
    expect(retry?.message, 'guard 1, reached by an ordinary retry')
      .toBe('INVALID_STATE: a newer approval request supersedes this one');
    expect((await rowOf(round2.id)).status, '⭐ a2 is STILL pending — nothing decided it').toBe('pending');
    expect(marks, 'and no downstream branch ran').toEqual([]);
    expect(await second.hasSuspendedRun(r1.flow_run_id), 'the run is still parked, not completed').toBe(true);
  });

  it('PIN 8 — B2: a stranded resubmit is replayed as a resubmit, end to end, and `recalled` is refused', async () => {
    // POPULATION (a) — the DISCRIMINATOR ALONE, at `resolveRecordedContinuation`.
    // ⚠️ States its own population: this leg proves only that the rebuild picks
    // `resubmit` over `revise`. It does NOT prove the verb reaches that code —
    // populations (d) and (e) below are the legs through `continueRestoredRun`
    // end to end, and they exist because this leg was green while guard 3
    // refused every real caller before the resolver's answer was ever acted on.
    //
    // A `returned` row whose LAST continuation was a resubmit, with the journal
    // removed to force the rebuild path — the pre-ship population. One status
    // writer, two issuers; rebuilding both as `revise` sent a stranded resubmit
    // down the wrong edge, and the engine's unmatched-label fallback (#4414)
    // let it proceed rather than fail loudly.
    const automation = boot();
    await automation.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd6', amount: 2 }, userId: 'submitter',
    } as never);
    const req = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX);
    // The row is `returned`; record the resubmit action the real door writes.
    await data.insert('sys_approval_action', {
      id: 'aact_resub_1', request_id: req.id, action: 'resubmit', step_index: 0,
    });
    const rebuilt = await (service as any).resolveRecordedContinuation(
      (await data.find('sys_approval_request', { where: { id: req.id } }))[0], req.id,
    );
    expect(rebuilt.source).toBe('reconstructed');
    expect(rebuilt.signal.decision, '⭐ resubmit, NOT revise').toBe('resubmit');
    expect(rebuilt.signal.branchLabel).toBe('resubmit');
    expect(rebuilt.signal.output).toEqual({ resubmitted: true, requestId: req.id });

    // POPULATION (b): the same row with NO resubmit action row rebuilds as the
    // send-back — the reverse control that keeps (a) from being a constant.
    // Resolver-level like (a); end to end this shape is refused by guard 3, and
    // that refusal is PIN 7(a).
    const other = boot();
    await other.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd5', amount: 1 }, userId: 'submitter',
    } as never);
    const req2 = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    await service.sendBack(req2.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX);
    const rebuilt2 = await (service as any).resolveRecordedContinuation(
      (await data.find('sys_approval_request', { where: { id: req2.id } }))[0], req2.id,
    );
    expect(rebuilt2.signal.decision, 'no resubmit row ⇒ the send-back').toBe('revise');
    expect(rebuilt2.signal.branchLabel).toBe('revise');

    // POPULATION (c): `recalled` with no journal is REFUSED, not guessed —
    // two status writers, three behaviours, two issuing no continuation.
    const recalledRow = { id: 'areq_r', status: 'recalled', flow_run_id: 'run_r', flow_node_id: 'review', node_config_json: '{}' };
    const refused = await (service as any).resolveRecordedContinuation(recalledRow, 'areq_r')
      .then(() => null, (e: Error) => e);
    expect(refused?.message).toMatch(/is 'recalled' and carries no journalled continuation/);
    expect(refused?.message, 'and it names what the operator can do instead').toMatch(/cancelRun/);

    // ── POPULATION (d) — THE WHOLE PATH, journal leg. A resubmit that stranded,
    // restored, and re-issued through `continueRestoredRun` itself.
    //
    // ⭐ This is the leg guard 3 used to refuse. A resubmit is issued from the
    // revise window, so the pause it strands on — and the pause the restore
    // re-arms — is at `wait_revision`, while the row's `flow_node_id` still
    // reads the approval node `review`. Comparing the parked node against the
    // row's own node refused this, and told the operator the pause was not this
    // request's when it was exactly this request's.
    const live = boot();
    await live.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd9', amount: 9 }, userId: 'submitter',
    } as never);
    // ⚠️ Selected by record, not by "the first pending row": earlier populations
    // in this pin leave their own pending rounds in the shared table, and the
    // bare status filter picked one of THOSE — a run belonging to an engine no
    // longer attached, which failed as `RESUME_TARGET_LOST` rather than as
    // anything about this leg.
    const rq = (await data.find('sys_approval_request', { where: { record_id: 'd9', status: 'pending' } }))[0];
    expect(rq?.flow_node_id, 'this leg owns its own run').toBe('review');
    await service.sendBack(rq.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX);
    expect((await live.listSuspendedRunsDurable()).find(r => r.runId === rq.flow_run_id)?.nodeId,
      'the send-back parked the run at the revise window').toBe('wait_revision');

    // Strand the resubmit: the back-edge re-enters `review`, whose executor
    // opens round 2 by inserting a request — fail that insert, once.
    data.failNextInsert = 'sys_approval_request';
    const strandedResubmit = await service
      .resubmit(rq.id, { actorId: 'submitter' } as any, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(strandedResubmit?.message, 'a real stranded resubmit').toMatch(/^RESUME_FAILED/);
    expect(strandedDecisionDetails(strandedResubmit)?.repairable).toBe(true);
    expect(data.failNextInsert, 'the injected failure fired and was consumed').toBeUndefined();

    const rearmed = await live.restoreConsumedSuspension(rq.flow_run_id, { requestedBy: 'ops' });
    expect(rearmed.restored).toBe(true);
    expect((await live.listSuspendedRunsDurable()).find(r => r.runId === rq.flow_run_id)?.nodeId,
      '⭐ re-armed at the revise window').toBe('wait_revision');
    expect((await rowOf(rq.id)).flow_node_id,
      '⭐ while the row still records the approval node — the two differ, by construction').toBe('review');

    const replayed = await service.continueRestoredRun(rq.id, { requestedBy: 'ops' });
    expect(replayed.resumed, '⭐ guard 3 admits it, because it asks where a RESUBMIT is issued from').toBe(true);
    expect(replayed.source, 'the failing door journalled the literal signal').toBe('journal');
    expect(replayed.decision).toBe('resubmit');
    expect(replayed.branchLabel).toBe('resubmit');
    expect(await data.find('sys_approval_request', { where: { flow_run_id: rq.flow_run_id } }),
      'round 2 opened — the back-edge was walked as a resubmit').toHaveLength(2);
    expect((await live.listSuspendedRunsDurable()).find(r => r.runId === rq.flow_run_id)?.nodeId,
      'and the run is parked back at the approval node').toBe('review');

    // ── POPULATION (e) — THE WHOLE PATH, rebuild leg: the same shape with the
    // journal stripped, which is what a run stranded BEFORE this shipped looks
    // like. This is the population the card names, and it is the one (a) was
    // cited for while nothing exercised it end to end.
    const pre = boot();
    await pre.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd10', amount: 10 }, userId: 'submitter',
    } as never);
    const rq2 = (await data.find('sys_approval_request', { where: { record_id: 'd10', status: 'pending' } }))[0];
    expect(rq2?.flow_node_id, 'this leg owns its own run').toBe('review');
    await service.sendBack(rq2.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX);
    data.failNextInsert = 'sys_approval_request';
    await service.resubmit(rq2.id, { actorId: 'submitter' } as any, SYSTEM_CTX)
      .then(() => null, () => null);
    expect(data.failNextInsert, 'the injected failure fired').toBeUndefined();
    await pre.restoreConsumedSuspension(rq2.flow_run_id, { requestedBy: 'ops' });

    const preConfig = JSON.parse((await rowOf(rq2.id)).node_config_json);
    expect(preConfig.__strandedContinuation, 'the door DID journal it — this leg removes it on purpose').toBeTruthy();
    delete preConfig.__strandedContinuation;
    await data.update('sys_approval_request', {
      id: rq2.id, node_config_json: JSON.stringify(preConfig),
    }, { context: SYSTEM_CTX });

    const rebuiltRun = await service.continueRestoredRun(rq2.id, { requestedBy: 'ops' });
    expect(rebuiltRun.source, 'no journal — rebuilt from the resubmit action row').toBe('reconstructed');
    expect(rebuiltRun.resumed, '⭐ and the rebuild is ACTED ON, not merely computed').toBe(true);
    expect(rebuiltRun.decision).toBe('resubmit');
    expect(await data.find('sys_approval_request', { where: { flow_run_id: rq2.flow_run_id } }),
      'round 2 opened on the rebuild path too').toHaveLength(2);
  });

  it('PIN 4 — REVERSE CONTROLS: it refuses when there is no re-armed pause to continue', async () => {
    const automation = boot();

    // (a) A healthy decision. The run completed; there is nothing to continue,
    // and this must NOT re-run the branch a second time.
    const healthy = await park(automation);
    await service.decide(healthy.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u1' }, SYSTEM_CTX);
    expect(marks).toEqual(['mark_rejected']);
    const noPause = await service.continueRestoredRun(healthy.id).then(() => null, (e: Error) => e);
    expect(noPause?.message).toMatch(/is not suspended/);
    // ⭐ The point of the refusal: the branch did not run twice.
    expect(marks, 'a completed run must not be walked again').toEqual(['mark_rejected']);

    // (b) Stranded but NOT restored — the operator skipped the restore, and the
    // refusal has to name the step they missed rather than fail obscurely.
    rejectBranchThrows = DOWNSTREAM_FAILURE;
    const stranded = await park(automation);
    await service.decide(stranded.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u1' }, SYSTEM_CTX)
      .then(() => null, () => null);
    const notRestored = await service.continueRestoredRun(stranded.id)
      .then(() => null, (e: Error) => e);
    expect(notRestored?.message).toMatch(/restoreConsumedSuspension/);

    // (c) A pending request has no recorded outcome to replay — `decide` is its
    // continuation, and this verb must not become a second way in.
    const pending = await park(automation);
    const stillPending = await service.continueRestoredRun(pending.id)
      .then(() => null, (e: Error) => e);
    expect(stillPending?.message).toMatch(/^INVALID_STATE: request is pending/);

    // (d) Unknown request.
    const missing = await service.continueRestoredRun('areq_nope').then(() => null, (e: Error) => e);
    expect(missing?.message).toBe('REQUEST_NOT_FOUND: areq_nope');
  });


  it('PIN 9 — a journal the row\'s status can no longer have issued is REFUSED, not replayed', async () => {
    // ⭐ THE CLASS: the journal records what the LAST FAILED resume was
    // carrying. Nothing rewrites it when a later door moves the row on, and it
    // was returned before `raw.status` was looked at — so a stale signal
    // outlived the state that issued it and got replayed onto a re-armed pause.
    //
    // ⛔ Neither limb below needs an injected failure beyond the strand itself.
    // The recall is a REAL recall answering ordinarily: `cancelRun` on an
    // already-stranded run answers `false`, so the row is marked `recalled`,
    // the run stays parked, and `recall` returns `resumed: false` with no
    // `resumeError`. Every step is an ordinary operator or submitter action.

    // ── POPULATION (a) — P6b-ii. A stranded RESUBMIT, then a recall.
    // ⚠️ SCOPE, measured rather than assumed. This limb is NEWLY ADMITTED by
    // the signal-aware guard 3 of this revision: driven against the PREVIOUS
    // revision of this file (blob 8514677bd) and against a mutation that
    // removes only the signal-awareness, it is refused by guard 3 instead —
    // "parked at node 'wait_revision' … issued from its own approval node
    // 'review'". ⛔ That makes the signal-awareness the thing that EXPOSED it,
    // not the thing that causes it: the stale journal was always being returned
    // before the row's status was read, and widening guard 3 merely stopped
    // being the accident that hid it. Which is why the check lives at the
    // journal — and why removing the signal-awareness does NOT red this pin:
    // the compatibility check refuses first, before guard 3 is reached. The
    // reverse control that fires here is disabling the check itself; with it
    // disabled this assertion reds, because the verb resumes instead.
    const live = boot();
    await live.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd11', amount: 11 }, userId: 'submitter',
    } as never);
    const rq = (await data.find('sys_approval_request', { where: { record_id: 'd11', status: 'pending' } }))[0];
    expect(rq?.flow_node_id, 'this leg owns its own run').toBe('review');
    await service.sendBack(rq.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX);
    data.failNextInsert = 'sys_approval_request';
    const strandedResubmit = await service
      .resubmit(rq.id, { actorId: 'submitter' } as any, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(strandedResubmit?.message, 'a REAL stranded resubmit').toMatch(/^RESUME_FAILED/);
    expect(data.failNextInsert, 'the injected failure fired and was consumed').toBeUndefined();
    expect(JSON.parse((await rowOf(rq.id)).node_config_json).__strandedContinuation?.decision,
      'the door journalled `resubmit`').toBe('resubmit');

    // The recall: no lever, no injected failure — the real door on a stranded run.
    const recalled = await service.recall(rq.id, { actorId: 'submitter', reason: 'withdrawn' } as any, SYSTEM_CTX);
    expect(recalled.resumed, 'cancelRun on an already-stranded run answers false').toBe(false);
    expect((recalled as any).resumeError, 'and it is not an error path').toBeUndefined();
    expect((await rowOf(rq.id)).status, 'the row is withdrawn').toBe('recalled');

    const rearmed = await live.restoreConsumedSuspension(rq.flow_run_id, { requestedBy: 'ops' });
    expect(rearmed.restored, 'the restore succeeds — it knows nothing about the recall').toBe(true);
    expect((await live.listSuspendedRunsDurable()).find(r => r.runId === rq.flow_run_id)?.nodeId,
      're-armed at the revise window, which is exactly where a resubmit is issued from').toBe('wait_revision');

    const refusedStale = await service.continueRestoredRun(rq.id, { requestedBy: 'ops' })
      .then(() => null, (e: Error) => e);
    expect(refusedStale?.message,
      '⭐ the stale `resubmit` is refused because a `recalled` row cannot have issued it').toMatch(
      /is 'recalled' and its journalled continuation is the resubmit, which a 'recalled' request cannot have issued/,
    );
    expect(refusedStale?.message, 'and it names what the operator can do instead').toMatch(/cancelRun/);
    expect(await data.find('sys_approval_request', { where: { flow_run_id: rq.flow_run_id } }),
      '⭐ NO fresh pending round was opened on a withdrawn request').toHaveLength(1);
    expect((await live.listSuspendedRunsDurable()).find(r => r.runId === rq.flow_run_id)?.nodeId,
      'and the pause is intact, still cancellable').toBe('wait_revision');

    // ── POPULATION (b) — P6c-ii, the revise sibling. A stranded SEND-BACK, then
    // a recall. ⚠️ This limb PREDATES the widening: measured admitted at the
    // previous revision of this file and under M8 as well, so it is not
    // guard 3's doing and no change to guard 3 could have closed it.
    const other = boot();
    let reviseThrowArmed = true;
    other.registerNodeExecutor({
      type: APPROVAL_REVISE_NODE_TYPE,
      async execute() {
        if (reviseThrowArmed) { reviseThrowArmed = false; throw new Error('revise window unavailable'); }
        return { success: true };
      },
    } as never);
    await other.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd12', amount: 12 }, userId: 'submitter',
    } as never);
    const rq2 = (await data.find('sys_approval_request', { where: { record_id: 'd12', status: 'pending' } }))[0];
    const strandedSendBack = await service
      .sendBack(rq2.id, { actorId: 'u1', comment: 'redo' } as any, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(strandedSendBack?.message, 'a REAL stranded send-back').toMatch(/^RESUME_FAILED/);
    expect(reviseThrowArmed, 'the one-shot throw fired and was consumed').toBe(false);
    // Put the real revise-window executor back: the throw was the strand, not
    // the fixture — the replay under test must meet a working window.
    registerApprovalReviseNode(other as any, noopLogger as any);
    expect((await rowOf(rq2.id)).status, 'the send-back landed on the row').toBe('returned');
    expect(JSON.parse((await rowOf(rq2.id)).node_config_json).__strandedContinuation?.decision,
      'the door journalled `revise`').toBe('revise');

    const recalled2 = await service.recall(rq2.id, { actorId: 'submitter', reason: 'withdrawn' } as any, SYSTEM_CTX);
    expect(recalled2.resumed).toBe(false);
    expect((await rowOf(rq2.id)).status).toBe('recalled');
    await other.restoreConsumedSuspension(rq2.flow_run_id, { requestedBy: 'ops' });
    expect((await other.listSuspendedRunsDurable()).find(r => r.runId === rq2.flow_run_id)?.nodeId,
      're-armed at the approval node — which IS where a send-back is issued from, so guard 3 admits it')
      .toBe('review');

    const refusedStale2 = await service.continueRestoredRun(rq2.id, { requestedBy: 'ops' })
      .then(() => null, (e: Error) => e);
    expect(refusedStale2?.message,
      '⭐ the stale `revise` is refused for the same reason, one signal over').toMatch(
      /is 'recalled' and its journalled continuation is the revise, which a 'recalled' request cannot have issued/,
    );
    expect((await other.listSuspendedRunsDurable()).find(r => r.runId === rq2.flow_run_id)?.nodeId,
      '⭐ the run was NOT walked into the revise window for a withdrawn request').toBe('review');

    // ── POPULATION (c) — THE COMPATIBLE CONTROL, and it is what keeps (a)/(b)
    // from being "a `recalled` row is refused". A recall taken on a PENDING
    // request resumes down `reject`; strand that resume and the journal reads
    // `recall` on a `recalled` row — the one continuation that status CAN have
    // issued. It must still replay, or the new check has silently retired the
    // journal-recoverable recall the previous round measured and shipped.
    const third = boot();
    rejectBranchThrows = DOWNSTREAM_FAILURE;
    const req3 = await park(third);
    // ⚠️ `recall` does not THROW its strand — it reports through `resumeError`
    // and returns (the withdrawal is durable either way). Asserting a throw
    // here measured nothing; the strand is the `resumeError` plus a consumed
    // suspension, and both are asserted.
    const strandedRecall = await service
      .recall(req3.id, { actorId: 'submitter', reason: 'withdrawn' } as any, SYSTEM_CTX);
    expect(strandedRecall.resumed, 'the resume down `reject` failed').toBe(false);
    expect(strandedRecall.resumeError, 'a REAL stranded recall, reported not thrown')
      .toContain(DOWNSTREAM_FAILURE);
    expect(await third.hasSuspendedRun(req3.flow_run_id),
      'the suspension was consumed by the failed resume').toBe(false);
    expect((await rowOf(req3.id)).status).toBe('recalled');
    expect(JSON.parse((await rowOf(req3.id)).node_config_json).__strandedContinuation?.decision,
      'the door journalled `recall`').toBe('recall');
    await third.restoreConsumedSuspension(req3.flow_run_id, { requestedBy: 'ops' });

    rejectBranchThrows = undefined;
    marks.length = 0;
    const replayed = await service.continueRestoredRun(req3.id, { requestedBy: 'ops' });
    expect(replayed.resumed, '⭐ a COMPATIBLE journal still replays — the check gates, it does not blanket-refuse')
      .toBe(true);
    expect(replayed.source).toBe('journal');
    expect(replayed.decision).toBe('recall');
    expect(marks, 'and the reject branch it was carrying actually ran').toEqual(['mark_rejected']);
  });

  it('PIN 5 — with no journal it rebuilds the signal, and refuses the one shape it cannot', async () => {
    const automation = boot();
    const req = await strandThenRestore(automation);

    // A run stranded by a build WITHOUT the journal — the population the card
    // was filed for ("the runs already in this state"). Simulated by removing
    // the stash the door just wrote, which is exactly what such a row looks like.
    const stashed = await rowOf(req.id);
    const config = JSON.parse(stashed.node_config_json);
    expect(config.__strandedContinuation, 'the door DID journal it — this pin removes it on purpose')
      .toBeTruthy();
    delete config.__strandedContinuation;
    await data.update('sys_approval_request', {
      id: req.id, node_config_json: JSON.stringify(config),
    }, { context: SYSTEM_CTX });

    rejectBranchThrows = undefined;
    const out = await service.continueRestoredRun(req.id);
    expect(out.source, 'rebuilt from the recorded outcome, and it says so').toBe('reconstructed');
    expect(out.resumed).toBe(true);
    expect(out.decision).toBe('reject');
    expect(marks).toEqual(['mark_rejected']);

    // ── The shape the rebuild REFUSES rather than guesses. A `rejected` row
    // that also carries a `revise` action may be ADR-0044's revision-limit
    // auto-rejection, whose original resume carried `autoRejected: true`.
    // Replaying it as a plain rejection would hand the flow a payload it never
    // had — so with no journal to consult, this refuses.
    const second = boot();
    rejectBranchThrows = DOWNSTREAM_FAILURE;
    const amb = await park(second);
    await service.decide(amb.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u1' }, SYSTEM_CTX)
      .then(() => null, () => null);
    await second.restoreConsumedSuspension(amb.flow_run_id);
    const ambRow = await rowOf(amb.id);
    const ambConfig = JSON.parse(ambRow.node_config_json);
    delete ambConfig.__strandedContinuation;
    await data.update('sys_approval_request', {
      id: amb.id, node_config_json: JSON.stringify(ambConfig),
    }, { context: SYSTEM_CTX });
    await data.insert('sys_approval_action', {
      id: 'aact_revise_x', request_id: amb.id, action: 'revise', step_index: 0,
    });

    const ambiguous = await service.continueRestoredRun(amb.id).then(() => null, (e: Error) => e);
    expect(ambiguous?.message).toMatch(/cannot tell a decided rejection from an ADR-0044/);
    // ⛔ And it refused by NOT resuming — the run is still parked, still repairable.
    expect(await second.hasSuspendedRun(amb.flow_run_id)).toBe(true);
  });
});

/**
 * Ruling A on `FlowSchema.runAs` — the decider rides the decision hand-off.
 *
 * 「the human whose act is running this segment: the trigger user until a
 * human decision, the decider after it」. `decide` hands the engine the person
 * who decided (the same person the verdict mirror writes as) on the
 * service-stamped resume signal, and the engine runs a `runAs: 'user'` flow's
 * nodes after the decision as them, with their own resolved grants. The SLA
 * sweep's auto-decision vouches for nobody, so it names no decider. And the
 * decider is journalled with a stranded continuation, so the repair replay
 * (#15389, this file's subject) continues as the person who decided — never
 * falling back to the run's trigger user.
 *
 * Read on the run's own data context, `resolveRunDataContext(context)`: the
 * envelope every CRUD node hands ObjectQL. The engine-side switch, and the
 * attribution on a real stack, are pinned in `service-automation`'s
 * `resume-decider-identity.integration.test.ts`.
 */
describe('ruling A — a decision resumes the run as the person who decided', () => {
  const DECIDER_CTX = { userId: 'u1', isSystem: false, positions: [], permissions: [] } as any;
  const GRANTS: Record<string, { positions: string[]; permissions: string[] }> = {
    submitter: { positions: ['sales_rep'], permissions: ['deal_rep'] },
    u1: { positions: ['sales_manager'], permissions: ['deal_manager'] },
  };
  /** start → before → approval ─approve→ after_approve / ─reject→ after_reject → end */
  const WHO_FLOW = {
    name: 'who_flow', label: 'Who Flow', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'before', type: 'whoami', label: 'Before' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }] } },
      { id: 'after_approve', type: 'whoami', label: 'After approve' },
      { id: 'after_reject', type: 'whoami', label: 'After reject' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'before' },
      { id: 'e2', source: 'before', target: 'review' },
      { id: 'e3', source: 'review', target: 'after_approve', label: 'approve' },
      { id: 'e4', source: 'review', target: 'after_reject', label: 'reject' },
      { id: 'e5', source: 'after_approve', target: 'end' },
      { id: 'e6', source: 'after_reject', target: 'end' },
    ],
  };

  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  let seen: Record<string, { userId?: string; permissions?: string[]; isSystem?: boolean; impersonatedBy?: string; agentChain?: unknown }>;
  let rejectThrowsOnce: boolean;

  function boot() {
    const automation = new AutomationEngine(noopLogger as any, new InMemorySuspendedRunStore());
    automation.setUserGrantsResolver(async (userId) => GRANTS[userId]);
    registerApprovalNode(automation, service, noopLogger as any);
    automation.registerNodeExecutor({
      type: 'whoami',
      async execute(node: any, _vars: any, context: any) {
        if (node.id === 'after_reject' && rejectThrowsOnce) {
          rejectThrowsOnce = false;
          throw new Error(DOWNSTREAM_FAILURE);
        }
        const ctx = resolveRunDataContext(context);
        seen[node.id] = {
          userId: ctx?.userId, permissions: ctx?.permissions,
          ...(ctx?.isSystem ? { isSystem: true } : {}),
          // Present only on a write the audit writer would stamp `impersonated_by`.
          ...((ctx as any)?.impersonatedBy !== undefined ? { impersonatedBy: (ctx as any).impersonatedBy } : {}),
          // [ADR-0165 D6] Present only on a write that carries an agent chain.
          ...((ctx as any)?.agentChain !== undefined ? { agentChain: (ctx as any).agentChain } : {}),
        };
        return { success: true };
      },
    } as never);
    automation.registerFlow('who_flow', WHO_FLOW as never);
    automation.registerFlow('who_flow_sys', { ...WHO_FLOW, name: 'who_flow_sys', runAs: 'system' } as never);
    service.attachAutomation(automation);
    return automation;
  }

  beforeEach(() => {
    seen = {}; rejectThrowsOnce = false;
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
  });

  const rowOf = async (id: string) =>
    (await data.find('sys_approval_request', { where: { id } }))[0];

  async function parked(automation: AutomationEngine, flow = 'who_flow') {
    await automation.execute(flow, {
      object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter',
    } as never);
    expect(seen.before, 'the nodes before the decision run as the submitter').toEqual(flow === 'who_flow'
      ? { userId: 'submitter', permissions: ['deal_rep'] }
      : { userId: 'submitter', isSystem: true });
    return (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  }

  it.each(['approve', 'reject'] as const)('%s: the nodes after the decision run as the decider, with the decider\'s grants', async (decision) => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.decide(req.id, { decision, actorId: 'u1', comment: decision }, DECIDER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen[`after_${decision}`]).toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });

  it.each(['approve', 'reject'] as const)("runAs:'system' %s: the nodes after the decision keep their elevation and carry the decider as their attribution user (ruling 6267719791 Q1 A)", async (decision) => {
    const automation = boot();
    const req = await parked(automation, 'who_flow_sys');
    const out = await service.decide(req.id, { decision, actorId: 'u1', comment: decision }, DECIDER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen[`after_${decision}`]).toEqual({ userId: 'u1', isSystem: true });
  });

  it('CONTROL: an SLA auto-decision names no decider, so the run keeps the identity it had', async () => {
    const automation = boot();
    const req = await parked(automation);
    // The sweep's shape: a system context that vouches for nobody.
    const out = await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'SLA escalation' }, SYSTEM_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_approve).toEqual({ userId: 'submitter', permissions: ['deal_rep'] });
  });

  it('a stranded decision is replayed as the person who decided, not as the trigger user', async () => {
    const automation = boot();
    const req = await parked(automation);
    rejectThrowsOnce = true;
    const err = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, DECIDER_CTX)
      .then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^RESUME_FAILED/);
    // The journal carries the decider beside the signal it re-issues.
    const journal = JSON.parse((await rowOf(req.id)).node_config_json).__strandedContinuation;
    expect(journal).toMatchObject({ decision: 'reject', resumedBy: 'u1' });

    expect((await automation.restoreConsumedSuspension(req.flow_run_id)).restored).toBe(true);
    const out = await service.continueRestoredRun(req.id, { requestedBy: 'ops', reason: 'fixed the record' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(out.source).toBe('journal');
    expect(seen.after_reject, 'the replay fell back to the trigger user').toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });

  // #30851: an administrator impersonating the decider made THIS decision, so
  // the decider's segment names them; read off the decision request's context
  // (the session), never off the input.
  const IMPERSONATED_DECIDER_CTX = { ...DECIDER_CTX, impersonatedBy: 'adm' } as any;

  it.each(['approve', 'reject'] as const)('%s while impersonated: the nodes after the decision carry the administrator beside the decider', async (decision) => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.decide(req.id, { decision, actorId: 'u1', comment: decision }, IMPERSONATED_DECIDER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen[`after_${decision}`]).toEqual({ userId: 'u1', permissions: ['deal_manager'], impersonatedBy: 'adm' });
  });

  it('CONTROL: an administrator named in the decision INPUT is not the session, and stamps nothing', async () => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.decide(
      req.id, { decision: 'approve', actorId: 'u1', comment: 'ok', impersonatedBy: 'forged' } as any, DECIDER_CTX,
    );
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_approve).toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });

  it('a stranded impersonated decision is replayed with the same administrator beside the decider', async () => {
    const automation = boot();
    const req = await parked(automation);
    rejectThrowsOnce = true;
    const err = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, IMPERSONATED_DECIDER_CTX)
      .then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^RESUME_FAILED/);
    const journal = JSON.parse((await rowOf(req.id)).node_config_json).__strandedContinuation;
    expect(journal).toMatchObject({ decision: 'reject', resumedBy: 'u1', impersonatedBy: 'adm' });

    expect((await automation.restoreConsumedSuspension(req.flow_run_id)).restored).toBe(true);
    const out = await service.continueRestoredRun(req.id, { requestedBy: 'ops', reason: 'fixed the record' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_reject).toEqual({ userId: 'u1', permissions: ['deal_manager'], impersonatedBy: 'adm' });
  });

  // [ADR-0090 D10] A decision a delegated agent makes moves the run to a
  // segment bounded as that delegation: the ceiling, read off the decision
  // request's own context, never the decider's own grants.
  const DELEGATED_DECIDER_CTX = {
    ...DECIDER_CTX, principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' },
    performedBy: { clientId: 'client_u1' }, positions: [], permissions: ['mcp_agent_data_write'],
  } as any;

  it.each(['approve', 'reject'] as const)('%s through a delegated agent: the nodes after the decision run on the agent\'s ceiling', async (decision) => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.decide(req.id, { decision, actorId: 'u1', comment: decision }, DELEGATED_DECIDER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen[`after_${decision}`]).toEqual({ userId: 'u1', permissions: ['mcp_agent_data_write'] });
  });

  it('a stranded delegated decision is replayed bounded as the same delegation', async () => {
    const automation = boot();
    const req = await parked(automation);
    rejectThrowsOnce = true;
    const err = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, DELEGATED_DECIDER_CTX)
      .then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^RESUME_FAILED/);
    const journal = JSON.parse((await rowOf(req.id)).node_config_json).__strandedContinuation;
    expect(journal).toMatchObject({
      decision: 'reject', resumedBy: 'u1', onBehalfOf: { userId: 'u1' }, performedBy: { clientId: 'client_u1' }, permissions: ['mcp_agent_data_write'],
    });

    expect((await automation.restoreConsumedSuspension(req.flow_run_id)).restored).toBe(true);
    const out = await service.continueRestoredRun(req.id, { requestedBy: 'ops', reason: 'fixed the record' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_reject).toEqual({ userId: 'u1', permissions: ['mcp_agent_data_write'] });
  });

  it('CONTROL: a delegation named in the decision INPUT is not the session, and bounds nothing', async () => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.decide(
      req.id, { decision: 'approve', actorId: 'u1', comment: 'ok', onBehalfOf: { userId: 'u1' }, permissions: [] } as any, DECIDER_CTX,
    );
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_approve).toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });

  // [ADR-0165 D6] The door's credential rides the hand-off beside the
  // decider: a session's decision ends the run's agent chain, a key's keeps
  // it, and an unmarked context (the door said nothing) keeps it.
  const CHAIN = { rootRunId: 'run_0', runId: 'run_1', agentId: 'deal_scorer', length: 1 };
  const marked = (ctx: any, credential: 'session' | 'action_link' | 'api_key') => ({ ...ctx, [APPROVAL_DECIDER_CREDENTIAL]: credential });

  async function parkedWithChain(automation: AutomationEngine) {
    await automation.execute('who_flow', {
      object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter', agentChain: { ...CHAIN },
    } as never);
    expect(seen.before?.agentChain, 'premise: the run carries the chain before the decision').toEqual(CHAIN);
    return (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  }

  it.each(['approve', 'reject'] as const)('[ADR-0165 D6] %s in a signed-in session ends the agent chain: the decider\'s segment carries none', async (decision) => {
    const automation = boot();
    const req = await parkedWithChain(automation);
    const out = await service.decide(req.id, { decision, actorId: 'u1', comment: decision }, marked(DECIDER_CTX, 'session'));
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen[`after_${decision}`]).toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });

  it('[ADR-0165 D6] a decision made with an API key keeps the agent chain', async () => {
    const automation = boot();
    const req = await parkedWithChain(automation);
    await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, marked(DECIDER_CTX, 'api_key'));
    expect(seen.after_approve).toEqual({ userId: 'u1', permissions: ['deal_manager'], agentChain: CHAIN });
  });

  it('[ADR-0165 D6] CONTROL: a context the door did not mark keeps the chain, and so does a delegated agent\'s session-marked decision', async () => {
    const a = boot();
    const r1 = await parkedWithChain(a);
    await service.decide(r1.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, DECIDER_CTX);
    expect(seen.after_approve?.agentChain).toEqual(CHAIN);

    seen = {};
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
    const b = boot();
    const r2 = await parkedWithChain(b);
    await service.decide(r2.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, marked(DELEGATED_DECIDER_CTX, 'session'));
    expect(seen.after_approve?.agentChain).toEqual(CHAIN);
  });

  it('[ADR-0165 D6] a credential named in the decision INPUT is not the door\'s, and ends nothing', async () => {
    const automation = boot();
    const req = await parkedWithChain(automation);
    await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'ok', deciderCredential: 'session' } as any, DECIDER_CTX);
    expect(seen.after_approve?.agentChain).toEqual(CHAIN);
  });

  it('[ADR-0165 D6] a stranded session decision is replayed ending the chain, as the decision did', async () => {
    const automation = boot();
    const req = await parkedWithChain(automation);
    rejectThrowsOnce = true;
    const err = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, marked(DECIDER_CTX, 'session'))
      .then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^RESUME_FAILED/);
    const journal = JSON.parse((await rowOf(req.id)).node_config_json).__strandedContinuation;
    expect(journal).toMatchObject({ decision: 'reject', resumedBy: 'u1', deciderCredential: 'session' });
    expect((await automation.restoreConsumedSuspension(req.flow_run_id)).restored).toBe(true);
    const out = await service.continueRestoredRun(req.id, { requestedBy: 'ops', reason: 'fixed the record' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_reject).toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });
});

/**
 * GUARD 3 proves where the run is parked past the first page of parked runs
 * (#28271).
 *
 * It used to find the run in `listSuspendedRunsDurable()`. A DB-backed store
 * lists one 1000-row page of `paused` rows in driver order, and a process adds
 * only what it parked itself. So when another process (a replica, or this one
 * before a restart) parked the run behind more than 1000 others, the run was
 * not on the listing, and every re-issue was refused with "parked at no node
 * this engine can see" — the retry the refusal promises read the same page.
 * Both replicas below share one store and one table set: `a` strands and
 * restores the run, `b` re-issues it.
 */
describe('#28271 — GUARD 3 reads where the run is parked by its id, not from one page', () => {
  let data: ReturnType<typeof makeFakeEngine>;
  let marks: string[];
  let rejectBranchThrows: string | undefined;
  let a: ReturnType<typeof wire>;
  let b: ReturnType<typeof wire>;

  /** One process: a real engine over `store`, the approval node, and its own approvals service. */
  function wire(store: ObjectStoreSuspendedRunStore) {
    const service = new ApprovalService({ engine: data as any, logger: noopLogger });
    const automation = new AutomationEngine(noopLogger as any, store);
    registerApprovalNode(automation, service, noopLogger as any);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any) {
        if (node.id === 'mark_rejected' && rejectBranchThrows) throw new Error(rejectBranchThrows);
        marks.push(node.id);
        return { success: true };
      },
    } as never);
    automation.registerFlow('deal_approval', DEAL_APPROVAL as never);
    automation.registerFlow('revise_flow', REVISE_FLOW as never);
    service.attachAutomation(automation);
    return { automation, service };
  }

  /** `count` parked runs of some other flow, stored ahead of everything this test parks. */
  const parkOthers = (count: number) => {
    const rows = data.tables.get('sys_automation_run') ?? (data.tables.set('sys_automation_run', []), data.tables.get('sys_automation_run')!);
    for (let i = 0; i < count; i++) {
      rows.push({ id: `other-${String(i).padStart(4, '0')}`, flow_name: 'other_flow', node_id: 'wait', status: 'paused' });
    }
  };

  /** `b`'s engine with one member taken away, everything else delegated. */
  const without = (member: string) => new Proxy(b.automation, {
    get(target, prop) {
      if (prop === member) return undefined;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  beforeEach(() => {
    marks = []; rejectBranchThrows = undefined;
    data = makeFakeEngine();
    const store = new ObjectStoreSuspendedRunStore(data as any, noopLogger as any);
    a = wire(store);
    b = wire(store);
  });

  const rowOf = async (id: string) =>
    (await data.find('sys_approval_request', { where: { id } }))[0];

  /** On `a`: park, strand a reject decision, and (unless told not to) re-arm its pause. */
  async function strandOnA({ restore = true } = {}) {
    await a.automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd1', amount: 100 }, userId: 'submitter',
    } as never);
    const req = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    rejectBranchThrows = DOWNSTREAM_FAILURE;
    const err = await a.service
      .decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^RESUME_FAILED/);
    if (restore) {
      expect((await a.automation.restoreConsumedSuspension(req.flow_run_id, { requestedBy: 'ops' })).restored).toBe(true);
    }
    rejectBranchThrows = undefined;
    return req;
  }

  it('past the first page, the pause another process re-armed is proved and the decision is re-issued', async () => {
    parkOthers(1000);
    const req = await strandOnA();
    // The premise: `b` holds nothing in memory, and the run is not on the page.
    expect(await b.automation.hasSuspendedRun(req.flow_run_id), 'the pause is back, in the store').toBe(true);
    expect((await b.automation.listSuspendedRunsDurable()).some(r => r.runId === req.flow_run_id),
      'and not on the listing\'s one page').toBe(false);

    const out = await b.service.continueRestoredRun(req.id, { requestedBy: 'ops', reason: 'record recreated' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(out.decision).toBe('reject');
    expect(out.source).toBe('journal');
    expect(marks, 'the reject branch ran').toEqual(['mark_rejected']);
    expect(await b.automation.hasSuspendedRun(req.flow_run_id), 'the continuation consumed the pause').toBe(false);
  });

  it('CONTROL: within the first page it is re-issued as before', async () => {
    parkOthers(998);
    const req = await strandOnA();
    expect((await b.automation.listSuspendedRunsDurable()).some(r => r.runId === req.flow_run_id)).toBe(true);

    const out = await b.service.continueRestoredRun(req.id, { requestedBy: 'ops' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(marks).toEqual(['mark_rejected']);
  });

  it('CONTROL: past the first page, a run parked at another node is still refused, and the refusal names that node', async () => {
    parkOthers(1000);
    await a.automation.execute('revise_flow', {
      object: 'crm_deal', record: { id: 'd7', amount: 3 }, userId: 'submitter',
    } as never);
    const rev = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    await a.service.sendBack(rev.id, { actorId: 'u1', comment: 'fix it' } as any, SYSTEM_CTX);
    expect((await rowOf(rev.id)).status).toBe('returned');

    const refused = await b.service.continueRestoredRun(rev.id).then(() => null, (e: Error) => e);
    expect(refused?.message).toMatch(
      /^INVALID_STATE: run '.*' is parked at node 'wait_revision', but the send-back on request .* was issued from its own approval node 'review'/,
    );
    expect(await data.find('sys_approval_request', { where: { flow_run_id: rev.flow_run_id } }),
      'no new pending round was opened').toHaveLength(1);
  });

  it('CONTROL: past the first page, a run that is not parked is still refused — by GUARD 3 too, where GUARD 2 cannot ask', async () => {
    parkOthers(1000);
    const req = await strandOnA({ restore: false });

    const byGuard2 = await b.service.continueRestoredRun(req.id).then(() => null, (e: Error) => e);
    expect(byGuard2?.message).toMatch(/is not suspended/);

    // An engine that cannot answer `hasSuspendedRun` skips GUARD 2; GUARD 3's
    // keyed read finds no pause and refuses.
    b.service.attachAutomation(without('hasSuspendedRun') as any);
    const byGuard3 = await b.service.continueRestoredRun(req.id).then(() => null, (e: Error) => e);
    expect(byGuard3?.message).toMatch(/^INVALID_STATE: run '.*' is parked at no node this engine can see/);
    expect(marks, 'nothing ran').toEqual([]);
  });

  it('CONTROL: an engine that cannot say where a run is parked is refused', async () => {
    const req = await strandOnA();
    b.service.attachAutomation(without('suspensionOf') as any);

    const refused = await b.service.continueRestoredRun(req.id).then(() => null, (e: Error) => e);
    expect(refused?.message).toMatch(/^INVALID_STATE: this automation engine cannot report WHERE run '.*' is parked \(no suspensionOf\)/);
    expect(marks, 'nothing ran').toEqual([]);
    expect(await b.automation.hasSuspendedRun(req.flow_run_id), 'the pause is left as it was').toBe(true);
  });
});

// [ADR-0090 D10] A continuation a delegated agent asks for runs as that
// delegation, or is refused: a submitter's recall or resubmit an agent asks
// for moves the run to a segment on the agent's ceiling, an approver's
// send-back an agent asks for is refused before anything is written, and a
// continuation the person asks for herself keeps the identity the run paused
// with.
describe('[ADR-0090 D10] a continuation a delegated agent asks for runs as that delegation, or is refused', () => {
  const GRANTS: Record<string, { positions: string[]; permissions: string[] }> = {
    submitter: { positions: ['sales_rep'], permissions: ['deal_rep'] },
    u1: { positions: ['sales_manager'], permissions: ['deal_manager'] },
  };
  const SUBMITTER_CTX = { userId: 'submitter', isSystem: false, positions: [], permissions: [] } as any;
  const APPROVER_CTX = { userId: 'u1', isSystem: false, positions: [], permissions: [] } as any;
  const delegated = (ctx: any) => ({
    ...ctx, principalKind: 'agent', onBehalfOf: { userId: ctx.userId, principalKind: 'human' },
    performedBy: { clientId: `client_${ctx.userId}` }, positions: [], permissions: ['mcp_agent_data_write'],
  }) as any;
  const IN_PERSON = { userId: 'submitter', permissions: ['deal_rep'] };
  const ON_THE_CEILING = { userId: 'submitter', permissions: ['mcp_agent_data_write'] };
  /** start → before → review ─approve→ after_approve / ─reject→ after_reject / ─revise→ rework ─resubmit→ after_resubmit ⟲ review */
  const LOOP_FLOW = {
    name: 'loop_flow', label: 'Loop Flow', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'before', type: 'whoami', label: 'Before' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }], maxRevisions: 3 } },
      { id: 'after_approve', type: 'whoami', label: 'After approve' },
      { id: 'after_reject', type: 'whoami', label: 'After reject' },
      { id: 'rework', type: APPROVAL_REVISE_NODE_TYPE, label: 'Rework' },
      { id: 'after_resubmit', type: 'whoami', label: 'After resubmit' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'before' },
      { id: 'e2', source: 'before', target: 'review' },
      { id: 'e3', source: 'review', target: 'after_approve', label: 'approve' },
      { id: 'e4', source: 'review', target: 'after_reject', label: 'reject' },
      { id: 'e5', source: 'review', target: 'rework', label: 'revise' },
      { id: 'e6', source: 'rework', target: 'after_resubmit', label: 'resubmit' },
      { id: 'e7', source: 'after_resubmit', target: 'review', type: 'back' },
      { id: 'e8', source: 'after_approve', target: 'end' },
      { id: 'e9', source: 'after_reject', target: 'end' },
    ],
  };

  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  let seen: Record<string, { userId?: string; permissions?: string[] }>;
  let rejectThrowsOnce: boolean;

  function boot() {
    const automation = new AutomationEngine(noopLogger as any, new InMemorySuspendedRunStore());
    automation.setUserGrantsResolver(async (userId) => GRANTS[userId]);
    registerApprovalNode(automation, service, noopLogger as any);
    registerApprovalReviseNode(automation, noopLogger as any);
    automation.registerNodeExecutor({
      type: 'whoami',
      async execute(node: any, _vars: any, context: any) {
        if (node.id === 'after_reject' && rejectThrowsOnce) {
          rejectThrowsOnce = false;
          throw new Error(DOWNSTREAM_FAILURE);
        }
        const ctx = resolveRunDataContext(context);
        seen[node.id] = { userId: ctx?.userId, permissions: ctx?.permissions };
        return { success: true };
      },
    } as never);
    automation.registerFlow('loop_flow', LOOP_FLOW as never);
    service.attachAutomation(automation);
    return automation;
  }

  beforeEach(() => {
    seen = {}; rejectThrowsOnce = false;
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
  });

  const rowOf = async (id: string) => (await data.find('sys_approval_request', { where: { id } }))[0];
  const actionsOf = async (id: string) => (await data.find('sys_approval_action', { where: { request_id: id } })).map((a: any) => a.action);

  async function parked(automation: AutomationEngine) {
    await automation.execute('loop_flow', { object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter' } as never);
    expect(seen.before, 'the nodes before the pause run as the submitter').toEqual(IN_PERSON);
    return (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  }
  /** Parked, then sent back by the approver herself: the request is `returned`, the run waits in its revise window. */
  async function returned(automation: AutomationEngine) {
    const req = await parked(automation);
    await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, APPROVER_CTX);
    expect((await rowOf(req.id)).status).toBe('returned');
    return req;
  }

  it('recall through a delegated agent: the nodes after the recall run on the agent\'s ceiling', async () => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.recall(req.id, { actorId: 'submitter' }, delegated(SUBMITTER_CTX));
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_reject).toEqual(ON_THE_CEILING);
  });

  // [#47181] Every door says which language its caller reads; the steps it runs
  // answer in it. A replay answers nobody, so no journal keeps one.
  it('every door hands the run the language of its caller, and the run keeps its own', async () => {
    const automation = boot();
    const asked: unknown[] = [];
    const resume = automation.resume.bind(automation);
    automation.resume = (runId, signal) => { asked.push([signal?.branchLabel, signal?.locale]); return resume(runId, signal); };
    const inChinese = <C extends object>(ctx: C) => ({ ...ctx, locale: 'zh-CN' }) as any;
    const pending = async () => (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];

    const first = await parked(automation);
    await service.sendBack(first.id, { actorId: 'u1', comment: 'redo' } as any, inChinese(APPROVER_CTX));
    await service.resubmit(first.id, { actorId: 'submitter' } as any, inChinese(SUBMITTER_CTX));
    const second = await pending();
    await service.recall(second.id, { actorId: 'submitter' }, inChinese(SUBMITTER_CTX));
    const third = await parked(automation);
    await service.decide(third.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, inChinese(APPROVER_CTX));
    const fourth = await parked(automation);
    await service.decide(fourth.id, { decision: 'approve', actorId: 'u1', comment: 'SLA' }, SYSTEM_CTX);

    expect(asked).toEqual([['revise', 'zh-CN'], ['resubmit', 'zh-CN'], ['reject', 'zh-CN'], ['approve', 'zh-CN'], ['approve', undefined]]);
  });

  it.each(['recall', 'reject'] as const)('a stranded %s keeps no language of its caller for the replay', async (act) => {
    const automation = boot();
    const req = await parked(automation);
    rejectThrowsOnce = true;
    await (act === 'recall'
      ? service.recall(req.id, { actorId: 'submitter' }, { ...SUBMITTER_CTX, locale: 'zh-CN' })
      : service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' }, { ...APPROVER_CTX, locale: 'zh-CN' }).catch(() => undefined));
    const journal = JSON.parse((await rowOf(req.id)).node_config_json).__strandedContinuation;
    expect(journal).toMatchObject({ decision: act });
    expect(journal).not.toHaveProperty('locale');
  });

  it('CONTROL: a recall the submitter asks for herself keeps the identity the run paused with', async () => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.recall(req.id, { actorId: 'submitter' }, SUBMITTER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_reject).toEqual(IN_PERSON);
  });

  it('a stranded delegated recall is replayed bounded as the same delegation', async () => {
    const automation = boot();
    const req = await parked(automation);
    rejectThrowsOnce = true;
    const out = await service.recall(req.id, { actorId: 'submitter' }, delegated(SUBMITTER_CTX));
    expect(out.resumed, JSON.stringify(out)).toBe(false);
    const journal = JSON.parse((await rowOf(req.id)).node_config_json).__strandedContinuation;
    expect(journal).toMatchObject({
      decision: 'recall', resumedBy: 'submitter', onBehalfOf: { userId: 'submitter' },
      performedBy: { clientId: 'client_submitter' }, permissions: ['mcp_agent_data_write'],
    });

    expect((await automation.restoreConsumedSuspension(req.flow_run_id)).restored).toBe(true);
    const replayed = await service.continueRestoredRun(req.id, { requestedBy: 'ops', reason: 'fixed the record' });
    expect(replayed.resumed, JSON.stringify(replayed)).toBe(true);
    expect(seen.after_reject).toEqual(ON_THE_CEILING);
  });

  it('resubmit through a delegated agent: the nodes after the resubmit run on the agent\'s ceiling', async () => {
    const automation = boot();
    const req = await returned(automation);
    const out = await service.resubmit(req.id, { actorId: 'submitter' }, delegated(SUBMITTER_CTX));
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_resubmit).toEqual(ON_THE_CEILING);
  });

  it('CONTROL: a resubmit the submitter asks for herself keeps the identity the run paused with', async () => {
    const automation = boot();
    const req = await returned(automation);
    const out = await service.resubmit(req.id, { actorId: 'submitter' }, SUBMITTER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_resubmit).toEqual(IN_PERSON);
  });

  it('send-back through a delegated agent is refused PERMISSION_DENIED / 403, and nothing is recorded or resumed', async () => {
    const automation = boot();
    const req = await parked(automation);
    const err: any = await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, delegated(APPROVER_CTX))
      .then(() => null, (e: unknown) => e);
    expect(err?.code, String(err?.message)).toBe('PERMISSION_DENIED');
    expect(err?.status).toBe(403);
    expect((await rowOf(req.id)).status).toBe('pending');
    expect(await actionsOf(req.id)).not.toContain('revise');
    expect(await automation.hasSuspendedRun(req.flow_run_id), 'the run stays parked at the approval').toBe(true);
  });

  it('CONTROL: a send-back the approver makes herself is unchanged', async () => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, APPROVER_CTX);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect((await rowOf(req.id)).status).toBe('returned');
  });

  it('a delegated request that names no user is refused, and nothing is recorded or resumed', async () => {
    const automation = boot();
    const req = await parked(automation);
    const { userId: _dropped, ...nameless } = delegated(SUBMITTER_CTX);
    const err: any = await service.recall(req.id, { actorId: 'submitter' }, nameless as any).then(() => null, (e: unknown) => e);
    // Refused before the door reads the delegation (no authenticated caller);
    // the door's own fail-closed refusal backs it.
    expect(err?.message).toMatch(/^FORBIDDEN/);
    expect((await rowOf(req.id)).status).toBe('pending');
    expect(seen.after_reject).toBeUndefined();
  });

  // A delegation link that names no person is still a delegated request,
  // never read as made in person.
  const UNREADABLE: Array<[string, (ctx: any) => any]> = [
    ['onBehalfOf naming no user', (ctx) => ({ ...delegated(ctx), onBehalfOf: { principalKind: 'human' } })],
    ['onBehalfOf with an empty user', (ctx) => ({ ...delegated(ctx), onBehalfOf: { userId: '' } })],
    ['onBehalfOf with a non-string user', (ctx) => ({ ...delegated(ctx), onBehalfOf: { userId: 7 } })],
    ['an agent principal whose onBehalfOf is null', (ctx) => ({ ...delegated(ctx), onBehalfOf: null })],
  ];
  const refusedAs403 = (err: any) => {
    expect(err?.code, String(err?.message)).toBe('PERMISSION_DENIED');
    expect(err?.status).toBe(403);
  };

  it.each(UNREADABLE)('an unreadable delegation (%s) is refused at every door, and nothing is recorded or resumed', async (_label, malform) => {
    let automation = boot();
    let req = await parked(automation);
    refusedAs403(await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, malform(APPROVER_CTX))
      .then(() => null, (e: unknown) => e));
    refusedAs403(await service.recall(req.id, { actorId: 'submitter' }, malform(SUBMITTER_CTX)).then(() => null, (e: unknown) => e));
    refusedAs403(await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, malform(APPROVER_CTX))
      .then(() => null, (e: unknown) => e));
    expect((await rowOf(req.id)).status).toBe('pending');
    expect(await actionsOf(req.id)).toEqual(expect.not.arrayContaining(['approve', 'recall', 'revise']));
    expect(await automation.hasSuspendedRun(req.flow_run_id), 'the run stays parked at the approval').toBe(true);
    expect(seen.after_approve).toBeUndefined();
    expect(seen.after_reject).toBeUndefined();

    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
    automation = boot();
    req = await returned(automation);
    refusedAs403(await service.resubmit(req.id, { actorId: 'submitter' }, malform(SUBMITTER_CTX)).then(() => null, (e: unknown) => e));
    expect((await rowOf(req.id)).status).toBe('returned');
    expect(seen.after_resubmit).toBeUndefined();
  });

  it('a decision whose delegation names no acting user beside it is refused PERMISSION_DENIED / 403, and nothing is recorded or resumed', async () => {
    const automation = boot();
    const req = await parked(automation);
    const { userId: _dropped, ...nameless } = delegated(APPROVER_CTX);
    refusedAs403(await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, { ...nameless, isSystem: true } as any)
      .then(() => null, (e: unknown) => e));
    expect((await rowOf(req.id)).status).toBe('pending');
    expect(await actionsOf(req.id)).not.toContain('approve');
    expect(await automation.hasSuspendedRun(req.flow_run_id), 'the run stays parked at the approval').toBe(true);
    expect(seen.after_approve).toBeUndefined();

    // CONTROL: the same system context with no delegation link decides, and the run keeps the identity it paused with.
    const out = await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, { isSystem: true, positions: [], permissions: [] } as any);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_approve).toEqual(IN_PERSON);
  });

  it('CONTROL: an agent principal with no delegation link at all (a service account) decides as itself, unchanged', async () => {
    const automation = boot();
    const req = await parked(automation);
    const out = await service.decide(req.id, { decision: 'approve', actorId: 'u1', comment: 'ok' }, { ...APPROVER_CTX, principalKind: 'agent' });
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    expect(seen.after_approve).toEqual({ userId: 'u1', permissions: ['deal_manager'] });
  });

  it('the continuation helper refuses a delegation that names no user PERMISSION_DENIED / 403, never an empty bound', () => {
    const { userId: _dropped, ...nameless } = delegated(SUBMITTER_CTX);
    const err: any = (() => { try { continuationDelegationOf(nameless as any, 'recall an approval request'); return null; } catch (e) { return e; } })();
    expect(err?.code, String(err?.message)).toBe('PERMISSION_DENIED');
    expect(err?.status).toBe(403);
    expect(continuationDelegationOf(SUBMITTER_CTX, 'recall an approval request'), 'in person: no members').toEqual({});
  });
});

describe('[ADR-0090 D10] a child run ended through a delegation wakes its parent bounded as that delegation, at the approvals door', () => {
  const GRANTS: Record<string, { positions: string[]; permissions: string[] }> = {
    submitter: { positions: ['sales_rep'], permissions: ['deal_rep'] },
    u1: { positions: ['sales_manager'], permissions: ['deal_manager'] },
  };
  const SUBMITTER_CTX = { userId: 'submitter', isSystem: false, positions: [], permissions: [] } as any;
  const APPROVER_CTX = { userId: 'u1', isSystem: false, positions: [], permissions: [] } as any;
  const delegated = (ctx: any) => ({
    ...ctx, principalKind: 'agent', onBehalfOf: { userId: ctx.userId, principalKind: 'human' },
    performedBy: { clientId: `client_${ctx.userId}` }, positions: [], permissions: ['mcp_agent_data_write'],
  }) as any;
  const IN_PERSON = { userId: 'submitter', permissions: ['deal_rep'] };
  /** start → review ─approve/reject→ end, ─revise→ rework ─resubmit→ review: the child each parent waits on. */
  const CHILD_FLOW = {
    name: 'child_flow', label: 'Child Flow', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }], maxRevisions: 3 } },
      { id: 'rework', type: APPROVAL_REVISE_NODE_TYPE, label: 'Rework' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'end', label: 'approve' },
      { id: 'e3', source: 'review', target: 'end', label: 'reject' },
      { id: 'e4', source: 'review', target: 'rework', label: 'revise' },
      { id: 'e5', source: 'rework', target: 'review', label: 'resubmit', type: 'back' },
    ],
  };
  const parentFlow = (name: string, wait: Record<string, unknown>) => ({
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'wait', label: 'Wait', ...wait },
      { id: 'after_child', type: 'whoami', label: 'After child' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'wait' },
      { id: 'e2', source: 'wait', target: 'after_child' },
      { id: 'e3', source: 'after_child', target: 'end' },
    ],
  });
  const SUB_PARENT = parentFlow('sub_parent', { type: 'subflow', config: { flowName: 'child_flow' } });
  const MAP_PARENT = parentFlow('map_parent', { type: 'map', config: { flowName: 'child_flow', collection: [{ id: 'd1' }], itemObject: 'crm_deal', iteratorVariable: 'item' } });
  /** The child with two approvers who must both approve: one approval is a vote that does not end it. */
  const CHILD_UNANIMOUS = {
    ...CHILD_FLOW, name: 'child_unanimous', label: 'Child Unanimous',
    nodes: CHILD_FLOW.nodes.map((n) => (n.id === 'review'
      ? { ...n, config: { approvers: [{ type: 'user', value: 'u1' }, { type: 'user', value: 'u2' }], behavior: 'unanimous', maxRevisions: 3 } }
      : n)),
  };
  const SUB_PARENT_UNANIMOUS = parentFlow('sub_parent_unanimous', { type: 'subflow', config: { flowName: 'child_unanimous' } });
  /** A parent two levels up: grand_parent → sub_parent → child_flow. */
  const GRAND_PARENT = parentFlow('grand_parent', { type: 'subflow', config: { flowName: 'sub_parent' } });

  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  let seen: Record<string, { userId?: string; permissions?: string[] }>;
  /** The agent client each step ran through, when it ran as a delegation. */
  let clients: Record<string, string | undefined>;
  /** The impersonating administrator each step's context named. */
  let stamps: Record<string, string | undefined>;

  function boot() {
    const automation = new AutomationEngine(noopLogger as any, new InMemorySuspendedRunStore());
    readsBatchItems(automation);
    automation.setUserGrantsResolver(async (userId) => GRANTS[userId]);
    installBuiltinNodes(automation, { logger: noopLogger, getService: (n: string) => (n === 'data' ? data : undefined) } as any);
    registerApprovalNode(automation, service, noopLogger as any);
    registerApprovalReviseNode(automation, noopLogger as any);
    automation.registerNodeExecutor({
      type: 'whoami',
      async execute(node: any, _vars: any, context: any) {
        const ctx = resolveRunDataContext(context);
        seen[node.id] = { userId: ctx?.userId, permissions: ctx?.permissions };
        clients[node.id] = context?.performedBy?.clientId;
        stamps[node.id] = context?.impersonatedBy;
        return { success: true };
      },
    } as never);
    for (const flow of [CHILD_FLOW, SUB_PARENT, MAP_PARENT, CHILD_UNANIMOUS, SUB_PARENT_UNANIMOUS, GRAND_PARENT]) {
      automation.registerFlow(flow.name, flow as never);
    }
    service.attachAutomation(automation);
    return automation;
  }

  beforeEach(() => {
    seen = {};
    clients = {};
    stamps = {};
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
  });

  /** The submitter (or `starter`) starts `flow` herself; its child parks on the approval. */
  async function parked(automation: AutomationEngine, flow: string, starter = 'submitter') {
    const res = await automation.execute(flow, { object: 'crm_deal', record: { id: 'd1' }, userId: starter } as never);
    expect(res.status, JSON.stringify(res)).toBe('paused');
    const req = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    expect(req, 'the child opened its request').toBeDefined();
    return req;
  }

  const rowOf = async (id: string) => (await data.find('sys_approval_request', { where: { id } }))[0];
  const actionsOf = async (id: string) => (await data.find('sys_approval_action', { where: { request_id: id } })).map((a: any) => a.action);

  for (const flow of ['sub_parent', 'map_parent']) {
    describe(flow === 'sub_parent' ? 'a subflow parent' : 'a map parent', () => {
      it.each(['approve', 'reject'])('rule: an agent never moves another person\'s run — the approver\'s agent\'s %s on a run the submitter started is refused 403, nothing written, the parent not woken', async (decision) => {
        const automation = boot();
        const req = await parked(automation, flow);
        const before = await actionsOf(req.id);
        const err: any = await service.decide(req.id, { decision, actorId: 'u1', comment: 'ok' } as any, delegated(APPROVER_CTX))
          .then(() => null, (e: unknown) => e);
        expect(err?.code, String(err?.message)).toBe('PERMISSION_DENIED');
        expect(err?.status).toBe(403);
        expect((await rowOf(req.id)).status).toBe('pending');
        expect(await actionsOf(req.id), 'no decision is recorded').toEqual(before);
        expect(await automation.hasSuspendedRun(req.flow_run_id), 'the child stays parked at the approval').toBe(true);
        expect(seen.after_child, 'the parent is not woken').toBeUndefined();
      });

      it('the approver\'s agent on a run the approver started herself ends the child: the parent\'s next segment runs on the agent\'s ceiling', async () => {
        const automation = boot();
        const req = await parked(automation, flow, 'u1');
        await service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, delegated(APPROVER_CTX));
        expect(seen.after_child).toEqual({ userId: 'u1', permissions: ['mcp_agent_data_write'] });
      });

      it('rule: an agent never moves another person\'s run — an administrator\'s agent recalling a request on a run the submitter started is refused 403, nothing written', async () => {
        const automation = boot();
        const req = await parked(automation, flow);
        const admin = { ...APPROVER_CTX, posture: 'PLATFORM_ADMIN' };
        const before = await actionsOf(req.id);
        const err: any = await service.recall(req.id, { actorId: 'u1' }, delegated(admin)).then(() => null, (e: unknown) => e);
        expect(err?.code, String(err?.message)).toBe('PERMISSION_DENIED');
        expect(err?.status).toBe(403);
        expect((await rowOf(req.id)).status).toBe('pending');
        expect(await actionsOf(req.id), 'no recall is recorded').toEqual(before);
        expect(await automation.hasSuspendedRun(req.flow_run_id), 'the child stays parked at the approval').toBe(true);
        expect(seen.after_child, 'the parent is not woken').toBeUndefined();

        // CONTROL: the same administrator recalling in person is admitted, as before.
        const out = await service.recall(req.id, { actorId: 'u1' }, admin);
        expect(out.resumeError, JSON.stringify(out)).toBeUndefined();
        expect((await rowOf(req.id)).status).toBe('recalled');
      });

      it('CONTROL: an approval the approver makes herself wakes the parent on its own identity, as before', async () => {
        const automation = boot();
        const req = await parked(automation, flow);
        await service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, APPROVER_CTX);
        expect(seen.after_child).toEqual(IN_PERSON);
      });
    });
  }

  describe('rule: an agent never moves another person\'s run — beyond the nearest parent', () => {
    const refusedWith = async (p: Promise<unknown>) => {
      const err: any = await p.then(() => null, (e: unknown) => e);
      expect(err?.code, String(err?.message)).toBe('PERMISSION_DENIED');
      expect(err?.status).toBe(403);
    };

    it('a vote that does not end the child is refused 403 too: nothing written, the request still pending', async () => {
      const automation = boot();
      const req = await parked(automation, 'sub_parent_unanimous');
      const before = await actionsOf(req.id);
      await refusedWith(service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, delegated(APPROVER_CTX)));
      expect((await rowOf(req.id)).status).toBe('pending');
      expect(await actionsOf(req.id), 'no vote is recorded').toEqual(before);

      // CONTROL: the same vote in person is recorded and leaves the request pending for the second approver.
      await service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, APPROVER_CTX);
      expect(await actionsOf(req.id)).toContain('approve');
      expect((await rowOf(req.id)).status).toBe('pending');
      expect(await automation.hasSuspendedRun(req.flow_run_id), 'the child stays parked for the second vote').toBe(true);
    });

    /**
     * A three-run chain grand_parent → sub_parent → child_flow, whose runs the
     * engine reads as belonging to `middle` and `top`. The engine's own answer
     * is kept for every member but the person.
     */
    async function chainOwnedBy(middle: string, top: string) {
      const automation = boot();
      const req = await parked(automation, 'grand_parent');
      const child = await automation.suspensionOf(req.flow_run_id);
      const middleId = child?.parentRunId as string;
      const topId = (await automation.suspensionOf(middleId))?.parentRunId as string;
      expect(middleId && topId, 'the chain is two parents deep').toBeTruthy();
      const read = automation.suspensionOf.bind(automation);
      (automation as any).suspensionOf = async (runId: string) => {
        const run = await read(runId);
        if (run && runId === middleId) return { ...run, person: middle };
        if (run && runId === topId) return { ...run, person: top };
        return run;
      };
      return { automation, req };
    }

    it('a decision is refused 403 when the parent two levels up belongs to another person, though the nearest one is the agent\'s own', async () => {
      const { automation, req } = await chainOwnedBy('u1', 'submitter');
      await refusedWith(service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, delegated(APPROVER_CTX)));
      expect((await rowOf(req.id)).status).toBe('pending');
      expect(await automation.hasSuspendedRun(req.flow_run_id)).toBe(true);
      expect(seen.after_child, 'no parent is woken').toBeUndefined();
    });

    it('CONTROL: a decision on a chain whose every parent is the agent\'s own person is admitted', async () => {
      const { req } = await chainOwnedBy('u1', 'u1');
      const out = await service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, delegated(APPROVER_CTX));
      expect(out.resumed, JSON.stringify(out)).toBe(true);
      expect((await rowOf(req.id)).status).toBe('approved');
    });

    it('a recall is refused 403 when the parent two levels up belongs to another person, though the nearest one is the agent\'s own', async () => {
      const { automation, req } = await chainOwnedBy('u1', 'submitter');
      const admin = { ...APPROVER_CTX, posture: 'PLATFORM_ADMIN' };
      await refusedWith(service.recall(req.id, { actorId: 'u1' }, delegated(admin)));
      expect((await rowOf(req.id)).status).toBe('pending');
      expect(await automation.hasSuspendedRun(req.flow_run_id)).toBe(true);
    });

    it('CONTROL: a recall on a chain whose every parent is the agent\'s own person is admitted', async () => {
      const { req } = await chainOwnedBy('u1', 'u1');
      const admin = { ...APPROVER_CTX, posture: 'PLATFORM_ADMIN' };
      const out = await service.recall(req.id, { actorId: 'u1' }, delegated(admin));
      expect(out.resumeError, JSON.stringify(out)).toBeUndefined();
      expect((await rowOf(req.id)).status).toBe('recalled');
    });

    /**
     * The engine answers the parked child `childId` as naming `links[childId]`
     * as its parent, and each run in `links` as a parked run of `person` that
     * names `links[runId]` as its own parent (none when `undefined`). Every
     * other run, and every other member of the child's answer, is the engine's own.
     */
    function chainOf(automation: AutomationEngine, childId: string, links: Record<string, string | undefined>, person = 'u1') {
      const read = automation.suspensionOf.bind(automation);
      (automation as any).suspensionOf = async (runId: string) => {
        if (runId === childId) {
          const run = await read(runId);
          return run && { ...run, parentRunId: links[childId] };
        }
        if (Object.prototype.hasOwnProperty.call(links, runId)) {
          const parent = links[runId];
          return { runId, flowName: 'sub_parent', nodeId: 'wait', person, ...(parent ? { parentRunId: parent } : {}) };
        }
        return read(runId);
      };
    }
    /** A straight chain of `n` parents above `childId`: hop_1 … hop_n, the last naming no parent. */
    const straightChain = (childId: string, n: number) => {
      const links: Record<string, string | undefined> = { [childId]: 'hop_1' };
      for (let i = 1; i <= n; i++) links[`hop_${i}`] = i < n ? `hop_${i + 1}` : undefined;
      return links;
    };
    const ADMIN = { ...APPROVER_CTX, posture: 'PLATFORM_ADMIN' };
    const act = {
      decide: (id: string, ctx: any) => service.decide(id, { decision: 'approve', actorId: 'u1' } as any, ctx),
      recall: (id: string, ctx: any) => service.recall(id, { actorId: 'u1' }, ctx),
    };
    const actorOf = { decide: APPROVER_CTX, recall: ADMIN };
    /** The refused act wrote nothing: the request pending, no action recorded, the child parked, no parent woken. */
    async function refusedUntouched(automation: AutomationEngine, req: any, how: 'decide' | 'recall') {
      const before = await actionsOf(req.id);
      await refusedWith(act[how](req.id, delegated(actorOf[how])));
      expect((await rowOf(req.id)).status).toBe('pending');
      expect(await actionsOf(req.id), 'nothing is recorded').toEqual(before);
      expect(await automation.hasSuspendedRun(req.flow_run_id), 'the child stays parked').toBe(true);
      expect(seen.after_child, 'no parent is woken').toBeUndefined();
    }

    for (const how of ['decide', 'recall'] as const) {
      describe(`a ${how} by the agent of the person every parent belongs to`, () => {
        it(`is refused 403 when the chain runs past ${MAX_PARENT_CHAIN_HOPS} parents`, async () => {
          const automation = boot();
          const req = await parked(automation, 'sub_parent', 'u1');
          chainOf(automation, req.flow_run_id, straightChain(req.flow_run_id, MAX_PARENT_CHAIN_HOPS + 1));
          await refusedUntouched(automation, req, how);
        });

        it(`CONTROL: is admitted on a chain of exactly ${MAX_PARENT_CHAIN_HOPS} parents`, async () => {
          const automation = boot();
          const req = await parked(automation, 'sub_parent', 'u1');
          chainOf(automation, req.flow_run_id, straightChain(req.flow_run_id, MAX_PARENT_CHAIN_HOPS));
          await act[how](req.id, delegated(actorOf[how]));
          expect((await rowOf(req.id)).status).toBe(how === 'decide' ? 'approved' : 'recalled');
        });

        it.each([
          ['a parent already read', (childId: string) => ({ [childId]: 'hop_1', hop_1: 'hop_2', hop_2: 'hop_1' })],
          ['the run itself', (childId: string) => ({ [childId]: 'hop_1', hop_1: childId })],
        ])('is refused 403 when the chain loops back on %s', async (_label, links) => {
          const automation = boot();
          const req = await parked(automation, 'sub_parent', 'u1');
          chainOf(automation, req.flow_run_id, links(req.flow_run_id));
          await refusedUntouched(automation, req, how);
        });

        it('is refused 403 when the parent the nested run names is not parked', async () => {
          const automation = boot();
          const req = await parked(automation, 'sub_parent', 'u1');
          chainOf(automation, req.flow_run_id, { [req.flow_run_id]: 'run_not_parked' });
          expect(await automation.suspensionOf('run_not_parked'), 'the named parent is not parked').toBeUndefined();
          await refusedUntouched(automation, req, how);

          // CONTROL: the same act in person is admitted.
          await act[how](req.id, actorOf[how]);
          expect((await rowOf(req.id)).status).toBe(how === 'decide' ? 'approved' : 'recalled');
        });
      });
    }

    describe('an engine that cannot say where a run is parked (no suspensionOf)', () => {
      const withoutSuspensionOf = (automation: AutomationEngine) => {
        (automation as any).suspensionOf = undefined;
        return automation;
      };

      it('a delegated agent\'s decision on a request whose run is not its root run is refused 403', async () => {
        const automation = withoutSuspensionOf(boot());
        const req = await parked(automation, 'sub_parent');
        expect(req.root_run_id, 'the row names the root run above the child').not.toBe(req.flow_run_id);
        await refusedWith(service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, delegated(APPROVER_CTX)));
        expect((await rowOf(req.id)).status).toBe('pending');
        expect(seen.after_child).toBeUndefined();
      });

      it('CONTROL: a delegated agent\'s decision on a request whose run is its own root run is admitted', async () => {
        const automation = withoutSuspensionOf(boot());
        const req = await parked(automation, 'child_flow');
        expect(req.root_run_id, 'a top-level run is its own root').toBe(req.flow_run_id);
        const out = await service.decide(req.id, { decision: 'approve', actorId: 'u1' } as any, delegated(APPROVER_CTX));
        expect(out.resumed, JSON.stringify(out)).toBe(true);
      });
    });

    it('a recorded continuation another person\'s agent made, replayed onto the restored pause, wakes the parent as its own person on an empty ceiling', async () => {
      const automation = boot();
      const req = await parked(automation, 'sub_parent');
      // The decision as it was journalled when its resume stranded: the approver's agent's approve.
      const config = JSON.parse(req.node_config_json ?? '{}');
      await data.update('sys_approval_request', {
        id: req.id, status: 'approved',
        node_config_json: JSON.stringify({
          ...config,
          __strandedContinuation: {
            branchLabel: 'approve', output: { decision: 'approve', requestId: req.id }, decision: 'approve',
            what: 'the approve decision', resumedBy: 'u1', onBehalfOf: { userId: 'u1' },
            performedBy: { clientId: 'client_u1' }, permissions: ['mcp_agent_data_write'],
          },
        }),
      }, { context: SYSTEM_CTX });
      const out = await service.continueRestoredRun(req.id, { requestedBy: 'ops' });
      expect(out.source).toBe('journal');
      expect(out.resumed, JSON.stringify(out)).toBe(true);
      expect(seen.after_child).toEqual({ userId: 'submitter', permissions: [] });
      expect(clients.after_child, 'no agent client').toBeUndefined();
    });
  });

  describe('a returned map item', () => {
    async function returnedItem(automation: AutomationEngine) {
      const req = await parked(automation, 'map_parent');
      await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, APPROVER_CTX);
      expect((await rowOf(req.id)).status).toBe('returned');
      return req;
    }

    it('a recall the submitter\'s agent makes: the batch parent\'s next segment runs on the agent\'s ceiling', async () => {
      const automation = boot();
      const req = await returnedItem(automation);
      const out = await service.recall(req.id, { actorId: 'submitter' }, delegated(SUBMITTER_CTX));
      expect(out.resumeError, JSON.stringify(out)).toBeUndefined();
      expect(seen.after_child).toEqual({ userId: 'submitter', permissions: ['mcp_agent_data_write'] });
    });

    it('CONTROL: a recall the submitter makes herself wakes the batch parent on her own grants, as before', async () => {
      const automation = boot();
      const req = await returnedItem(automation);
      const out = await service.recall(req.id, { actorId: 'submitter' }, SUBMITTER_CTX);
      expect(out.resumeError, JSON.stringify(out)).toBeUndefined();
      expect(seen.after_child).toEqual(IN_PERSON);
    });
  });

  describe('a pending map item whose record is deleted', () => {
    /** The approvals' own afterDelete hook, bound on a stub that hands it back. */
    function deleteHook() {
      let hook: ((ctx: any) => Promise<void>) | undefined;
      bindRecordDeleteCancelHook({ registerHook: (_event: string, handler: any) => { hook = handler; } } as any, service, noopLogger as any);
      return (context: unknown) => hook!({
        object: 'crm_deal', event: 'afterDelete', previous: { id: 'd1' },
        input: { id: 'd1', options: context === undefined ? {} : { context } },
      });
    }
    const statusOf = async (id: string) => (await data.find('sys_approval_request', { where: { id } }))[0].status;

    it('a delete the submitter\'s agent makes voids the item: the batch parent\'s next segment runs on the agent\'s ceiling', async () => {
      const automation = boot();
      const req = await parked(automation, 'map_parent');
      await deleteHook()(delegated(SUBMITTER_CTX));
      expect(await statusOf(req.id)).toBe('cancelled');
      expect(seen.after_child).toEqual({ userId: 'submitter', permissions: ['mcp_agent_data_write'] });
    });

    it('rule: an agent never moves another person\'s run — a delete another person\'s agent makes wakes the batch parent as its own person on an empty ceiling', async () => {
      const automation = boot();
      const req = await parked(automation, 'map_parent');
      await deleteHook()(delegated(APPROVER_CTX));
      expect(await statusOf(req.id)).toBe('cancelled');
      expect(seen.after_child).toEqual({ userId: 'submitter', permissions: [] });
    });

    it('rule: an agent never moves another person\'s run — a batch running as its person\'s delegation, deleted under by another person\'s agent, keeps its own agent client on an empty ceiling', async () => {
      const automation = boot();
      const res = await automation.execute('map_parent', {
        object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter', principalKind: 'agent',
        onBehalfOf: { userId: 'submitter', principalKind: 'human' }, performedBy: { clientId: 'client_batch' },
        positions: [], permissions: ['mcp_agent_data_write'],
      } as never);
      expect(res.status, JSON.stringify(res)).toBe('paused');
      const req = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
      await deleteHook()(delegated(APPROVER_CTX));
      expect(await statusOf(req.id)).toBe('cancelled');
      expect(seen.after_child).toEqual({ userId: 'submitter', permissions: [] });
      expect(clients.after_child, 'the batch\'s own agent client, never the deleting agent\'s').toBe('client_batch');
    });

    it('rule: an agent never moves another person\'s run — a batch started under an impersonating administrator, deleted under by another person\'s agent, keeps its own impersonation stamp', async () => {
      const automation = boot();
      const res = await automation.execute('map_parent', {
        object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter', impersonatedBy: 'admin_ops',
      } as never);
      expect(res.status, JSON.stringify(res)).toBe('paused');
      const req = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
      await deleteHook()(delegated(APPROVER_CTX));
      expect(await statusOf(req.id)).toBe('cancelled');
      expect(seen.after_child).toEqual({ userId: 'submitter', permissions: [] });
      expect(stamps.after_child, 'the batch\'s own impersonation stamp').toBe('admin_ops');
    });

    describe('a delete an agent makes, where the engine cannot read the batch\'s person', () => {
      const cases: Array<[string, (automation: AutomationEngine) => void]> = [
        ['an engine without suspensionOf', (automation) => { (automation as any).suspensionOf = undefined; }],
        ['suspensionOf rejects', (automation) => {
          (automation as any).suspensionOf = async () => { throw new Error('store unreachable'); };
        }],
      ];
      for (const [label, cripple] of cases) {
        it.each([
          ['another person\'s agent', APPROVER_CTX],
          ['the batch\'s own person\'s agent', SUBMITTER_CTX],
        ])(`${label}: a delete %s makes voids the item and leaves the batch parked`, async (_who, ctx) => {
          const automation = boot();
          const req = await parked(automation, 'map_parent');
          const batchRunId = (await automation.suspendedMapParentOf(req.flow_run_id))?.runId;
          expect(batchRunId, 'a batch is parked above the item').toBeDefined();
          cripple(automation);
          await deleteHook()(delegated(ctx));
          expect(await statusOf(req.id)).toBe('cancelled');
          expect(seen.after_child, 'the batch is not woken').toBeUndefined();
          expect(await automation.hasSuspendedRun(batchRunId!), 'the batch stays parked').toBe(true);
        });

        it(`CONTROL: ${label}: a delete made in person wakes the batch on its own identity, as before`, async () => {
          const automation = boot();
          const req = await parked(automation, 'map_parent');
          cripple(automation);
          await deleteHook()(SUBMITTER_CTX);
          expect(await statusOf(req.id)).toBe('cancelled');
          expect(seen.after_child).toEqual(IN_PERSON);
        });
      }
    });

    it('a delete whose delegation link names no person voids the item and leaves the batch parked, never woken on full grants', async () => {
      const automation = boot();
      const req = await parked(automation, 'map_parent');
      await deleteHook()({ ...delegated(SUBMITTER_CTX), onBehalfOf: { userId: '' } });
      expect(await statusOf(req.id)).toBe('cancelled');
      expect(seen.after_child, 'the batch is not woken').toBeUndefined();
    });

    it.each([
      ['in person', SUBMITTER_CTX],
      ['by the system', { isSystem: true, positions: [], permissions: [] }],
      ['with no context', undefined],
    ])('CONTROL: a delete made %s wakes the batch parent on its own identity, as before', async (_label, context) => {
      const automation = boot();
      const req = await parked(automation, 'map_parent');
      await deleteHook()(context);
      expect(await statusOf(req.id)).toBe('cancelled');
      expect(seen.after_child).toEqual(IN_PERSON);
    });
  });
});
