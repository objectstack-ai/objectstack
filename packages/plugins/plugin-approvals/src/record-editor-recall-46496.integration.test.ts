// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46496] An approval step's `recallBy: 'record_editors'`: whoever may edit
 * the record may take its waiting request back.
 *
 * ## The need
 *
 * A record locked by an approval whose submitter is away could be released by
 * an administrator alone. The step's author can now leave it to the people who
 * may edit the record.
 *
 * ## What this pins
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), the real
 * `AutomationEngine`, the real approval node. The one stand-in is the security
 * service's `explain`, which answers from a table and records how it was
 * asked; that its real answer is the person's own update of the record is the
 * dogfood test's half.
 *
 * - the colleague: what they are served before (the row alone), that they take
 *   it back, who is told, and what they see afterwards;
 * - every other door answers them as a stranger;
 * - who is refused: every principal that is not a person of the organization,
 *   and every judgement that is not a full yes;
 * - the default, the submitter and an administrator ask the security service
 *   nothing, and are answered as before.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { ApprovalService } from './approval-service.js';
import { opensRecallToRecordEditors } from './approval-service/record-editor-recall.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string, extra: Record<string, unknown> = {}) =>
  ({ userId, positions: [], permissions: [], ...extra }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const SUBMITTER = 'u_sub';
const APPROVER = 'u_app';
/** May edit every deal, and is no part of any request. */
const COLLEAGUE = 'u_col';
/** May read every deal and edit none. */
const READER = 'u_read';
const SECRET = 'only in the record';

const OPEN = 'deal_open';
const CLOSED = 'deal_closed';

const text = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, type: 'text' as const, ...extra });
const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: { id: text('id', { primaryKey: true }), name: text('name'), email: text('email') },
};
const deal = {
  name: 'crm_deal',
  label: 'Deal',
  fields: { id: text('id', { primaryKey: true }), title: text('title'), note: text('note') },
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

/** One approval step that can be sent back, waiting on the approver. */
function reviewed(name: string, config: Record<string, unknown>): any {
  return {
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: APPROVER }], ...config } },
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

