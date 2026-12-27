// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #15358 — THE REPRODUCTION, and its resolution: `inspectStrandedRequests`
 * labelled a repairable strand and a cascade-failed ancestor identically;
 * under ruling B′ (2026-09-07) it reports each from the engine's dedicated
 * read-only member, `inspectConsumedSuspension`, rather than from a shared
 * `'failed'`.
 *
 * ⚠️ **[#15222] then changed what that member ANSWERS for the ancestor.** Its
 * pause is journalled when the descendant that cascaded into it is repairable,
 * and `restoreConsumedSuspension` re-arms the chain leaf-first in one call —
 * so the two rows are both `'repairable'`, and the fact PIN 1 now holds is
 * that ONE call repairs both. ⛔ Reading this file as "the labels must differ"
 * is reading the answer to a question that no longer has two answers.
 *
 * The card was filed from a reading of the sources. This file is the drive,
 * against a real `AutomationEngine` and a real `ApprovalService`: one fixture
 * produces both rows, the inspection reports each from the engine reading the
 * repair verb uses (PIN 1, PIN 2), the verb repairs the pair from either end
 * (PIN 2b), and `getRun` still carries no discriminator (PIN 3 — the wire
 * surface is untouched, by ruling).
 *
 * ## The two rows, from one fixture
 *
 * `deal_subflow` parks at an `approval`, and its approve edge leads to a
 * `subflow` node hosting `post_approval`, which parks at a SECOND `approval`
 * whose approve edge throws.
 *
 *  - CHILD run — the #13909 strand: its resume consumed the pause and the
 *    downstream node threw. The engine journals the consumed suspension, so
 *    `restoreConsumedSuspension` re-arms it. REPAIRABLE.
 *  - PARENT run — the cascade-failed ancestor: it was parked at its `subflow`
 *    node when the descendant failed, so `failAncestors` ran `failSuspendedRun`
 *    on it, which consumes the pause. **[#15222] That consumption is now
 *    journalled too**, whenever the descendant that cascaded into it is itself
 *    repairable — so this row is REPAIRABLE as well, and restoring either row
 *    re-arms the whole chain leaf-first in one call.
 *
 * ## What PIN 1 pins now, and the two assertions it replaced
 *
 * PIN 1 was written as a single `toEqual` over both rows recording what the
 * inspection reported before B′ — `['failed', 'failed']` — so that a split
 * relabelling only one of them would still fail it. B′ landed and it recorded
 * the split, `['unrepairable', 'repairable']`.
 *
 * ⚠️ #15222 then removed the condition the split described. The complaint the
 * split answered was **one label for two remedies**; after #15222 there is one
 * remedy — restore any member of the chain and every member is re-armed — so
 * one label is the truthful report, not a fold. PIN 1 therefore records
 * `['repairable', 'repairable']` AND proves the remedy really is single: the
 * chain the restore reports covers both runs, and the continuation re-issued
 * on the leaf carries the parent to `completed`. ⛔ A regression that leaves
 * the ancestor's pause unjournalled fails it on the second half even if
 * somebody relabels the first.
 *
 * The `'unrepairable'` label is NOT dead and keeps its own drives in
 * `stranded-request-inspection.test.ts`: a `failed` run that never stranded,
 * and a cascade whose descendant is itself beyond repair, both still land
 * there.
 *
 * ## The measurement B′ was ruled on — kept as PIN 3
 *
 * The first ruling (2026-09-04, batch #36, option B) said "`getRun` widens to
 * carry the discriminator the engine already records". PIN 3 measured that it
 * cannot: the engine records the discriminator on the DURABLE `RunRecord`,
 * and `AutomationEngine.getRun` answers an `ExecutionLogEntry`, which carries
 * neither field — deliberately, because that interface "is served verbatim by
 * `GET /automation/:name/runs/:runId`". On a real engine the discriminator is
 * absent for BOTH rows, so a classifier reading absence as "not a strand"
 * would answer UNREPAIRABLE for the repairable row — the #15555
 * false-negative harm, one surface over. B′ (batch #76) therefore publishes it
 * as a dedicated read-only engine member and leaves the wire untouched; PIN 3
 * now pins that the wire IS untouched, and PIN 5 pins the fail-closed half: a
 * surface that lacks the member reports both rows `'failed'` — never
 * `'unrepairable'`, never dropped. #15222 leaves that half alone: what moved
 * is what the member ANSWERS for an ancestor, never whether a surface without
 * it may guess.
 *
 * ## The control that makes the readings trustworthy
 *
 * `PIN 4` drives the SAME strand through a different door in the same run.
 * `decide` throws `RESUME_FAILED` carrying `{ finalized, decision, runId,
 * repairable: true }` (#13807, batch #37); `recall` reports the same strand as
 * a plain `resumeError` string with no envelope at all. ⇒ the difference is
 * the DOOR, not the strand — so a reading taken at one door is not a fact
 * about strands until the other door is driven too.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine, InMemorySuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
// [#4550] The engine double's write verbs route through ObjectQL's OWN dispatch
// predicates rather than a hand-mirrored copy — a double looser than the engine
// it stands in for is how #4434 shipped a dead REST route with its suite green.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { strandedDecisionDetails } from '@objectstack/types';
import { ApprovalService, type ApprovalResumeSurface } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as any;
const noopLogger: any = {
  info() {}, warn() {}, error() {}, debug() {}, child() { return noopLogger; },
};

/** The downstream failure, in the card's own shape. */
const DOWNSTREAM_FAILURE = 'update_record(crm_leave_request) failed: Record 9SEmlyRfw8D9-J7Z not found';

/** In-memory ObjectQL stand-in for the approvals tables. */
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
      // The caller's bound is honoured by PRESENCE, never truthiness: `limit: 0`
      // is a real bound that must return no rows.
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
        const survivors = table.filter(r => !matches(r, options?.where));
        const deleted = table.length - survivors.length;
        table.splice(0, table.length, ...survivors);
        return { deleted };
      }
      const i = table.findIndex(r => r.id === dispatch.id);
      if (i >= 0) table.splice(i, 1);
      return { id: dispatch.id };
    },
    registerHook() {}, unregisterHooksByPackage() { return 0; }, async fire() {},
  };
}

/** PARENT: approval, then a subflow that hosts a second approval. */
const DEAL_SUBFLOW = {
  name: 'deal_subflow',
  label: 'Deal Approval With Follow-up Subflow',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'approve_step', type: 'approval', label: 'Manager Approval',
      config: { approvers: [{ type: 'user', value: 'u1' }] },
    },
    {
      id: 'sub', type: 'subflow', label: 'Post-approval subflow',
      config: { flowName: 'post_approval', outputVariable: 'subOut' },
    },
    { id: 'rejected', type: 'mark', label: 'Rejected' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'approve_step' },
    { id: 'e2', source: 'approve_step', target: 'sub', label: 'approve' },
    { id: 'e3', source: 'approve_step', target: 'rejected', label: 'reject' },
    { id: 'e4', source: 'sub', target: 'end' },
    { id: 'e5', source: 'rejected', target: 'end' },
  ],
};

