// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40803] A request left `returned` when its flow run ends is closed.
 *
 * A send-back parks the run on the revise window (ADR-0044) and leaves the
 * request `returned`. When the run ends there without a resubmit or a recall
 * (an operator cancels it, a branch fails it, the process dies under it), no
 * door can ever act on the request again: the resubmit and the recall both
 * need the parked run. Both closes of a dead run read only `pending` before
 * this card, and the revise window's node paired no release with its pause,
 * so the request stayed `returned` and listed for ever.
 *
 * Both paths now close it as they close a pending request of a dead run
 * (`abandonForDeadRun`: `recalled`, an audit row that records nobody and names
 * the run):
 *
 *  - the ended-run close: the engine releases the revise window's pause as
 *    `cancelled` or `failed`, and the node's release hook closes the run's
 *    latest request when it is still `returned`;
 *  - the dead-run sweep, the recovery where no release is told: a `returned`
 *    request whose run reads terminal, when it still stands in its revise
 *    window.
 *
 * And what neither path touches: a round a resubmit superseded (a resubmitted
 * round stays `returned` for good), a returned request whose last
 * continuation was its resubmit, one whose stranded continuation is journaled
 * for repair, and a recall from the window, which ends the request itself.
 *
 * Driven through the real automation engine and the real approval and
 * revise-window nodes, over the in-memory engine double of
 * `approval-revise.test.ts`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import {
  assertEngineDeleteDispatch,
  assertEngineUpdateDispatch,
  type EngineDeleteDispatchInput,
  type EngineUpdateDispatchInput,
} from '@objectstack/metadata-core';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ isSystem: false, userId, positions: [], permissions: [] }) as any;
const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

