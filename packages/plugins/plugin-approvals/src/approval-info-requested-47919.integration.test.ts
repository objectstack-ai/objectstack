// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47919] `info_requested_at` says that a request waits for its submitter's
 * answer, so that the submitter's Home can say it too.
 *
 * Before, a question from an approver was a message on the thread and a
 * notification; the request itself read `pending` as before, and nothing the
 * submitter opens told them that it waits for them.
 *
 * Driven through the real `ApprovalService`, `AutomationEngine` and approval
 * node on a real `ObjectQL` over `SqlDriver` (better-sqlite3, in-memory).
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { claimTransition } from './approval-service/request-transition.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string, extra: Record<string, unknown> = {}) =>
  ({ userId, positions: [], permissions: [], ...extra }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const SUBMITTER = 'u_sub';
const APPROVER = 'u_app';
const SECOND = 'u_two';

const text = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, type: 'text' as const, ...extra });
const sysUser = {
  name: 'sys_user', label: 'User',
  fields: { id: text('id', { primaryKey: true }), name: text('name'), email: text('email') },
};
const deal = {
  name: 'crm_deal', label: 'Deal',
  fields: { id: text('id', { primaryKey: true }), title: text('title') },
};

/** The plugin's own object definitions, as its manifest registers them. */
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  await new ApprovalsServicePlugin().init({
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: silent,
  } as any);
  return manifest.objects;
}

/** One approval step that can be sent back, waiting on `approvers`. */
function reviewed(name: string, approvers: string[], config: Record<string, unknown> = {}): any {
  return {
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      {
        id: 'review', type: 'approval', label: 'Review',
        config: { approvers: approvers.map((value) => ({ type: 'user', value })), ...config },
      },
      { id: 'revise', type: 'approval_revise', label: 'Revise' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'end', label: 'approve' },
      { id: 'e3', source: 'review', target: 'end', label: 'reject' },
      { id: 'e4', source: 'review', target: 'revise', label: 'revise' },
      { id: 'e5', source: 'revise', target: 'review', type: 'back' },
    ],
  };
}

describe('a request that waits for its submitter\'s answer says so (#47919)', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let seq = 0;
  let now = Date.parse('2026-12-29T09:00:00.000Z');

  const stored = async (id: string): Promise<any> => (await engine.find('sys_approval_request', {
    where: { id }, context: SYSTEM,
  } satisfies EngineQueryOptions))[0];
  /** Start the flow on a fresh deal; the id of the request it waits on. */
  const submit = async (userId: string | null = SUBMITTER): Promise<string> => {
    const record = { id: `D_${++seq}`, title: `Deal ${seq}` };
    await engine.insert('crm_deal', record, { context: SYSTEM } as any);
    const run = await automation.execute('plain', { object: 'crm_deal', record, userId } as any);
    expect(run.status).toBe('paused');
    return (await engine.find('sys_approval_request', {
      where: { record_id: record.id, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions))[0].id;
  };
  const ask = (id: string, who = APPROVER) =>
    svc.requestInfo(id, { actorId: who, comment: 'Which cost centre?' }, asUser(who));
  const say = (id: string, who: string) => svc.comment(id, { actorId: who, comment: 'Here it is.' }, asUser(who));
  const waits = async (id: string) => Boolean((await stored(id)).info_requested_at);
  const asked = async (): Promise<string> => {
    const id = await submit();
    await ask(id);
    expect(await waits(id)).toBe(true);
    return id;
  };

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
    for (const [id, name] of [[SUBMITTER, 'Sam'], [APPROVER, 'Alice'], [SECOND, 'Bob']]) {
      await engine.insert('sys_user', { id, name, email: `${id}@example.com` }, { context: SYSTEM } as any);
    }
    automation = new AutomationEngine(silent);
    installBuiltinNodes(automation, {
      logger: silent,
      getService: (name: string) => {
        if (name === 'data' || name === 'objectql') return engine;
        throw new Error(`no service '${name}'`);
      },
    } as any);
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(now += 1000) }, logger: silent });
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, silent);
    automation.registerFlow('plain', reviewed('plain', [APPROVER, SECOND], { behavior: 'unanimous' }));
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('a question sets it, the submitter\'s answer clears it, and a second question sets it again', async () => {
    const id = await submit();
    expect(await waits(id)).toBe(false);
    await ask(id);
    const first = (await stored(id)).info_requested_at;
    expect(first).toBeTruthy();

    await say(id, SUBMITTER);
    expect(await waits(id)).toBe(false);

    await ask(id, SECOND);
    const second = (await stored(id)).info_requested_at;
    expect(new Date(second).getTime()).toBeGreaterThan(new Date(first).getTime());
  });

  it('a comment from an approver, and one of several approvals, leave it', async () => {
    const id = await asked();
    await say(id, SECOND);
    expect(await waits(id)).toBe(true);
    await svc.decide(id, { decision: 'approve', actorId: SECOND } as any, asUser(SECOND));
    expect(await stored(id)).toMatchObject({ status: 'pending' });
    expect(await waits(id)).toBe(true);
  });

  const ends: Array<[string, string, (id: string) => Promise<unknown>]> = [
    ['an approval', 'approved', async (id) => {
      await svc.decide(id, { decision: 'approve', actorId: APPROVER } as any, asUser(APPROVER));
      await svc.decide(id, { decision: 'approve', actorId: SECOND } as any, asUser(SECOND));
    }],
    ['a rejection', 'rejected', (id) => svc.decide(id, { decision: 'reject', actorId: APPROVER, comment: 'No.' } as any, asUser(APPROVER))],
    ['a recall', 'recalled', (id) => svc.recall(id, { actorId: SUBMITTER } as any, asUser(SUBMITTER))],
    ['a send back', 'returned', (id) => svc.sendBack(id, { actorId: APPROVER, comment: 'Again.' } as any, asUser(APPROVER))],
  ];
  it.each(ends)('%s ends the wait', async (_name, status, end) => {
    const id = await asked();
    await end(id);
    const row = await stored(id);
    expect(row.status).toBe(status);
    expect(row.info_requested_at ?? null).toBeNull();
  });

  it('a question that lands between a decision\'s read and its write leaves no mark', async () => {
    const id = await submit();
    const raw = await stored(id);
    await ask(id);
    const host = { engine: engine as any, systemContext: SYSTEM };
    await claimTransition(host, raw, { status: 'rejected', pending_approvers: null });
    expect((await stored(id)).info_requested_at ?? null).toBeNull();
  });

  it('a request nobody submitted waits for nobody\'s answer', async () => {
    const id = await submit(null);
    await ask(id);
    expect(await waits(id)).toBe(false);
  });
});
