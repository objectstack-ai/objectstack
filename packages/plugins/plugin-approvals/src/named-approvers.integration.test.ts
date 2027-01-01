// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47665] `namedApproversOnly` and [#47725] `standbyApprovers` on an approval
 * step, through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL).
 *
 * - each way around the approvers a step names (an administrator's decision,
 *   recall and reassignment, an approver's hand-over, an out-of-office
 *   substitute, the submitter's recall) is refused with the option on, and
 *   works with it off;
 * - a request nobody on the step can decide any more can be reassigned by an
 *   administrator, to another person, and still not decided by one; a read that fails
 *   is never "nobody";
 * - the administrators a step that finds nobody opens on hand it on, and
 *   decide nothing;
 * - a stand-by approver is not asked, can open the request and ends the step,
 *   and may do nothing else;
 * - the served `viewer` offers each caller what the doors accept.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindSecurityCatalogReader, type SecurityCatalogEntry, type SecurityCatalogReader } from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const ORG = 'org_a';
const ADMIN = ['organization_admin'];
const as = (userId: string, permissions: string[] = [], positions: string[] = []) =>
  ({ userId, tenantId: ORG, positions, permissions }) as any;

const USERS = ['u_sub', 'u_admin', 'u_ann', 'u_ben', 'u_sam', 'u_zoe', 'u_gone', 'u_out', 'u_away', 'u_deputy', 'u_eng'];
/** `u_out` is a member of no organization any more; `u_gone` is banned. */
const MEMBERS = USERS.filter((id) => id !== 'u_out');

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objectDef = (name: string, fields: string[], extra: Record<string, unknown> = {}) => ({
  name, label: name,
  fields: { id: { ...text('id'), primaryKey: true }, ...Object.fromEntries(fields.map((f) => [f, text(f)])), ...extra },
});
const catalog: SecurityCatalogReader = (() => {
  const entry = (name: string): SecurityCatalogEntry => ({ type: 'permission', name, definition: { name }, source: 'registry' });
  return {
    async resolve(type, name) { return type === 'permission' && ADMIN.includes(name) ? entry(name) : undefined; },
    async list(type) { return type === 'permission' ? ADMIN.map(entry) : []; },
  };
})();
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  await new ApprovalsServicePlugin().init({
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  } as any);
  return manifest.objects;
}

const user = (value: string, group?: string) => ({ type: 'user', value, ...(group ? { group } : {}) });
const position = (value: string) => ({ type: 'position', value });
const NAMED = { namedApproversOnly: true };
const FORBIDDEN = /^FORBIDDEN:/;

