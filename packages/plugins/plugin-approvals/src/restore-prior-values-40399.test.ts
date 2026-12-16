// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R1, R4, R5, R7, R8, #40399] The restore: a request that
 * ends without its approval puts the record back to its values before the
 * save that started the approval, at every transition R1 names, and at none
 * other.
 *
 * Driven through the real automation engine and the real approval and
 * revise-window nodes, over the in-memory engine double of
 * `prior-values-store-40399.test.ts` (with `getSchema`, and the predicate
 * update path the restore's conditional write takes). The same transitions
 * on the real ObjectQL engine and a real SQL driver are in
 * `restore-prior-values-40399.integration.test.ts`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import {
  assertEngineDeleteDispatch,
  assertEngineUpdateDispatch,
  type EngineDeleteDispatchInput,
  type EngineUpdateDispatchInput,
} from '@objectstack/metadata-core';

const SYS = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ isSystem: false, userId, positions: [], permissions: [] }) as any;
const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

const OBJECT = 'fin_expense';
const SCHEMA = {
  name: OBJECT,
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'currency', label: 'Amount' },
    category: { type: 'select', label: 'Category' },
    note: { type: 'textarea', label: 'Note' },
    approval_state: { type: 'select', label: 'Approval State' },
  },
};

/** The record as the triggering save left it, and as it stood before. */
const SAVED = { id: 'x1', name: 'Trip', amount: 900, category: 'travel', note: 'n1', approval_state: 'pending' };
const BEFORE = { id: 'x1', name: 'Trip', amount: 500, category: 'travel', note: 'n1', approval_state: 'draft' };

function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', [{ id: 'u1' }, { id: 'u2' }]]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$or') return (v as any[]).some((sub) => matches(row, sub));
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  const writes: Array<{ object: string; data: any; options?: any }> = [];
  const fake = {
    tables,
    writes,
    /** Fields this engine drops from a write to the subject, as a `readonlyWhen` that holds does. */
    dropped: new Set<string>(),
    /** A refusal the subject's next write meets, as a validation rule's. */
    refuse: undefined as string | undefined,
    /** The rule that refusal names (`constraint.rule`), as a named validation rule's does. */
    refuseRule: undefined as string | undefined,
    getSchema: (object: string) => (object === OBJECT ? SCHEMA : undefined),
    async find(object: string, opts: any = {}) {
      let out = rows(object).filter((r) => matches(r, opts.where ?? opts.filter ?? {}));
      for (const ord of [...(opts.orderBy ?? [])].reverse()) {
        const dir = ord.order === 'desc' ? -1 : 1;
        out = [...out].sort((a, b) => (a[ord.field] < b[ord.field] ? -dir : a[ord.field] > b[ord.field] ? dir : 0));
      }
      if (typeof opts.limit === 'number') out = out.slice(0, opts.limit);
      return out.map((r) => ({ ...r }));
    },
    async insert(object: string, data: any) { rows(object).push({ ...data }); return { ...data }; },
    async update(object: string, data: any, options?: EngineUpdateDispatchInput) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      if (object === OBJECT) {
        writes.push({ object, data: { ...data }, options });
        if (fake.refuse) {
          throw Object.assign(new Error(fake.refuse), fake.refuseRule ? { constraint: { rule: fake.refuseRule } } : {});
        }
      }
      const targets = dispatch.kind === 'by-id'
        ? rows(object).filter((r) => r.id === dispatch.id)
        : rows(object).filter((r) => matches(r, options?.where));
      const kept = object === OBJECT
        ? Object.fromEntries(Object.entries(data).filter(([k]) => !fake.dropped.has(k)))
        : data;
      for (const r of targets) Object.assign(r, kept);
      return dispatch.kind === 'by-id' ? (targets[0] ? { ...targets[0] } : null) : targets.length;
    },
    async delete(object: string, options?: EngineDeleteDispatchInput) {
      const dispatch = assertEngineDeleteDispatch(options);
      const list = rows(object);
      const targets = dispatch.kind === 'by-id'
        ? list.filter((r) => r.id === dispatch.id)
        : list.filter((r) => matches(r, options?.where));
      tables.set(object, list.filter((r) => !targets.includes(r)));
      return dispatch.kind === 'by-id' ? targets.length > 0 : targets.length;
    },
  };
  return fake;
}

