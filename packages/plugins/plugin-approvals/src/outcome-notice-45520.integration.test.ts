// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45520] An approval step's `outcomeNotice`: a flow that tells the submitter
 * the outcome itself is not joined by the platform's own notice.
 *
 * ## The defect
 *
 * The decision that ends an approval sends `approval.approved` /
 * `approval.rejected` (#24753). A flow whose `notify` step tells the submitter
 * in its own words had no way to say so, so one decision reached them twice.
 *
 * ## What this pins
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), the real
 * `AutomationEngine` with its built-in nodes, the real approval node and the
 * real `notify` node; one messaging surface records what both senders hand it:
 *
 * - each of the four values, for both decisions: which notices the submitter
 *   gets. The default (key omitted) and `platform` are the controls;
 * - the step whose decision ENDED the approval counts, not an earlier one;
 * - the setting is read from the request's opening snapshot: a flow published
 *   while the request waits changes nothing for it, and does for the next one;
 * - only the outcome notice is concerned: the approver is still asked;
 * - a snapshot nobody can read leaves the notice with the platform;
 * - [#45894] the same, for the rejection at the revision limit.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { flowTellsOutcome } from './approval-service/approval-notifier.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const SUBMITTER = 'u_sub';
const FLOW_APPROVED = 'deal.approved';
const FLOW_REJECTED = 'deal.rejected';
const PLATFORM_APPROVED = 'approval.approved';
const PLATFORM_REJECTED = 'approval.rejected';
/** [#45894] The auto-rejection at the revision limit tells the submitter on the send-back's topic. */
const PLATFORM_AUTO_REJECTED = 'approval.returned';

const text = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, type: 'text' as const, ...extra });
const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: { id: text('id', { primaryKey: true }), name: text('name'), email: text('email') },
};
const deal = {
  name: 'crm_deal',
  label: 'Deal',
  fields: { id: text('id', { primaryKey: true }), title: text('title') },
};

/** The plugin's own object definitions, as its manifest registers them. */
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: silent,
  };
  await new ApprovalsServicePlugin().init(ctx);
  return manifest.objects;
}

const approval = (id: string, approver: string, config: Record<string, unknown> = {}) =>
  ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: approver }], ...config } });
const tell = (id: string, topic: string) => ({
  id, type: 'notify', label: id,
  config: { recipients: [SUBMITTER], title: topic, message: 'In the flow\'s own words.', topic, channels: ['inbox', 'email'] },
});

/** One approval step whose two edges each lead to the flow's own notice. */
function reviewed(name: string, config: Record<string, unknown> = {}): any {
  return {
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      approval('review', 'u_alice', config),
      tell('tell_approved', FLOW_APPROVED),
      tell('tell_rejected', FLOW_REJECTED),
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'tell_approved', label: 'approve' },
      { id: 'e3', source: 'review', target: 'tell_rejected', label: 'reject' },
      { id: 'e4', source: 'tell_approved', target: 'end' },
      { id: 'e5', source: 'tell_rejected', target: 'end' },
    ],
  };
}

/** {@link reviewed}, with a revise window to send back to. */
function revisable(name: string, config: Record<string, unknown> = {}): any {
  const flow = reviewed(name, config);
  flow.nodes.push({ id: 'rework', type: 'approval_revise', label: 'Rework' });
  flow.edges.push(
    { id: 'e6', source: 'review', target: 'rework', label: 'revise' },
    { id: 'e7', source: 'rework', target: 'review', label: 'resubmit', type: 'back' },
  );
  return flow;
}

/** Two approval steps in series, each with its own setting; no notice of the flow's own. */
function ladder(name: string, first: string, second: string): any {
  return {
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      approval('mgr', 'u_alice', { outcomeNotice: first }),
      approval('exec', 'u_bob', { outcomeNotice: second }),
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'mgr' },
      { id: 'e2', source: 'mgr', target: 'exec', label: 'approve' },
      { id: 'e3', source: 'mgr', target: 'end', label: 'reject' },
      { id: 'e4', source: 'exec', target: 'end', label: 'approve' },
      { id: 'e5', source: 'exec', target: 'end', label: 'reject' },
    ],
  };
}