describe('namedApproversOnly and standbyApprovers on an approval step', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let now = Date.parse('2026-12-28T09:00:00.000Z');
  let seq = 0;
  const sent: any[] = [];

  const open = async (approvers: any[], extra: Record<string, unknown> = {}): Promise<any> => {
    const key = `PO_${seq += 1}`;
    const record = { id: key, title: key, engineer: 'u_eng' };
    await engine.insert('purchase_order', record, { context: SYSTEM } as any);
    return svc.openNodeRequest({
      object: 'purchase_order', recordId: key, runId: `run_${key}`, nodeId: 'gate', flowName: 'po_approval',
      config: { approvers, behavior: 'first_response', ...extra } as any,
      submitterId: 'u_sub', record, organizationId: ORG,
    }, as('u_sub'));
  };
  const rowOf = async (id: string): Promise<any> => (await engine.find('sys_approval_request', { where: { id }, context: SYSTEM }))[0];
  const actionsOf = async (id: string): Promise<any[]> =>
    engine.find('sys_approval_action', { where: { request_id: id }, context: SYSTEM }) as any;
  const actionOf = async (id: string, kind: string) => (await actionsOf(id)).find((a) => a.action === kind);
  const indexOf = async (id: string) =>
    ((await engine.find('sys_approval_approver', { where: { request_id: id }, context: SYSTEM })) as any[]).map((r) => r.approver).sort();
  const viewerOf = async (id: string, context: any) => (await svc.getRequest(id, context) as any)?.viewer;
  const decide = (id: string, who: string, decision: 'approve' | 'reject', permissions: string[] = [], positions: string[] = []) =>
    svc.decide(id, { decision, actorId: who, ...(decision === 'reject' ? { comment: 'No.' } : {}) } as any, as(who, permissions, positions));
  const recall = (id: string, who: string, permissions: string[] = []) => svc.recall(id, { actorId: who } as any, as(who, permissions));
  const reassign = (id: string, who: string, to: string, permissions: string[] = []) =>
    svc.reassign(id, { actorId: who, to } as any, as(who, permissions));
  const refused = async (act: Promise<unknown>): Promise<any> => {
    const err = await act.then(() => undefined, (e) => e);
    expect(err, 'the door refuses').toBeInstanceOf(Error);
    return err;
  };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [
      objectDef('sys_user', ['name', 'email', 'manager_id', 'ban_expires'], { banned: { name: 'banned', label: 'banned', type: 'boolean' } }),
      objectDef('sys_member', ['user_id', 'organization_id', 'role']),
      objectDef('sys_user_position', ['user_id', 'position', 'organization_id']),
      objectDef('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id']),
      objectDef('purchase_order', ['title', 'engineer']),
      ...(await packageObjects()),
    ]) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    await relaxTenantColumns(engine, ['sys_user', 'purchase_order']);
    bindSecurityCatalogReader(engine, catalog);
    for (const id of USERS) {
      await engine.insert('sys_user', { id, name: `Name of ${id}`, email: `${id}@example.com`, banned: id === 'u_gone' }, { context: SYSTEM } as any);
    }
    for (const user_id of MEMBERS) {
      await engine.insert('sys_member', { id: `m_${user_id}`, user_id, organization_id: ORG, role: 'member' }, { context: SYSTEM } as any);
    }
    await engine.insert('sys_user_permission_set', {
      id: 'ups_admin', user_id: 'u_admin', permission_set: 'organization_admin', organization_id: ORG,
    }, { context: SYSTEM } as any);
    for (const [user_id, held] of [['u_sam', 'deputy'], ['u_gone', 'left']]) {
      await engine.insert('sys_user_position', { id: `pos_${held}`, user_id, position: held, organization_id: ORG }, { context: SYSTEM } as any);
    }
    await engine.insert('sys_approval_delegation', {
      id: 'dlg', delegator_id: 'u_away', delegate_id: 'u_deputy', reason: 'leave', organization_id: ORG,
      valid_from: '2026-12-01T00:00:00.000Z', valid_until: '2027-12-31T00:00:00.000Z',
      created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
    }, { context: SYSTEM } as any);
    svc = new ApprovalService({
      engine: engine as any, clock: { now: () => new Date(now += 1000) },
      logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
    });
    svc.attachMessaging({ emit: (async (input: any) => { sent.push(input); }) as any });
  });
  beforeEach(() => { sent.length = 0; });
  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  describe('[#47665] each way around the named approvers', () => {
    const ways: Array<[string, (id: string) => Promise<unknown>]> = [
      ['an administrator approves', (id) => decide(id, 'u_admin', 'approve', ADMIN)],
      ['an administrator rejects', (id) => decide(id, 'u_admin', 'reject', ADMIN)],
      ['an administrator recalls', (id) => recall(id, 'u_admin', ADMIN)],
      ['an administrator reassigns', (id) => reassign(id, 'u_admin', 'u_zoe', ADMIN)],
      ['an approver hands it on', (id) => reassign(id, 'u_ann', 'u_zoe')],
      ['the submitter recalls', (id) => recall(id, 'u_sub')],
    ];

    it.each(ways)('%s: refused with the option on, and nothing is written', async (_way, act) => {
      const { id } = await open([user('u_ann')], NAMED);
      const before = await rowOf(id);
      const err = await refused(act(id));
      expect(err.message).toMatch(FORBIDDEN);
      expect(err.userMessage).toMatch(/named on this step/);
      expect(await rowOf(id)).toEqual(before);
      expect((await actionsOf(id)).map((a) => a.action)).toEqual(['submit']);
    });

    it.each(ways)('%s: works with it off', async (_way, act) => {
      const { id } = await open([user('u_ann')]);
      await act(id);
      expect((await actionsOf(id)).length).toBe(2);
    });

    it('an out-of-office substitute is not put in, among the fallback approvers either; off, they are', async () => {
      expect((await open([user('u_away')], NAMED)).pending_approvers).toEqual(['u_away']);
      const fallback = { onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_away')] };
      expect((await open([position('nobody')], { ...NAMED, ...fallback })).pending_approvers).toEqual(['u_away']);
      expect((await open([user('u_away')])).pending_approvers).toEqual(['u_deputy']);
    });

    it('the named approver decides as ever, and a system context is not held', async () => {
      const one = await open([user('u_ann')], NAMED);
      await decide(one.id, 'u_ann', 'approve');
      expect((await rowOf(one.id)).status).toBe('approved');
      const other = await open([user('u_ann')], NAMED);
      await svc.recall(other.id, { actorId: 'u_sub' } as any, SYSTEM);
      expect((await rowOf(other.id)).status).toBe('recalled');
    });
  });

  describe('[#47665] a request nobody on the step can decide', () => {
    it.each([
      ['a banned approver', [user('u_gone')], {}],
      ['a former member', [user('u_ann')], { move: 'u_out' }],
      ['an account that is gone', [user('u_ann')], { move: 'u_deleted' }],
      ['a position only a banned person holds', [user('u_ann')], { move: 'position:left' }],
      ['an address nobody acts under', [user('u_ann')], { move: 'team:design' }],
      ['the person the record keeps out', [user('u_ann')], { move: 'u_eng', config: { excludeUsersInFields: ['engineer'] } }],
      ['the submitter the step keeps out', [user('u_ann')], { move: 'u_sub', config: { excludeSubmitter: true } }],
    ] as Array<[string, any[], { move?: string; config?: Record<string, unknown> }]>)(
      '%s: an administrator reassigns it to a person, and cannot decide it', async (_who, approvers, { move, config }) => {
        const { id } = await open(approvers, { ...NAMED, ...config });
        // The slate as a later change of the directory leaves it.
        if (move) await engine.update('sys_approval_request', { id, pending_approvers: move }, { context: SYSTEM } as any);
        expect((await refused(decide(id, 'u_admin', 'approve', ADMIN))).message).toMatch(FORBIDDEN);
        expect((await refused(recall(id, 'u_admin', ADMIN))).message).toMatch(FORBIDDEN);
        expect(await viewerOf(id, as('u_admin', ADMIN))).toMatchObject({ can_override: false, can_override_reassign: true });
        expect((await refused(reassign(id, 'u_admin', 'position:deputy', ADMIN))).message).toMatch(/^VALIDATION_FAILED:/);

        await reassign(id, 'u_admin', 'u_zoe', ADMIN);
        expect((await rowOf(id)).pending_approvers).toBe('u_zoe');
        expect(await actionOf(id, 'reassign')).toMatchObject({ actor_id: 'u_admin', reassign_to: 'u_zoe', via_override: true });
        expect((await refused(reassign(id, 'u_admin', 'u_ben', ADMIN))).message).toMatch(FORBIDDEN);
        await decide(id, 'u_zoe', 'approve');
        expect((await rowOf(id)).status).toBe('approved');
      });

    it('one stand-by approver who can decide keeps the door shut', async () => {
      const { id } = await open([user('u_gone')], { ...NAMED, standbyApprovers: [user('u_sam')] });
      expect((await refused(reassign(id, 'u_admin', 'u_zoe', ADMIN))).message).toMatch(FORBIDDEN);
      await decide(id, 'u_sam', 'approve');
      expect((await rowOf(id)).status).toBe('approved');
    });

    it('one approver who can decide: an administrator is offered nothing', async () => {
      const { id } = await open([user('u_ann')], NAMED);
      expect(await viewerOf(id, as('u_admin', ADMIN))).toMatchObject({ can_override: false, can_override_reassign: false });
    });

    it.each(['sys_user', 'sys_member'])('a failed read of %s is not "nobody": the reassignment is refused, and can be sent again', async (table) => {
      const { id } = await open([user('u_gone'), user('u_out')], NAMED);
      await engine.update('sys_approval_request', { id, pending_approvers: 'u_out' }, { context: SYSTEM } as any);
      const find = engine.find.bind(engine);
      const broken = vi.spyOn(engine, 'find').mockImplementation(((object: string, query: any) => (
        object === table && JSON.stringify(query?.where ?? {}).includes('u_out')
          ? Promise.reject(new Error('the directory is away')) : find(object, query))) as any);
      try {
        expect((await refused(reassign(id, 'u_admin', 'u_zoe', ADMIN))).message).toMatch(/^INVALID_STATE: .*the directory is away/);
        expect(await viewerOf(id, as('u_admin', ADMIN))).toMatchObject({ can_override_reassign: false });
      } finally {
        broken.mockRestore();
      }
      await reassign(id, 'u_admin', 'u_zoe', ADMIN);
      expect((await rowOf(id)).pending_approvers).toBe('u_zoe');
    });

    it('a list that names no record asks nobody whether the step is stuck; the record\'s own list says it', async () => {
      const { id, record_id } = await open([user('u_gone')], NAMED);
      const at = async (filter: object) => (await svc.listRequests({ status: 'pending', ...filter }, as('u_admin', ADMIN))).find((r) => r.id === id) as any;
      const reads = vi.spyOn(engine, 'find');
      try {
        expect((await at({})).viewer).toMatchObject({ named_approvers_only: true, can_override_reassign: false });
        expect(reads.mock.calls.filter(([object, query]: any[]) => object === 'sys_user' && query?.fields?.includes('banned'))).toEqual([]);
      } finally {
        reads.mockRestore();
      }
      expect((await at({ object: 'purchase_order', recordId: record_id })).viewer).toMatchObject({ can_override_reassign: true });
    });

    it('it goes to somebody other than the person who reassigns it, whichever address of theirs is named', async () => {
      const { id } = await open([user('u_gone')], NAMED);
      const before = await rowOf(id);
      for (const to of ['u_admin', 'u_admin@example.com', 'U_Admin@Example.com', 'position:chief']) {
        const err = await refused(svc.reassign(id, { actorId: 'u_admin', to } as any, as('u_admin', ADMIN, ['chief'])));
        expect(err.message, to).toMatch(/^VALIDATION_FAILED:/);
        if (!to.includes(':')) expect(err.userMessage).toMatch(/somebody other than the person who reassigns it/);
      }
      expect(await rowOf(id)).toEqual(before);
      expect((await viewerOf(id, as('u_admin', ADMIN))).reassign_refused_user_ids).toContain('u_admin');
      const off = await open([user('u_gone')]);
      await reassign(off.id, 'u_admin', 'u_admin', ADMIN);
      expect((await rowOf(off.id)).pending_approvers).toBe('u_admin');
    });
  });

  describe('[#47665] a step that finds nobody as it opens, under admin_rescue', () => {
    const NOBODY = [position('nobody')];
    const admin = as('u_admin', ADMIN);
    const inInbox = async (id: string) => (await svc.listRequests({ approverId: 'u_admin', status: 'pending' }, admin)).find((r) => r.id === id) as any;

    it('the administrators are told and hand it on; they decide nothing', async () => {
      const { id, pending_approvers } = await open(NOBODY, NAMED);
      expect(pending_approvers).toEqual(['u_admin']);
      expect(sent.map((m) => [m.audience, m.payload.title])).toEqual([[['u_admin'], 'Choose an approver']]);
      const offered = { can_act: false, can_send_back: false, can_override: false, can_override_approve: false, can_override_reassign: true };
      expect(await viewerOf(id, admin)).toMatchObject(offered);
      expect((await inInbox(id)).viewer).toMatchObject(offered);
      for (const act of [decide(id, 'u_admin', 'approve', ADMIN), decide(id, 'u_admin', 'reject', ADMIN), decide(id, 'u_admin', 'approve'),
        recall(id, 'u_admin', ADMIN), svc.sendBack(id, { actorId: 'u_admin' } as any, admin), svc.issueActionTokens(id, 'u_admin')]) {
        expect((await refused(act)).message).toMatch(FORBIDDEN);
      }
      expect((await refused(reassign(id, 'u_admin', 'u_admin', ADMIN))).message).toMatch(/^VALIDATION_FAILED:/);

      await reassign(id, 'u_admin', 'u_zoe', ADMIN);
      expect((await rowOf(id)).pending_approvers).toBe('u_zoe');
      expect(await actionOf(id, 'reassign')).toMatchObject({ actor_id: 'u_admin', reassign_from: 'u_admin', reassign_to: 'u_zoe', via_override: true });
      expect(await inInbox(id)).toBeUndefined();
      expect(await viewerOf(id, admin)).toMatchObject({ can_override_reassign: false });
      await decide(id, 'u_zoe', 'approve');
      expect((await rowOf(id)).status).toBe('approved');
    });

    it.each(['first_response', 'unanimous', 'quorum', 'per_group'])('with two administrators, one hands a %s step to the other, who decides it', async (behavior) => {
      await engine.insert('sys_user_permission_set', { id: 'ups_two', user_id: 'u_ben', permission_set: 'organization_admin', organization_id: ORG }, { context: SYSTEM } as any);
      try {
        const { id, pending_approvers } = await open([{ ...position('nobody'), group: 'legal' }], { ...NAMED, behavior });
        expect([...pending_approvers].sort()).toEqual(['u_admin', 'u_ben']);
        await reassign(id, 'u_admin', 'u_ben', ADMIN);
        expect((await rowOf(id)).pending_approvers).toBe('u_ben');
        expect(await viewerOf(id, as('u_ben', ADMIN))).toMatchObject({ can_act: true, can_override_reassign: false });
        await decide(id, 'u_ben', 'approve', ADMIN);
        expect((await rowOf(id)).status).toBe('approved');
      } finally {
        await engine.delete('sys_user_permission_set', { where: { id: 'ups_two' }, context: SYSTEM } as any);
      }
    });

    it('a stand-by approver still decides it, and then there is nothing to hand on', async () => {
      const { id } = await open(NOBODY, { ...NAMED, standbyApprovers: [user('u_sam')] });
      expect((await refused(reassign(id, 'u_admin', 'u_zoe', ADMIN))).message).toMatch(FORBIDDEN);
      expect(await viewerOf(id, admin)).toMatchObject({ can_act: false, can_override_reassign: false });
      await decide(id, 'u_sam', 'approve');
      expect((await rowOf(id)).status).toBe('approved');
      const away = await open(NOBODY, { ...NAMED, standbyApprovers: [user('u_gone')] });
      await reassign(away.id, 'u_admin', 'u_zoe', ADMIN);
      expect((await rowOf(away.id)).pending_approvers).toBe('u_zoe');
    });

    it('an administrator the step names as a stand-by approver decides as one', async () => {
      const { id } = await open(NOBODY, { ...NAMED, standbyApprovers: [user('u_admin')] });
      expect(await viewerOf(id, admin)).toMatchObject({ can_act: false, can_decide_as_standby: true });
      await decide(id, 'u_admin', 'approve', ADMIN);
      expect(await actionOf(id, 'approve')).toMatchObject({ via_standby: true, via_override: false });
    });

    it('standing in for a part of the step, they hand on that part alone', async () => {
      const { id, pending_approvers } = await open([user('u_ann', 'legal'), user('u_eng', 'tech')], {
        ...NAMED, behavior: 'per_group', excludeUsersInFields: ['engineer'],
      });
      expect(pending_approvers).toEqual(['u_ann', 'u_admin']);
      await decide(id, 'u_ann', 'approve');
      expect((await refused(decide(id, 'u_admin', 'approve', ADMIN))).message).toMatch(FORBIDDEN);
      await reassign(id, 'u_admin', 'u_zoe', ADMIN);
      expect((await rowOf(id)).pending_approvers).toBe('u_zoe');
      await decide(id, 'u_zoe', 'approve');
      expect((await rowOf(id)).status).toBe('approved');
      const early = await open([user('u_ann', 'legal'), user('u_eng', 'tech')], {
        ...NAMED, behavior: 'per_group', excludeUsersInFields: ['engineer'],
      });
      await reassign(early.id, 'u_admin', 'u_zoe', ADMIN);
      expect((await rowOf(early.id)).pending_approvers).toBe('u_ann,u_zoe');
      expect((await refused(reassign(early.id, 'u_admin', 'u_ben', ADMIN))).message).toMatch(FORBIDDEN);
    });

    it('handing one leaver\'s place on leaves those who stand in for the rest with theirs to hand on', async () => {
      const { id, pending_approvers } = await open([user('u_ann', 'legal'), user('u_eng', 'tech')], {
        ...NAMED, behavior: 'per_group', excludeUsersInFields: ['engineer'],
      });
      expect(pending_approvers).toEqual(['u_ann', 'u_admin']);
      const ban = (banned: boolean) => engine.update('sys_user', { id: 'u_ann', banned }, { context: SYSTEM } as any);
      await ban(true);
      try {
        await svc.reassign(id, { actorId: 'u_admin', from: 'u_ann', to: 'u_zoe' } as any, admin);
      } finally {
        await ban(false);
      }
      expect((await rowOf(id)).pending_approvers).toBe('u_admin,u_zoe');
      expect(await viewerOf(id, admin)).toMatchObject({ can_act: false, can_override_reassign: true });
      for (const verdict of ['approve', 'reject'] as const) {
        expect((await refused(decide(id, 'u_admin', verdict, ADMIN))).message).toMatch(FORBIDDEN);
      }
      await decide(id, 'u_zoe', 'approve');
      expect((await rowOf(id)).status).toBe('pending');
      await reassign(id, 'u_admin', 'u_ben', ADMIN);
      await decide(id, 'u_ben', 'approve');
      expect((await rowOf(id)).status).toBe('approved');
    });

    describe('somebody with a place of their own and one to hand on', () => {
      const PARTS = { ...NAMED, behavior: 'per_group', excludeUsersInFields: ['engineer'] };
      const groupsOf = async (id: string) => JSON.parse((await rowOf(id)).node_config_json).__approverGroups;

      it('an administrator the step names fills no other part as it opens', async () => {
        const { id, pending_approvers } = await open([user('u_admin', 'legal'), user('u_eng', 'tech')], PARTS);
        expect(pending_approvers).toEqual(['u_admin']);
        expect(await viewerOf(id, admin)).toMatchObject({ can_act: true, can_override_reassign: false });
        await decide(id, 'u_admin', 'approve', ADMIN);
        expect(await rowOf(id)).toMatchObject({ status: 'pending' });
        expect(await viewerOf(id, admin)).toMatchObject({ can_act: false, can_override_reassign: true });
        await reassign(id, 'u_admin', 'u_zoe', ADMIN);
        await decide(id, 'u_zoe', 'approve');
        expect((await rowOf(id)).status).toBe('approved');
      });

      it('an open part is not handed on while a stand-by approver can decide it', async () => {
        const openPart = async (standby: string) => {
          const { id } = await open([user('u_admin', 'legal'), user('u_eng', 'tech')], { ...PARTS, standbyApprovers: [user(standby)] });
          await decide(id, 'u_admin', 'approve', ADMIN);
          expect((await rowOf(id)).pending_approvers ?? '').toBe('');
          return id;
        };
        const waits = await openPart('u_sam');
        expect(await viewerOf(waits, admin)).toMatchObject({ can_act: false, can_override_reassign: false });
        expect((await refused(reassign(waits, 'u_admin', 'u_zoe', ADMIN))).message).toMatch(FORBIDDEN);
        await decide(waits, 'u_sam', 'approve');
        expect((await rowOf(waits)).status).toBe('approved');

        const stuck = await openPart('u_gone');
        expect(await viewerOf(stuck, admin)).toMatchObject({ can_override_reassign: true });
        await reassign(stuck, 'u_admin', 'u_zoe', ADMIN);
        await decide(stuck, 'u_zoe', 'approve');
        expect((await rowOf(stuck)).status).toBe('approved');
      });

      it('with the option off they fill it, as before', async () => {
        const { id } = await open([user('u_admin', 'legal'), user('u_eng', 'tech')], { ...PARTS, namedApproversOnly: false });
        await decide(id, 'u_admin', 'approve', ADMIN);
        expect((await rowOf(id)).status).toBe('approved');
      });

      it.each([
        ['an administrator', (id: string) => svc.reassign(id, { actorId: 'u_admin', from: 'u_ann', to: 'u_ben' } as any, admin)],
        ['the system', (id: string) => svc.reassign(id, { actorId: 'u_ann', from: 'u_ann', to: 'u_ben' } as any, SYSTEM)],
      ])('handed a leaver\'s place by %s, one who stands in for another decides the one they were handed', async (_who, move) => {
        await engine.insert('sys_user_permission_set', { id: 'ups_two', user_id: 'u_ben', permission_set: 'organization_admin', organization_id: ORG }, { context: SYSTEM } as any);
        const ban = (banned: boolean) => engine.update('sys_user', { id: 'u_ann', banned }, { context: SYSTEM } as any);
        try {
          const { id, pending_approvers } = await open([user('u_ann', 'legal'), user('u_eng', 'tech')], PARTS);
          expect([...pending_approvers].sort()).toEqual(['u_admin', 'u_ann', 'u_ben']);
          await ban(true);
          await move(id);
          expect((await rowOf(id)).pending_approvers.split(',').sort()).toEqual(['u_admin', 'u_ben']);
          expect(await groupsOf(id)).toEqual({ u_admin: ['tech'], u_ben: ['legal'] });
          await decide(id, 'u_ben', 'approve', ADMIN);
          expect(await rowOf(id)).toMatchObject({ status: 'pending', pending_approvers: 'u_admin' });
          expect((await refused(decide(id, 'u_admin', 'approve', ADMIN))).message).toMatch(FORBIDDEN);
          await reassign(id, 'u_admin', 'u_zoe', ADMIN);
          await decide(id, 'u_zoe', 'approve');
          expect((await rowOf(id)).status).toBe('approved');
        } finally {
          await ban(false);
          await engine.delete('sys_user_permission_set', { where: { id: 'ups_two' }, context: SYSTEM } as any);
        }
      });
    });

    it('an emailed link decides only for a slot that decides', async () => {
      const { id } = await open([user('u_ann')], NAMED);
      const { approve } = await svc.issueActionTokens(id, 'u_ann');
      expect(await svc.peekActionToken(approve)).toMatchObject({ ok: true });
      const config = JSON.parse((await rowOf(id)).node_config_json);
      await engine.update('sys_approval_request', { id, node_config_json: JSON.stringify({ ...config, __handingOn: ['u_ann'] }) }, { context: SYSTEM } as any);
      for (const use of [svc.peekActionToken(approve), svc.redeemActionToken(approve)]) {
        expect(await use).toMatchObject({ ok: false, reason: 'not_approver' });
      }
      expect((await rowOf(id)).status).toBe('pending');
    });

    it('a stored name written into the config is dropped, and with the option off they decide as before', async () => {
      const { id } = await open([user('u_ann')], { __handingOn: ['u_ann'] });
      await decide(id, 'u_ann', 'approve');
      const off = await open(NOBODY);
      expect((await rowOf(off.id)).node_config_json).not.toContain('__handingOn');
      expect(sent.map((m) => m.payload.title)).toContain('Approval requested');
      expect((await inInbox(off.id)).viewer).toMatchObject({ can_act: true, can_override_reassign: false });
      await decide(off.id, 'u_admin', 'approve', ADMIN);
      expect(await actionOf(off.id, 'approve')).toMatchObject({ acted_as: 'u_admin', via_override: false });
    });
  });

  describe('[#47725] stand-by approvers', () => {
    const STANDBY = { standbyApprovers: [user('u_sam')] };

    it('are not asked: no notification, no place on the slate, nothing waiting for them; they can open the request', async () => {
      const { id, pending_approvers } = await open([user('u_ann')], STANDBY);
      expect(pending_approvers).toEqual(['u_ann']);
      expect(sent.flatMap((m) => m.audience)).toEqual(['u_ann']);
      const sam = as('u_sam');
      expect((await svc.listRequests({ approverId: 'u_sam', status: 'pending' }, sam)).map((r) => r.id)).not.toContain(id);
      expect(await svc.countRequests({ approverId: 'u_sam', status: 'pending' }, sam)).toBe(0);
      expect((await svc.listRequests({ status: 'pending' }, sam)).map((r) => r.id)).toContain(id);
      expect((await svc.getRequest(id, sam))?.id).toBe(id);
      expect(await svc.getRequest(id, as('u_zoe'))).toBeNull();
      expect(await indexOf(id)).toEqual(['standby:u_sam', 'u_ann']);
      await svc.rebuildApproverIndex();
      expect(await indexOf(id)).toEqual(['standby:u_sam', 'u_ann']);
    });

    it.each([
      ['first_response', [user('u_ann'), user('u_ben')], {}],
      ['unanimous', [user('u_ann'), user('u_ben')], {}],
      ['quorum', [user('u_ann'), user('u_ben')], { minApprovals: 2 }],
      ['per_group', [user('u_ann', 'legal'), user('u_ben', 'finance')], {}],
    ])('one decision ends a %s step, and its history says whose it was', async (behavior, approvers, extra) => {
      const { id } = await open(approvers, { behavior, ...extra, ...STANDBY, ...NAMED });
      await decide(id, 'u_sam', 'approve');
      expect((await rowOf(id)).status).toBe('approved');
      expect(await actionOf(id, 'approve')).toMatchObject({ actor_id: 'u_sam', via_override: false, via_standby: true, acted_as: null });
      expect(await indexOf(id)).toEqual([]);
      const served = await svc.listActions(id, as('u_sam'));
      expect(served.find((a) => a.action === 'approve')).toMatchObject({ via_standby: true });
    });

    it('a co-approval on a unanimous step keeps them able to decide it', async () => {
      const { id } = await open([user('u_ann'), user('u_ben')], { behavior: 'unanimous', ...STANDBY });
      await decide(id, 'u_ann', 'approve');
      expect(await actionOf(id, 'approve')).toMatchObject({ via_standby: false, acted_as: 'u_ann' });
      expect((await rowOf(id)).status).toBe('pending');
      expect(await indexOf(id)).toEqual(['standby:u_sam', 'u_ben']);
      await decide(id, 'u_sam', 'reject');
      expect((await rowOf(id)).status).toBe('rejected');
    });

    it('a position among them is decided by who holds it', async () => {
      const held = await open([user('u_ann')], { standbyApprovers: [position('deputy')] });
      await decide(held.id, 'u_sam', 'approve');
      expect((await rowOf(held.id)).status).toBe('approved');
      const unstaffed = await open([user('u_ann')], { standbyApprovers: [position('later')] });
      const zoe = as('u_zoe', [], ['later']);
      expect((await svc.getRequest(unstaffed.id, zoe))?.id).toBe(unstaffed.id);
      await decide(unstaffed.id, 'u_zoe', 'approve', [], ['later']);
      expect((await rowOf(unstaffed.id)).status).toBe('approved');
    });

    it.each([['with', NAMED], ['without', {}]])('may not reassign, recall or send back, %s namedApproversOnly', async (_with, named) => {
      const { id } = await open([user('u_ann')], { ...STANDBY, ...named });
      expect((await refused(reassign(id, 'u_sam', 'u_zoe'))).message).toMatch(FORBIDDEN);
      expect((await refused(recall(id, 'u_sam'))).message).toMatch(FORBIDDEN);
      expect((await refused(svc.sendBack(id, { actorId: 'u_sam' } as any, as('u_sam')))).message).toMatch(FORBIDDEN);
    });

    it('the exclusions of the step hold for them, and somebody it asks is not listed twice', async () => {
      const { id } = await open([user('u_ann')], {
        excludeSubmitter: true, excludeUsersInFields: ['engineer'],
        standbyApprovers: [user('u_sub'), user('u_eng'), user('u_ann'), user('u_sam')],
      });
      expect(await indexOf(id)).toEqual(['standby:u_sam', 'u_ann']);
      // The position they come to hold later lets them in no more than a slot does.
      const later = await open([user('u_ann')], { excludeSubmitter: true, standbyApprovers: [position('later')] });
      expect((await refused(decide(later.id, 'u_sub', 'approve', [], ['later']))).message).toMatch(FORBIDDEN);
    });

    it('a list that finds nobody changes nothing, and no stand-by approver keeps an empty step from its own rule', async () => {
      const { id } = await open([user('u_ann')], { standbyApprovers: [{ type: 'manager' }] });
      expect(await indexOf(id)).toEqual(['u_ann']);
      expect((await rowOf(id)).node_config_json).not.toContain('__standbyApprovers');
      expect((await open([position('nobody')], STANDBY)).pending_approvers).toEqual(['u_admin']);
    });

    it('a list written into the config under the stored name is dropped', async () => {
      const { id } = await open([user('u_ann')], { __standbyApprovers: ['u_zoe'] });
      expect((await refused(decide(id, 'u_zoe', 'approve'))).message).toMatch(/^REQUEST_NOT_FOUND:/);
    });
  });

  describe('the served viewer block offers what the doors accept', () => {
    const OFF = { named_approvers_only: false, can_decide_as_standby: false, can_override_reassign: false };
    it.each([
      ['off: an administrator', {}, 'u_admin', ADMIN, { ...OFF, can_act: false, can_override: true, can_override_approve: true }],
      ['off: a stand-by approver', {}, 'u_sam', [], { ...OFF, can_act: false, can_override: false, can_decide_as_standby: true }],
      ['on: an administrator', NAMED, 'u_admin', ADMIN, { ...OFF, can_act: false, can_override: false, can_override_approve: false, named_approvers_only: true }],
      ['on: an approver', NAMED, 'u_ann', [], { ...OFF, can_act: true, named_approvers_only: true }],
      ['on: a stand-by approver', NAMED, 'u_sam', [], { ...OFF, can_act: false, named_approvers_only: true, can_decide_as_standby: true }],
      ['on: the submitter', NAMED, 'u_sub', [], { ...OFF, is_submitter: true, named_approvers_only: true }],
    ] as Array<[string, Record<string, unknown>, string, string[], Record<string, unknown>]>)('%s', async (_who, named, who, permissions, flags) => {
      const { id } = await open([user('u_ann')], { ...named, standbyApprovers: [user('u_sam')] });
      expect(await viewerOf(id, as(who, permissions))).toMatchObject(flags);
      const listed = (await svc.listRequests({ status: 'pending' }, as(who, permissions))).find((r) => r.id === id) as any;
      expect(listed.viewer).toMatchObject(flags);
    });

    it('once it is decided, none of it is offered', async () => {
      const { id } = await open([user('u_ann')], { ...NAMED, standbyApprovers: [user('u_sam')] });
      await decide(id, 'u_ann', 'approve');
      expect(await viewerOf(id, as('u_sam'))).toBeUndefined();
      expect(await viewerOf(id, as('u_admin', ADMIN))).toMatchObject(OFF);
    });
  });
});
