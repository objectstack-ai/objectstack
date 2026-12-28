// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46497] An approval node's `excludeUsersInFields` keeps the people that
 * fields of the record name from approving the request.
 *
 * A change order names the engineer who drew it up. That person may hold the
 * position its approval asks, or be put in a slot later, and could then approve
 * their own work: `excludeSubmitter` keeps out the submitter only.
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), with the real
 * administrator resolution reading a bound security catalog:
 *
 * - at the open these people are off the approvers, the fallback approvers and
 *   the administrators, whichever way a slot names them (an id, an email, an
 *   out-of-office chain that ends at them), and a slate nobody is left on takes
 *   the `onEmptyApprovers` route;
 * - they are read once, from the record as it stands when the request opens,
 *   and kept where a reader who may not read the field does not get them;
 * - a step whose exclusion cannot be read does not open;
 * - every door after the open keeps them out: the decision (the administrator
 *   override included), the reassignment, the SLA escalation. Their rejection
 *   stands;
 * - what a `per_group` or `quorum` step asks is counted before they are taken
 *   off, the places they leave are filled by the same route, and one person is
 *   never two approvals;
 * - CONTROLS: a step whose fields name nobody on it is as it was.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  bindSecurityCatalogReader, createMemoryI18n, type SecurityCatalogEntry, type SecurityCatalogReader,
} from '@objectstack/core';
import { SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { ApprovalsTranslations } from './translations/index.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const ORG = 'org_a';
/** An organization whose only administrator is the engineer. */
const SOLO_ORG = 'org_solo';

const as = (userId: string, permissions: string[] = [], org = ORG) =>
  ({ userId, tenantId: org, positions: [], permissions }) as any;
const ADMIN = ['organization_admin'];

const USERS = [
  'u_sub', 'u_eng', 'u_eng2', 'u_owner', 'u_admin', 'u_alice', 'u_bob', 'u_carol', 'u_fallback', 'u_away', 'u_away2',
].map((id) => ({ id, name: `Name of ${id}`, email: `${id}@example.com` }));

const GRANTS: Array<[string, string, string]> = [
  ['u_owner', 'organization_admin', ORG],
  ['u_admin', 'organization_admin_no_bypass', ORG],
  ['u_eng', 'organization_admin', SOLO_ORG],
];

/** `sys_user_position`: who holds which position in {@link ORG}. */
const POSITIONS: Array<[string, string]> = [
  ['u_eng', 'engineering'],
  ['u_eng2', 'engineering'],
  ['u_eng', 'lead_engineer'],
  ['u_eng', 'review'],
  ['u_alice', 'review'],
];

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objectDef = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: Object.fromEntries([['id', { ...text('id'), primaryKey: true }], ...fields.map((f) => [f, text(f)])]),
});

function catalogServing(names: string[]): SecurityCatalogReader {
  const entry = (name: string): SecurityCatalogEntry => ({ type: 'permission', name, definition: { name }, source: 'registry' });
  return {
    async resolve(type, name) { return type === 'permission' && names.includes(name) ? entry(name) : undefined; },
    async list(type) { return type === 'permission' ? names.map(entry) : []; },
  };
}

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

const ENGINEER = { excludeUsersInFields: ['engineer'] };
const user = (value: string, group?: string) => ({ type: 'user', value, ...(group ? { group } : {}) });
const position = (value: string, group?: string) => ({ type: 'position', value, ...(group ? { group } : {}) });
const TWO_GROUPS = [position('lead_engineer', 'engineering'), user('u_bob', 'finance')];

const REMOVED = 'People this step does not let approve were removed from its approvers';
const PLACE = 'This step asks for more approvals than the people left on it can give. An organization administrator must '
  + 'add a member who can approve it, then reassign the request to them.';
const NO_ONE = 'No one else can approve this request yet. An organization administrator must add a member who can approve '
  + 'it, then reassign the request to them.';

