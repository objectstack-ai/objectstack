// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44569] One press of Submit reads as ONE "Submitted" row on the record's
 * approval timeline.
 *
 * ## The defect
 *
 * Every request writes a `submit` action with the submitter as its actor as it
 * opens, whichever step of the approval it is (the opening write in
 * `ApprovalService.openRequest`). A record taken through four chained
 * `approval` nodes on one submission was therefore served four
 * "Submitted · <submitter>" rows by the approvals door
 * (`GET /approvals/requests/:id/actions`, `ApprovalService.listActions`), one
 * per step opened, three of them written by the system right after an
 * approval. The record's approvals panel only concatenates each request's
 * served thread and sorts it by time, so it showed all four.
 *
 * ## What this pins
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), with the real
 * `AutomationEngine` running the flows and the real approval node opening each
 * step. The record's timeline is read the way the panel reads it: every
 * request of the record, each request's thread from `listActions`, merged and
 * ordered by time.
 *
 * - four chained steps, submitted once and approved at each: ONE `submit` row
 *   (the first step's) and four `approve` rows are served, while all four
 *   stored `submit` rows stay in `sys_approval_action` (the audit is not
 *   rewritten) and every request keeps the submitter as `submitter_id`;
 * - rows stored before requests recorded a root run (`root_run_id` empty)
 *   read the same, by their run;
 * - a reject, then a submission again: a new run, so a new approval, and its
 *   own `submit` row is served;
 * - a recall, then a submission again: the same;
 * - a send-back and a resubmit inside one run: the person's `resubmit` row is
 *   served, and the round the resubmit opened adds no `submit` row in their
 *   name;
 * - control: a one-step approval serves its `submit` row and its decision,
 *   as before.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const ORG = 'org_one_submitted_row';
const REP = 'u_rep';
const APPROVERS = ['u_a1', 'u_a2', 'u_a3', 'u_a4'] as const;

const USERS = [
  { id: REP, name: 'Rita Rep', email: 'rita@example.com' },
  ...APPROVERS.map((id, i) => ({ id, name: `Approver ${i + 1}`, email: `${id}@example.com` })),
];

const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    email: { name: 'email', label: 'Email', type: 'text' as const },
  },
};
const quote = {
  name: 'demo_quote',
  label: 'Quote',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
  },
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

const STEPS = ['regional_review', 'sales_review', 'adviser_review', 'general_manager_review'] as const;
const step = (id: string, approver: string) =>
  ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: approver }] } });

/** The card's shape: four chained `approval` nodes; approve moves on, reject (a recall too) ends the run. */
const FOUR_STEPS = {
  name: 'quote_four_steps', label: 'Quote Approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    ...STEPS.map((id, i) => step(id, APPROVERS[i])),
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e_start', source: 'start', target: STEPS[0] },
    ...STEPS.flatMap((id, i) => [
      { id: `e_${id}_approve`, source: id, target: STEPS[i + 1] ?? 'ok', label: 'approve' },
      { id: `e_${id}_reject`, source: id, target: 'no', label: 'reject' },
    ]),
  ],
};

/** One step between start and two ends: the control. */
const ONE_STEP = {
  name: 'quote_one_step', label: 'Quote One Step', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('regional_review', 'u_a1'),
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'regional_review' },
    { id: 'e2', source: 'regional_review', target: 'ok', label: 'approve' },
    { id: 'e3', source: 'regional_review', target: 'no', label: 'reject' },
  ],
};

/** One step that can send back into its own ADR-0044 revise window. */
const REVISABLE = {
  name: 'quote_revisable', label: 'Quote Revisable', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('regional_review', 'u_a1'),
    { id: 'rework', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting Revision' },
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'regional_review' },
    { id: 'e2', source: 'regional_review', target: 'ok', label: 'approve' },
    { id: 'e3', source: 'regional_review', target: 'no', label: 'reject' },
    { id: 'e4', source: 'regional_review', target: 'rework', label: 'revise' },
    { id: 'e5', source: 'rework', target: 'regional_review', label: 'resubmit', type: 'back' },
  ],
};

/** A served timeline row, as the reader reads it: what happened, by whom, on which step. */
type Line = [action: string, actor: string | null, step: string];

