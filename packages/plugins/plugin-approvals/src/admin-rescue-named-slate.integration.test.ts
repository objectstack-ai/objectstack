// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An empty `admin_rescue` slate opens on the organization's administrators,
 * as ordinary approvers (#22824).
 *
 * ## The defect
 *
 * A node whose approvers resolved to no concrete person opened, under the
 * default `onEmptyApprovers: 'admin_rescue'`, on a slate that named no one
 * (the literal `position:<p>`). No "My Pending" listed it, the bell counted 0,
 * the `approval.requested` fan-out told no one, and only the #3424 override
 * could decide it — measured on every fresh HotCRM install's default
 * sign-offs.
 *
 * ## What this pins
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), with the real
 * `resolveUserAuthzGrants` reading a bound security catalog, and the messaging
 * surface recording what reaches it:
 *
 * - a position-only slate with no holder opens on the organization's
 *   administrators — each holder of `organization_admin` or
 *   `organization_admin_no_bypass` in the request's organization — and the
 *   request is listed and counted for each of them under their own
 *   `approverId`, and each is told once;
 * - a tenant administrator's decision is an ordinary approval
 *   (`via_override: false`);
 * - a member sees nothing and is told nothing; a platform administrator is not
 *   on the slate for being one; another organization's administrator is not
 *   on it;
 * - the request says why: a timeline note and `__resolvedFrom`;
 * - [#23556] the log names the empty slot once and the routing once, and no
 *   line says the request cannot advance;
 * - an administrator's own out-of-office delegation does not move their slot,
 *   and a person the step or its fallback names follows theirs;
 * - an administrator who is no longer a member of the organization gets no slot;
 * - [#39801] the served request flags the rescue while it waits only on the
 *   administrators it opened on, and stops once it is handed on or decided;
 * - CONTROLS: a staffed slate is unchanged; `fallback`, `auto_approve` and
 *   `fail` are unchanged; an organization with no administrator still gets
 *   the request that names no one, which the override decides.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  bindSecurityCatalogReader, createMemoryI18n, type SecurityCatalogEntry, type SecurityCatalogReader,
} from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import {
  NotificationTextRenderer,
  assertNotificationTextKeys,
  NOTIFICATION_LIST_PARAM_MAX_ITEMS,
} from '@objectstack/service-messaging';
import { APPROVAL_LIST_PARAM_MAX_ITEMS } from './approval-notification-text.js';
import { ApprovalsTranslations } from './translations/index.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;

const ORG = 'org_a';
const OTHER_ORG = 'org_b';
/** An organization whose only member holds no administrator capability. */
const LEADERLESS_ORG = 'org_c';
/** An organization of two administrators, one of whom is no longer a current member. */
const CHANGED_ORG = 'org_d';

/** The acting envelope of a member of `org`, with the grants it resolved to. */
const as = (userId: string, org: string, permissions: string[] = []) =>
  ({ userId, tenantId: org, positions: [], permissions }) as any;
const OWNER = as('u_owner', ORG, ['organization_admin']);
const ADMIN = as('u_admin', ORG, ['organization_admin_no_bypass']);
const MEMBER = as('u_member', ORG);
const ROOT = as('u_root', ORG, ['admin_full_access']);

const USERS = [
  'u_sub', 'u_owner', 'u_admin', 'u_member', 'u_root', 'u_other_owner', 'u_alice', 'u_fallback', 'u_cover',
  'u_lonely', 'u_stays', 'u_left',
].map((id) => ({ id, name: id, email: `${id}@example.com` }));

/** `sys_member`: who is in which organization, by better-auth role, and until when. */
const MEMBERS: Array<[string, string, string, string?]> = [
  ['u_sub', ORG, 'member'],
  ['u_owner', ORG, 'owner'],
  ['u_admin', ORG, 'admin'],
  ['u_member', ORG, 'member'],
  ['u_root', ORG, 'member'],
  ['u_alice', ORG, 'member'],
  ['u_fallback', ORG, 'member'],
  ['u_cover', ORG, 'member'],
  ['u_other_owner', OTHER_ORG, 'owner'],
  ['u_lonely', LEADERLESS_ORG, 'member'],
  ['u_stays', CHANGED_ORG, 'owner'],
  ['u_left', CHANGED_ORG, 'admin', '2026-09-01T00:00:00.000Z'],
];

/**
 * `sys_user_permission_set`: the grants the authorization resolver reads. The
 * org-admin grants are what `auto-org-admin-grant.ts` provisions from the
 * owner/admin role; the platform administrator's grant is unscoped.
 */
const GRANTS: Array<[string, string, string | null]> = [
  ['u_owner', 'organization_admin', ORG],
  ['u_admin', 'organization_admin_no_bypass', ORG],
  ['u_root', 'admin_full_access', null],
  ['u_other_owner', 'organization_admin', OTHER_ORG],
  ['u_stays', 'organization_admin', CHANGED_ORG],
  ['u_left', 'organization_admin_no_bypass', CHANGED_ORG],
];

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objectDef = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: Object.fromEntries([
    ['id', { ...text('id'), primaryKey: true }],
    ...fields.map((f) => [f, text(f)]),
  ]),
});

/** A catalog serving exactly the permission sets this suite grants. */
function catalogServing(names: string[]): SecurityCatalogReader {
  const entry = (name: string): SecurityCatalogEntry => ({
    type: 'permission', name, definition: { name }, source: 'registry',
  });
  return {
    async resolve(type, name) {
      return type === 'permission' && names.includes(name) ? entry(name) : undefined;
    },
    async list(type) {
      return type === 'permission' ? names.map(entry) : [];
    },
  };
}

/** The plugin's own object definitions, as its manifest registers them. */
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  };
  await new ApprovalsServicePlugin().init(ctx);
  return manifest.objects;
}

interface Emitted {
  topic: string;
  audience: string[];
  source?: { object: string; id: string };
}