describe('outcomeNotice: who tells the submitter how the approval ended (#45520)', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let seq = 0;
  let now = Date.parse('2026-12-26T09:00:00.000Z');
  let emits: Array<{ topic: string; audience: unknown }> = [];

  const pendingOn = async (recordId: string): Promise<any> => {
    const rows: any[] = await engine.find('sys_approval_request', {
      where: { record_id: recordId, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    return rows[0];
  };
  /** Start `flow` on a fresh deal as the submitter; answer the request it waits on. */
  const submit = async (flow: string): Promise<any> => {
    const record = { id: `D_${++seq}`, title: `Deal ${seq}` };
    await engine.insert('crm_deal', record, { context: SYSTEM } as any);
    emits = [];
    const run = await automation.execute(flow, { object: 'crm_deal', record, userId: SUBMITTER } as any);
    expect(run.status, `${flow} waits on its first step`).toBe('paused');
    return pendingOn(record.id);
  };
  const decide = async (request: any, decision: 'approve' | 'reject', actorId = 'u_alice') => {
    const out = await svc.decide(request.id, { decision, actorId, comment: 'Read it.' }, asUser(actorId));
    // The scene: the decision ended the request and the run went on.
    expect([out.finalized, out.resumed]).toEqual([true, true]);
  };
  /** A send-back with no revision left: recorded as a rejection, and the run goes on down `reject`. */
  const sendBackPastTheLimit = async (request: any) => {
    emits = [];
    const out = await svc.sendBack(request.id, { actorId: 'u_alice', comment: 'Again.' }, asUser('u_alice'));
    expect([out.autoRejected, out.resumed, out.request.status]).toEqual([true, true, 'rejected']);
  };
  /** Every topic that reached the submitter since the last submission, sorted. */
  const heard = () => emits
    .filter((e) => Array.isArray(e.audience) && e.audience.includes(SUBMITTER))
    .map((e) => e.topic)
    .sort();

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, deal, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const [id, name] of [[SUBMITTER, 'Sam'], ['u_alice', 'Alice'], ['u_bob', 'Bob']]) {
      await engine.insert('sys_user', { id, name, email: `${id}@example.com` }, { context: SYSTEM } as any);
    }

    const messaging = {
      async emit(input: any) {
        emits.push(input);
        return { notificationId: `n_${emits.length}`, deduped: false, delivered: 1, failed: 0, deliveries: [] };
      },
    };
    automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, {
      logger: silent,
      getService: (name: string) => {
        if (name === 'messaging') return messaging;
        if (name === 'data' || name === 'objectql') return engine;
        throw new Error(`no service '${name}'`);
      },
    } as any);
    svc = new ApprovalService({
      engine: engine as any, clock: { now: () => new Date(now += 1000) }, logger: silent,
    });
    svc.attachAutomation(automation as any);
    svc.attachMessaging(messaging as any);
    registerApprovalNode(automation as any, svc, silent);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it.each([
    // The controls: what main does, one decision told twice.
    ['omitted', {}, [PLATFORM_APPROVED, FLOW_APPROVED], [PLATFORM_REJECTED, FLOW_REJECTED]],
    ['platform', { outcomeNotice: 'platform' }, [PLATFORM_APPROVED, FLOW_APPROVED], [PLATFORM_REJECTED, FLOW_REJECTED]],
    ['flow', { outcomeNotice: 'flow' }, [FLOW_APPROVED], [FLOW_REJECTED]],
    ['flow_on_approve', { outcomeNotice: 'flow_on_approve' }, [FLOW_APPROVED], [PLATFORM_REJECTED, FLOW_REJECTED]],
    ['flow_on_reject', { outcomeNotice: 'flow_on_reject' }, [PLATFORM_APPROVED, FLOW_APPROVED], [FLOW_REJECTED]],
  ] as const)('%s: what the submitter hears on an approval and on a rejection', async (label, config, onApprove, onReject) => {
    const flow = `review_${label}`;
    automation.registerFlow(flow, reviewed(flow, config));

    const approved = await submit(flow);
    // Only the outcome is concerned: the approver was asked as always.
    expect(emits.map((e) => [e.topic, e.audience])).toEqual([['approval.requested', ['u_alice']]]);
    await decide(approved, 'approve');
    expect(heard()).toEqual([...onApprove].sort());

    await decide(await submit(flow), 'reject');
    expect(heard()).toEqual([...onReject].sort());
  });

  // [#45894] A send-back past `maxRevisions` is recorded as a rejection, and
  // the platform's notice of it asks the same setting.
  it.each([
    ['omitted', {}, [PLATFORM_AUTO_REJECTED, FLOW_REJECTED]],
    ['platform', { outcomeNotice: 'platform' }, [PLATFORM_AUTO_REJECTED, FLOW_REJECTED]],
    ['flow', { outcomeNotice: 'flow' }, [FLOW_REJECTED]],
    ['flow_on_approve', { outcomeNotice: 'flow_on_approve' }, [PLATFORM_AUTO_REJECTED, FLOW_REJECTED]],
    ['flow_on_reject', { outcomeNotice: 'flow_on_reject' }, [FLOW_REJECTED]],
  ] as const)('%s: what the submitter hears on the rejection at the revision limit', async (label, config, told) => {
    const flow = `limit_${label}`;
    automation.registerFlow(flow, revisable(flow, { ...config, maxRevisions: 0 }));
    await sendBackPastTheLimit(await submit(flow));
    expect(heard()).toEqual([...told].sort());
  });

  it('at the revision limit, a snapshot nobody can read leaves the notice with the platform', async () => {
    automation.registerFlow('limit_unread', revisable('limit_unread', { outcomeNotice: 'flow' }));
    let request = await submit('limit_unread');
    // An unreadable snapshot has the default limit, three send-backs.
    for (let round = 1; round <= 3; round++) {
      await svc.sendBack(request.id, { actorId: 'u_alice' }, asUser('u_alice'));
      await svc.resubmit(request.id, { actorId: SUBMITTER }, asUser(SUBMITTER));
      request = await pendingOn(request.record_id);
    }
    await engine.update('sys_approval_request', { id: request.id, node_config_json: '{"outcomeNotice":' }, { context: SYSTEM } as any);
    await sendBackPastTheLimit(request);
    expect(heard()).toEqual([PLATFORM_AUTO_REJECTED, FLOW_REJECTED].sort());
  });

  it('with several steps, the step whose decision ended the approval counts', async () => {
    automation.registerFlow('last_leaves_it', ladder('last_leaves_it', 'platform', 'flow'));
    automation.registerFlow('first_leaves_it', ladder('first_leaves_it', 'flow', 'platform'));

    // Ended by the second step.
    for (const [flow, told] of [['last_leaves_it', []], ['first_leaves_it', [PLATFORM_APPROVED]]] as const) {
      const first = await submit(flow);
      await decide(first, 'approve');
      const second = await pendingOn(first.record_id);
      expect(second?.flow_node_id).toBe('exec');
      emits = [];
      const submitter = String(second.submitter_id);
      await decide(second, 'approve', 'u_bob');
      expect(emits.filter((e) => (e.audience as string[]).includes(submitter)).map((e) => e.topic), flow).toEqual(told);
    }
    // Ended by the first.
    for (const [flow, told] of [['last_leaves_it', [PLATFORM_REJECTED]], ['first_leaves_it', []]] as const) {
      await decide(await submit(flow), 'reject');
      expect(heard(), flow).toEqual(told);
    }
  });

  it('a request keeps the setting it opened with; the next one takes the published flow\'s', async () => {
    automation.registerFlow('republished', reviewed('republished'));
    const waiting = await submit('republished');
    automation.registerFlow('republished', reviewed('republished', { outcomeNotice: 'flow' }));

    await decide(waiting, 'approve');
    expect(heard()).toEqual([PLATFORM_APPROVED, FLOW_APPROVED].sort());

    await decide(await submit('republished'), 'approve');
    expect(heard()).toEqual([FLOW_APPROVED]);
  });

  it.each([
    ['no snapshot', undefined],
    ['null', null],
    ['unreadable JSON', '{"outcomeNotice":'],
    ['JSON null', 'null'],
    ['no key', '{"approvers":[]}'],
    ['a value the contract does not declare', '{"outcomeNotice":"nobody"}'],
  ])('%s leaves both outcomes with the platform', (_label, stored) => {
    expect([flowTellsOutcome(stored, 'approve'), flowTellsOutcome(stored, 'reject')]).toEqual([false, false]);
  });
});
