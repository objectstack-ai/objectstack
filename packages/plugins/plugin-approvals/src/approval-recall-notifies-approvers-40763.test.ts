// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40763] A recall tells the approvers it was waiting on, and takes the
 * notices that asked them to act off their bell.
 *
 * Before this card `recall()` set the request `recalled`, mirrored the status
 * field and moved the run, and called no notifier, while a reassignment and a
 * decision both do. So an approver heard nothing, and the "awaiting your
 * approval" item already in their bell stayed unread, pointing at a request
 * that no longer waits on anyone.
 *
 * What this pins, through the real automation engine and approval node, with
 * a messaging double that records what reaches it and files each event as the
 * messaging service does (`sys_notification`, by its source):
 *
 *  - a recall sends `approval.recalled` to each approver on the pending slate,
 *    once, with a sentence naming the record and the person who recalled it;
 *  - the notices that asked those approvers to act on the request are marked
 *    read for each of them through the messaging service's mark-read door,
 *    and no notice about another request is;
 *  - a recall from the revise window, which waits on no approver, tells no
 *    one and marks nothing;
 *  - a messaging service without the mark-read door still gets the notice,
 *    and the recall still succeeds.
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

const asUser = (userId: string) => ({ isSystem: false, userId, positions: [], permissions: [] }) as any;
const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

/** In-memory engine double: equality / `$in` / `$or` where, orderBy, limit. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', [
    { id: 'u1', name: 'Alice Approver' },
    { id: 'u2', name: 'Bob Approver' },
    { id: 'submitter', name: 'Sam Submitter' },
  ]]]);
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
    async insert(object: string, data: any) { for (const row of [data].flat()) rows(object).push({ ...row }); return Array.isArray(data) ? data.map((row) => ({ ...row })) : { ...data }; },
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

interface Emitted {
  notificationId: string;
  topic: string;
  audience: string[];
  source?: { object: string; id: string };
  payload?: Record<string, unknown>;
  actorId?: string;
}

/**
 * A messaging double: each emit is filed as the messaging service files it
 * (one `sys_notification` event, keyed by its source), and each mark-read is
 * recorded. `withMarkRead: false` is a messaging service without that door.
 */
function makeMessaging(engine: ReturnType<typeof makeFakeEngine>, withMarkRead = true) {
  const emitted: Emitted[] = [];
  const marked: Array<{ userId: string; ids: string[] }> = [];
  let n = 0;
  const surface: any = {
    async emit(input: any) {
      const notificationId = `notif_${++n}`;
      emitted.push({ notificationId, ...input });
      await engine.insert('sys_notification', {
        id: notificationId, topic: input.topic, dedup_key: input.dedupKey ?? null,
        source_object: input.source?.object ?? null, source_id: input.source?.id ?? null,
      });
      return { notificationId };
    },
  };
  if (withMarkRead) {
    surface.markRead = async (userId: string, ids: readonly string[]) => {
      marked.push({ userId, ids: [...ids] });
      return { success: true, readCount: ids.length };
    };
  }
  return { surface, emitted, marked };
}

describe('a recall tells the approvers it was waiting on and clears their bell (#40763)', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;
  let messaging: ReturnType<typeof makeMessaging>;

  function compose(withMarkRead = true) {
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    messaging = makeMessaging(fake, withMarkRead);
    let t = Date.parse('2026-12-11T00:00:00Z');
    service = new ApprovalService({ engine: fake as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
    service.attachAutomation(automation);
    service.attachMessaging(messaging.surface);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
    automation.registerFlow('expense_approval', {
      name: 'expense_approval', label: 'Expense Approval', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'review', type: 'approval', label: 'Review',
          config: { approvers: [{ type: 'user', value: 'u1' }, { type: 'user', value: 'u2' }] },
        },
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
  }

  beforeEach(() => compose());

  /** Open a pending request on `recordId`, submitted by `submitter`. */
  async function opened(recordId: string): Promise<string> {
    const paused = await automation.execute('expense_approval', {
      object: 'fin_expense', record: { id: recordId, amount: 900 }, userId: 'submitter',
    });
    expect(paused.status).toBe('paused');
    const [req] = await fake.find('sys_approval_request', { where: { record_id: recordId, status: 'pending' } });
    return String(req.id);
  }

  const noticesOf = (topic: string, requestId: string) =>
    messaging.emitted.filter((e) => e.topic === topic && e.source?.id === requestId);

  it('tells each approver on the pending slate, once, naming the record and who recalled it', async () => {
    const requestId = await opened('x1');
    expect(noticesOf('approval.requested', requestId).map((e) => e.audience)).toEqual([['u1'], ['u2']]);

    await service.recall(requestId, { actorId: 'submitter' }, asUser('submitter'));

    const recalled = noticesOf('approval.recalled', requestId);
    expect(recalled.map((e) => e.audience)).toEqual([['u1'], ['u2']]);
    for (const notice of recalled) {
      expect(notice.actorId).toBe('submitter');
      expect(notice.payload?.title).toBe('Approval request recalled');
      expect(notice.payload?.body).toContain('Sam Submitter');
      expect(notice.payload?.body).toContain('x1');
    }
  });

  it('marks the notices that asked them to act on the request read, for each of them, and no other request\'s', async () => {
    const other = await opened('x2');
    const requestId = await opened('x1');
    const asked = noticesOf('approval.requested', requestId).map((e) => e.notificationId);
    const askedElsewhere = noticesOf('approval.requested', other).map((e) => e.notificationId);

    await service.recall(requestId, { actorId: 'submitter' }, asUser('submitter'));

    expect(messaging.marked.map((m) => m.userId)).toEqual(['u1', 'u2']);
    for (const mark of messaging.marked) {
      expect([...mark.ids].sort()).toEqual([...asked].sort());
      for (const id of askedElsewhere) expect(mark.ids).not.toContain(id);
    }
    // The recall notice itself stays unread: it is what the approver reads next.
    const recalledIds = noticesOf('approval.recalled', requestId).map((e) => e.notificationId);
    for (const mark of messaging.marked) for (const id of recalledIds) expect(mark.ids).not.toContain(id);
  });

  it('a recall from the revise window waits on no approver: it tells no one and marks nothing', async () => {
    const requestId = await opened('x1');
    await service.sendBack(requestId, { actorId: 'u1' }, asUser('u1'));

    const out = await service.recall(requestId, { actorId: 'submitter' }, asUser('submitter'));

    expect(out.request.status).toBe('recalled');
    expect(noticesOf('approval.recalled', requestId)).toEqual([]);
    expect(messaging.marked).toEqual([]);
  });

  it('a messaging service without the mark-read door still gets the notice, and the recall succeeds', async () => {
    compose(false);
    const requestId = await opened('x1');

    const out = await service.recall(requestId, { actorId: 'submitter' }, asUser('submitter'));

    expect(out.request.status).toBe('recalled');
    expect(noticesOf('approval.recalled', requestId).map((e) => e.audience)).toEqual([['u1'], ['u2']]);
  });
});
