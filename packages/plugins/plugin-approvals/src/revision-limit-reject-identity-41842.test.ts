// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6, ruling 7862459638] The identity the revision-limit reject
 * segment runs under, for a sender that is not a person.
 *
 * A send-back past the node's `maxRevisions` budget records a `reject` and
 * resumes the run down its `reject` edge. A person's send-back (a signed-in
 * session or an action link) names the sender as that reject's decider, so
 * the steps after it run as the sender. A send-back made with an API key, or
 * by an AI service account (`principalKind: 'agent'`), names no decider: the
 * reject segment keeps the identity the run paused with, the request's
 * submitter. That split is the ruled behaviour, kept on purpose; the audit
 * row still names the sender either way.
 *
 * These pins run the real `AutomationEngine` with a `whoami` node on the
 * reject edge, so a change that names a key or AI-account sender as the
 * decider (or one that stops naming a signed-in sender) turns them red.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine, InMemorySuspendedRunStore, resolveRunDataContext } from '@objectstack/service-automation';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { APPROVAL_DECIDER_CREDENTIAL } from '@objectstack/spec/contracts';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { registerApprovalReviseNode } from './approval-revise-node.js';

const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

/** In-memory ObjectQL stand-in for the approvals tables; `u1` is a routed account. */
function makeFakeEngine() {
  const tables = new Map<string, any[]>([['sys_user', [{ id: 'u1' }]]]);
  const rows = (o: string) => (tables.get(o) ?? (tables.set(o, []), tables.get(o)!));
  const matches = (row: any, where: any) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v && typeof v === 'object' && '$ne' in (v as any)) return row[k] !== (v as any).$ne;
    return row[k] === v;
  });
  return {
    async find(object: string, opts: any = {}) {
      const out = rows(object).filter(r => matches(r, opts.where ?? opts.filter ?? {}));
      const start = opts.offset ?? 0;
      const page = typeof opts.limit === 'number' ? out.slice(start, start + opts.limit) : out.slice(start);
      return page.map(r => ({ ...r }));
    },
    async insert(object: string, data: any) {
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

describe('[ruling 7862459638] the revision-limit reject segment runs as the submitter for a key or AI-account sender', () => {
  const GRANTS: Record<string, { positions: string[]; permissions: string[] }> = {
    submitter: { positions: ['sales_rep'], permissions: ['deal_rep'] },
    u1: { positions: ['sales_manager'], permissions: ['deal_manager'] },
  };
  const APPROVER_CTX = { userId: 'u1', isSystem: false, positions: [], permissions: [] } as any;
  const marked = (ctx: any, credential: 'session' | 'action_link' | 'api_key') =>
    ({ ...ctx, [APPROVAL_DECIDER_CREDENTIAL]: credential }) as any;
  const AS_SUBMITTER = { userId: 'submitter', permissions: ['deal_rep'] };
  const AS_SENDER = { userId: 'u1', permissions: ['deal_manager'] };
  /** start → review ─reject→ after_reject / ─revise→ rework; `maxRevisions: 0`, so the first send-back is past the budget. */
  const LIMIT_FLOW = {
    name: 'limit_flow', label: 'Limit Flow', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }], maxRevisions: 0 } },
      { id: 'after_approve', type: 'whoami', label: 'After approve' },
      { id: 'after_reject', type: 'whoami', label: 'After reject' },
      { id: 'rework', type: APPROVAL_REVISE_NODE_TYPE, label: 'Rework' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'after_approve', label: 'approve' },
      { id: 'e3', source: 'review', target: 'after_reject', label: 'reject' },
      { id: 'e4', source: 'review', target: 'rework', label: 'revise' },
      { id: 'e5', source: 'rework', target: 'review', label: 'resubmit', type: 'back' },
      { id: 'e6', source: 'after_approve', target: 'end' },
      { id: 'e7', source: 'after_reject', target: 'end' },
    ],
  };

  let data: ReturnType<typeof makeFakeEngine>;
  let service: ApprovalService;
  let seen: Record<string, { userId?: string; permissions?: string[] }>;
  let automation: AutomationEngine;

  beforeEach(() => {
    seen = {};
    data = makeFakeEngine();
    service = new ApprovalService({ engine: data as any, logger: noopLogger });
    automation = new AutomationEngine(noopLogger as any, new InMemorySuspendedRunStore());
    automation.setUserGrantsResolver(async (userId) => GRANTS[userId]);
    registerApprovalNode(automation, service, noopLogger as any);
    registerApprovalReviseNode(automation, noopLogger as any);
    automation.registerNodeExecutor({
      type: 'whoami',
      async execute(node: any, _vars: any, context: any) {
        const ctx = resolveRunDataContext(context);
        seen[node.id] = { userId: ctx?.userId, permissions: ctx?.permissions };
        return { success: true };
      },
    } as never);
    automation.registerFlow('limit_flow', LIMIT_FLOW as never);
    service.attachAutomation(automation);
  });

  async function sentBackAtTheLimit(sender: any) {
    await automation.execute('limit_flow', { object: 'crm_deal', record: { id: 'd1' }, userId: 'submitter' } as never);
    const req = (await data.find('sys_approval_request', { where: { status: 'pending' } }))[0];
    const out = await service.sendBack(req.id, { actorId: 'u1', comment: 'redo' } as any, sender);
    expect(out.autoRejected, JSON.stringify(out)).toBe(true);
    expect(out.resumed, JSON.stringify(out)).toBe(true);
    const actions = await data.find('sys_approval_action', { where: { request_id: req.id } });
    // The send-back's own rows: the `revise` it asked for, then the `reject` the budget made of it.
    const sendBackRows = actions.filter((a: any) => a.action !== 'submit');
    return { req, actions: sendBackRows.map((a: any) => ({ action: a.action, actor_id: a.actor_id })) };
  }

  it('an API-key sender: the reject steps run as the submitter, and the audit rows name the sender', async () => {
    const { actions } = await sentBackAtTheLimit(marked(APPROVER_CTX, 'api_key'));
    expect(seen.after_reject, 'the reject segment keeps the run\'s identity').toEqual(AS_SUBMITTER);
    expect(actions).toEqual([{ action: 'revise', actor_id: 'u1' }, { action: 'reject', actor_id: 'u1' }]);
  });

  it('an AI service-account sender: the reject steps run as the submitter, and the audit rows name the sender', async () => {
    const { actions } = await sentBackAtTheLimit(marked({ ...APPROVER_CTX, principalKind: 'agent' }, 'session'));
    expect(seen.after_reject, 'the reject segment keeps the run\'s identity').toEqual(AS_SUBMITTER);
    expect(actions).toEqual([{ action: 'revise', actor_id: 'u1' }, { action: 'reject', actor_id: 'u1' }]);
  });

  it('CONTROL: a signed-in sender\'s reject steps run as that sender, so the harness can tell the two apart', async () => {
    await sentBackAtTheLimit(marked(APPROVER_CTX, 'session'));
    expect(seen.after_reject).toEqual(AS_SENDER);
  });
});