describe("recallBy 'record_editors': whoever may edit the record takes the request back (#46496)", () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let seq = 0;
  let now = Date.parse('2026-12-28T09:00:00.000Z');
  let emits: any[] = [];
  let asked: Array<{ request: any; context: any }> = [];
  /** The stand-in's answer for one person; a throw is a refusal. */
  let judge: (userId: string) => any;

  const security = {
    explain: async (request: any, context: any) => {
      asked.push({ request, context });
      return judge(String(context?.userId));
    },
  };
  const YES = { allowed: true, record: { visible: true } };
  const NO = { allowed: false, record: { visible: false } };

  const stored = async (id: string): Promise<any> => (await engine.find('sys_approval_request', {
    where: { id }, context: SYSTEM,
  } satisfies EngineQueryOptions))[0];
  /** Start `flow` on a fresh deal as the submitter; the request it waits on. */
  const submit = async (flow = OPEN, userId: string | undefined = SUBMITTER): Promise<any> => {
    const record = { id: `D_${++seq}`, title: `Deal ${seq}`, note: SECRET };
    await engine.insert('crm_deal', record, { context: SYSTEM } as any);
    const run = await automation.execute(flow, { object: 'crm_deal', record, userId } as any);
    expect(run.status, `${flow} waits on its step`).toBe('paused');
    emits = [];
    asked = [];
    return (await engine.find('sys_approval_request', {
      where: { record_id: record.id, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions))[0];
  };
  const recall = (request: any, context: any, actorId = context.userId) =>
    svc.recall(request.id, { actorId } as any, context);
  const notices = () => emits.map((e) => [e.topic, ...e.audience]);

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
    for (const [id, name] of [[SUBMITTER, 'Sam'], [APPROVER, 'Alice'], [COLLEAGUE, 'Carl'], [READER, 'Rita'], ['u_root', 'Root']]) {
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
    automation.registerFlow(OPEN, reviewed(OPEN, { recallBy: 'record_editors' }));
    automation.registerFlow(CLOSED, reviewed(CLOSED, {}));
  });

  beforeEach(() => {
    svc.attachObjectReadAdmission(() => security as any);
    judge = (userId) => (userId === COLLEAGUE ? YES : NO);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  describe('the colleague', () => {
    it('is served the row alone: that there is a request and whom it waits on, nothing it holds of the record', async () => {
      const request = await submit();
      const row: any = await svc.getRequest(request.id, asUser(COLLEAGUE));
      expect(Object.keys(row).sort()).toEqual([
        'created_at', 'current_step', 'current_step_index', 'current_step_label', 'id', 'lock_record', 'object_label', 'object_name', 'organization_id',
        'payload_withheld', 'pending_approver_names', 'pending_approvers', 'process_label', 'process_name', 'record_id',
        'status', 'step_label', 'submitted_at', 'submitter_id', 'submitter_name', 'updated_at', 'viewer',
      ]);
      expect(row).toMatchObject({
        id: request.id, status: 'pending', payload_withheld: true, submitter_name: 'Sam',
        pending_approver_names: { [APPROVER]: 'Alice' },
        viewer: { can_recall_as_editor: true, can_act: false, is_submitter: false, can_override: false, can_send_back: false },
      });
      expect(JSON.stringify(row)).not.toContain(SECRET);
      // The control: the approver is served the values.
      expect(JSON.stringify(await svc.getRequest(request.id, asUser(APPROVER)))).toContain(SECRET);
    });

    it('finds it in the list and the count of that record, and in no other list', async () => {
      const request = await submit();
      const target = { object: 'crm_deal', recordId: request.record_id };
      const rows = await svc.listRequests(target, asUser(COLLEAGUE));
      expect(rows.map((r) => r.id)).toEqual([request.id]);
      expect(rows[0].viewer?.can_recall_as_editor).toBe(true);
      expect(rows[0].payload_withheld).toBe(true);
      expect(JSON.stringify(rows)).not.toContain(SECRET);
      expect(await svc.countRequests(target, asUser(COLLEAGUE))).toBe(1);
      expect(await svc.listRequests({ ...target, status: 'approved' }, asUser(COLLEAGUE))).toEqual([]);

      asked = [];
      for (const inbox of [undefined, {}, { object: 'crm_deal' }, { status: 'pending' as const }]) {
        expect(await svc.listRequests(inbox, asUser(COLLEAGUE))).toEqual([]);
        expect(await svc.countRequests(inbox, asUser(COLLEAGUE))).toBe(0);
      }
      // A search matches on values the row does not serve, so it finds nothing for them.
      expect(await svc.listRequests({ ...target, q: request.record_id }, asUser(COLLEAGUE))).toEqual([]);
      expect(await svc.countRequests({ ...target, q: request.record_id }, asUser(COLLEAGUE))).toBe(0);
      expect(asked).toEqual([]);
    });

    it('is a stranger to the history, the files and every other acting door', async () => {
      const request = await submit();
      await svc.comment(request.id, { actorId: APPROVER, comment: 'A private word.' } as any, asUser(APPROVER));
      expect((await svc.listActions(request.id, asUser(APPROVER))).length).toBeGreaterThan(0);
      expect(await svc.listActions(request.id, asUser(COLLEAGUE))).toEqual([]);
      const [action] = await engine.find('sys_approval_action', {
        where: { request_id: request.id }, context: SYSTEM,
      } satisfies EngineQueryOptions);
      expect(await svc.authorizeFileRead(action.id, asUser(APPROVER))).toBe(true);
      expect(await svc.authorizeFileRead(action.id, asUser(COLLEAGUE))).toBe(false);

      const by = asUser(COLLEAGUE);
      const input = { actorId: COLLEAGUE, comment: 'Mine now.', to: COLLEAGUE } as any;
      for (const [door, act] of [
        ['approve', () => svc.decide(request.id, { ...input, decision: 'approve' }, by)],
        ['reject', () => svc.decide(request.id, { ...input, decision: 'reject' }, by)],
        ['send back', () => svc.sendBack(request.id, input, by)],
        ['resubmit', () => svc.resubmit(request.id, input, by)],
        ['reassign', () => svc.reassign(request.id, input, by)],
        ['remind', () => svc.remind(request.id, input, by)],
        ['ask', () => svc.requestInfo(request.id, input, by)],
        ['comment', () => svc.comment(request.id, input, by)],
      ] as const) {
        await expect(act(), door).rejects.toThrow(`REQUEST_NOT_FOUND: ${request.id}`);
      }
      expect((await stored(request.id)).status).toBe('pending');
    });

    it('takes it back; the submitter and the approver are told, and the trail names the colleague', async () => {
      const request = await submit();
      const out = await recall(request, asUser(COLLEAGUE));
      expect([out.request.status, out.resumed]).toEqual(['recalled', true]);
      expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
      expect(JSON.stringify(emits[0])).toContain('Carl recalled your approval request');
      expect(emits[0].dedupKey).toBe(`approval-recalled-${request.id}-${SUBMITTER}`);
      expect(JSON.stringify(emits[1])).toContain('It no longer needs your decision.');
      // One question, about an update of that record, as the colleague themselves.
      expect(asked.map((a) => a.request)).toEqual([{ object: 'crm_deal', operation: 'update', recordId: request.record_id }]);
      expect(asked[0].context.userId).toBe(COLLEAGUE);

      // Having acted on it, they are served it whole from now on, as anybody who acted.
      const [last] = (await svc.listActions(request.id, asUser(COLLEAGUE))).slice(-1);
      expect(last).toMatchObject({ action: 'recall', actor_id: COLLEAGUE, actor_name: 'Carl' });
      const after: any = await svc.getRequest(request.id, asUser(COLLEAGUE));
      expect(after.payload?.note).toBe(SECRET);
      expect(after.viewer.can_recall_as_editor).toBe(false);
    });

    it('is told of nothing twice: a submitter who was an approver too hears the submitter\'s sentence alone', async () => {
      automation.registerFlow('self_review', reviewed('self_review', {
        recallBy: 'record_editors', approvers: [{ type: 'user', value: SUBMITTER }, { type: 'user', value: APPROVER }],
      }));
      await recall(await submit('self_review'), asUser(COLLEAGUE));
      expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
    });

    it('takes back a request nobody submitted', async () => {
      const request = await submit(OPEN, null as any);
      expect(request.submitter_id ?? null).toBeNull();
      expect((await recall(request, asUser(COLLEAGUE))).request.status).toBe('recalled');
      expect(notices()).toEqual([['approval.recalled', APPROVER]]);
    });

    it('may be an approver as well: they see it whole, and the button and the door agree', async () => {
      const request = await submit();
      await expect(recall(request, asUser(APPROVER))).rejects.toThrow('FORBIDDEN');
      expect((await svc.getRequest(request.id, asUser(APPROVER)))?.viewer?.can_recall_as_editor).toBe(false);
      judge = () => YES;
      const row = await svc.getRequest(request.id, asUser(APPROVER));
      expect(row?.viewer).toMatchObject({ can_act: true, can_recall_as_editor: true });
      expect(row?.payload_withheld).toBeUndefined();
      expect((await recall(request, asUser(APPROVER))).request.status).toBe('recalled');
      expect(notices()).toEqual([['approval.recalled', SUBMITTER]]);
    });
  });

  describe('who is refused, as if the request did not exist', () => {
    const refused = async (request: any, context: any) => {
      expect(await svc.getRequest(request.id, context)).toBeNull();
      expect(await svc.listRequests({ object: 'crm_deal', recordId: request.record_id }, context)).toEqual([]);
      expect(await svc.countRequests({ object: 'crm_deal', recordId: request.record_id }, context)).toBe(0);
      await expect(recall(request, context, context.userId)).rejects.toThrow(`REQUEST_NOT_FOUND: ${request.id}`);
      expect((await stored(request.id)).status).toBe('pending');
    };

    it.each([
      ['an agent', { principalKind: 'agent' }],
      ['an agent on behalf of the person', { principalKind: 'agent', onBehalfOf: { userId: COLLEAGUE, principalKind: 'human' } }],
      ['whoever acts on behalf of another', { onBehalfOf: { userId: SUBMITTER, principalKind: 'human' } }],
      ['a service principal', { principalKind: 'service' }],
      ['a guest', { principalKind: 'guest' }],
      ['an external member', { audience: 'external' }],
      ['an external member by posture', { posture: 'EXTERNAL' }],
      ['a member of another organization alone', { accessible_org_ids: ['org_elsewhere'] }],
    ])('%s, though the security service would say yes', async (_who, extra) => {
      const request = await submit();
      await refused(request, asUser(COLLEAGUE, extra));
      expect(asked).toEqual([]);
      // The control: the same person, as themselves.
      expect((await svc.getRequest(request.id, asUser(COLLEAGUE, { principalKind: 'human' })))?.id).toBe(request.id);
    });

    it.each([
      ['no edit right', () => NO],
      ['the object but not this record', () => ({ allowed: true, record: { visible: false } })],
      ['this record but not the object', () => ({ allowed: false, record: { visible: true } })],
      ['no verdict on the record', () => ({ allowed: true })],
      ['an error', () => { throw new Error('down'); }],
    ])('a judgement of %s', async (_what, answer) => {
      const request = await submit();
      judge = answer as any;
      await refused(request, asUser(COLLEAGUE));
      expect(asked.length).toBeGreaterThan(0);
    });

    it('no security service, or one that cannot judge', async () => {
      const request = await submit();
      for (const source of [undefined, () => undefined, () => null, () => ({ canReadObject: async () => true })]) {
        svc.attachObjectReadAdmission(source as any);
        await refused(request, asUser(COLLEAGUE));
      }
    });

    it('a request sent back: it stays with its submitter', async () => {
      const request = await submit();
      await svc.sendBack(request.id, { actorId: APPROVER, comment: 'Look again.' } as any, asUser(APPROVER));
      asked = [];
      expect((await stored(request.id)).status).toBe('returned');
      expect(await svc.getRequest(request.id, asUser(COLLEAGUE))).toBeNull();
      await expect(recall(request, asUser(COLLEAGUE))).rejects.toThrow('REQUEST_NOT_FOUND');
      expect(asked).toEqual([]);
    });

    it('naming the submitter as the actor does not make a stranger one', async () => {
      const request = await submit();
      await expect(recall(request, asUser(READER), SUBMITTER)).rejects.toThrow();
      expect((await stored(request.id)).status).toBe('pending');
    });
  });

  describe('what does not change', () => {
    it('a step that does not say it: the colleague is a stranger, and nothing is asked', async () => {
      const request = await submit(CLOSED);
      expect(await svc.getRequest(request.id, asUser(COLLEAGUE))).toBeNull();
      expect(await svc.listRequests({ object: 'crm_deal', recordId: request.record_id }, asUser(COLLEAGUE))).toEqual([]);
      await expect(recall(request, asUser(COLLEAGUE))).rejects.toThrow(`REQUEST_NOT_FOUND: ${request.id}`);
      await expect(recall(request, asUser(APPROVER))).rejects.toThrow('FORBIDDEN');
      expect(asked).toEqual([]);
    });

    it('the submitter takes back their own: nothing is asked, and they are not told', async () => {
      const request = await submit();
      const row = await svc.getRequest(request.id, asUser(SUBMITTER));
      expect(row?.viewer).toMatchObject({ is_submitter: true, can_recall_as_editor: false });
      await recall(request, asUser(SUBMITTER));
      expect(asked).toEqual([]);
      expect(notices()).toEqual([['approval.recalled', APPROVER]]);
    });

    it('an administrator takes it back as one: nothing is asked by the door, and the submitter is told', async () => {
      const request = await submit();
      await recall(request, asUser('u_root', { permissions: [ADMIN_FULL_ACCESS] }));
      expect(asked).toEqual([]);
      expect(notices()).toEqual([['approval.recalled', SUBMITTER], ['approval.recalled', APPROVER]]);
    });

    it('the setting is the one the request opened with', async () => {
      automation.registerFlow('republished', reviewed('republished', {}));
      const before = await submit('republished');
      automation.registerFlow('republished', reviewed('republished', { recallBy: 'record_editors' }));
      expect(await svc.getRequest(before.id, asUser(COLLEAGUE))).toBeNull();
      expect((await svc.getRequest((await submit('republished')).id, asUser(COLLEAGUE)))?.status).toBe('pending');
    });
  });

  it('only the literal value opens a pending request, and never one about an approvals table', () => {
    const raw = (recallBy: unknown, extra = {}) => ({
      status: 'pending', object_name: 'crm_deal', record_id: 'D_1', node_config_json: JSON.stringify({ recallBy }), ...extra,
    });
    expect(opensRecallToRecordEditors(raw('record_editors'))).toBe(true);
    for (const other of ['submitter', 'RECORD_EDITORS', 'record_editor', '', null, true, ['record_editors']]) {
      expect(opensRecallToRecordEditors(raw(other)), String(other)).toBe(false);
    }
    for (const extra of [
      { status: 'returned' }, { status: 'recalled' }, { record_id: null }, { node_config_json: '{not json' }, { node_config_json: null },
      { object_name: 'sys_approval_request' }, { object_name: 'sys_approval_action' }, { object_name: 'sys_approval_approver' },
    ]) {
      expect(opensRecallToRecordEditors(raw('record_editors', extra)), JSON.stringify(extra)).toBe(false);
    }
  });
});