/** In-memory engine double: equality / `$in` / `$or` where, orderBy, limit. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', [{ id: 'u1' }]]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$or') return (v as any[]).some((sub) => matches(row, sub));
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    tables,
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
      const targets = dispatch.kind === 'by-id'
        ? rows(object).filter((r) => r.id === dispatch.id)
        : rows(object).filter((r) => matches(r, options?.where));
      for (const r of targets) Object.assign(r, data);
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
}

describe('a request left returned when its run ends is closed (#40803)', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;

  beforeEach(() => {
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    // Ticking clock: rounds never share `created_at` (the latest-request reads order by it).
    let t = Date.parse('2026-12-11T00:00:00Z');
    service = new ApprovalService({ engine: fake as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
    service.attachAutomation(automation);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
    automation.registerFlow('expense_approval', {
      name: 'expense_approval', label: 'Expense Approval', type: 'autolaunched',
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
    });
  });

  /** Start a run, send its request back: the run parks on the revise window, the request is `returned`. */
  async function sentBack() {
    const paused = await automation.execute('expense_approval', {
      object: 'fin_expense', record: { id: 'x1', amount: 900 }, userId: 'submitter',
    });
    expect(paused.status).toBe('paused');
    const [req] = await fake.find('sys_approval_request', { where: { status: 'pending' } });
    await service.sendBack(req.id, { actorId: 'u1' }, asUser('u1'));
    expect(automation.listSuspendedRuns()).toMatchObject([{ runId: paused.runId, nodeId: 'wait_revision' }]);
    return { runId: paused.runId!, requestId: String(req.id) };
  }

  const request = async (id: string) => (await fake.find('sys_approval_request', { where: { id } }))[0];
  const actions = async (id: string) => fake.find('sys_approval_action', { where: { request_id: id } });

  /** The run reads `status` to the sweep, as after a crash where no release was told. */
  const runReads = (status: string) => service.attachAutomation({ getRun: async () => ({ status }) } as any);

  describe('the ended-run close: the revise window releases its pause', () => {
    it('a run cancelled in the window closes its returned request, as the sweep closes a dead run\'s', async () => {
      const { runId, requestId } = await sentBack();

      await automation.cancelRun(runId, 'operator cancelled the run');

      const row = await request(requestId);
      expect(row.status).toBe('recalled');
      expect(row.completed_at).toBeTruthy();
      const recall = (await actions(requestId)).filter((a: any) => a.action === 'recall');
      expect(recall).toHaveLength(1);
      // Nobody did this (ADR-0118 D1): no actor, and the row names the run and how it ended.
      expect(recall[0].actor_id).toBeNull();
      expect(recall[0].comment).toContain(runId);
      expect(recall[0].comment).toContain('cancelled');
    });

    it('a recall from the window is the recall\'s: the release finds the request closed and writes nothing more', async () => {
      const { requestId } = await sentBack();

      const out = await service.recall(requestId, { actorId: 'submitter' }, asUser('submitter'));

      expect(out.request.status).toBe('recalled');
      const recall = (await actions(requestId)).filter((a: any) => a.action === 'recall');
      expect(recall).toHaveLength(1);
      expect(recall[0].actor_id).toBe('submitter');
    });

    it('the release closes only the run\'s latest request: a superseded round stays as it was', async () => {
      const { runId, requestId } = await sentBack();
      await service.resubmit(requestId, { actorId: 'submitter' }, asUser('submitter'));
      const [round2] = await fake.find('sys_approval_request', { where: { status: 'pending' } });
      await service.sendBack(round2.id, { actorId: 'u1' }, asUser('u1'));

      await automation.cancelRun(runId, 'operator cancelled the run');

      expect((await request(String(round2.id))).status).toBe('recalled');
      expect((await request(requestId)).status).toBe('returned');
      expect((await actions(requestId)).some((a: any) => a.action === 'recall')).toBe(false);
    });
  });

  describe('the dead-run sweep: a returned request whose run reads terminal', () => {
    it('closes a returned request standing in the window of a dead run', async () => {
      const { runId, requestId } = await sentBack();
      runReads('failed');

      const out = await service.releaseDeadRunRequests();

      expect(out).toEqual({ scanned: 1, released: 1 });
      expect((await request(requestId)).status).toBe('recalled');
      const recall = (await actions(requestId)).filter((a: any) => a.action === 'recall');
      expect(recall).toHaveLength(1);
      expect(recall[0].actor_id).toBeNull();
      expect(recall[0].comment).toContain(runId);
      expect(recall[0].comment).toContain('failed');
    });

    it('leaves a returned request alone while its run is live', async () => {
      const { requestId } = await sentBack();
      runReads('paused');

      expect(await service.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
      expect((await request(requestId)).status).toBe('returned');
    });

    it('leaves a round a resubmit superseded alone: only the run\'s latest request is in the window', async () => {
      const { requestId } = await sentBack();
      await service.resubmit(requestId, { actorId: 'submitter' }, asUser('submitter'));
      const [round2] = await fake.find('sys_approval_request', { where: { status: 'pending' } });
      await service.decide(String(round2.id), { decision: 'approve', actorId: 'u1' }, SYSTEM_CTX);
      runReads('completed');

      expect(await service.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
      expect((await request(requestId)).status).toBe('returned');
    });

    it('leaves a returned request whose last continuation was its resubmit alone', async () => {
      const { requestId } = await sentBack();
      // The resubmit was recorded and resumed the run, which then went on
      // without opening a next round (a gateway past the back-edge): the
      // request left its window, and the run's end is not its death.
      await fake.insert('sys_approval_action', { id: 'aact_resubmit', request_id: requestId, action: 'resubmit', created_at: '2026-12-11T01:00:00.000Z' });
      runReads('completed');

      expect(await service.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
      expect((await request(requestId)).status).toBe('returned');
    });

    it('leaves a returned request whose stranded continuation is journaled for repair alone', async () => {
      const { requestId } = await sentBack();
      const row = await request(requestId);
      const snapshot = JSON.parse(row.node_config_json);
      await fake.update('sys_approval_request', {
        id: requestId,
        node_config_json: JSON.stringify({ ...snapshot, __strandedContinuation: { branchLabel: 'revise', output: { decision: 'revise', requestId } } }),
      });
      runReads('failed');

      expect(await service.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
      expect((await request(requestId)).status).toBe('returned');
    });
  });
});