describe('an empty admin_rescue slate opens on the organization\'s administrators (#22824)', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let now = Date.parse('2026-10-11T09:00:00.000Z');
  const emits: Emitted[] = [];
  const warnings: string[] = [];
  const messaging: any = { emit: async (input: Emitted) => { emits.push(input); } };

  const open = async (key: string, approvers: any[], extra: Record<string, unknown> = {}, org = ORG): Promise<any> => {
    await engine.insert('crm_deal', { id: `D_${key}`, title: key }, { context: SYSTEM } as any);
    return svc.openNodeRequest({
      object: 'crm_deal', recordId: `D_${key}`, runId: `run_${key}`, nodeId: 'review', flowName: 'deal_review',
      config: { approvers, behavior: 'first_response', ...extra } as any,
      submitterId: 'u_sub', record: { id: `D_${key}`, title: key }, organizationId: org,
    }, as('u_sub', org));
  };
  const UNSTAFFED = [{ type: 'position', value: 'sales_manager' }];

  /** Who was told on `approval.requested` about one request, one entry per message. */
  const told = (requestId: string) => emits
    .filter((e) => e.topic === 'approval.requested' && e.source?.id === requestId)
    .flatMap((e) => e.audience).sort();
  /** My Pending and the bell, for one caller: their own approver identities, both faces. */
  const myPending = async (ctx: any) => {
    const filter = { status: 'pending' as const, approverId: [ctx.userId, `${ctx.userId}@example.com`] };
    const rows = await svc.listRequests(filter, ctx);
    return { ids: rows.map((r) => r.id).sort(), total: await svc.countRequests(filter, ctx) };
  };
  const actionsOf = async (requestId: string): Promise<any[]> => engine.find('sys_approval_action', {
    where: { request_id: requestId }, context: SYSTEM,
  });
  const snapshotOf = async (requestId: string) => {
    const [row]: any[] = await engine.find('sys_approval_request', { where: { id: requestId }, context: SYSTEM });
    return JSON.parse(row.node_config_json);
  };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    const defs = [
      objectDef('sys_user', ['name', 'email']),
      objectDef('sys_member', ['user_id', 'organization_id', 'role', 'valid_until']),
      objectDef('sys_user_position', ['user_id', 'position', 'organization_id']),
      objectDef('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id']),
      objectDef('sys_notification', ['topic', 'source_object', 'source_id']),
      objectDef('crm_deal', ['title']),
      ...(await packageObjects()),
    ];
    for (const def of defs) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    // The organization-less rows below exist only on a store built before 18.x
    // (ADR-0131 D1 makes a fresh tenant column NOT NULL): this is that store.
    await relaxTenantColumns(engine, ['sys_user', 'sys_user_permission_set', 'crm_deal']);
    bindSecurityCatalogReader(engine, catalogServing([
      'organization_admin', 'organization_admin_no_bypass', 'admin_full_access',
    ]));
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);
    for (const [i, [user_id, organization_id, role, valid_until]] of MEMBERS.entries()) {
      await engine.insert('sys_member', { id: `m_${i}`, user_id, organization_id, role, valid_until: valid_until ?? null },
        { context: SYSTEM } as any);
    }
    for (const [i, [user_id, permission_set, organization_id]] of GRANTS.entries()) {
      await engine.insert('sys_user_permission_set', { id: `ups_${i}`, user_id, permission_set, organization_id },
        { context: SYSTEM } as any);
    }

    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      logger: {
        warn: (msg: string) => { warnings.push(String(msg)); }, info: () => {}, error: () => {}, debug: () => {},
      } as any,
    });
    svc.attachMessaging(messaging);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('a position nobody holds opens on the organization\'s administrators, in each one\'s queue and bell, each told once', async () => {
    const row = await open('rescue', UNSTAFFED);
    expect(row.status).toBe('pending');
    expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);

    for (const admin of [OWNER, ADMIN]) {
      expect(await myPending(admin), admin.userId).toEqual({ ids: [row.id], total: 1 });
      // Ordinary approvers: the slot is theirs, not an override.
      const seen = await svc.getRequest(row.id, admin);
      expect((seen as any)?.viewer?.can_act, admin.userId).toBe(true);
    }
    expect(told(row.id)).toEqual(['u_admin', 'u_owner']);
  });

  it('a member sees nothing and is told nothing; a platform admin and another organization\'s admin are not on the slate', async () => {
    const row = await open('outsiders', UNSTAFFED);
    // The scene first: the slate IS the administrators', so the absences
    // below are not read off a slate that names no one at all.
    expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
    expect(row.pending_approvers).not.toContain('u_member');
    expect(row.pending_approvers).not.toContain('u_root');
    expect(row.pending_approvers).not.toContain('u_other_owner');

    expect(await myPending(MEMBER)).toEqual({ ids: [], total: 0 });
    expect(await myPending(ROOT)).toEqual({ ids: [], total: 0 });
    expect(told(row.id)).not.toContain('u_member');
    expect(told(row.id)).not.toContain('u_root');
    expect(told(row.id)).not.toContain('u_other_owner');
  });

  it('a tenant administrator\'s decision is an ordinary approval, not an override', async () => {
    const row = await open('decided', UNSTAFFED);
    const out = await svc.decide(row.id, { decision: 'approve', actorId: 'u_owner' } as any, OWNER);
    expect([out.finalized, out.request.status]).toEqual([true, 'approved']);
    const decision = (await actionsOf(row.id)).find((a) => a.action === 'approve');
    expect(decision).toMatchObject({ actor_id: 'u_owner', acted_as: 'u_owner' });
    expect(Boolean(decision?.via_override)).toBe(false);
  });

  it('the request says why: a timeline note and the abandoned slate in __resolvedFrom', async () => {
    const row = await open('why', UNSTAFFED);
    const notes = (await actionsOf(row.id)).filter((a) => a.action === 'comment');
    expect(notes).toHaveLength(1);
    expect(notes[0].actor_id ?? null).toBeNull();
    expect(notes[0].comment).toContain("position 'sales_manager' has no holder");
    expect((await snapshotOf(row.id)).__resolvedFrom).toEqual({
      'admin_rescue:abandoned': ['position:sales_manager'],
      'admin_rescue:reason': "position 'sales_manager' has no holder",
    });
  });

  it('[#23556] the log names the empty slot and the routing once — no line says the request cannot advance', async () => {
    const before = warnings.length;
    const row = await open('logged', UNSTAFFED);
    expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
    const lines = warnings.slice(before);
    // The scene: the per-slot line and the node-level routing line both fired,
    // so the absence below is not read off an opening that logged nothing.
    expect(lines.filter((w) => w.includes("approver 'position:sales_manager' expanded to nobody"))).toHaveLength(1);
    expect(lines.filter((w) => w.includes("opening on this organization's administrators"))).toHaveLength(1);
    expect(lines.filter((w) => /cannot advance/.test(w))).toEqual([]);
  });

  it('a fallback that resolves to no one degrades to the administrators, and says so', async () => {
    const row = await open('fallback_empty', UNSTAFFED, {
      onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'position', value: 'treasury' }],
    });
    expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
    expect((await snapshotOf(row.id)).__resolvedFrom['admin_rescue:reason']).toBe(
      "position 'sales_manager' has no holder; the step's fallback approvers resolved to no one either",
    );
  });

  // An administrator with no slot replaces everyone still pending. The tally
  // counts against the snapshot the step opened with, which kept naming the
  // people replaced: the new approver's approval left the step unsatisfied and
  // wrote them back as pending.
  describe('a step an administrator hands on is finished by the new approver (#45290)', () => {
    const [A, B, D, NEW] = ['u_alice', 'u_fallback', 'u_member', 'u_cover'];
    const users = (...ids: string[]) => ids.map((value) => ({ type: 'user', value, group: `g_${value}` }));
    const inGroup = (group: string, ...ids: string[]) => ids.map((value) => ({ type: 'user', value, group }));
    const approve = (id: string, who: string) => svc.decideNode(id, { decision: 'approve', actorId: who }, as(who, ORG));
    const replaceAll = async (id: string, to: string) => {
      const { request } = await svc.reassign(id, { actorId: 'u_owner', to }, OWNER);
      expect(request.pending_approvers).toEqual([to]);
      return request as any;
    };
    /** What one approval left: whether it finished the step, the status, and who is still pending. */
    const after = (out: any) => [out.finalized, out.request.status, [...out.request.pending_approvers].sort()];
    const FINISHED = [true, 'approved', []];

    it.each(['first_response', 'unanimous', 'quorum', 'per_group'])('%s, two pending: one approval finishes the step', async (behavior) => {
      const row = await open(`handed_${behavior}`, users(A, B), { behavior });
      await replaceAll(row.id, NEW);
      // Whoever was replaced holds nothing any more.
      await expect(approve(row.id, A)).rejects.toThrow(/^(FORBIDDEN|REQUEST_NOT_FOUND)/);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it.each([
      ['unanimous', 2],
      ['quorum', 2],
      // Each group of its own: the new approver now stands for two of the three.
      ['per_group', 3],
    ])('%s, one approval already recorded: it still counts, and the new one finishes the step', async (behavior, need) => {
      const row = await open(`half_${behavior}`, users(A, B, D), { behavior });
      expect(after(await approve(row.id, A))).toEqual([false, 'pending', [D, B].sort()]);
      const moved = await replaceAll(row.id, NEW);
      expect(moved.decision_progress).toMatchObject({ got: 1, need });
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it.each([
      ['none', []],
      ['one', [A]],
    ])('a quorum that asks for three of four, %s recorded: the new approval stands for every slot it replaced', async (label, first) => {
      const row = await open(`quorum_${label}`, users(A, B, D, 'u_owner'), { behavior: 'quorum', minApprovals: 3 });
      for (const who of first) await approve(row.id, who);
      await svc.reassign(row.id, { actorId: 'u_root', to: NEW }, ROOT);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it('a group that asks for two: the new approver stands for the slots replaced in every group', async () => {
      const row = await open('groups', [...inGroup('finance', A, B), ...inGroup('legal', D)], { behavior: 'per_group', minApprovals: 2 });
      const moved = await replaceAll(row.id, NEW);
      expect([...moved.pending_approver_groups[NEW]].sort()).toEqual(['finance', 'legal']);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it.each([
      ['quorum', users(A, B, D)],
      ['per_group', inGroup('finance', A, B, D)],
    ])('%s that asks for two: an earlier approver given another slot is still one person', async (behavior, approvers) => {
      const row = await open(`same_${behavior}`, approvers, { behavior, minApprovals: 2 });
      await approve(row.id, A);
      await svc.reassign(row.id, { actorId: 'u_owner', from: B, to: A }, OWNER);
      // Someone else is pending there, so the second approval is theirs.
      expect(after(await approve(row.id, A))).toEqual([false, 'pending', [D]]);
      expect(after(await approve(row.id, D))).toEqual(FINISHED);
    });

    // An approval given before the hand-off is no decision on the slot handed over.
    it.each([
      ['unanimous', users(A, B, D), {}, `g_${B}`],
      ['quorum', users(A, B, D), {}, undefined],
      ['per_group', [...inGroup('finance', A), ...inGroup('legal', B), ...inGroup('ops', D)], {}, 'legal'],
      ['per_group', inGroup('finance', A, B, D), { minApprovals: 3 }, 'finance'],
    ])('%s: a slot handed to an earlier approver waits until they approve again', async (behavior, approvers, extra, group) => {
      const row = await open(`again_${behavior}_${group}`, approvers, { behavior, ...extra });
      await approve(row.id, A);
      // The pending approver hands it over themselves; no administrator is needed.
      const { request }: any = await svc.reassign(row.id, { actorId: B, to: A }, as(B, ORG));
      if (behavior === 'per_group') expect(request.pending_approver_groups[A]).toEqual([group]);
      expect(after(await approve(row.id, D))).toEqual([false, 'pending', [A]]);
      expect(after(await approve(row.id, A))).toEqual(FINISHED);
    });

    it('an earlier approver who hands the slot on keeps the approval they gave for their own', async () => {
      const row = await open('again_handed_on', users(A, B, D), { behavior: 'unanimous' });
      await approve(row.id, A);
      await svc.reassign(row.id, { actorId: B, to: A }, as(B, ORG));
      await svc.reassign(row.id, { actorId: A, to: NEW }, as(A, ORG));
      expect(after(await approve(row.id, D))).toEqual([false, 'pending', [NEW]]);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it('everyone replaced by an earlier approver: their approval finishes the step', async () => {
      const row = await open('same_all', users(A, B, D), { behavior: 'unanimous' });
      await approve(row.id, A);
      await replaceAll(row.id, A);
      expect(after(await approve(row.id, A))).toEqual(FINISHED);
    });

    it('the new approver hands their slot on: it still stands for everyone replaced', async () => {
      const row = await open('handed_twice', users(A, B), { behavior: 'unanimous' });
      await replaceAll(row.id, NEW);
      await svc.reassign(row.id, { actorId: NEW, to: D }, as(NEW, ORG));
      expect(after(await approve(row.id, D))).toEqual(FINISHED);
    });

    it('a slate that named no one is finished by the approver it is handed to', async () => {
      const row = await open('from_no_one', [{ type: 'user', value: 'usr_does_not_exist' }], { behavior: 'unanimous' }, LEADERLESS_ORG);
      expect(row.pending_approvers).toEqual([]);
      await svc.reassign(row.id, { actorId: 'u_root', to: 'u_lonely' }, as('u_root', LEADERLESS_ORG, ['admin_full_access']));
      const out = await svc.decideNode(row.id, { decision: 'approve', actorId: 'u_lonely' }, as('u_lonely', LEADERLESS_ORG));
      expect(after(out)).toEqual(FINISHED);
    });
  });

  // The timer's own hand-over moves the slate the same way, so it owes the
  // tally the same move: the clock runs past the deadline and the sweep the
  // job service calls does the rest.
  describe('a step its escalation hands on is finished by the new approver (#45695)', () => {
    const [A, B, D, NEW] = ['u_alice', 'u_fallback', 'u_member', 'u_cover'];
    const users = (...ids: string[]) => ids.map((value) => ({ type: 'user', value, group: `g_${value}` }));
    const inGroup = (group: string, ...ids: string[]) => ids.map((value) => ({ type: 'user', value, group }));
    const approve = (id: string, who: string) => svc.decideNode(id, { decision: 'approve', actorId: who }, as(who, ORG));
    const after = (out: any) => [out.finalized, out.request.status, [...out.request.pending_approvers].sort()];
    const FINISHED = [true, 'approved', []];
    const openTimed = (key: string, approvers: any[], escalateTo: string, extra: Record<string, unknown> = {}) =>
      open(`timed_${key}`, approvers, { escalation: { timeoutHours: 1, action: 'reassign', escalateTo }, ...extra });
    /** The deadline passes and the sweep runs; answers the request as it reads then. */
    const timeOut = async (id: string): Promise<any> => {
      now += 2 * 60 * 60 * 1000;
      expect(await svc.runEscalations()).toMatchObject({ escalated: 1 });
      expect((await actionsOf(id)).filter((a) => a.action === 'escalate')).toHaveLength(1);
      return svc.getRequest(id, SYSTEM);
    };
    /** Two people hold `cover_desk`; one of them is on some of the steps below already. */
    const DESK = 'cover_desk';

    beforeAll(async () => {
      for (const user_id of [NEW, A]) {
        await engine.insert('sys_user_position', { id: `up_desk_${user_id}`, user_id, position: DESK, organization_id: ORG },
          { context: SYSTEM } as any);
      }
    });

    it.each(['first_response', 'unanimous', 'quorum', 'per_group'])('%s, two pending: one approval finishes the step', async (behavior) => {
      const row = await openTimed(behavior, users(A, B), NEW, { behavior });
      expect((await timeOut(row.id)).pending_approvers).toEqual([NEW]);
      await expect(approve(row.id, A)).rejects.toThrow(/^(FORBIDDEN|REQUEST_NOT_FOUND)/);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it.each([
      ['unanimous', 2],
      ['quorum', 2],
      // Each group of its own: the new approver now stands for two of the three.
      ['per_group', 3],
    ])('%s, one approval already recorded: it still counts, and the new one finishes the step', async (behavior, need) => {
      const row = await openTimed(`half_${behavior}`, users(A, B, D), NEW, { behavior });
      await approve(row.id, A);
      const moved = await timeOut(row.id);
      expect([moved.pending_approvers, moved.decision_progress]).toMatchObject([[NEW], { got: 1, need }]);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it.each([
      ['none', []],
      ['one', [A]],
    ])('a quorum that asks for three of four, %s recorded: the new approval stands for every slot replaced', async (label, first) => {
      const row = await openTimed(`quorum_${label}`, users(A, B, D, 'u_owner'), NEW, { behavior: 'quorum', minApprovals: 3 });
      for (const who of first) await approve(row.id, who);
      await timeOut(row.id);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it('a group that asks for two: the new approver stands for the slots replaced in every group', async () => {
      const row = await openTimed('groups', [...inGroup('finance', A, B), ...inGroup('legal', D)], NEW, { behavior: 'per_group', minApprovals: 2 });
      expect([...(await timeOut(row.id)).pending_approver_groups[NEW]].sort()).toEqual(['finance', 'legal']);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });

    it.each(['unanimous', 'quorum', 'per_group'])('%s, handed to someone who approved earlier: it waits until they approve again', async (behavior) => {
      const row = await openTimed(`again_${behavior}`, users(A, B, D), A, { behavior });
      await approve(row.id, A);
      const moved = await timeOut(row.id);
      expect([moved.status, moved.pending_approvers]).toEqual(['pending', [A]]);
      expect(after(await approve(row.id, A))).toEqual(FINISHED);
    });

    it.each(['unanimous', 'quorum', 'per_group'])('%s, handed to one of the people pending: their one approval stands for the others too', async (behavior) => {
      const row = await openTimed(`kept_${behavior}`, users(A, B, D), B, { behavior });
      const moved = await timeOut(row.id);
      expect(moved.pending_approvers).toEqual([B]);
      if (behavior === 'per_group') expect([...moved.pending_approver_groups[B]].sort()).toEqual([`g_${A}`, `g_${B}`, `g_${D}`].sort());
      expect(after(await approve(row.id, B))).toEqual(FINISHED);
    });

    // A `position` approver opens one slot per holder, all in its group. An
    // escalation to a position waits for as many of them as that step would.
    it.each([
      ['unanimous', {}, true],
      ['quorum', {}, true],
      ['quorum', { minApprovals: 1 }, false],
      ['per_group', {}, false],
      ['per_group', { minApprovals: 2 }, true],
    ])('%s %o, handed to a position two people hold: as on a step that opens on it', async (behavior, extra, asksBoth) => {
      const key = `desk_${behavior}_${JSON.stringify(extra).replace(/\W/g, '')}`;
      const direct = await open(key, [{ type: 'position', value: DESK }], { behavior, ...extra });
      const row = await openTimed(key, users(B, D), DESK, { behavior, ...extra });
      expect([...(await timeOut(row.id)).pending_approvers].sort()).toEqual([A, NEW].sort());
      for (const id of [direct.id, row.id]) {
        expect(after(await approve(id, NEW)), id).toEqual(asksBoth ? [false, 'pending', [A]] : FINISHED);
        if (asksBoth) expect(after(await approve(id, A)), id).toEqual(FINISHED);
      }
    });

    it.each([
      ['unanimous', {}],
      ['quorum', {}],
      ['per_group', { minApprovals: 2 }],
    ])('%s %o, handed to a position one earlier approver holds with someone else: both are asked', async (behavior, extra) => {
      const row = await openTimed(`desk_again_${behavior}`, inGroup('finance', A, B, D), DESK, { behavior, ...extra });
      await approve(row.id, A);
      expect([...(await timeOut(row.id)).pending_approvers].sort()).toEqual([A, NEW].sort());
      const out = after(await approve(row.id, NEW));
      // Two different people is what this group asks for, and both have approved.
      if (behavior === 'per_group') return expect(out).toEqual(FINISHED);
      expect(out).toEqual([false, 'pending', [A]]);
      expect(after(await approve(row.id, A))).toEqual(FINISHED);
    });

    it('whoever is replaced has no notice left to act on; an approver who stays keeps theirs', async () => {
      let filed: Array<{ id: string; topic: string; who: string }> = [];
      const unreadOf = (who: string) => filed.filter((n) => n.who === who).map((n) => n.topic).sort();
      // Each notice filed as the messaging service files it: one event, unread for its audience.
      svc.attachMessaging({
        emit: async (input: Emitted) => {
          const id = `n_${filed.length}`;
          await engine.insert('sys_notification', {
            id, topic: input.topic, source_object: input.source?.object, source_id: input.source?.id, organization_id: ORG,
          }, { context: SYSTEM } as any);
          filed.push(...input.audience.map((who) => ({ id, topic: input.topic, who })));
          return { notificationId: id };
        },
        markRead: async (who: string, ids: readonly string[]) => {
          filed = filed.filter((n) => n.who !== who || !ids.includes(n.id));
          return { success: true, readCount: ids.length };
        },
      } as any);
      try {
        const row = await openTimed('bell', users(B, D, NEW), DESK, { behavior: 'unanimous' });
        for (const who of [B, D, NEW]) expect(unreadOf(who), who).toEqual(['approval.requested']);
        expect([...(await timeOut(row.id)).pending_approvers].sort()).toEqual([A, NEW].sort());
        for (const who of [B, D]) expect(unreadOf(who), who).toEqual([]);
        expect(unreadOf(NEW)).toEqual(['approval.escalated', 'approval.requested']);
        expect(unreadOf(A)).toEqual(['approval.escalated']);
      } finally {
        svc.attachMessaging(messaging);
      }
    });

    it('an approval that lands while the sweep is at the request keeps its slot and what it recorded', async () => {
      const row = await openTimed('meets', users(A, B, D), NEW, { behavior: 'unanimous' });
      const [read]: any[] = await engine.find('sys_approval_request', { where: { id: row.id }, context: SYSTEM });
      await approve(row.id, A);
      await (svc as any).escalateRequest(read, { action: 'reassign', escalateTo: NEW });
      const moved: any = await svc.getRequest(row.id, SYSTEM);
      expect([moved.pending_approvers, moved.decision_progress]).toMatchObject([[NEW], { got: 1, need: 2 }]);
      expect(after(await approve(row.id, NEW))).toEqual(FINISHED);
    });
  });

  // A `user` approver whose value names no user expands to nobody, exactly as
  // an unstaffed graph target does: the same per-slot warning, no slot of its
  // own, and the node's onEmptyApprovers decides a slate this leaves empty —
  // here the default admin_rescue. Before, the bare value went onto the slate
  // as a slot no one could ever take, and nothing was logged.
  describe('a `user` approver naming no user expands to nobody (#27397)', () => {
    const PHANTOM = { type: 'user', value: 'usr_does_not_exist' };
    const phantomLine = "approver 'user:usr_does_not_exist' expanded to nobody";

    it('alone, it takes the default admin_rescue route with the graph types\' warning, and holds no slot', async () => {
      const before = warnings.length;
      const row = await open('phantom_user', [PHANTOM]);
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
      expect(row.pending_approvers).not.toContain('usr_does_not_exist');
      expect(told(row.id)).toEqual(['u_admin', 'u_owner']);
      const lines = warnings.slice(before);
      expect(lines.filter((w) => w.includes(phantomLine))).toHaveLength(1);
      expect(lines.filter((w) => w.includes("opening on this organization's administrators"))).toHaveLength(1);
      expect((await snapshotOf(row.id)).__resolvedFrom['admin_rescue:abandoned']).toEqual([]);
    });

    it('beside a real user, only the phantom is dropped — and it is still named in the log', async () => {
      const before = warnings.length;
      const row = await open('phantom_mixed', [{ type: 'user', value: 'u_alice' }, PHANTOM]);
      expect(row.pending_approvers).toEqual(['u_alice']);
      expect(told(row.id)).toEqual(['u_alice']);
      const lines = warnings.slice(before);
      expect(lines.filter((w) => w.includes(phantomLine))).toHaveLength(1);
      expect(lines.filter((w) => w.includes("opening on this organization's administrators"))).toEqual([]);
    });

    it('an email no account carries is dropped; one an account carries keeps its slot', async () => {
      const row = await open('phantom_email', [
        { type: 'user', value: 'u_alice@example.com' }, { type: 'user', value: 'nobody@example.com' },
      ]);
      expect(row.pending_approvers).toEqual(['u_alice@example.com']);
    });

    it('a person who is no member of the request\'s organization, named outright, holds no slot', async () => {
      const row = await open('other_org_user', [{ type: 'user', value: 'u_other_owner' }]);
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
    });

    it('CONTROL: a real user keeps the slot and no expanded-to-nobody line is logged', async () => {
      const before = warnings.length;
      const row = await open('real_user', [{ type: 'user', value: 'u_alice' }]);
      expect(row.pending_approvers).toEqual(['u_alice']);
      expect(warnings.slice(before).filter((w) => w.includes('expanded to nobody'))).toEqual([]);
    });
  });

  // The delegation this case writes stays: every later case that opens on
  // `org_a`'s administrators opens on both of them all the same.
  it("the administrators' slate stays with the administrators; a person the step or its fallback names follows their own delegation", async () => {
    await engine.insert('sys_approval_delegation', {
      id: 'dlg_admin', delegator_id: 'u_admin', delegate_id: 'u_cover', reason: 'leave', organization_id: ORG,
      valid_from: '2026-09-01T00:00:00.000Z', valid_until: '2026-12-31T00:00:00.000Z',
      created_at: '2026-09-01T00:00:00.000Z', updated_at: '2026-09-01T00:00:00.000Z',
    }, { context: SYSTEM } as any);
    const hopsTold = (id: string) => emits
      .filter((e) => e.topic === 'approval.ooo_substituted' && e.source?.id === id).flatMap((e) => e.audience);

    const row = await open('admins_away', UNSTAFFED);
    expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
    expect(told(row.id)).toEqual(['u_admin', 'u_owner']);
    expect(hopsTold(row.id)).toEqual([]);
    expect((await actionsOf(row.id)).filter((a) => a.action === 'ooo_substitute')).toEqual([]);

    // CONTROL: the same delegation, live, on a slot that names the person.
    const named = await open('named_away', [{ type: 'user', value: 'u_admin' }]);
    expect(named.pending_approvers).toEqual(['u_cover']);
    expect(hopsTold(named.id)).toEqual(['u_cover']);
    const fallback = await open('fallback_away', UNSTAFFED, {
      onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u_admin' }],
    });
    expect(fallback.pending_approvers).toEqual(['u_cover']);
    expect(hopsTold(fallback.id)).toEqual(['u_cover']);
  });

  it("an administrator who is no longer a member of the request's organization gets no slot", async () => {
    // The scene: the directory still lists both as the organization's administrators.
    const listed = await (svc as any).holders.organizationAdministrators(CHANGED_ORG);
    expect([...listed.ids].sort()).toEqual(['u_left', 'u_stays']);

    const row = await open('left', UNSTAFFED, {}, CHANGED_ORG);
    expect(row.pending_approvers).toEqual(['u_stays']);
    expect(told(row.id)).toEqual(['u_stays']);
  });

  describe('controls', () => {
    it('a staffed slate is unchanged: no administrator is added, and no note is written', async () => {
      const row = await open('staffed', [{ type: 'user', value: 'u_alice' }]);
      expect(row.pending_approvers).toEqual(['u_alice']);
      expect(told(row.id)).toEqual(['u_alice']);
      expect((await actionsOf(row.id)).map((a) => a.action)).toEqual(['submit']);
    });

    it('fallback opens on its declared approvers, not on the administrators', async () => {
      const row = await open('fallback', UNSTAFFED, {
        onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u_fallback' }],
      });
      expect(row.pending_approvers).toEqual(['u_fallback']);
      expect(told(row.id)).toEqual(['u_fallback']);
    });

    it('auto_approve opens nothing and fail refuses, as before', async () => {
      expect(await open('waved', UNSTAFFED, { onEmptyApprovers: 'auto_approve' }))
        .toEqual({ autoApproved: true, reason: 'empty_approvers' });
      await expect(open('refused', UNSTAFFED, { onEmptyApprovers: 'fail' })).rejects.toThrow(/^NO_APPROVERS:/);
    });

    it('an organization with no administrator gets the request that names no one, said loudly, and the override decides it', async () => {
      const before = warnings.length;
      const row = await open('leaderless', UNSTAFFED, {}, LEADERLESS_ORG);
      expect(row.pending_approvers).toEqual(['position:sales_manager']);
      expect(told(row.id)).toEqual([]);
      expect(warnings.slice(before).some((w) => w.includes(`organization '${LEADERLESS_ORG}' has no administrator`)))
        .toBe(true);
      // Break-glass stays break-glass: a platform administrator holds no slot
      // and decides it through the #3424 override, recorded as one.
      const root = as('u_root', LEADERLESS_ORG, ['admin_full_access']);
      await svc.decide(row.id, { decision: 'approve', actorId: 'u_root' } as any, root);
      const decision = (await actionsOf(row.id)).find((a) => a.action === 'approve');
      expect(decision).toMatchObject({ actor_id: 'u_root' });
      expect(Boolean(decision?.via_override)).toBe(true);
    });
  });

  // [#39801] The served request says, to every reader, that it waits only on
  // the administrators an empty slate opened on: the submitter's record header
  // otherwise reads as if the step's own approver had it.
  describe('[#39801] the served request flags a rescue while it waits only on the administrators', () => {
    const SUBMITTER = as('u_sub', ORG);

    it('the opened row, the submitter\'s read, an administrator\'s read and the inbox all carry the flag', async () => {
      const row = await open('flag_pending', UNSTAFFED);
      expect([...row.pending_approvers].sort()).toEqual(['u_admin', 'u_owner']);
      expect(row.admin_rescue).toBe(true);
      expect((await svc.getRequest(row.id, SUBMITTER))?.admin_rescue).toBe(true);
      expect((await svc.getRequest(row.id, OWNER))?.admin_rescue).toBe(true);
      const inbox = await svc.listRequests({ status: 'pending', approverId: ['u_owner'] }, OWNER);
      expect(inbox.find((r) => r.id === row.id)?.admin_rescue).toBe(true);
      // The slate it opened on is what the flag is judged against.
      expect((await snapshotOf(row.id)).__adminRescueNote.opened_on.sort()).toEqual(['u_admin', 'u_owner']);
    });

    it('a fallback that found no one degrades to the administrators, flagged the same', async () => {
      const row = await open('flag_fallback', UNSTAFFED, {
        onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'position', value: 'treasury' }],
      });
      expect((await svc.getRequest(row.id, SUBMITTER))?.admin_rescue).toBe(true);
    });

    it('still flagged while one administrator of several has yet to decide', async () => {
      const row = await open('flag_unanimous', UNSTAFFED, { behavior: 'unanimous' });
      const out = await svc.decide(row.id, { decision: 'approve', actorId: 'u_owner' } as any, OWNER);
      // The scene: the request is still pending, on the remaining administrator.
      expect([out.finalized, out.request.status, out.request.pending_approvers]).toEqual([false, 'pending', ['u_admin']]);
      expect((await svc.getRequest(row.id, SUBMITTER))?.admin_rescue).toBe(true);
    });

    it('gone once an administrator hands their slot to someone else, and once decided', async () => {
      const handed = await open('flag_handed', UNSTAFFED);
      const { request } = await svc.reassign(handed.id, { actorId: 'u_owner', to: 'u_member' }, OWNER);
      // The scene: still pending, now with a slot that is not an administrator's.
      expect([request.status, [...request.pending_approvers!].sort()]).toEqual(['pending', ['u_admin', 'u_member']]);
      expect(request.admin_rescue).toBeUndefined();
      expect((await svc.getRequest(handed.id, SUBMITTER))?.admin_rescue).toBeUndefined();

      const decided = await open('flag_decided', UNSTAFFED);
      const out = await svc.decide(decided.id, { decision: 'approve', actorId: 'u_owner' } as any, OWNER);
      expect(out.request.status).toBe('approved');
      expect(out.request.admin_rescue).toBeUndefined();
      expect((await svc.getRequest(decided.id, SUBMITTER))?.admin_rescue).toBeUndefined();
    });

    it('CONTROL: a staffed slate, the request that names no one, and a note written before the slate was recorded are not flagged', async () => {
      const staffed = await open('flag_staffed', [{ type: 'user', value: 'u_alice' }]);
      expect((await svc.getRequest(staffed.id, SUBMITTER))?.admin_rescue).toBeUndefined();

      const leaderless = await open('flag_leaderless', UNSTAFFED, {}, LEADERLESS_ORG);
      expect(leaderless.pending_approvers).toEqual(['position:sales_manager']);
      expect(leaderless.admin_rescue).toBeUndefined();

      // A request opened before the slate was recorded: the note without it.
      const old = await open('flag_old', UNSTAFFED);
      const cfg = await snapshotOf(old.id);
      delete cfg.__adminRescueNote.opened_on;
      await engine.update('sys_approval_request', { id: old.id, node_config_json: JSON.stringify(cfg) },
        { context: SYSTEM } as any);
      const read = await svc.getRequest(old.id, SUBMITTER);
      // The scene: still pending on the administrators, with its note.
      expect([read?.status, [...read!.pending_approvers!].sort()]).toEqual(['pending', ['u_admin', 'u_owner']]);
      expect(read?.admin_rescue).toBeUndefined();
    });
  });

  // [#25576] The note is stored as a code and its parameters, and the
  // approvals door renders it in the reader's language through the plugin's
  // own `messages` catalog, loaded into a real in-memory `i18n` service the
  // way the plugin loads it at `kernel:ready`.
  describe('[#25576] the note is stored as data and read in the reader\'s language', () => {
    let reader: ApprovalService;
    const sub = (locale?: string) => ({ ...as('u_sub', ORG), ...(locale ? { locale } : {}) });
    const noteOf = async (requestId: string, locale?: string) => {
      const served = await reader.listActions(requestId, sub(locale));
      return served.filter((a) => a.action === 'comment' && !a.actor_id);
    };
    const ENGLISH = "Routed to this organization's administrators because the approver slate named no one: "
      + "position 'sales_manager' has no holder.";

    beforeAll(() => {
      const i18n = createMemoryI18n();
      for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
        i18n.loadTranslations(locale, data as Record<string, unknown>);
      }
      reader = new ApprovalService({
        engine: engine as any,
        clock: { now: () => new Date(now += 1000) },
        logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
        i18nServiceSource: () => i18n,
      });
    });

    it('the snapshot stores the note\'s code and parameters, naming the row; the row stores its English', async () => {
      const row = await open('note_data', UNSTAFFED);
      const [note] = (await actionsOf(row.id)).filter((a) => a.action === 'comment');
      expect(note.comment).toBe(ENGLISH);
      const stored = (await snapshotOf(row.id)).__adminRescueNote;
      expect(stored).toEqual({
        action_id: note.id, abandoned: ['position:sales_manager'], opened_on: expect.any(Array),
      });
      // [#39801] The slate it opened on, which is the request's slate.
      expect([...stored.opened_on].sort()).toEqual([...row.pending_approvers].sort());
    });

    it('a zh-CN reader of the timeline reads the note in Chinese', async () => {
      const row = await open('note_zh', UNSTAFFED);
      const served = await noteOf(row.id, 'zh-CN');
      expect(served.map((a) => a.comment)).toEqual(['审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「sales_manager」无人任职。']);
      // A read, never a write: the stored row still carries the English.
      expect((await actionsOf(row.id)).find((a) => a.id === served[0].id)?.comment).toBe(ENGLISH);
    });

    it('a fallback that found no one renders both clauses, joined the reader\'s way', async () => {
      const row = await open('note_zh_fallback', UNSTAFFED, {
        onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'position', value: 'treasury' }],
      });
      expect((await snapshotOf(row.id)).__adminRescueNote).toMatchObject({ fallback: 'resolved_to_no_one' });
      expect((await noteOf(row.id, 'zh-CN')).map((a) => a.comment)).toEqual([
        '审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「sales_manager」无人任职；'
          + '本步骤的备用审批人也未解析到任何人。',
      ]);
    });

    it('an en reader, and a reader with no locale, are served the stored English', async () => {
      const row = await open('note_en', UNSTAFFED);
      for (const locale of ['en', undefined]) {
        expect((await noteOf(row.id, locale)).map((a) => a.comment), String(locale)).toEqual([ENGLISH]);
      }
    });

    it('CONTROL: a request opened before the note was data, and another system comment, stay as stored', async () => {
      const row = await open('note_legacy', UNSTAFFED);
      // The stored shape of a request opened before #25576: no snapshot entry.
      const snapshot = await snapshotOf(row.id);
      delete snapshot.__adminRescueNote;
      await engine.update('sys_approval_request', { id: row.id, node_config_json: JSON.stringify(snapshot) },
        { context: SYSTEM } as any);
      expect((await noteOf(row.id, 'zh-CN')).map((a) => a.comment)).toEqual([ENGLISH]);

      const noted = await open('note_neighbour', UNSTAFFED);
      await reader.comment(noted.id, { actorId: 'system', comment: 'Checked by the nightly audit.' }, SYSTEM);
      expect((await noteOf(noted.id, 'zh-CN')).map((a) => a.comment)).toEqual([
        '审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「sales_manager」无人任职。',
        'Checked by the nightly audit.',
      ]);
    });
  });
  // [#35418] The note names an unheld position by its label, never by its
  // machine name: the reader's pack (`positions.<name>.label`) first, else the
  // position's declared `label`, else the name, as before.
  describe('[#35418] the note names an unheld position by its label', () => {
    let labelled: ApprovalService;
    const declared: Record<string, string> = { sales_manager: 'Sales Manager' };
    const noteFor = async (requestId: string, locale?: string) =>
      (await labelled.listActions(requestId, { ...as('u_sub', ORG), ...(locale ? { locale } : {}) }))
        .filter((a) => a.action === 'comment' && !a.actor_id)
        .map((a) => a.comment);

    beforeAll(() => {
      const i18n = createMemoryI18n();
      for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
        i18n.loadTranslations(locale, data as Record<string, unknown>);
      }
      // An app's pack, as `AppPlugin` loads it: zh-CN translates the position.
      i18n.loadTranslations('zh-CN', { positions: { sales_manager: { label: '销售经理' } } });
      labelled = new ApprovalService({
        engine: engine as any,
        clock: { now: () => new Date(now += 1000) },
        logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
        i18nServiceSource: () => i18n,
        positionLabelSource: async (name) => declared[name],
      });
    });

    it('a zh-CN reader reads the translated label, and never the machine name', async () => {
      const row = await open('label_zh', UNSTAFFED);
      const [comment] = await noteFor(row.id, 'zh-CN');
      expect(comment).toBe('审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「销售经理」无人任职。');
      expect(comment).not.toContain('sales_manager');
    });

    it('a reader whose pack holds no translation reads the declared label', async () => {
      const row = await open('label_en', UNSTAFFED);
      expect(await noteFor(row.id, 'en')).toEqual([
        "Routed to this organization's administrators because the approver slate named no one: "
          + "position 'Sales Manager' has no holder.",
      ]);
      expect((await noteFor(row.id, 'ja-JP'))[0]).toContain('役職「Sales Manager」');
    });

    it('CONTROL: the stored row keeps the name, and a reader with no locale is served it', async () => {
      const row = await open('label_stored', UNSTAFFED);
      const ENGLISH = "Routed to this organization's administrators because the approver slate named no one: "
        + "position 'sales_manager' has no holder.";
      expect((await actionsOf(row.id)).find((a) => a.action === 'comment')?.comment).toBe(ENGLISH);
      expect(await noteFor(row.id)).toEqual([ENGLISH]);
    });

    it('a position no pack and no declaration knows keeps its name, and a failing source does not fail the read', async () => {
      const row = await open('label_unknown', UNSTAFFED);
      const bare = new ApprovalService({
        engine: engine as any,
        clock: { now: () => new Date(now += 1000) },
        logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
        i18nServiceSource: () => {
          const i18n = createMemoryI18n();
          for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
            i18n.loadTranslations(locale, data as Record<string, unknown>);
          }
          return i18n;
        },
        positionLabelSource: async () => { throw new Error('metadata exploded'); },
      });
      const served = (await bare.listActions(row.id, { ...as('u_sub', ORG), locale: 'zh-CN' }))
        .filter((a) => a.action === 'comment' && !a.actor_id);
      expect(served.map((a) => a.comment)).toEqual(['审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「sales_manager」无人任职。']);
    });
  });
  // [#36035] The no-approver note (an organization with no administrator opens
  // on the slate that names no one) stores its position as a `type:value`
  // slot, not a finished string, and names it the way the note above does:
  // the reader's pack, else the declared label, else the name.
  describe('[#36035] the no-approver note names its position by its label', () => {
    let labelled: ApprovalService;
    let i18n: ReturnType<typeof createMemoryI18n>;
    const told: any[] = [];
    const declared: Record<string, string> = { sales_manager: 'Sales Manager' };
    const holding = (who: string) => 'No one else can approve this request yet. An organization administrator '
      + `must add a member who holds ${who}; that member can then decide it.`;
    // [#36308] The approver type is named by its word, so no space sets it apart.
    const holdingZh = (who: string) => `目前还没有其他人能审批此请求。组织管理员需要添加一名担任${who}的成员，之后由该成员决定。`;
    /** A request the labelled service opens, so its notices reach `told`. */
    const openLabelled = async (key: string, approvers: any[]): Promise<any> => {
      await engine.insert('crm_deal', { id: `D_${key}`, title: key }, { context: SYSTEM } as any);
      return labelled.openNodeRequest({
        object: 'crm_deal', recordId: `D_${key}`, runId: `run_${key}`, nodeId: 'review', flowName: 'deal_review',
        config: { approvers, behavior: 'first_response' } as any,
        submitterId: 'u_sub', record: { id: `D_${key}`, title: key }, organizationId: LEADERLESS_ORG,
      }, as('u_sub', LEADERLESS_ORG));
    };
    const ENGLISH = holding("position 'sales_manager'");
    const noteFor = async (requestId: string, locale?: string) =>
      (await labelled.listActions(requestId, { ...as('u_sub', LEADERLESS_ORG), ...(locale ? { locale } : {}) }))
        .filter((a) => a.action === 'comment' && !a.actor_id)
        .map((a) => a.comment);

    beforeAll(() => {
      i18n = createMemoryI18n();
      for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
        i18n.loadTranslations(locale, data as Record<string, unknown>);
      }
      i18n.loadTranslations('zh-CN', { positions: { sales_manager: { label: '销售经理' } } });
      labelled = new ApprovalService({
        engine: engine as any,
        clock: { now: () => new Date(now += 1000) },
        logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
        i18nServiceSource: () => i18n,
        positionLabelSource: async (name) => declared[name],
      });
      labelled.attachMessaging({ emit: (async (input: any) => { told.push(input); }) as any });
    });

    it('the snapshot stores the slot, not a finished string; the row stores the English with the name', async () => {
      const row = await open('none_stored', UNSTAFFED, {}, LEADERLESS_ORG);
      const [note] = (await actionsOf(row.id)).filter((a) => a.action === 'comment' && !a.actor_id);
      expect(note.comment).toBe(ENGLISH);
      expect((await snapshotOf(row.id)).__noApproverNote).toEqual({
        action_id: note.id, slots: ['position:sales_manager'],
      });
      expect(await noteFor(row.id)).toEqual([ENGLISH]);
    });

    it('a zh-CN reader reads the pack\'s label, and never the machine name', async () => {
      const row = await open('none_zh', UNSTAFFED, {}, LEADERLESS_ORG);
      const [comment] = await noteFor(row.id, 'zh-CN');
      expect(comment).toBe(holdingZh('岗位「销售经理」'));
      expect(comment).not.toContain('sales_manager');
      // [#36308] …and no English approver-type token.
      expect(comment).not.toContain('position');
    });

    it('a reader whose pack holds no translation reads the declared label', async () => {
      const row = await open('none_declared', UNSTAFFED, {}, LEADERLESS_ORG);
      expect(await noteFor(row.id, 'en')).toEqual([holding("position 'Sales Manager'")]);
      const [ja] = await noteFor(row.id, 'ja-JP');
      expect(ja).toContain('役職「Sales Manager」を担うメンバー');
      expect(ja).not.toContain('sales_manager');
    });

    it('a position with no label anywhere keeps its internal name', async () => {
      const row = await open('none_unlabelled', [{ type: 'position', value: 'treasury' }], {}, LEADERLESS_ORG);
      expect(await noteFor(row.id, 'zh-CN')).toEqual([holdingZh('岗位「treasury」')]);
    });

    // [#36308] The submitter's notice names the position the way the timeline
    // does, per recipient at delivery: the recipient's pack label, else the
    // declared label, else the name; and the approver type in their language.
    it('the submitter\'s notice: zh-CN reads the pack\'s label and the type\'s word, the literal the declared label', async () => {
      const row = await openLabelled('none_notice', UNSTAFFED);
      const [notice] = told.filter((e) => e.source?.id === row.id);
      expect([notice.topic, notice.audience, notice.keyedText.bodyKey])
        .toEqual(['approval.comment', ['u_sub'], 'messages.approvalNoApproverHoldingSlot']);
      expect(notice.payload.body).toBe(holding("position 'Sales Manager'"));
      const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as any });
      const zh = renderer.render(notice.keyedText, notice.payload, 'zh-CN').body;
      expect(zh).toBe(holdingZh('岗位「销售经理」'));
      expect(zh).not.toMatch(/position|sales_manager/);
      expect(renderer.render(notice.keyedText, notice.payload, 'ja-JP').body).toContain('役職「Sales Manager」');
      expect(renderer.render(notice.keyedText, notice.payload, 'en').body).toBe(holding("position 'Sales Manager'"));
    });

    it('the submitter\'s notice: a position with no label anywhere keeps its internal name', async () => {
      const row = await openLabelled('none_notice_bare', [{ type: 'position', value: 'treasury' }]);
      const [notice] = told.filter((e) => e.source?.id === row.id);
      expect(notice.payload.body).toBe(holding("position 'treasury'"));
      const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as any });
      expect(renderer.render(notice.keyedText, notice.payload, 'zh-CN').body).toBe(holdingZh('岗位「treasury」'));
    });

    // [#36463] A slate of several slots is spelled inline too, one keyed
    // type and value per slot, so the submitter reads every slot in their
    // language: the sentence, the type words and the separator, each
    // position by its pack label, else as stored.
    it('the submitter\'s notice: a slate of several slots reads entirely in the recipient\'s language', async () => {
      const row = await openLabelled('none_notice_two', [
        { type: 'position', value: 'sales_manager' }, { type: 'position', value: 'treasury' },
      ]);
      const [notice] = told.filter((e) => e.source?.id === row.id);
      // [#36853] The slate rides `{{who}}` as a list param, one keyed clause per slot.
      expect(notice.keyedText.bodyKey).toBe('messages.approvalNoApproverHolding');
      expect(notice.payload.body).toBe(holding("position 'Sales Manager', position 'treasury'"));
      const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as any });
      const zh = renderer.render(notice.keyedText, notice.payload, 'zh-CN').body;
      expect(zh).toBe(holdingZh('岗位「销售经理」、岗位「treasury」'));
      expect(zh).not.toMatch(/position|sales_manager/);
      expect(renderer.render(notice.keyedText, notice.payload, 'ja-JP').body)
        .toContain('役職「Sales Manager」、役職「treasury」を担うメンバー');
      expect(renderer.render(notice.keyedText, notice.payload, 'en').body)
        .toBe(holding("position 'Sales Manager', position 'treasury'"));
    });

    // [#36853] A slate larger than the 2–8 slot sentences #36463 spelled: the
    // real renderer reads every slot in zh-CN, no English approver type and no
    // English separator, and the literal body is the English the row stores.
    it('the submitter\'s notice: a slate of nine slots reads entirely in zh-CN through the real renderer', async () => {
      const slate = [
        { type: 'position', value: 'sales_manager' },
        ...Array.from({ length: 4 }, (_, i) => ({ type: 'team', value: `团队${i + 1}` })),
        ...Array.from({ length: 4 }, (_, i) => ({ type: 'department', value: `部门${i + 1}` })),
      ];
      const row = await openLabelled('none_notice_nine', slate);
      const [notice] = told.filter((e) => e.source?.id === row.id);
      expect(notice.keyedText.bodyKey).toBe('messages.approvalNoApproverHolding');
      expect(notice.payload.body).toBe(holding([
        "position 'Sales Manager'",
        ...Array.from({ length: 4 }, (_, i) => `team '团队${i + 1}'`),
        ...Array.from({ length: 4 }, (_, i) => `department '部门${i + 1}'`),
      ].join(', ')));
      const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as any });
      const zh = renderer.render(notice.keyedText, notice.payload, 'zh-CN').body;
      expect(zh).toBe(holdingZh([
        '岗位「销售经理」',
        ...Array.from({ length: 4 }, (_, i) => `团队「团队${i + 1}」`),
        ...Array.from({ length: 4 }, (_, i) => `部门「部门${i + 1}」`),
      ].join('、')));
      expect(zh).not.toMatch(/[A-Za-z]/);
      expect(renderer.render(notice.keyedText, notice.payload, 'en').body).toBe(notice.payload.body);
    });

    // [#36853] The emit refuses a list param of more than
    // NOTIFICATION_LIST_PARAM_MAX_ITEMS items and `notify` only logs it, so a
    // slate past that is sent as one English `who`: the submitter is told.
    it('the submitter\'s notice: a slate past the list cap is still sent, as the English clauses; at the cap it stays a list', async () => {
      expect(APPROVAL_LIST_PARAM_MAX_ITEMS).toBe(NOTIFICATION_LIST_PARAM_MAX_ITEMS);
      const slateOf = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'team', value: `t${i}` }));

      const over = await openLabelled('none_notice_over_cap', slateOf(NOTIFICATION_LIST_PARAM_MAX_ITEMS + 1));
      const [overNotice] = told.filter((e) => e.source?.id === over.id);
      expect(overNotice.keyedText.bodyKey).toBe('messages.approvalNoApproverHolding');
      expect(() => assertNotificationTextKeys(overNotice.keyedText)).not.toThrow();
      const english = slateOf(NOTIFICATION_LIST_PARAM_MAX_ITEMS + 1).map((s) => `team '${s.value}'`).join(', ');
      expect(overNotice.keyedText.params.who).toBe(english);
      expect(overNotice.payload.body).toBe(holding(english));

      const at = await openLabelled('none_notice_at_cap', slateOf(NOTIFICATION_LIST_PARAM_MAX_ITEMS));
      const [atNotice] = told.filter((e) => e.source?.id === at.id);
      expect(() => assertNotificationTextKeys(atNotice.keyedText)).not.toThrow();
      expect(atNotice.keyedText.params.who.list).toHaveLength(NOTIFICATION_LIST_PARAM_MAX_ITEMS);
      const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as any });
      expect(renderer.render(atNotice.keyedText, atNotice.payload, 'zh-CN').body).not.toMatch(/team/);
    });

    it('CONTROL: a note written before the slot was stored renders exactly as before', async () => {
      const row = await open('none_legacy', UNSTAFFED, {}, LEADERLESS_ORG);
      // The stored shape of a note written before #36035: `who`, pre-composed.
      const snapshot = await snapshotOf(row.id);
      snapshot.__noApproverNote = { action_id: snapshot.__noApproverNote.action_id, who: "position 'sales_manager'" };
      await engine.update('sys_approval_request', { id: row.id, node_config_json: JSON.stringify(snapshot) },
        { context: SYSTEM } as any);
      expect(await noteFor(row.id, 'zh-CN')).toEqual([holdingZh("position 'sales_manager'")]);
      expect(await noteFor(row.id, 'en')).toEqual([ENGLISH]);
      expect(await noteFor(row.id)).toEqual([ENGLISH]);
    });
  });
});