describe('[#46497] excludeUsersInFields keeps the people the record names from approving', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let now = Date.parse('2026-12-28T09:00:00.000Z');
  let seq = 0;
  const warned: string[] = [];
  const sent: any[] = [];

  /** Open a step on a fresh change order drawn up by `u_eng`. */
  const open = async (
    approvers: any[], extra: Record<string, unknown> = {},
    { record = {}, org = ORG, seen }: { record?: Record<string, unknown>; org?: string; seen?: Record<string, unknown> } = {},
  ): Promise<any> => {
    const key = `CO_${seq += 1}`;
    const stored = { id: key, title: key, engineer: 'u_eng', ...record };
    await engine.insert('change_order', stored, { context: SYSTEM } as any);
    return svc.openNodeRequest({
      object: 'change_order', recordId: key, runId: `run_${key}`, nodeId: 'review', flowName: 'change_order_approval',
      config: { approvers, behavior: 'first_response', ...ENGINEER, ...extra } as any,
      submitterId: 'u_sub', record: { ...stored, ...seen }, organizationId: org,
    }, as('u_sub', [], org));
  };
  const rowOf = async (id: string): Promise<any> =>
    (await engine.find('sys_approval_request', { where: { id }, context: SYSTEM }))[0];
  const configOf = async (id: string) => JSON.parse((await rowOf(id)).node_config_json);
  /** The timeline by time; what one moment wrote (the opening's rows) by action and text. */
  const inOrder = (rows: any[]) => [...rows].sort((a, b) => (
    String(a.created_at).localeCompare(String(b.created_at)) || (a.action === 'submit' ? -1 : b.action === 'submit' ? 1 : 0)
    || String(a.comment).localeCompare(String(b.comment))));
  const actionsOf = async (id: string): Promise<any[]> =>
    inOrder(await engine.find('sys_approval_action', { where: { request_id: id }, context: SYSTEM }));
  const notesOf = async (id: string) =>
    (await actionsOf(id)).filter((a) => a.action === 'comment' && !a.actor_id).map((a) => a.comment);
  const slateOf = async (id: string) => [...((await svc.getRequest(id, SYSTEM))?.pending_approvers ?? [])].sort();
  const mirrorOf = async (id: string) => (await engine.find('sys_approval_approver', {
    where: { request_id: id }, context: SYSTEM,
  }) as any[]).map((r) => r.approver).sort();
  const approve = (id: string, who: string, permissions: string[] = [], org = ORG) =>
    svc.decide(id, { decision: 'approve', actorId: who } as any, as(who, permissions, org));
  /** A slate the request comes to later, the way a later staffing puts it there. */
  const put = async (id: string, slate: string) => {
    await engine.update('sys_approval_request', { id, pending_approvers: slate }, { context: SYSTEM } as any);
    await engine.delete('sys_approval_approver', { where: { request_id: id }, multi: true, context: SYSTEM } as any);
    for (const approver of slate.split(',')) {
      await engine.insert('sys_approval_approver', { id: `${id}_${approver}`, request_id: id, approver, organization_id: ORG }, { context: SYSTEM } as any);
    }
  };

  /** The step's time is up. */
  const overdue = async (id: string) => {
    await engine.update('sys_approval_request', { id, created_at: new Date(now - 10 * 3600_000).toISOString() }, { context: SYSTEM } as any);
    await svc.runEscalations();
  };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    const defs = [
      objectDef('sys_user', ['name', 'email', 'manager_id']),
      objectDef('sys_member', ['user_id', 'organization_id', 'role']),
      objectDef('sys_user_position', ['user_id', 'position', 'organization_id']),
      objectDef('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id']),
      objectDef('sys_team', ['name', 'organization_id']),
      objectDef('sys_team_member', ['team_id', 'user_id']),
      SysBusinessUnit, SysBusinessUnitMember,
      objectDef('change_order', ['title', 'engineer', 'co_authors', 'owner_id']),
      ...(await packageObjects()),
    ];
    for (const def of defs) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    await relaxTenantColumns(engine, ['sys_user', 'change_order', 'sys_team_member']);
    bindSecurityCatalogReader(engine, catalogServing(['organization_admin', 'organization_admin_no_bypass']));
    for (const u of USERS) {
      await engine.insert('sys_user', { ...u, ...(u.id === 'u_sub' ? { manager_id: 'u_eng' } : {}) }, { context: SYSTEM } as any);
    }
    await engine.insert('sys_team', { id: 'team_design', name: 'Design', organization_id: ORG }, { context: SYSTEM } as any);
    await engine.insert('sys_business_unit', { id: 'unit_design', name: 'Design', kind: 'department', active: true, organization_id: ORG }, { context: SYSTEM } as any);
    for (const user_id of ['u_eng', 'u_carol']) {
      await engine.insert('sys_team_member', { id: `tm_${user_id}`, team_id: 'team_design', user_id }, { context: SYSTEM } as any);
      await engine.insert('sys_business_unit_member', {
        id: `bm_${user_id}`, business_unit_id: 'unit_design', user_id, organization_id: ORG,
      }, { context: SYSTEM } as any);
    }
    const members = [...USERS.map((u) => [u.id, ORG, 'member']), ['u_eng', SOLO_ORG, 'owner'], ['u_sub', SOLO_ORG, 'member'], ['u_bob', SOLO_ORG, 'member']];
    for (const [i, [user_id, organization_id, role]] of members.entries()) {
      await engine.insert('sys_member', { id: `m_${i}`, user_id, organization_id, role }, { context: SYSTEM } as any);
    }
    for (const [i, [user_id, permission_set, organization_id]] of GRANTS.entries()) {
      await engine.insert('sys_user_permission_set', { id: `ups_${i}`, user_id, permission_set, organization_id }, { context: SYSTEM } as any);
    }
    for (const [i, [user_id, held]] of POSITIONS.entries()) {
      await engine.insert('sys_user_position', { id: `pos_${i}`, user_id, position: held, organization_id: ORG }, { context: SYSTEM } as any);
    }
    for (const [delegator_id, delegate_id] of [['u_away', 'u_eng'], ['u_away2', 'u_away']]) {
      await engine.insert('sys_approval_delegation', {
        id: `dlg_${delegator_id}`, delegator_id, delegate_id, reason: 'leave', organization_id: ORG,
        valid_from: '2026-12-01T00:00:00.000Z', valid_until: '2027-12-31T00:00:00.000Z',
        created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
      }, { context: SYSTEM } as any);
    }
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      logger: { warn: (line: string) => { warned.push(line); }, info: () => {}, error: () => {}, debug: () => {} } as any,
      ownershipQueues: () => ({ expandMembers: async (name: string) => (name === 'design' ? ['u_eng', 'u_carol'] : []) }),
    });
    svc.attachMessaging({ emit: (async (input: any) => { sent.push(input); }) as any });
  });

  beforeEach(() => { warned.length = 0; sent.length = 0; });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  describe('at the open', () => {
    it('leaves everyone else on the slate and says so, naming neither the person nor the field', async () => {
      const row = await open([position('review')]);
      expect(row.pending_approvers).toEqual(['u_alice']);
      expect(await notesOf(row.id)).toEqual([`${REMOVED}; the remaining approvers decide it.`]);
    });

    it('a slate nobody is left on opens on the administrators', async () => {
      const row = await open([position('lead_engineer')]);
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
      expect(await notesOf(row.id)).toEqual([
        `${REMOVED}; this organization's administrators decide in their place.`,
        "Routed to this organization's administrators because the approver slate named no one: people this step does not "
          + 'let approve were the only approvers it resolved to.',
      ]);
    });

    it('…or on the declared fallback approvers, who are screened too', async () => {
      const onto = (value: string) => open([position('lead_engineer')], {
        onEmptyApprovers: 'fallback', fallbackApprovers: [user(value)],
      });
      const row = await onto('u_fallback');
      expect(row.pending_approvers).toEqual(['u_fallback']);
      expect(await notesOf(row.id)).toEqual([`${REMOVED}; the step's fallback approvers decide in their place.`]);
      expect([...(await onto('u_eng')).pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
    });

    it("…or, with onEmptyApprovers: 'fail', not at all", async () => {
      await expect(open([position('lead_engineer')], { onEmptyApprovers: 'fail' })).rejects.toThrow(
        /^NO_APPROVERS: .* other than people the node's excludeUsersInFields removes, /,
      );
    });

    it('an administrator the record names is no administrator here; with no other one, nobody is on the slate', async () => {
      const row = await open([user('u_eng')], {}, { org: SOLO_ORG });
      expect(row.pending_approvers).toEqual([]);
      expect(await notesOf(row.id)).toEqual([NO_ONE, `${REMOVED}, and no one else could take their place.`]);
      await expect(approve(row.id, 'u_eng', ADMIN, SOLO_ORG)).rejects.toThrow(
        `FORBIDDEN: 'u_eng' is somebody this approval step keeps from approving (excludeUsersInFields), so they cannot approve it. ${NO_ONE}`,
      );
    });

    it('takes them off however a slot names them: an id, an email, the end of an out-of-office chain', async () => {
      const row = await open([user('u_eng'), user('u_eng@example.com'), user('u_away2'), user('u_bob')]);
      expect(row.pending_approvers).toEqual(['u_bob']);
      expect(await mirrorOf(row.id)).toEqual(['u_bob']);
      // Nobody is told they stand in for somebody when the slot is not theirs.
      expect((await actionsOf(row.id)).map((a) => a.action)).toEqual(['submit', 'comment']);
      expect(sent.flatMap((e) => e.audience)).toEqual(['u_bob']);
    });

    it.each<[string, any, string[]]>([
      ['user', user('u_eng'), []],
      ['field', { type: 'field', value: 'engineer' }, []],
      ['manager', { type: 'manager', value: 'owner_id' }, []],
      ['expression', { type: 'expression', value: 'current.engineer' }, []],
      ['position', position('review'), ['u_alice']],
      ['team', { type: 'team', value: 'team_design' }, ['u_carol']],
      ['department', { type: 'department', value: 'unit_design' }, ['u_carol']],
      ['queue', { type: 'queue', value: 'design' }, ['u_carol']],
      ['org_membership_level', { type: 'org_membership_level', value: 'member' }, USERS.map((u) => u.id).filter((id) => id !== 'u_eng').sort()],
    ])('takes them off whom a `%s` approver names', async (_type, approver, left) => {
      const slate = async (extra: Record<string, unknown> = {}) =>
        [...(await open([approver], extra, { record: { owner_id: 'u_sub' } })).pending_approvers].sort();
      expect(await slate({ excludeUsersInFields: undefined })).toEqual([...left, 'u_eng'].sort());
      expect(await slate()).toEqual(left.length ? left : ['u_admin', 'u_owner']);
    });

    it('takes them off approvers an earlier decision picked', async () => {
      const key = `CO_${seq += 1}`;
      await engine.insert('change_order', { id: key, title: key, engineer: 'u_eng' }, { context: SYSTEM } as any);
      const row: any = await svc.openNodeRequest({
        object: 'change_order', recordId: key, runId: `run_${key}`, nodeId: 'second', flowName: 'change_order_approval',
        config: { approvers: [{ type: 'expression', value: 'vars.first.next_reviewers' }], behavior: 'first_response', ...ENGINEER } as any,
        submitterId: 'u_sub', record: { id: key }, organizationId: ORG, variables: { first: { next_reviewers: ['u_eng', 'u_carol'] } },
      }, as('u_sub'));
      expect(row.pending_approvers).toEqual(['u_carol']);
    });

    it('reads several fields, a field with several people, and an email in one', async () => {
      const row = await open([user('u_eng'), user('u_eng2'), user('u_alice'), user('u_bob')],
        { excludeUsersInFields: ['engineer', 'co_authors'] },
        { record: { engineer: 'u_eng@example.com', co_authors: 'u_eng2,u_alice' } });
      expect(row.pending_approvers).toEqual(['u_bob']);
      expect(JSON.parse((await rowOf(row.id)).prior_values_json).excluded_users)
        .toEqual({ engineer: ['u_eng'], co_authors: ['u_eng2', 'u_alice'] });
    });

    it('reads the record as it stands now, not the copy the flow carries', async () => {
      const row = await open([position('review')], {}, { seen: { engineer: 'u_alice' } });
      expect(row.pending_approvers).toEqual(['u_alice']);
    });

    it('keeps the ids beside the readings of the record, not in the configuration every reader is served', async () => {
      const row = await open([position('review')]);
      const stored = await rowOf(row.id);
      expect(JSON.parse(stored.prior_values_json).excluded_users).toEqual({ engineer: ['u_eng'] });
      expect(stored.node_config_json).not.toContain('u_eng');
      expect(JSON.parse(stored.node_config_json).excludeUsersInFields).toEqual(['engineer']);
    });

    it('an empty field keeps nobody out; a value that is no account keeps nobody out and is logged', async () => {
      const none = await open([position('review')], {}, { record: { engineer: null } });
      expect([...none.pending_approvers].sort()).toEqual(['u_alice', 'u_eng']);
      expect(warned).toEqual([]);
      const odd = await open([position('review')], {}, { record: { engineer: 'Line 4' } });
      expect([...odd.pending_approvers].sort()).toEqual(['u_alice', 'u_eng']);
      expect(warned.join('\n')).toContain("'engineer', which excludeUsersInFields names, holds a value that is no user account");
      expect(warned.join('\n')).not.toContain('Line 4');
    });

    it.each([
      ['a field the object does not have', { excludeUsersInFields: ['enginer'] }, undefined,
        /^VALIDATION_FAILED: .* names 'enginer' in excludeUsersInFields, and 'change_order' has no such field/],
      ['a record that cannot be read', {}, 'change_order', /^INVALID_STATE: .* the record could not be read/],
      ['accounts that cannot be read', {}, 'sys_user', /^INVALID_STATE: .* accounts could not be read/],
    ])('does not open on %s', async (_name, extra, unreadable, message) => {
      const find = engine.find.bind(engine);
      const findOne = engine.findOne.bind(engine);
      const failing = (read: any) => async (object: string, ...rest: any[]) => {
        if (object === unreadable) throw new Error('connection reset');
        return read(object, ...rest);
      };
      const before = (await find('sys_approval_request', { context: SYSTEM })).length;
      Object.assign(engine, { find: failing(find), findOne: failing(findOne) });
      try {
        await expect(open([position('review')], extra)).rejects.toThrow(message);
      } finally {
        Object.assign(engine, { find, findOne });
      }
      expect((await find('sys_approval_request', { context: SYSTEM })).length).toBe(before);
    });

    it('beside excludeSubmitter both are off, and the sentence is the one for people the record names', async () => {
      const row = await open([user('u_sub'), user('u_eng'), user('u_bob')], { excludeSubmitter: true });
      expect(row.pending_approvers).toEqual(['u_bob']);
      expect(await notesOf(row.id)).toEqual([`${REMOVED}; the remaining approvers decide it.`]);
    });

    it("renders the notes in the reader's language", async () => {
      const i18n = createMemoryI18n();
      for (const [locale, data] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
      const reader = new ApprovalService({
        engine: engine as any, clock: { now: () => new Date(now += 1000) },
        logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any, i18nServiceSource: () => i18n,
      });
      const row = await open([user('u_eng'), user('u_bob')], { behavior: 'quorum', minApprovals: 2, onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_bob')] });
      await approve(row.id, 'u_bob');
      const served = await reader.listActions(row.id, { ...as('u_sub'), locale: 'zh-CN' });
      expect(inOrder(served).filter((a) => a.action === 'comment' && !a.actor_id).map((a) => a.comment)).toEqual([
        expect.any(String),
        expect.any(String),
        '目前还没有其他人能审批此请求。组织管理员需要添加一名可以审批的成员，然后将请求转交给该成员。',
      ]);
      expect(served.map((a) => a.comment)).toEqual(expect.arrayContaining([
        '本步骤不允许审批的人已从审批人中移除；由备用审批人代为决定。',
        '本步骤要求的批准人数，剩下的审批人凑不齐。组织管理员需要添加一名可以审批的成员，然后将请求转交给该成员。',
      ]));
    });
  });

  describe('after the open', () => {
    it('refuses their approval whatever put a slot in their hands, and lets them reject', async () => {
      const row = await open([user('u_bob')]);
      await put(row.id, 'u_eng,u_bob');
      await expect(approve(row.id, 'u_eng')).rejects.toThrow(
        /^FORBIDDEN: 'u_eng' is somebody this approval step keeps from approving \(excludeUsersInFields\), so they cannot approve it\. Another approver/,
      );
      expect((await actionsOf(row.id)).map((a) => a.action)).toEqual(['submit']);
      const out = await svc.decide(row.id, { decision: 'reject', comment: 'Not ready.', actorId: 'u_eng' } as any, as('u_eng'));
      expect(out.request.status).toBe('rejected');
    });

    it('…through a position on the slate, and through the administrator override', async () => {
      const row = await open([user('u_bob')]);
      await put(row.id, 'position:review');
      await expect(svc.decide(row.id, { decision: 'approve', actorId: 'u_eng' } as any, { ...as('u_eng'), positions: ['review'] }))
        .rejects.toThrow(/^FORBIDDEN: 'u_eng' is somebody/);
      await put(row.id, 'u_bob');
      await expect(approve(row.id, 'u_eng', ADMIN)).rejects.toThrow(/^FORBIDDEN: 'u_eng' is somebody/);
      expect((await approve(row.id, 'u_owner', ADMIN)).request.status).toBe('approved');
    });

    it('…through a link, and through an agent that acts for them', async () => {
      const row = await open([user('u_bob')]);
      await put(row.id, 'u_eng');
      const { approve: link } = await svc.issueActionTokens(row.id, 'u_eng');
      expect(await svc.redeemActionToken(link)).toMatchObject({ ok: false });
      const agent = { ...as('u_eng'), principalKind: 'agent', onBehalfOf: { userId: 'u_eng', principalKind: 'human' }, performedBy: { clientId: 'client' } };
      await expect(svc.decide(row.id, { decision: 'approve', actorId: 'u_eng' } as any, agent)).rejects.toThrow(/^FORBIDDEN: 'u_eng' is somebody/);
      expect((await rowOf(row.id)).status).toBe('pending');
      expect((await actionsOf(row.id)).map((a) => a.action)).toEqual(['submit']);
    });

    it('…also once the field names somebody else, whom it does not keep out', async () => {
      const row = await open([position('review')]);
      await engine.update('change_order', { id: row.record_id, engineer: 'u_alice' }, { context: SYSTEM } as any);
      await put(row.id, 'u_eng,u_alice');
      await expect(approve(row.id, 'u_eng')).rejects.toThrow(/^FORBIDDEN: 'u_eng' is somebody/);
      expect((await approve(row.id, 'u_alice')).request.status).toBe('approved');
    });

    it('a request that does not hold who they are is approved by nobody, and can be rejected', async () => {
      const row = await open([user('u_bob')]);
      const { excluded_users: _gone, ...readings } = JSON.parse((await rowOf(row.id)).prior_values_json);
      await engine.update('sys_approval_request', { id: row.id, prior_values_json: JSON.stringify(readings) }, { context: SYSTEM } as any);
      await expect(approve(row.id, 'u_bob')).rejects.toThrow(/^INVALID_STATE: .*does not hold who they are/);
      const read: any = await svc.getRequest(row.id, as('u_owner', ADMIN));
      expect(read.viewer.can_override_approve).toBe(false);
      const out = await svc.decide(row.id, { decision: 'reject', comment: 'Again.', actorId: 'u_bob' } as any, as('u_bob'));
      expect(out.request.status).toBe('rejected');
    });

    it('is not handed to them: by id, by email, by a position only they hold, by the holder or an administrator', async () => {
      const row = await open([user('u_bob')]);
      for (const [who, permissions] of [['u_bob', []], ['u_owner', ADMIN]] as Array<[string, string[]]>) {
        for (const to of ['u_eng', 'u_eng@example.com', 'position:lead_engineer']) {
          const err: any = await svc.reassign(row.id, { actorId: who, to } as any, as(who, permissions)).then(() => undefined, (e) => e);
          expect(err?.message, `${who} → ${to}`).toMatch(/^VALIDATION_FAILED: cannot reassign to .*this approval step keeps from approving \(excludeUsersInFields\)/);
          expect(err.userMessage).toBe(to.startsWith('position:')
            ? "You cannot reassign this request to position 'lead_engineer': this approval step does not let anyone who holds it in this organization approve it. Choose someone else."
            : 'You cannot reassign this request to Name of u_eng: this approval step does not let them approve it. Choose someone else.');
        }
      }
      expect(await slateOf(row.id)).toEqual(['u_bob']);
      const moved = await svc.reassign(row.id, { actorId: 'u_bob', to: 'position:review' } as any, as('u_bob'));
      expect(moved.request.pending_approvers).toEqual(['position:review']);
    });

    it('is not escalated to them', async () => {
      const escalating = (escalateTo: string) => open([user('u_bob')], {
        escalation: { timeoutHours: 1, action: 'reassign', escalateTo, notifySubmitter: false },
      });
      const shared = await escalating('review');
      const alone = await escalating('lead_engineer');
      for (const { id } of [shared, alone]) {
        await engine.update('sys_approval_request', { id, created_at: new Date(now - 10 * 3600_000).toISOString() }, { context: SYSTEM } as any);
      }
      await svc.runEscalations();
      expect(await slateOf(shared.id)).toEqual(['u_alice']);
      expect(await slateOf(alone.id)).toEqual(['u_bob']);
      const comment = async (id: string) => (await actionsOf(id)).find((a) => a.action === 'escalate')?.comment;
      expect(await comment(shared.id)).toContain('people this step does not let approve were left off the new slate');
      expect(await comment(alone.id)).toContain('not applied: the step does not let anyone the target names approve');
    });

    it('an escalation that approves by itself still does: nobody decides there', async () => {
      const row = await open([user('u_eng'), user('u_bob')], { escalation: { timeoutHours: 1, action: 'auto_approve', notifySubmitter: false } });
      await overdue(row.id);
      expect((await rowOf(row.id)).status).toBe('approved');
    });

    it('tells a page whom it cannot hand the request to, and only a person who can hand it on', async () => {
      const row = await open([user('u_bob')]);
      const viewer = async (who: string, permissions: string[] = []) =>
        ((await svc.getRequest(row.id, as(who, permissions))) as any).viewer;
      expect((await viewer('u_bob')).reassign_refused_user_ids).toContain('u_eng');
      expect((await viewer('u_owner', ADMIN)).reassign_refused_user_ids).toContain('u_eng');
      expect((await viewer('u_owner', ADMIN)).can_override_approve).toBe(true);
      expect((await viewer('u_sub')).reassign_refused_user_ids).not.toContain('u_eng');
      const engineer = await viewer('u_eng', ADMIN);
      expect(engineer).toMatchObject({ can_override: true, can_override_approve: false });
    });
  });

  describe('what the step asks stays asked', () => {
    it('a group of a per_group step nobody is left in is filled by the administrators', async () => {
      const row = await open(TWO_GROUPS, { behavior: 'per_group' });
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_bob', 'u_owner']);
      expect(await notesOf(row.id)).toEqual([`${REMOVED}; this organization's administrators decide in their place.`]);
      expect(await configOf(row.id)).toMatchObject({
        __approverGroups: { u_bob: ['finance'], u_owner: ['engineering'], u_admin: ['engineering'] },
        __approvalsAsked: { groups: { engineering: 1 } }, __standIns: expect.arrayContaining(['u_admin', 'u_owner']),
      });
      expect((await approve(row.id, 'u_bob')).finalized).toBe(false);
      expect((await approve(row.id, 'u_owner')).request.status).toBe('approved');
    });

    it('…or by the fallback approvers, or does not open', async () => {
      const row = await open(TWO_GROUPS, { behavior: 'per_group', onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_fallback')] });
      expect([...row.pending_approvers].sort()).toEqual(['u_bob', 'u_fallback']);
      await expect(open(TWO_GROUPS, { behavior: 'per_group', onEmptyApprovers: 'fail' })).rejects.toThrow(
        /^NO_APPROVERS: .*asks for more approvals than the people left on it can give.*\(group 'engineering'\)/,
      );
    });

    it('a group somebody is left in keeps its number', async () => {
      const group = [position('engineering', 'engineering'), user('u_bob', 'finance')];
      const one = await open(group, { behavior: 'per_group' });
      expect([...one.pending_approvers].sort()).toEqual(['u_bob', 'u_eng2']);
      expect(await notesOf(one.id)).toEqual([`${REMOVED}; the remaining approvers decide it.`]);
      const two = await open(group, { behavior: 'per_group', minApprovals: 2, onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_fallback')] });
      expect([...two.pending_approvers].sort()).toEqual(['u_bob', 'u_eng2', 'u_fallback']);
      await approve(two.id, 'u_bob');
      expect((await approve(two.id, 'u_eng2')).finalized).toBe(false);
      expect((await approve(two.id, 'u_fallback')).request.status).toBe('approved');
    });

    it('somebody who is an approver already and stands in for another group approves for both at once', async () => {
      const row = await open(TWO_GROUPS, { behavior: 'per_group', onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_bob')] });
      expect(row.pending_approvers).toEqual(['u_bob']);
      expect((await approve(row.id, 'u_bob')).request.status).toBe('approved');
    });

    it('two approvals out of two people stay two: a stand-in is asked for the one who was taken off', async () => {
      const row = await open([user('u_eng'), user('u_bob')], {
        behavior: 'quorum', minApprovals: 2, onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_fallback')],
      });
      expect([...row.pending_approvers].sort()).toEqual(['u_bob', 'u_fallback']);
      const first = await approve(row.id, 'u_bob');
      expect(first.finalized).toBe(false);
      expect((await svc.getRequest(row.id, as('u_sub')) as any).decision_progress).toMatchObject({ got: 1, need: 2 });
      expect((await approve(row.id, 'u_fallback')).request.status).toBe('approved');
    });

    it('one person is never two of them: the place stays open, and the request says so in place of passing', async () => {
      const row = await open([user('u_eng'), user('u_bob')], {
        behavior: 'quorum', minApprovals: 2, onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_bob')],
      });
      expect(row.pending_approvers).toEqual(['u_bob']);
      expect(await notesOf(row.id)).toEqual([`${REMOVED}; the step's fallback approvers decide in their place.`, PLACE]);
      // The submitter is not told yet: somebody still has to decide.
      expect(sent.flatMap((e) => e.audience)).toEqual(['u_bob']);

      expect((await approve(row.id, 'u_bob')).finalized).toBe(false);
      expect(await slateOf(row.id)).toEqual([]);
      expect(await mirrorOf(row.id)).toEqual([]);
      expect((await svc.getRequest(row.id, as('u_sub')) as any)).toMatchObject({ status: 'pending', decision_progress: { got: 1, need: 2 } });
      expect((await notesOf(row.id)).at(-1)).toBe(NO_ONE);
      expect(sent.filter((e) => e.audience.includes('u_sub')).map((e) => e.keyedText.bodyKey)).toEqual(['messages.approvalNoApprover']);

      // An administrator puts a second person in the place.
      await svc.reassign(row.id, { actorId: 'u_owner', to: 'u_carol' } as any, as('u_owner', ADMIN));
      expect(await slateOf(row.id)).toEqual(['u_carol']);
      expect((await approve(row.id, 'u_carol')).request.status).toBe('approved');
    });

    it("an administrator's hand-on of the whole request gives one person one approval, not the open place's as well", async () => {
      const row = await open([user('u_eng'), user('u_bob')], {
        behavior: 'quorum', minApprovals: 2, onEmptyApprovers: 'fallback', fallbackApprovers: [user('u_bob')],
      });
      await svc.reassign(row.id, { actorId: 'u_owner', to: 'u_carol' } as any, as('u_owner', ADMIN));
      expect(await slateOf(row.id)).toEqual(['u_carol']);
      expect((await approve(row.id, 'u_carol')).finalized).toBe(false);
      expect((await notesOf(row.id)).at(-1)).toBe(NO_ONE);
      expect(await slateOf(row.id)).toEqual([]);
      // Nor does the same person, asked again.
      await svc.reassign(row.id, { actorId: 'u_owner', to: 'u_carol' } as any, as('u_owner', ADMIN)).catch(() => undefined);
      await approve(row.id, 'u_carol').catch(() => undefined);
      expect((await svc.getRequest(row.id, SYSTEM))?.status).toBe('pending');
    });

    it("…and the empty group with the rest of it, so that person's approval counts for both groups", async () => {
      const row = await open([user('u_eng', 'engineering'), user('u_sub', 'finance')], { behavior: 'per_group' }, { org: SOLO_ORG });
      expect(row.pending_approvers).toEqual(['u_sub']);
      expect(await notesOf(row.id)).toEqual([`${REMOVED}, and no one else could take their place.`, PLACE]);
      const progress = async () => ((await svc.getRequest(row.id, SYSTEM)) as any).decision_progress.groups
        .map((g: any) => [g.group, g.got, g.need]);
      expect(await progress()).toEqual([['engineering', 0, 1], ['finance', 0, 1]]);
      await svc.reassign(row.id, { actorId: 'u_eng', to: 'u_bob' } as any, as('u_eng', ADMIN, SOLO_ORG));
      expect((await approve(row.id, 'u_bob', [], SOLO_ORG)).request.status).toBe('approved');
    });

    it('an escalation that moves the request takes the open place with it', async () => {
      const row = await open([user('u_eng', 'engineering'), user('u_sub', 'finance')], {
        behavior: 'per_group', escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'u_bob', notifySubmitter: false },
      }, { org: SOLO_ORG });
      await engine.update('sys_approval_request', { id: row.id, created_at: new Date(now - 10 * 3600_000).toISOString() }, { context: SYSTEM } as any);
      await svc.runEscalations();
      expect(await slateOf(row.id)).toEqual(['u_bob']);
      expect((await approve(row.id, 'u_bob', [], SOLO_ORG)).request.status).toBe('approved');
    });

    it('an approver who hands on their own slot hands on no open place', async () => {
      const row = await open([user('u_eng', 'engineering'), user('u_sub', 'finance')], { behavior: 'per_group' }, { org: SOLO_ORG });
      await svc.reassign(row.id, { actorId: 'u_sub', to: 'u_bob' } as any, as('u_sub', [], SOLO_ORG));
      expect((await approve(row.id, 'u_bob', [], SOLO_ORG)).finalized).toBe(false);
      expect(await slateOf(row.id)).toEqual([]);
    });

    describe('counted on whichever slate decides', () => {
      /** Nobody holds this position, so the approvers name nobody of their own accord. */
      const UNSTAFFED = [position('unstaffed')];
      const onto = (...fallbackApprovers: any[]) => ({ onEmptyApprovers: 'fallback', fallbackApprovers });

      it('two approvals of a fallback of two: an administrator is asked for the one who was taken off', async () => {
        const row = await open(UNSTAFFED, { behavior: 'quorum', minApprovals: 2, ...onto(user('u_eng'), user('u_bob')) });
        expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_bob', 'u_owner']);
        expect(await notesOf(row.id)).toEqual([`${REMOVED}; this organization's administrators decide in their place.`]);
        expect((await approve(row.id, 'u_bob')).finalized).toBe(false);
        expect((await approve(row.id, 'u_owner')).request.status).toBe('approved');
      });

      it('a fallback group with nobody else in it: the administrators stand in it, not the others of the fallback', async () => {
        const row = await open(UNSTAFFED, { behavior: 'per_group', ...onto(user('u_eng', 'engineering'), user('u_bob', 'finance')) });
        expect((await configOf(row.id)).__approverGroups).toEqual({ u_bob: ['finance'], u_owner: ['engineering'], u_admin: ['engineering'] });
        expect((await approve(row.id, 'u_bob')).finalized).toBe(false);
        expect((await approve(row.id, 'u_admin')).request.status).toBe('approved');
      });

      it('a fallback nobody is left on: the administrators decide for every group of it', async () => {
        const row = await open(UNSTAFFED, { behavior: 'per_group', ...onto(user('u_eng', 'engineering'), position('lead_engineer', 'design')) });
        expect((await configOf(row.id)).__approverGroups).toEqual(Object.fromEntries(['u_owner', 'u_admin'].map((id) => [id, ['engineering', 'design']])));
        expect((await approve(row.id, 'u_admin')).request.status).toBe('approved');
      });

      it('two approvals of two administrators: the place stays open and the request says so', async () => {
        const row = await open(UNSTAFFED, { behavior: 'quorum', minApprovals: 2 }, { record: { engineer: 'u_owner' } });
        expect(row.pending_approvers).toEqual(['u_admin']);
        expect(await notesOf(row.id)).toContain(PLACE);
        expect((await approve(row.id, 'u_admin')).finalized).toBe(false);
        expect((await notesOf(row.id)).at(-1)).toBe(NO_ONE);
        await svc.reassign(row.id, { actorId: 'u_owner', to: 'u_carol' } as any, as('u_owner', ADMIN));
        expect((await approve(row.id, 'u_carol')).request.status).toBe('approved');
      });

      it('CONTROL: a fallback, or administrators, the record names nobody of are counted as before', async () => {
        for (const extra of [onto(user('u_alice'), user('u_bob')), {}]) {
          const row = await open(UNSTAFFED, { behavior: 'quorum', minApprovals: 2, ...extra });
          expect(row.pending_approvers).toHaveLength(2);
          for (const key of ['__approvalsAsked', '__standIns']) expect((await configOf(row.id))[key], key).toBeUndefined();
        }
      });

      it('a position an escalation hands the step to: its number stays, and the open place is told', async () => {
        const row = await open([user('u_bob'), user('u_carol')], {
          behavior: 'quorum', minApprovals: 2, escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'review', notifySubmitter: false },
        });
        await overdue(row.id);
        expect(await slateOf(row.id)).toEqual(['u_alice']);
        expect((await actionsOf(row.id)).find((a) => a.action === 'escalate')?.comment).toMatch(
          /were left off the new slate\. The step asks for more approvals than the people left on it can give\.$/,
        );
        expect((await approve(row.id, 'u_alice')).finalized).toBe(false);
        expect((await notesOf(row.id)).at(-1)).toBe(NO_ONE);
      });
    });

    it('a slate replaced as a whole decides for every group the step asked', async () => {
      const row = await open([user('u_eng', 'engineering'), user('u_away', 'finance')], { behavior: 'per_group' });
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
      expect((await configOf(row.id)).__approvalsAsked).toEqual({ groups: { engineering: 1, finance: 1 } });
      expect((await approve(row.id, 'u_admin')).request.status).toBe('approved');
    });

    it('…also for a group whose only approver is a position nobody holds, which names nobody the record does', async () => {
      const row = await open([user('u_eng', 'engineering'), position('unstaffed', 'finance')], { behavior: 'per_group' });
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
      expect(await configOf(row.id)).toMatchObject({
        __approvalsAsked: { groups: { engineering: 1, finance: 1 } },
        __approverGroups: { u_owner: ['engineering', 'finance'], u_admin: ['engineering', 'finance'] },
      });
      expect((await approve(row.id, 'u_admin')).request.status).toBe('approved');
    });

    it.each(['unanimous', 'quorum'])('a %s step that names no number asks everyone who is left', async (behavior) => {
      const row = await open([user('u_eng'), user('u_bob'), user('u_carol')], { behavior });
      expect([...row.pending_approvers].sort()).toEqual(['u_bob', 'u_carol']);
      expect((await configOf(row.id)).__approvalsAsked).toBeUndefined();
      expect((await approve(row.id, 'u_bob')).finalized).toBe(false);
      expect((await approve(row.id, 'u_carol')).request.status).toBe('approved');
    });
  });

  describe('controls', () => {
    it('the option on, with fields that name nobody on the slate: the slate, the count and the timeline are as without it', async () => {
      const row = await open([user('u_alice', 'one'), user('u_bob', 'two')], { behavior: 'per_group' });
      expect([...row.pending_approvers].sort()).toEqual(['u_alice', 'u_bob']);
      expect(await notesOf(row.id)).toEqual([]);
      const config = await configOf(row.id);
      for (const key of ['__approvalsAsked', '__standIns', '__submitterExclusionNote', '__noApproverNote']) expect(config[key], key).toBeUndefined();
    });

    it('the option off: the engineer approves, and the request keeps nobody', async () => {
      const row = await open([position('lead_engineer')], { excludeUsersInFields: undefined });
      expect(row.pending_approvers).toEqual(['u_eng']);
      expect(JSON.parse((await rowOf(row.id)).prior_values_json)?.excluded_users).toBeUndefined();
      expect((await approve(row.id, 'u_eng')).request.status).toBe('approved');
    });
  });
});
