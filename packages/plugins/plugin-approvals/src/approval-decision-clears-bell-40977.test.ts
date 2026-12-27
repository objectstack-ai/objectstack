// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40977] A decision or a reassignment takes the "awaiting your approval"
 * notices off the bell of every approver who can no longer act on the request.
 *
 * #40763 cleared the approvers' bell on a recall only. A `first_response`
 * decision by one approver, or a slot handed to someone else, left the other
 * approver's act-on notice unread, pointing at a request they could no longer
 * decide. What this pins, through the real automation engine and approval
 * node with the #40763 messaging double:
 *
 *  - a decision that ends the step marks the other approver's act-on notices
 *    read, and leaves the decider's own to the caller;
 *  - a reassignment marks the notices of the approver the slot moved away
 *    from, and no one else's;
 *  - control: on a `unanimous` step the approver still owed a decision keeps
 *    their notice unread.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine } from '@objectstack/service-automation';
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
    { id: 'u3', name: 'Cleo Approver' },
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

describe('a decision or a reassignment clears the bell of approvers who can no longer act (#40977)', () => {
  let automation: AutomationEngine;
  let service: ApprovalService;
  let fake: ReturnType<typeof makeFakeEngine>;
  let messaging: ReturnType<typeof makeMessaging>;

  beforeEach(() => {
    automation = new AutomationEngine(noopLogger as any);
    fake = makeFakeEngine();
    messaging = makeMessaging(fake);
    let t = Date.parse('2026-12-19T00:00:00Z');
    service = new ApprovalService({ engine: fake as any, logger: noopLogger, clock: { now: () => new Date((t += 1000)) } });
    service.attachAutomation(automation);
    service.attachMessaging(messaging.surface);
    registerApprovalNode(automation, service, noopLogger);
    automation.registerNodeExecutor({ type: 'mark', async execute() { return { success: true }; } });
    for (const behavior of ['first_response', 'unanimous'] as const) {
      automation.registerFlow(`expense_${behavior}`, {
        name: `expense_${behavior}`, label: 'Expense Approval', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          {
            id: 'review', type: 'approval', label: 'Review',
            config: { behavior, approvers: [{ type: 'user', value: 'u1' }, { type: 'user', value: 'u2' }] },
          },
          { id: 'on_approved', type: 'mark', label: 'Approved' },
          { id: 'on_rejected', type: 'mark', label: 'Rejected' },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'review' },
          { id: 'e2', source: 'review', target: 'on_approved', label: 'approve' },
          { id: 'e3', source: 'review', target: 'on_rejected', label: 'reject' },
          { id: 'e4', source: 'on_approved', target: 'end' },
          { id: 'e5', source: 'on_rejected', target: 'end' },
        ],
      });
    }
  });

  async function opened(flow: 'first_response' | 'unanimous', recordId: string): Promise<string> {
    const paused = await automation.execute(`expense_${flow}`, {
      object: 'fin_expense', record: { id: recordId, amount: 900 }, userId: 'submitter',
    });
    expect(paused.status).toBe('paused');
    const [req] = await fake.find('sys_approval_request', { where: { record_id: recordId, status: 'pending' } });
    return String(req.id);
  }

  const askedOn = (requestId: string) => messaging.emitted
    .filter((e) => e.topic === 'approval.requested' && e.source?.id === requestId)
    .map((e) => e.notificationId).sort();

  it('a first_response decision marks the other approver\'s act-on notices read, not the decider\'s', async () => {
    const other = await opened('first_response', 'x2');
    const requestId = await opened('first_response', 'x1');
    const asked = askedOn(requestId);
    expect(asked).toHaveLength(2);

    await service.decide(requestId, { decision: 'approve', actorId: 'u1' }, asUser('u1'));

    expect(messaging.marked.map((m) => m.userId)).toEqual(['u2']);
    expect([...messaging.marked[0].ids].sort()).toEqual(asked);
    for (const id of askedOn(other)) expect(messaging.marked[0].ids).not.toContain(id);
  });

  it('a reject that ends the step clears the other approver too', async () => {
    const requestId = await opened('first_response', 'x1');

    await service.decide(requestId, { decision: 'reject', actorId: 'u2', comment: 'over budget' }, asUser('u2'));

    expect(messaging.marked.map((m) => m.userId)).toEqual(['u1']);
  });

  it('a reassignment marks the notices of the approver the slot moved away from, and no one else\'s', async () => {
    const requestId = await opened('first_response', 'x1');

    await service.reassign(requestId, { actorId: 'u2', to: 'u3' }, asUser('u2'));

    expect(messaging.marked.map((m) => m.userId)).toEqual(['u2']);
    expect(messaging.marked[0].ids).toEqual(expect.arrayContaining(askedOn(requestId)));
  });

  it('control: on a unanimous step the approver still owed a decision keeps their notice unread', async () => {
    const requestId = await opened('unanimous', 'x1');

    const out = await service.decide(requestId, { decision: 'approve', actorId: 'u1' }, asUser('u1'));

    expect(out.finalized).toBe(false);
    expect(messaging.marked).toEqual([]);
  });
});