/** CHILD: a second approval whose approve edge is the node that throws. */
const POST_APPROVAL = {
  name: 'post_approval',
  label: 'Post-approval follow-up',
  type: 'autolaunched',
  nodes: [
    { id: 'cstart', type: 'start', label: 'Start' },
    {
      id: 'hold', type: 'approval', label: 'Second Approval',
      config: { approvers: [{ type: 'user', value: 'u2' }] },
    },
    { id: 'boom', type: 'mark', label: 'Follow-up write' },
    { id: 'child_rejected', type: 'mark', label: 'Child rejected' },
    { id: 'cend', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'c1', source: 'cstart', target: 'hold' },
    { id: 'c2', source: 'hold', target: 'boom', label: 'approve' },
    { id: 'c3', source: 'hold', target: 'child_rejected', label: 'reject' },
    { id: 'c4', source: 'boom', target: 'cend' },
    { id: 'c5', source: 'child_rejected', target: 'cend' },
  ],
};

/** A single-approval flow, for the door control. */
const DEAL_APPROVAL = {
  name: 'deal_approval',
  label: 'Deal Approval',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'approve_step', type: 'approval', label: 'Manager Approval',
      config: { approvers: [{ type: 'user', value: 'u1' }] },
    },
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

describe('#15358 · #15222 — a cascade-failed ancestor, reported and now repaired with its strand', () => {
  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  /** Node id → the message it throws when reached. */
  let throwOn: Record<string, string | undefined>;

  beforeEach(() => {
    throwOn = {};
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
  });

  /** One live process: real engine, real builtin nodes, real approval node, real service. */
  function boot() {
    const automation = new AutomationEngine(noopLogger, new InMemorySuspendedRunStore());
    installBuiltinNodes(automation, { logger: noopLogger, getService() { throw new Error('none'); } } as any);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({
      type: 'mark',
      async execute(node: any) {
        const boom = throwOn[node.id];
        if (boom) throw new Error(boom);
        return { success: true };
      },
    } as never);
    automation.registerFlow('deal_subflow', DEAL_SUBFLOW as never);
    automation.registerFlow('post_approval', POST_APPROVAL as never);
    automation.registerFlow('deal_approval', DEAL_APPROVAL as never);
    service.attachAutomation(automation);
    return automation;
  }

  const pendingRequest = async () =>
    (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];

  /**
   * Drive the composition to its two terminal requests: a CHILD run stranded
   * mid-continuation, and a PARENT run cascade-failed while parked at its
   * `subflow` node.
   */
  async function driveBothShapes(automation: AutomationEngine) {
    throwOn.boom = DOWNSTREAM_FAILURE;
    await automation.execute('deal_subflow', {
      object: 'crm_deal', record: { id: 'd1', amount: 100 }, userId: 'submitter',
    } as never);

    const parentReq = await pendingRequest();
    const parentRunId = parentReq.flow_run_id as string;
    expect(parentRunId, 'the first request names the parent run').toBeTruthy();

    // The parent's decision SUCCEEDS — it advances the flow into the subflow,
    // which is the whole reason its later `failed` row must not read as a
    // decision that never moved.
    const advanced = await service.decide(
      parentReq.id, { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX,
    );
    expect(advanced.resumed, 'the parent decision DID advance the flow').toBe(true);
    expect(advanced.resumeError).toBeUndefined();
    expect(await automation.hasSuspendedRun(parentRunId), 'the parent is now parked at its subflow node').toBe(true);

    const childReq = await pendingRequest();
    const childRunId = childReq.flow_run_id as string;
    expect(childRunId, 'the child run hosts the second approval').toBeTruthy();
    expect(childRunId).not.toBe(parentRunId);

    // The child's decision strands the child AND cascade-fails the parent.
    const err = await service
      .decide(childReq.id, { decision: 'approve', actorId: 'u2' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(err?.message, 'the child door throws its stranded refusal').toMatch(/^RESUME_FAILED/);

    return { parentReq, parentRunId, childReq, childRunId, childError: err };
  }

  it('PIN 1 — both rows come back `repairable`, because [#15222] there is now ONE remedy for the pair', async () => {
    const automation = boot();
    const { parentReq, parentRunId, childReq, childRunId } = await driveBothShapes(automation);

    // ⚠️ INSPECT BEFORE RESTORING ANYTHING: `restoreConsumedSuspension` re-arms
    // the pause, which would move the row out of the inspection's answer.
    const out = await service.inspectStrandedRequests();
    expect(out.scanned).toBe(2);
    expect(out.undetermined).toBe(0);

    const labelled = out.stranded
      .map(s => [s.requestId === parentReq.id ? 'cascade-failed ancestor' : 'genuine strand', s.runState])
      .sort((a, b) => a[0].localeCompare(b[0]));
    // One assertion over both rows, as it always was. It has read three things
    // in turn: `['failed','failed']` (the #15358 defect — one label for two
    // remedies), then the B′ split, and now this — because #15222 removed the
    // second remedy rather than the second label.
    expect(labelled).toEqual([
      ['cascade-failed ancestor', 'repairable'],
      ['genuine strand', 'repairable'],
    ]);

    // …and both are reported with their decision durable, which is the true
    // half the report gets right for both rows.
    expect(out.stranded.map(s => s.status)).toEqual(['approved', 'approved']);
    expect(new Set(out.stranded.map(s => s.runId))).toEqual(new Set([parentRunId, childRunId]));

    // ⛔ And the shared label is EARNED, not assumed: ONE call repairs both
    // runs, so a regression that stops journalling the ancestor's consumed
    // pause fails here even if somebody relabels the assertion above.
    const repair = await automation.restoreConsumedSuspension(childRunId, { requestedBy: 'ops' });
    expect(repair.restored).toBe(true);
    expect(repair.chain?.map(m => m.runId), 'leaf first, then the ancestor it was parked under')
      .toEqual([childRunId, parentRunId]);
    expect(await automation.hasSuspendedRun(parentRunId), 'the ancestor is parked again').toBe(true);
    void childReq;
  });

  it('PIN 2 — the repair verb repairs the PAIR, and the second ask is the idempotent one', async () => {
    // What the shared label used to hide was a reported row the repair verb
    // declined. [#15222] It no longer declines it — it re-arms it in the same
    // call as the leaf — so what this pin holds is the pair, plus the answer a
    // second ask about a member already put back must give.
    const automation = boot();
    const { parentRunId, childRunId } = await driveBothShapes(automation);

    const child = await automation.restoreConsumedSuspension(childRunId);
    expect(child.restored, 'the genuine strand is repairable').toBe(true);
    expect(child.chain?.map(m => m.runId), 'and the ancestor rode with it, leaf-first')
      .toEqual([childRunId, parentRunId]);
    expect(child.chain?.every(m => m.restored)).toBe(true);

    // The ancestor is already resumable, so asking again puts nothing back —
    // the per-run idempotence guarantee, reached through the chain rather than
    // through a second restore of the same run.
    const parent = await automation.restoreConsumedSuspension(parentRunId);
    expect(parent.restored, 'nothing was put back by THIS call').toBe(false);
    expect((parent as { refusal?: string }).refusal).toBe('RUN_SUSPENDED');
    expect(parent.chain, 'every member is parked, so there is no chain left to walk').toBeUndefined();
  });

  it('PIN 2b — EITHER END: naming the ancestor repairs the same chain, in the same order', async () => {
    // An operator sees the run they know about, which for a nested tree is as
    // often the parent as the leaf. The verb walks DOWN to the stranded
    // descendant and re-arms from there, so the entry point does not decide
    // whether the repair works.
    const automation = boot();
    const { parentRunId, childRunId } = await driveBothShapes(automation);

    const fromTop = await automation.restoreConsumedSuspension(parentRunId, { requestedBy: 'ops' });

    expect(fromTop.restored, 'the run the operator named').toBe(true);
    expect(fromTop.runId, 'and the top-level fields still describe THAT run').toBe(parentRunId);
    expect(fromTop.chain?.map(m => m.runId), 'deepest first regardless of which end was named')
      .toEqual([childRunId, parentRunId]);
    expect(await automation.hasSuspendedRun(childRunId)).toBe(true);
    expect(await automation.hasSuspendedRun(parentRunId)).toBe(true);
  });

  it('PIN 3 — `getRun` carries NEITHER discriminator field, for either run', async () => {
    // Why B's first clause cannot be executed on the plugin side alone. The
    // engine records `consumedSuspension` / `consumedSuspensionDropped` on the
    // durable `RunRecord`; `getRun` answers an `ExecutionLogEntry`, and
    // `recordLog` keeps the snapshot OFF that interface on purpose because
    // `GET /automation/:name/runs/:runId` serves it verbatim.
    const automation = boot();
    const { parentRunId, childRunId } = await driveBothShapes(automation);

    for (const [what, runId] of [['strand', childRunId], ['cascade', parentRunId]] as const) {
      const run = await automation.getRun(runId);
      // Positive control FIRST: this read reached a real terminal record, so
      // the absences below are absences IN one, not the shape of a null.
      expect(run, `${what}: the run history answers`).toBeTruthy();
      expect(run?.status, `${what}: and answers 'failed'`).toBe('failed');
      expect(typeof run?.error, `${what}: carrying the failure text`).toBe('string');
      // ⛔ The measurement: the property the inspector would have to read is
      // not on the object it reads.
      expect(Object.keys(run as object)).not.toContain('consumedSuspension');
      expect(Object.keys(run as object)).not.toContain('consumedSuspensionDropped');
    }
  });

  it('PIN 4 — CONTROL: the same strand says `repairable: true` at one door and nothing at the other', async () => {
    // Without this, a reading taken at one door is not a reading about strands.
    throwOn.mark_rejected = DOWNSTREAM_FAILURE;
    const automation = boot();

    // Door A — `decide`, which throws the #13807 envelope.
    await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd2', amount: 10 }, userId: 'submitter',
    } as never);
    const decided = await pendingRequest();
    const decidedRunId = decided.flow_run_id as string;
    const err = await service
      .decide(decided.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u1' }, SYSTEM_CTX)
      .then(() => null, (e: Error) => e);
    expect(strandedDecisionDetails(err)).toEqual({
      finalized: true, decision: 'reject', runId: decidedRunId, repairable: true,
    });

    // Door B — `recall`, same flow, same throwing node, same strand.
    await automation.execute('deal_approval', {
      object: 'crm_deal', record: { id: 'd3', amount: 20 }, userId: 'submitter',
    } as never);
    const recalled = await pendingRequest();
    const recalledRunId = recalled.flow_run_id as string;
    const result = await service.recall(recalled.id, { actorId: 'submitter' }, SYSTEM_CTX);

    expect(result.resumed, 'the recall could not advance the run either').toBe(false);
    expect(result.resumeError, 'and reports it as a bare string').toContain(DOWNSTREAM_FAILURE);
    // ⛔ No envelope at this door — `repairable` is not stated at all…
    expect(strandedDecisionDetails(result as unknown)).toBeUndefined();
    // …while the strand behind it is every bit as repairable as door A's.
    expect((await automation.restoreConsumedSuspension(recalledRunId)).restored).toBe(true);
  });

  it('PIN 5 — FAIL-CLOSED: a surface WITHOUT the member reports both rows `failed`, never `unrepairable`', async () => {
    // The same real engine, the same two rows — seen through a surface that
    // carries the two older oracles and not the third (an engine build older
    // than this plugin, or a host double). Absence of the discriminator is not
    // evidence: the repairable row must not be called dead (#15555's false
    // negative, one surface over) and neither row may vanish from the report.
    const automation = boot();
    const { parentReq, parentRunId, childRunId } = await driveBothShapes(automation);
    const blind: ApprovalResumeSurface = {
      hasSuspendedRun: (runId) => automation.hasSuspendedRun(runId),
      getRun: (runId) => automation.getRun(runId),
    };
    expect(typeof (blind as { inspectConsumedSuspension?: unknown }).inspectConsumedSuspension).toBe('undefined');
    service.attachAutomation(blind);

    const out = await service.inspectStrandedRequests();
    expect(out.scanned).toBe(2);
    expect(out.undetermined).toBe(0);
    const labelled = out.stranded
      .map(s => [s.requestId === parentReq.id ? 'cascade-failed ancestor' : 'genuine strand', s.runState])
      .sort((a, b) => a[0].localeCompare(b[0]));
    expect(labelled).toEqual([
      ['cascade-failed ancestor', 'failed'],
      ['genuine strand', 'failed'],
    ]);
    expect(new Set(out.stranded.map(s => s.runId))).toEqual(new Set([parentRunId, childRunId]));

    // Positive control, same engine, same rows: re-attach the full surface and
    // the refinement comes back — so the `'failed'` above was the member's
    // absence, not the rows. [#15222] What comes back is `'repairable'` for
    // both, because both really are; the control is that it CHANGES, not which
    // word it changes to.
    service.attachAutomation(automation);
    const again = await service.inspectStrandedRequests();
    expect(new Set(again.stranded.map(s => s.runState))).toEqual(new Set(['repairable']));
    expect(again.stranded.length, 'both rows, still reported').toBe(2);
  });
});