describe('one press of Submit reads as one "Submitted" row on the record\'s approval timeline (#44569)', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let now = Date.parse('2026-12-24T09:00:00.000Z');

  const newQuote = async (key: string) => {
    const record = { id: `Q_${key}`, title: key, organization_id: ORG };
    await engine.insert('demo_quote', record, { context: SYSTEM } as any);
    return record;
  };
  /** The rep submits `record` through `flow`: one run, paused on its first step. */
  const submit = async (flow: string, record: { id: string }): Promise<any> => {
    const run = await automation.execute(flow, { object: 'demo_quote', record, userId: REP } as any);
    expect(run.status, `${flow} on ${record.id} paused on its first step`).toBe('paused');
    return pendingOn(record.id);
  };
  /** The one pending request on a quote, or `undefined`. */
  const pendingOn = async (recordId: string): Promise<any> => {
    const rows: any[] = await engine.find('sys_approval_request', {
      where: { record_id: recordId, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    expect(rows.length, `at most one pending request on ${recordId}`).toBeLessThanOrEqual(1);
    return rows[0];
  };
  const requestsOf = async (recordId: string): Promise<any[]> =>
    engine.find('sys_approval_request', {
      where: { record_id: recordId }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYSTEM,
    } satisfies EngineQueryOptions);
  const decide = async (req: any, decision: 'approve' | 'reject', decider: string) => {
    // A rejection takes a comment (the reject action's required param).
    const comment = decision === 'reject' ? 'Not this quarter.' : undefined;
    const out = await svc.decide(req.id, { decision, actorId: decider, ...(comment ? { comment } : {}) }, asUser(decider));
    expect([out.finalized, out.resumed], `${decider} decided ${decision} on ${req.flow_node_id}`).toEqual([true, true]);
  };
  /**
   * The record's approval timeline as the record's approvals panel builds it:
   * each request's thread as the approvals door serves it, merged, by time.
   */
  const timeline = async (recordId: string, context: any = SYSTEM): Promise<Line[]> => {
    const served = [];
    for (const r of await requestsOf(recordId)) served.push(...await svc.listActions(String(r.id), context));
    return served
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .map((a): Line => [a.action, a.actor_id ?? null, String(a.step_name)]);
  };
  /** The `submit` rows stored for the quote's requests, whatever is served. */
  const storedSubmits = async (recordId: string): Promise<number> => {
    const ids = (await requestsOf(recordId)).map((r) => String(r.id));
    const rows: any[] = await engine.find('sys_approval_action', {
      where: { request_id: { $in: ids }, action: 'submit' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    return rows.length;
  };
  /** Submit once, approve at each of the four steps. */
  const approveThroughFourSteps = async (key: string) => {
    const record = await newQuote(key);
    let req = await submit('quote_four_steps', record);
    for (const [i, id] of STEPS.entries()) {
      expect(req?.flow_node_id).toBe(id);
      await decide(req, 'approve', APPROVERS[i]);
      req = await pendingOn(record.id);
    }
    expect(req, 'the last approval ended the run').toBeUndefined();
    return record;
  };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, quote, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);

    automation = new AutomationEngine(silent);
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      logger: silent,
    });
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
    automation.registerFlow('quote_four_steps', FOUR_STEPS as any);
    automation.registerFlow('quote_one_step', ONE_STEP as any);
    automation.registerFlow('quote_revisable', REVISABLE as any);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('four chained steps, submitted once: one `submit` row (the first step\'s) and four `approve` rows', async () => {
    const record = await approveThroughFourSteps('four');

    const requests = await requestsOf(record.id);
    expect(requests).toHaveLength(4);
    // One approval: one run, one root run, recorded on every request.
    expect(new Set(requests.map((r) => r.root_run_id)).size).toBe(1);
    expect(requests[0].root_run_id, 'the requests record their root run').toBeTruthy();
    // [#24817] Every step still names the person who submitted.
    expect(requests.map((r) => r.submitter_id)).toEqual([REP, REP, REP, REP]);

    const expected: Line[] = [
      ['submit', REP, 'regional_review'],
      ['approve', 'u_a1', 'regional_review'],
      ['approve', 'u_a2', 'sales_review'],
      ['approve', 'u_a3', 'adviser_review'],
      ['approve', 'u_a4', 'general_manager_review'],
    ];
    expect(await timeline(record.id)).toEqual(expected);
    // The submitter, the reader the panel serves, reads the same.
    expect(await timeline(record.id, { ...asUser(REP), organizationId: ORG })).toEqual(expected);
    // Only the reading changed: the audit keeps every row it wrote.
    expect(await storedSubmits(record.id)).toBe(4);
  });

  it('rows stored before requests recorded a root run read the same, by their run', async () => {
    const record = await approveThroughFourSteps('legacy');
    for (const r of await requestsOf(record.id)) {
      await engine.update('sys_approval_request', { id: r.id, root_run_id: null }, { context: SYSTEM } as any);
    }
    expect((await requestsOf(record.id)).map((r) => r.root_run_id ?? null)).toEqual([null, null, null, null]);

    expect((await timeline(record.id)).filter(([action]) => action === 'submit'))
      .toEqual([['submit', REP, 'regional_review']]);
  });

  it('a reject, then a submission again: a new approval, which keeps its own `submit` row', async () => {
    const record = await newQuote('rejected');
    const first = await submit('quote_four_steps', record);
    await decide(first, 'approve', 'u_a1');
    const second = await pendingOn(record.id);
    expect(second?.flow_node_id).toBe('sales_review');
    await decide(second, 'reject', 'u_a2');
    expect(await pendingOn(record.id)).toBeUndefined();

    const again = await submit('quote_four_steps', record);
    // The resubmission is a run of its own, so a chain of its own.
    expect(again.flow_run_id).not.toBe(first.flow_run_id);
    expect(again.root_run_id).toBeTruthy();
    expect(again.root_run_id).not.toBe(first.root_run_id);

    expect(await timeline(record.id)).toEqual([
      ['submit', REP, 'regional_review'],
      ['approve', 'u_a1', 'regional_review'],
      ['reject', 'u_a2', 'sales_review'],
      ['submit', REP, 'regional_review'],
    ]);
  });

  it('a recall, then a submission again: a new approval, which keeps its own `submit` row', async () => {
    const record = await newQuote('recalled');
    const first = await submit('quote_four_steps', record);
    await decide(first, 'approve', 'u_a1');
    const second = await pendingOn(record.id);
    await svc.recall(second.id, { actorId: REP }, asUser(REP));
    expect(await pendingOn(record.id)).toBeUndefined();

    const again = await submit('quote_four_steps', record);
    expect(again.root_run_id).toBeTruthy();
    expect(again.root_run_id).not.toBe(first.root_run_id);

    expect(await timeline(record.id)).toEqual([
      ['submit', REP, 'regional_review'],
      ['approve', 'u_a1', 'regional_review'],
      ['recall', REP, 'sales_review'],
      ['submit', REP, 'regional_review'],
    ]);
  });

  it('a send-back and a resubmit in one run: the `resubmit` row is served, and the round it opened adds no `submit` row', async () => {
    const record = await newQuote('revised');
    const first = await submit('quote_revisable', record);
    await svc.sendBack(first.id, { actorId: 'u_a1', comment: 'Attach the quote.' }, asUser('u_a1'));
    await svc.resubmit(first.id, { actorId: REP }, asUser(REP));
    const round2 = await pendingOn(record.id);
    expect([round2?.flow_run_id, round2?.submitter_id]).toEqual([first.flow_run_id, REP]);
    await decide(round2, 'approve', 'u_a1');

    expect(await timeline(record.id)).toEqual([
      ['submit', REP, 'regional_review'],
      ['revise', 'u_a1', 'regional_review'],
      ['resubmit', REP, 'regional_review'],
      ['approve', 'u_a1', 'regional_review'],
    ]);
    expect(await storedSubmits(record.id)).toBe(2);
  });

  it('control: a one-step approval serves its `submit` row and its decision, as before', async () => {
    const record = await newQuote('one');
    const only = await submit('quote_one_step', record);
    await decide(only, 'approve', 'u_a1');
    expect(await timeline(record.id)).toEqual([
      ['submit', REP, 'regional_review'],
      ['approve', 'u_a1', 'regional_review'],
    ]);
  });
});
