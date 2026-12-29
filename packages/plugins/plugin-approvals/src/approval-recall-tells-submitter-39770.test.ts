// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39770] An administrator who takes back somebody's approval request tells
 * the person who submitted it, as a colleague's recall does (#46496).
 *
 * Before, the approvers heard of it and the submitter did not: their request
 * was gone and the record was back at its earlier values, with no word.
 *
 * Driven through the real `ApprovalService`, `AutomationEngine` and approval
 * node on a real `ObjectQL` over `SqlDriver` (better-sqlite3, in-memory); the
 * messaging service is a double that records what it is asked to send.
 *
 * The controls: the submitter's own recall, an administrator's own request, a
 * colleague's recall, and a recall no person stands behind, on a pending
 * request and from the revise window.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string, extra: Record<string, unknown> = {}) =>
  ({ userId, positions: [], permissions: [], ...extra }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const SUBMITTER = 'u_sub';
const APPROVER = 'u_app';
const COLLEAGUE = 'u_col';
const ROOT = 'u_root';
const asAdmin = () => asUser(ROOT, { permissions: [ADMIN_FULL_ACCESS] });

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

describe("an administrator's recall tells the submitter (#39770)", () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let seq = 0;
  let now = Date.parse('2026-12-29T09:00:00.000Z');
  let emits: any[] = [];

  /** Start `flow` on a fresh deal; the request it waits on. */
  const submit = async (flow = 'plain', userId: string | null = SUBMITTER): Promise<any> => {
    const record = { id: `D_${++seq}`, title: `Deal ${seq}` };
    await engine.insert('crm_deal', record, { context: SYSTEM } as any);
    const run = await automation.execute(flow, { object: 'crm_deal', record, userId } as any);
    expect(run.status, `${flow} waits on its step`).toBe('paused');
    emits = [];
    return (await engine.find('sys_approval_request', {
      where: { record_id: record.id, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions))[0];
  };
  const recall = async (request: any, context: any, actorId = context.userId) => {
    const out = await svc.recall(request.id, { actorId } as any, context);
    expect(out.request.status).toBe('recalled');
  };
  const notices = () => emits.map((e) => [e.topic, ...e.audience]);
  /** What `userId` was sent, as text. */
  const sentenceTo = (userId: string) => JSON.stringify(emits.filter((e) => e.audience.includes(userId)));
  const TO_SUBMITTER = 'recalled your approval request';
  const TO_APPROVER = 'It no longer needs your decision.';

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
    for (const [id, name] of [[SUBMITTER, 'Sam'], [APPROVER, 'Alice'], [COLLEAGUE, 'Carl'], [ROOT, 'Root']]) {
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
    svc.attachMessaging({
      async emit(input: any) {
        emits.push(input);
        return { notificationId: `n_${emits.length}`, deduped: false, delivered: 1, failed: 0, deliveries: [] };
      },
    } as any);
    svc.attachObjectReadAdmission(() => ({
      explain: async (_request: any, context: any) => {
        const may = context?.userId === COLLEAGUE;
        return { allowed: may, record: { visible: may } };
      },
    }) as any);
    registerApprovalNode(automation as any, svc, silent);
    automation.registerFlow('plain', reviewed('plain', [APPROVER]));
    automation.registerFlow('own_slot', reviewed('own_slot', [SUBMITTER, APPROVER]));
    automation.registerFlow('editors', reviewed('editors', [APPROVER], { recallBy: 'record_editors' }));
    automation.registerFlow('flow_tells', reviewed('flow_tells', [APPROVER], { outcomeNotice: 'flow' }));
  });

  beforeEach(() => { emits = []; });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the submitter is told once, by name of the administrator; the approver as before', async () => {
    const request = await submit();
    await recall(request, asAdmin());
    expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
    expect(sentenceTo(SUBMITTER)).toContain(`Root ${TO_SUBMITTER}`);
    expect(sentenceTo(APPROVER)).toContain(TO_APPROVER);
    expect(emits[0]).toMatchObject({
      actorId: ROOT, dedupKey: `approval-recalled-${request.id}-${SUBMITTER}`,
      source: { object: 'sys_approval_request', id: request.id },
    });
  });

  it('a submitter who was an approver too hears the submitter\'s sentence alone', async () => {
    await recall(await submit('own_slot'), asAdmin());
    expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
    expect(sentenceTo(SUBMITTER)).toContain(`Root ${TO_SUBMITTER}`);
    expect(sentenceTo(SUBMITTER)).not.toContain(TO_APPROVER);
  });

  it('an administrator who is an approver of it tells the submitter alone', async () => {
    await recall(await submit(), asUser(APPROVER, { permissions: [ADMIN_FULL_ACCESS] }));
    expect(notices()).toEqual([['approval.recalled', SUBMITTER]]);
    expect(sentenceTo(SUBMITTER)).toContain(`Alice ${TO_SUBMITTER}`);
  });

  it('`outcomeNotice` is about a decision: a recall still tells the submitter', async () => {
    await recall(await submit('flow_tells'), asAdmin());
    expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
  });

  describe('controls', () => {
    it('a colleague\'s recall is as before', async () => {
      await recall(await submit('editors'), asUser(COLLEAGUE));
      expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
      expect(sentenceTo(SUBMITTER)).toContain(`Carl ${TO_SUBMITTER}`);
    });

    it('the submitter\'s own recall tells them nothing, an administrator\'s own request included', async () => {
      await recall(await submit(), asUser(SUBMITTER));
      expect(notices()).toEqual([['approval.recalled', APPROVER]]);
      await recall(await submit('plain', ROOT), asAdmin());
      expect(notices()).toEqual([['approval.recalled', APPROVER]]);
    });

    it('a request nobody submitted has no submitter to tell', async () => {
      await recall(await submit('plain', null), asAdmin());
      expect(notices()).toEqual([['approval.recalled', APPROVER]]);
    });

    it('a system recall names no person, so the submitter is not told, whoever it acts as', async () => {
      for (const actorId of ['sys_job', SUBMITTER]) {
        await recall(await submit(), SYSTEM, actorId);
        expect(notices(), actorId).toEqual([['approval.recalled', APPROVER]]);
        expect(sentenceTo(APPROVER)).toContain(TO_APPROVER);
      }
    });

    it('a system recall tells a submitter who was an approver what it tells an approver', async () => {
      await recall(await submit('own_slot'), SYSTEM, 'sys_job');
      expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
      expect(sentenceTo(SUBMITTER)).toContain(TO_APPROVER);
      expect(sentenceTo(SUBMITTER)).not.toContain(TO_SUBMITTER);
    });

    it('in the revise window an administrator is refused, and the submitter\'s own recall tells no one', async () => {
      const request = await submit();
      await svc.sendBack(request.id, { actorId: APPROVER, comment: 'Look again.' } as any, asUser(APPROVER));
      emits = [];
      await expect(svc.recall(request.id, { actorId: ROOT } as any, asAdmin())).rejects.toThrow('FORBIDDEN');
      expect(notices()).toEqual([]);
      await recall(request, asUser(SUBMITTER));
      expect(notices()).toEqual([]);
    });
  });
});