const REVIEW = { approvers: [{ type: 'user', value: 'u1' }], approvalStatusField: 'approval_state' };

describe('#40399 the restore at every transition that ends a request without its approval', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;
  /** What the record held when the `reject` branch's first node ran. */
  let seenOnReject: any;

  const flow = (name: string, review: Record<string, unknown> = REVIEW) => ({
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', config: review },
      { id: 'final', type: 'approval', label: 'Final', config: { ...review, approvers: [{ type: 'user', value: 'u2' }] } },
      { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
      { id: 'on_approved', type: 'mark', label: 'Approved' },
      { id: 'on_rejected', type: 'look', label: 'Rejected' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'final', label: 'approve' },
      { id: 'e3', source: 'review', target: 'on_rejected', label: 'reject' },
      { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
      { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
      { id: 'e6', source: 'final', target: 'on_approved', label: 'approve' },
      { id: 'e7', source: 'final', target: 'on_rejected', label: 'reject' },
      { id: 'e8', source: 'on_approved', target: 'end' },
      { id: 'e9', source: 'on_rejected', target: 'end' },
    ],
  });

  beforeEach(() => {
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    fake.tables.set(OBJECT, [{ ...SAVED }]);
    let t = Date.parse('2026-12-11T00:00:00Z');
    service = new ApprovalService({ engine: fake as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
    service.attachAutomation(automation);
    // Every reader here may read every field of the subject; the withheld case attaches its own.
    service.attachFieldVisibility({
      async getReadableFields(object: string) { return object === OBJECT ? ['id', ...Object.keys(SCHEMA.fields)] : undefined; },
      async getQueryableFields(object: string) { return object === OBJECT ? ['id', ...Object.keys(SCHEMA.fields)] : undefined; },
    } as any);
    registerApprovalNode(automation, service, noopLogger);
    seenOnReject = undefined;
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
    automation.registerNodeExecutor({
      type: 'look',
      async execute() { seenOnReject = { ...fake.tables.get(OBJECT)![0] }; return { success: true }; },
    });
    automation.registerFlow('expense_approval', flow('expense_approval'));
  });

  const record = () => fake.tables.get(OBJECT)![0];
  const editRecord = (patch: Record<string, unknown>) => Object.assign(record(), patch);
  const pending = async () => (await fake.find('sys_approval_request', { where: { status: 'pending' } }))[0];
  const restoreRows = (requestId?: string) => fake.find('sys_approval_action', {
    where: { action: 'restore', ...(requestId ? { request_id: requestId } : {}) },
  });
  const start = (extra: Record<string, unknown> = {}, name = 'expense_approval') =>
    automation.execute(name, { object: OBJECT, record: SAVED, previous: BEFORE, userId: 'submitter', ...extra });

  it('a reject at the first step puts the record back before the reject branch runs, with one restore row and no actor', async () => {
    await start();
    const req = await pending();
    const answer = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'too much' } as any, asUser('u1'));

    expect(record().amount).toBe(500);
    expect(seenOnReject.amount).toBe(500);
    expect(answer.restore).toEqual({ status: 'restored', restored: ['amount'], skipped: [] });
    const rows = await restoreRows(req.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBeNull();
    expect(JSON.parse(rows[0].restore_outcome)).toEqual({ amount: 'restored' });
    // Written with the mirror's attribution: the person who rejected, as the system.
    const write = fake.writes.find((w) => 'amount' in w.data)!;
    expect(write.options).toMatchObject({ multi: true, context: { isSystem: true, userId: 'u1' } });
    expect(write.options.where).toMatchObject({ id: 'x1' });
  });

  it('a reject at a later step puts back the values from before the triggering save', async () => {
    await start();
    await service.decide((await pending()).id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));
    const second = await pending();
    expect(second.flow_node_id).toBe('final');
    // The later step, opened on a resumed segment, holds the same set off the run's context.
    expect(JSON.parse(second.prior_values_json).prior_values).toEqual({ amount: 500 });
    const answer = await service.decide(second.id, { decision: 'reject', actorId: 'u2', comment: 'no' } as any, asUser('u2'));
    expect(record().amount).toBe(500);
    expect(answer.restore?.restored).toEqual(['amount']);
  });

  it('an approve, a send-back and a resubmit restore nothing', async () => {
    await start();
    const first = await pending();
    const sent = await service.sendBack(first.id, { actorId: 'u1' } as any, asUser('u1'));
    expect(sent).not.toHaveProperty('restore');
    expect(record().amount).toBe(900);
    await service.resubmit(first.id, {} as any, asUser('submitter'));
    const approved = await service.decide((await pending()).id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));
    expect(approved).not.toHaveProperty('restore');
    expect(record().amount).toBe(900);
    expect(await restoreRows()).toHaveLength(0);
  });

  it('a recall while pending puts back; a field another writer moved while pending is kept and recorded as moved', async () => {
    await start();
    const req = await pending();
    editRecord({ amount: 950 });
    const answer = await service.recall(req.id, {} as any, asUser('submitter'));
    expect(record().amount).toBe(950);
    expect(answer.restore).toEqual({ status: 'unchanged', restored: [], skipped: [{ field: 'amount', reason: 'moved' }] });
    expect(JSON.parse((await restoreRows(req.id))[0].restore_outcome)).toEqual({ amount: 'moved' });
  });

  it('an override recall of a pending request puts back', async () => {
    await start();
    const answer = await service.recall((await pending()).id, { actorId: 'admin1' } as any, SYS);
    expect(record().amount).toBe(500);
    expect(answer.restore?.status).toBe('restored');
  });

  it('a recall from the revise window puts back the set and the window\'s first changes, with no moved-value test', async () => {
    await start();
    const req = await pending();
    await service.sendBack(req.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ amount: 1000, category: 'meals' });
    const answer = await service.recall(req.id, {} as any, asUser('submitter'));
    expect(record()).toMatchObject({ amount: 500, category: 'travel' });
    expect(answer.restore?.restored.sort()).toEqual(['amount', 'category']);
  });

  it('a field moved while pending, then a send-back, then a recall from the window puts it back (#40797 L2 N5)', async () => {
    await start();
    const req = await pending();
    editRecord({ amount: 950 });
    await service.sendBack(req.id, { actorId: 'u1' } as any, asUser('u1'));
    await service.recall(req.id, {} as any, asUser('submitter'));
    expect(record().amount).toBe(500);
  });

  it('a revision that touches a new field and revises a field of the set, rejected next round, puts both back', async () => {
    await start();
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ amount: 950, note: 'revised' });
    await service.resubmit(round1.id, {} as any, asUser('submitter'));
    const round2 = await pending();
    await service.decide(round2.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(record()).toMatchObject({ amount: 500, note: 'n1' });
  });

  it('another writer\'s change inside the window is put back by the next round\'s reject; one while that round is pending is kept', async () => {
    await start();
    const round1 = await pending();
    await service.sendBack(round1.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ category: 'sync' }); // another writer, inside the window
    await service.resubmit(round1.id, {} as any, asUser('submitter'));
    const round2 = await pending();
    editRecord({ name: 'Trip (renamed)' }); // not in the set: kept whatever happens
    editRecord({ amount: 777 }); // in the set, moved while round 2 is pending: kept
    const answer = await service.decide(round2.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(record()).toMatchObject({ category: 'travel', name: 'Trip (renamed)', amount: 777 });
    expect(answer.restore?.skipped).toEqual([{ field: 'amount', reason: 'moved' }]);
  });

  for (const lockRecord of [true, false]) {
    it(`the moved-value test is made on the value with lockRecord ${lockRecord}`, async () => {
      automation.registerFlow('expense_lock', flow('expense_lock', { ...REVIEW, lockRecord }));
      await start({}, 'expense_lock');
      editRecord({ amount: 950 });
      const answer = await service.decide((await pending()).id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      expect(record().amount).toBe(950);
      expect(answer.restore?.skipped).toEqual([{ field: 'amount', reason: 'moved' }]);
    });
  }

  it('a refused restore puts back nothing and the transition stands; the answer carries the refusal', async () => {
    await start();
    const req = await pending();
    fake.refuse = 'Amount may not go down';
    const answer = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    fake.refuse = undefined;
    expect(answer.request.status).toBe('rejected');
    expect(answer.resumed).toBe(true);
    expect(record().amount).toBe(900);
    expect(answer.restore).toMatchObject({ status: 'refused', restored: [], refusal: 'Amount may not go down' });
    const [row] = await restoreRows(req.id);
    expect(row.comment).toBe('The values before submission were not put back: the write was refused.');
  });

  it('a value the write drops without refusing is recorded as not landed', async () => {
    await start();
    fake.dropped.add('amount');
    const answer = await service.decide((await pending()).id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(record().amount).toBe(900);
    expect(answer.restore?.skipped).toEqual([{ field: 'amount', reason: 'not_landed' }]);
  });

  it('#40399 S4: a save that changed only the status mirror field leaves an empty set: no row, nothing on the answer', async () => {
    await start({ previous: { ...SAVED, approval_state: 'draft' } });
    const answer = await service.decide((await pending()).id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(answer).not.toHaveProperty('restore');
    expect(await restoreRows()).toHaveLength(0);
  });

  it('#40399 S5: the sweep in the revise window stores the grown set and reads back a joined field that did not land', async () => {
    await start();
    const req = await pending();
    await service.sendBack(req.id, { actorId: 'u1' } as any, asUser('u1'));
    editRecord({ note: 'revised' });
    fake.dropped.add('note');
    service.attachAutomation({ ...automation, getRun: async () => ({ status: 'failed' }) } as any);
    await service.releaseDeadRunRequests();
    const after = (await fake.find('sys_approval_request', { where: { id: req.id } }))[0];
    expect(JSON.parse(after.prior_values_json).prior_values).toEqual({ amount: 500, note: 'n1' });
    const [row] = await restoreRows(req.id);
    expect(JSON.parse(row.restore_outcome)).toEqual({ amount: 'restored', note: 'not_landed' });
  });

  it('a start that is not an update holds no prior values: no restore, no row, nothing on the answer', async () => {
    await start({ previous: undefined });
    const answer = await service.decide((await pending()).id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(answer).not.toHaveProperty('restore');
    expect(record().amount).toBe(900);
    expect(await restoreRows()).toHaveLength(0);
  });

  it('restorePriorValues: false keeps the submitted values; the request still holds its prior values', async () => {
    automation.registerFlow('expense_keep', flow('expense_keep', { ...REVIEW, restorePriorValues: false }));
    await start({}, 'expense_keep');
    const req = await pending();
    expect(JSON.parse(req.prior_values_json).prior_values).toEqual({ amount: 500 });
    const answer = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(answer).not.toHaveProperty('restore');
    expect(record().amount).toBe(900);
  });

  it('a request in a subflow under the triggered run restores too', async () => {
    installBuiltinNodes(automation, { logger: noopLogger, getService() { throw new Error('none'); } } as any);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerFlow('expense_parent', {
      name: 'expense_parent', label: 'Expense Parent', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'sub', type: 'subflow', label: 'Approval', config: { flowName: 'expense_approval' } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'p1', source: 'start', target: 'sub' }, { id: 'p2', source: 'sub', target: 'end' }],
    });
    await start({}, 'expense_parent');
    await service.decide((await pending()).id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(record().amount).toBe(500);
  });

  it('N3: an assignment to `previous` before the approval node does not change the stored set', async () => {
    installBuiltinNodes(automation, { logger: noopLogger, getService() { throw new Error('none'); } } as any);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerFlow('expense_assign', {
      name: 'expense_assign', label: 'Expense Assign', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'rewrite', type: 'assignment', label: 'Rewrite', config: { assignments: { previous: { id: 'x1', amount: 1, note: 'forged' } } } },
        { id: 'review', type: 'approval', label: 'Review', config: REVIEW },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'a1', source: 'start', target: 'rewrite' },
        { id: 'a2', source: 'rewrite', target: 'review' },
        { id: 'a3', source: 'review', target: 'end', label: 'approve' },
        { id: 'a4', source: 'review', target: 'end', label: 'reject' },
      ],
    });
    await start({}, 'expense_assign');
    const req = await pending();
    expect(JSON.parse(req.prior_values_json).prior_values).toEqual({ amount: 500 });
    await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(record()).toMatchObject({ amount: 500, note: 'n1' });
  });

  it('the revision limit\'s automatic reject restores, and the send-back answer carries the outcome', async () => {
    automation.registerFlow('expense_limit', flow('expense_limit', { ...REVIEW, maxRevisions: 0 }));
    await start({}, 'expense_limit');
    const answer = await service.sendBack((await pending()).id, { actorId: 'u1' } as any, asUser('u1'));
    expect(answer.autoRejected).toBe(true);
    expect(record().amount).toBe(500);
    expect(answer.restore?.status).toBe('restored');
  });

  it('an escalation\'s auto_reject restores', async () => {
    automation.registerFlow('expense_sla', flow('expense_sla', {
      ...REVIEW, escalation: { timeoutHours: 1, action: 'auto_reject', notifySubmitter: false },
    }));
    await start({}, 'expense_sla');
    const req = await pending();
    const row = fake.tables.get('sys_approval_request')!.find((r) => r.id === req.id)!;
    row.created_at = '2026-12-01T00:00:00.000Z';
    await service.runEscalations();
    expect((await fake.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('rejected');
    expect(record().amount).toBe(500);
  });

  it('the dead-run sweep restores a pending request whose run ended', async () => {
    await start();
    const req = await pending();
    service.attachAutomation({ ...automation, getRun: async () => ({ status: 'failed' }) } as any);
    await service.releaseDeadRunRequests();
    expect((await fake.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('recalled');
    expect(record().amount).toBe(500);
    expect(await restoreRows(req.id)).toHaveLength(1);
  });

  it('the close of a request whose run the engine ended restores', async () => {
    await start();
    const req = await pending();
    const answer = await service.closeForEndedRun({ requestId: req.id, runId: req.flow_run_id, runStatus: 'cancelled' });
    expect(answer).toBe('closed-now');
    expect(record().amount).toBe(500);
  });

  it('an approval abandoned between two steps restores off its latest request, and only once', async () => {
    await start();
    const first = await pending();
    await service.decide(first.id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));
    // The run ended where the next step could still follow; that step refused to open.
    const latest = (await fake.find('sys_approval_request', { where: { id: first.id } }))[0];
    fake.tables.set('sys_approval_request', fake.tables.get('sys_approval_request')!.filter((r) => r.id === first.id));
    const answer = await service.abandonAtRefusedStep({
      runId: latest.flow_run_id, nodeId: 'final', object: OBJECT, recordId: 'x1', runStatus: 'failed',
      rootRunId: latest.root_run_id,
    });
    expect(answer).toBe('abandoned');
    expect(record().amount).toBe(500);
    editRecord({ amount: 900 });
    await service.abandonAtRefusedStep({
      runId: latest.flow_run_id, nodeId: 'final', object: OBJECT, recordId: 'x1', runStatus: 'failed',
      rootRunId: latest.root_run_id,
    });
    expect(record().amount).toBe(900);
    expect(await restoreRows(first.id)).toHaveLength(1);
  });

  /**
   * [ADR-0165 D6] The carries: each write the approval makes on the record
   * at a recall, a send-back nobody marked, the dead-run sweep and the
   * abandonment at a refused step carries the run's agent chain, as the
   * request kept it (`requestAgentChain`). None of them is a person's
   * decision, so none ends it.
   */
  describe('[ADR-0165 D6] the recall, send-back, sweep and refused-step writes carry the run\'s agent chain', () => {
    const CHAIN = { rootRunId: 'run_a0', runId: 'run_a1', agentId: 'drafter', length: 2 };
    const chainsOf = (field: string, value?: unknown) => fake.writes
      .filter((w) => field in w.data && (value === undefined || w.data[field] === value))
      .map((w) => w.options?.context?.agentChain);

    it('a recall: the `recalled` mirror and the restore', async () => {
      await start({ agentChain: CHAIN });
      await service.recall((await pending()).id, {} as any, asUser('submitter'));
      expect(chainsOf('approval_state', 'recalled')).toEqual([CHAIN]);
      expect(chainsOf('amount')).toEqual([CHAIN]);
    });

    it('a send-back its door did not mark: the `returned` mirror', async () => {
      await start({ agentChain: CHAIN });
      await service.sendBack((await pending()).id, { actorId: 'u1' } as any, asUser('u1'));
      expect(chainsOf('approval_state', 'returned')).toEqual([CHAIN]);
    });

    it('the dead-run sweep: the `recalled` mirror and the restore', async () => {
      await start({ agentChain: CHAIN });
      service.attachAutomation({ ...automation, getRun: async () => ({ status: 'failed' }) } as any);
      await service.releaseDeadRunRequests();
      expect(chainsOf('approval_state', 'recalled')).toEqual([CHAIN]);
      expect(chainsOf('amount')).toEqual([CHAIN]);
    });

    it('the abandonment at a refused step: the restore', async () => {
      await start({ agentChain: CHAIN });
      const first = await pending();
      await service.decide(first.id, { decision: 'approve', actorId: 'u1' } as any, asUser('u1'));
      const latest = (await fake.find('sys_approval_request', { where: { id: first.id } }))[0];
      fake.tables.set('sys_approval_request', fake.tables.get('sys_approval_request')!.filter((r) => r.id === first.id));
      const answer = await service.abandonAtRefusedStep({
        runId: latest.flow_run_id, nodeId: 'final', object: OBJECT, recordId: 'x1', runStatus: 'failed',
        rootRunId: latest.root_run_id,
      });
      expect(answer).toBe('abandoned');
      expect(chainsOf('amount')).toEqual([CHAIN]);
    });

    it('CONTROL: a run with no chain carries none at the same writes', async () => {
      await start();
      await service.recall((await pending()).id, {} as any, asUser('submitter'));
      expect(chainsOf('approval_state', 'recalled')).toEqual([undefined]);
      expect(chainsOf('amount')).toEqual([undefined]);
    });
  });

  it('N8: a request whose set is not recorded restores nothing, and the outcome says why', async () => {
    await start();
    const req = await pending();
    const row = fake.tables.get('sys_approval_request')!.find((r) => r.id === req.id)!;
    row.prior_values_json = null;
    let answer = await service.recall(req.id, {} as any, asUser('submitter'));
    expect(answer.restore).toEqual({ status: 'not_recorded', restored: [], skipped: [], notRecorded: 'opened_before_recording' });
    expect(record().amount).toBe(900);

    fake.tables.set(OBJECT, [{ ...SAVED }]);
    await start();
    const next = await pending();
    const nextRow = fake.tables.get('sys_approval_request')!.find((r) => r.id === next.id)!;
    nextRow.prior_values_json = JSON.stringify({ opening_reading: {}, prior_values_unrecorded: 'unreadable' });
    answer = await service.recall(next.id, {} as any, asUser('submitter'));
    expect(answer.restore).toMatchObject({ status: 'not_recorded', notRecorded: 'unreadable' });
    expect(record().amount).toBe(900);
  });

  it('a withheld field and a field never held are the same absent member on the answer and on the trail row', async () => {
    fake.tables.set(OBJECT, [{ ...SAVED, note: 'n2' }]);
    await start({ record: { ...SAVED, note: 'n2' } });
    const req = await pending();
    expect(JSON.parse(req.prior_values_json).prior_values).toEqual({ amount: 500, note: 'n1' });
    // The approver may read every field but `amount`.
    service.attachFieldVisibility({
      async getReadableFields(object: string, context?: any) {
        if (object !== OBJECT) return undefined;
        return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name', 'category', 'note'];
      },
      async getQueryableFields(object: string, context?: any) {
        if (object !== OBJECT) return undefined;
        return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name', 'category', 'note'];
      },
    } as any);
    const answer = await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
    expect(record()).toMatchObject({ amount: 500, note: 'n1' });
    expect(answer.restore).toEqual({ status: 'restored', restored: ['note'], skipped: [] });
    const served = (await service.listActions(req.id, asUser('u1'))).find((a) => a.action === 'restore')!;
    expect(served.restore).toEqual({ note: 'restored' });
    expect(served.restore).not.toHaveProperty('amount');
    expect(served.restore).not.toHaveProperty('category');
    const whole = (await service.listActions(req.id, SYS)).find((a) => a.action === 'restore')!;
    expect(whole.restore).toEqual({ amount: 'restored', note: 'restored' });
  });

  describe('the actions route tells a restore that put back nothing (restore_unchanged)', () => {
    const servedRestore = async (requestId: string, context: any = asUser('u1')) =>
      (await service.listActions(requestId, context)).find((a) => a.action === 'restore')!;

    it('a restore that put a field back serves false, and no comment', async () => {
      await start();
      const req = await pending();
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      const row = await servedRestore(req.id);
      expect(row.restore_unchanged).toBe(false);
      expect(row.comment).toBeUndefined();
    });

    it('a restore that put back no field (every field moved) serves true, and no comment', async () => {
      await start();
      const req = await pending();
      editRecord({ amount: 950 });
      await service.recall(req.id, {} as any, asUser('submitter'));
      const row = await servedRestore(req.id, asUser('submitter'));
      expect(row.restore).toEqual({ amount: 'moved' });
      expect(row.restore_unchanged).toBe(true);
      expect(row.comment).toBeUndefined();
    });

    it('a refused restore serves true and carries its sentence in comment', async () => {
      await start();
      const req = await pending();
      fake.refuse = 'Amount may not go down';
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      fake.refuse = undefined;
      const row = await servedRestore(req.id);
      expect(row.restore_unchanged).toBe(true);
      expect(row.comment).toBe('The values before submission were not put back: the write was refused.');
    });

    it('is read off the whole outcome: a reader who may read no field put back still reads false', async () => {
      await start();
      const req = await pending();
      service.attachFieldVisibility({
        async getReadableFields(object: string, context?: any) {
          if (object !== OBJECT) return undefined;
          return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name'];
        },
        async getQueryableFields(object: string, context?: any) {
          if (object !== OBJECT) return undefined;
          return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name'];
        },
      } as any);
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      const row = await servedRestore(req.id);
      expect(row.restore).toEqual({});
      expect(row.restore_unchanged).toBe(false);
    });

    it('a row of any other kind does not carry the member', async () => {
      await start();
      const req = await pending();
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      const others = (await service.listActions(req.id, asUser('u1'))).filter((a) => a.action !== 'restore');
      expect(others.length).toBeGreaterThan(0);
      for (const a of others) expect(a).not.toHaveProperty('restore_unchanged');
    });
  });

  describe('the actions route names a refused restore\'s cause (restore_refused_cause)', () => {
    const servedRestore = async (requestId: string, context: any = asUser('u1')) =>
      (await service.listActions(requestId, context)).find((a) => a.action === 'restore')!;

    it('a restore refused by a rule of the app serves app', async () => {
      await start();
      const req = await pending();
      fake.refuse = 'Amount may not go down';
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      fake.refuse = undefined;
      const row = await servedRestore(req.id);
      expect(row.restore_refused_cause).toBe('app');
    });

    it('a restore the platform held back serves its own cause (the record could not be read)', async () => {
      await start();
      const req = await pending();
      fake.tables.set(OBJECT, []);
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      const row = await servedRestore(req.id);
      expect(row.comment).toBe('The values before submission were not put back: the record could not be read.');
      expect(row.restore_refused_cause).toBe('unreadable');
    });

    it('is read off the row, not narrowed: a reader who may read no field still reads it', async () => {
      await start();
      const req = await pending();
      service.attachFieldVisibility({
        async getReadableFields(object: string, context?: any) {
          if (object !== OBJECT) return undefined;
          return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name'];
        },
        async getQueryableFields(object: string, context?: any) {
          if (object !== OBJECT) return undefined;
          return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name'];
        },
      } as any);
      fake.refuse = 'Amount may not go down';
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      fake.refuse = undefined;
      const row = await servedRestore(req.id);
      expect(row.restore).toEqual({});
      expect(row.restore_refused_cause).toBe('app');
    });

    it('a restore that was not refused, and a row of any other kind, do not carry the member', async () => {
      await start();
      const req = await pending();
      await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
      const rows = await service.listActions(req.id, asUser('u1'));
      expect(rows.some((a) => a.action === 'restore')).toBe(true);
      for (const a of rows) {
        expect(a).not.toHaveProperty('restore_refused_cause');
        expect(a).not.toHaveProperty('restore_refused_rule');
      }
    });

    describe('and the rule an app refusal names (restore_refused_rule)', () => {
      const refuseByRule = async (rule: string | undefined, afterSubmit?: () => void) => {
        await start();
        const req = await pending();
        afterSubmit?.();
        fake.refuse = 'Amount may not go down';
        fake.refuseRule = rule;
        await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
        fake.refuse = undefined;
        fake.refuseRule = undefined;
        return servedRestore(req.id);
      };

      it('an app refusal that names a rule serves that rule beside cause app', async () => {
        const row = await refuseByRule('lock_amount');
        expect(row.comment).toBe('The values before submission were not put back: the write was refused by rule \'lock_amount\'.');
        expect(row.restore_refused_cause).toBe('app');
        expect(row.restore_refused_rule).toBe('lock_amount');
      });

      it('an app refusal that names no rule serves cause app and no rule', async () => {
        const row = await refuseByRule(undefined);
        expect(row.comment).toBe('The values before submission were not put back: the write was refused.');
        expect(row.restore_refused_cause).toBe('app');
        expect(row).not.toHaveProperty('restore_refused_rule');
      });

      it('a platform cause serves no rule', async () => {
        await start();
        const req = await pending();
        fake.tables.set(OBJECT, []);
        await service.decide(req.id, { decision: 'reject', actorId: 'u1', comment: 'no' } as any, asUser('u1'));
        const row = await servedRestore(req.id);
        expect(row.restore_refused_cause).toBe('unreadable');
        expect(row).not.toHaveProperty('restore_refused_rule');
      });

      it('is not narrowed: a reader who may read no field still reads the rule', async () => {
        const row = await refuseByRule('lock_amount', () => service.attachFieldVisibility({
          async getReadableFields(object: string, context?: any) {
            if (object !== OBJECT) return undefined;
            return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name'];
          },
          async getQueryableFields(object: string, context?: any) {
            if (object !== OBJECT) return undefined;
            return context?.isSystem ? Object.keys(SCHEMA.fields) : ['id', 'name'];
          },
        } as any));
        expect(row.restore).toEqual({});
        expect(row.restore_refused_cause).toBe('app');
        expect(row.restore_refused_rule).toBe('lock_amount');
      });
    });
  });

  it('no-source precondition: a request with no recorded set serves the approver no prior value from any other source', async () => {
    await start();
    const req = await pending();
    const row = fake.tables.get('sys_approval_request')!.find((r) => r.id === req.id)!;
    row.prior_values_json = null;
    const served = await service.getRequest(req.id, SYS);
    for (const key of ['prior_values', 'opening_reading', 'send_back_reading']) expect(served).not.toHaveProperty(key);
    // The snapshot is the run's copy of the record as saved, never a prior value.
    expect((served!.payload as any).amount).toBe(900);
  });
});
