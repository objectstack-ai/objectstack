// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The platform administrators' slot across organizations (ruling 7626577500
 * on #34409, letter A).
 *
 * ## The defect
 *
 * A request opened on the `platform_admin:*` slot lives in the organization
 * of the record under review, which its deciders are usually not members of.
 * The approvals door kept every read inside the caller's active organization,
 * so a platform administrator working in another organization did not find
 * the request in the list or the count, could not open it by id, and a
 * decision by id was recorded and then answered `READ_BACK_FAILED` (a 500),
 * leaving the run where it was.
 *
 * ## What this pins
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), with the real
 * `hasPlatformAdminStanding` reading the stored grant rows, and a real package
 * registry stating the flow's origin (a `code` package, the only one that may
 * name the slot):
 *
 * - a platform administrator narrowed to organization A lists, counts and
 *   opens organization B's slot request (the row names organization B),
 *   decides it with a normal answer, and the run is resumed; on the
 *   transport's envelope (posture and grant) and on a bare one (standing from
 *   the stored rows alone) alike; a mixed slate is listed too;
 * - a request decided under the slot stays in sight, as a position's does;
 * - on the real flow engine, the run after that decision follows the flow's
 *   own `runAs` (ruling 7637183112): declared `system`, the answer is normal,
 *   the run completes and its write lands in organization B; under the
 *   default, the step after the decision acts with the decider's permissions
 *   and is refused, `RESUME_FAILED` names the refusal, the decision stands,
 *   the run is stranded and repairable, and nothing is written to the record;
 * - an approver filter naming the caller's own id is the caller's acting
 *   addresses: it serves the slot's requests, in the caller's organization
 *   and outside it, and what waits on the caller's email or on a position
 *   they hold, in the list and the count, with no identity list built by the
 *   client;
 * - a free-text term finds organization B's slot request by the title the
 *   row shows, with a field-visibility authority wired (the snapshot arm
 *   withheld), in the list and the count;
 * - the reach reads outside the caller's organization in the index itself,
 *   newest first, so rows of the caller's own organization never fill its
 *   window, and a window that fills says so;
 * - CONTROL: organization B's ordinary request stays absent from the same
 *   administrator's list, answers as missing on the bare envelope, and its
 *   override decision answers as before (the decision lands, the echo is
 *   refused); a tenant administrator and a member of organization A see
 *   nothing of organization B; a revoked administrator sees nothing of it;
 *   the data door's read gate and its "waiting on me" are unchanged.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindSecurityCatalogReader, type SecurityCatalogEntry, type SecurityCatalogReader } from '@objectstack/core';
import { AutomationEngine, registerCrudNodes } from '@objectstack/service-automation';
import { strandedDecisionDetails } from '@objectstack/types';
import { ApprovalService, requestVisibilitySourceOf } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { platformSlotReach } from './approval-service/platform-slot-reach.js';
import { registerApprovalNode } from './approval-node.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SLOT = 'platform_admin:*';
const ORG_A = 'org_a';
const ORG_B = 'org_b';
const DEFAULT_ORG = 'org_default';

/** A fresh envelope per call, as a transport builds one per request. Bare: no posture, no permissions. */
const as = (userId: string, org = ORG_A, permissions: string[] = []) =>
  ({ userId, tenantId: org, positions: [], permissions }) as any;
/** The envelope the transport resolves for a platform administrator: the grant and the posture. */
const asPlatform = (userId: string, org = ORG_A) =>
  ({ ...as(userId, org, ['admin_full_access']), posture: 'PLATFORM_ADMIN' }) as any;

const USERS = ['u_root', 'u_revoked', 'u_member_a', 'u_reviewer_a', 'u_admin_a', 'u_sub_a', 'u_sub_b', 'u_member_b']
  .map((id) => ({ id, email: `${id}@example.com` }));
/** The platform administrators are members of organization A only, never of B. */
const MEMBERS: Array<[string, string, string]> = [
  ['u_root', ORG_A, 'member'],
  ['u_revoked', ORG_A, 'member'],
  ['u_member_a', ORG_A, 'member'],
  ['u_reviewer_a', ORG_A, 'member'],
  ['u_admin_a', ORG_A, 'admin'],
  ['u_sub_a', ORG_A, 'member'],
  ['u_sub_b', ORG_B, 'member'],
  ['u_member_b', ORG_B, 'member'],
];
/** The platform grant lives in the Default Organization (ADR-0131 D5). */
const GRANTS: Array<[string, string, string, string]> = [
  ['ups_root', 'u_root', 'admin_full_access', DEFAULT_ORG],
  ['ups_revoked', 'u_revoked', 'admin_full_access', DEFAULT_ORG],
  ['ups_admin_a', 'u_admin_a', 'organization_admin', ORG_A],
];

const ARMED_NODE = { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'platform_admin' }] } };
const RESUMED: Array<{ runId: string; requestId: unknown }> = [];
/** A stand-in for the flow engine: the host's code flow is armed, and a resume is recorded. */
const STAND_IN_AUTOMATION = {
  armedFlowPackage: (name: string) => (name === 'host_review' ? 'com.host.review' : undefined),
  packagedFlowOwner: (name: string) => (name === 'host_review' ? 'com.host.review' : undefined),
  getFlow: async () => ({ nodes: [{ id: 'start', type: 'start' }, ARMED_NODE] }),
  resume: async (runId: string, signal: any) => {
    RESUMED.push({ runId, requestId: signal?.output?.requestId });
    return { status: 'completed' };
  },
} as any;

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objectDef = (name: string, fields: string[], extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  fields: Object.fromEntries([
    ['id', { ...text('id'), primaryKey: true }],
    ...fields.map((f) => [f, text(f)]),
    ...Object.entries(extra),
  ]),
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

describe('the platform slot across organizations (#34409)', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let now = Date.parse('2026-12-11T09:00:00.000Z');

  /** Open a request on `approvers` in `org`, by the host's code flow. */
  const open = async (key: string, org: string, approvers: any[], title = key) => {
    const submitter = org === ORG_A ? 'u_sub_a' : 'u_sub_b';
    await engine.insert('crm_deal', { id: `D_${key}`, title, organization_id: org }, { context: SYSTEM } as any);
    const opened = await svc.openNodeRequest({
      object: 'crm_deal', recordId: `D_${key}`, runId: `run_${key}`, nodeId: 'review', flowName: 'host_review',
      config: { approvers, behavior: 'first_response' } as any,
      submitterId: submitter, record: { id: `D_${key}`, title }, organizationId: org, node: ARMED_NODE,
    }, as(submitter, org));
    if ('autoApproved' in opened) throw new Error(`node ${key} auto-approved instead of opening`);
    return opened;
  };
  const PLATFORM = [{ type: 'platform_admin' }];
  const listed = async (ctx: any, filter: Record<string, unknown> = { status: 'pending' }): Promise<string[]> =>
    (await svc.listRequests(filter as any, ctx)).map((r) => r.id);
  const stored = async (id: string): Promise<any> =>
    (await engine.find('sys_approval_request', { where: { id }, context: SYSTEM }))[0];
  const actionsOf = async (id: string): Promise<any[]> =>
    engine.find('sys_approval_action', { where: { request_id: id }, context: SYSTEM });

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    const defs = [
      { ...objectDef('sys_user', ['name', 'email']), systemFields: { tenant: false } },
      { ...objectDef('sys_organization', ['name', 'slug']), systemFields: { tenant: false } },
      objectDef('sys_member', ['user_id', 'organization_id', 'role']),
      objectDef('sys_user_position', ['user_id', 'position', 'organization_id']),
      objectDef('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id']),
      objectDef('crm_deal', ['title', 'organization_id']),
      ...(await packageObjects()),
    ];
    for (const def of defs) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    await relaxTenantColumns(engine, ['sys_user', 'sys_user_permission_set', 'crm_deal']);
    bindSecurityCatalogReader(engine, catalogServing(['organization_admin', 'admin_full_access']));
    for (const [id, slug] of [[DEFAULT_ORG, 'default'], [ORG_A, 'org-a'], [ORG_B, 'org-b']]) {
      await engine.insert('sys_organization', { id, slug, name: slug }, { context: SYSTEM } as any);
    }
    for (const u of USERS) await engine.insert('sys_user', { name: u.id, ...u }, { context: SYSTEM } as any);
    for (const [i, [user_id, organization_id, role]] of MEMBERS.entries()) {
      await engine.insert('sys_member', { id: `m_${i}`, user_id, organization_id, role }, { context: SYSTEM } as any);
    }
    for (const [id, user_id, permission_set, organization_id] of GRANTS) {
      await engine.insert('sys_user_permission_set', { id, user_id, permission_set, organization_id }, { context: SYSTEM } as any);
    }
    engine.registry.installPackage({ id: 'com.host.review', name: 'com.host.review', version: '1.0.0', type: 'app' } as never, 'code');

    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
    });
    svc.attachAutomation(STAND_IN_AUTOMATION);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  describe('a platform administrator narrowed to organization A, on a slot request of organization B', () => {
    for (const [envelope, ctx] of [['the transport envelope', () => asPlatform('u_root')], ['a bare envelope', () => as('u_root')]] as const) {
      it(`lists, counts and opens it, the row naming organization B, on ${envelope}`, async () => {
        const inB = await open(`find_${envelope.length}`, ORG_B, PLATFORM);
        const inA = await open(`find_a_${envelope.length}`, ORG_A, PLATFORM);
        const rows = await svc.listRequests({ status: 'pending', approverId: [SLOT] }, ctx());
        expect(rows.map((r) => [r.id, (r as any).organization_id])).toEqual(expect.arrayContaining([[inB.id, ORG_B], [inA.id, ORG_A]]));
        expect(await svc.countRequests({ status: 'pending', approverId: [SLOT] }, ctx())).toBe(rows.length);
        expect(await listed(ctx())).toEqual(expect.arrayContaining([inB.id, inA.id]));
        const opened: any = await svc.getRequest(inB.id, ctx());
        expect(opened).toMatchObject({ id: inB.id, organization_id: ORG_B });
        expect(opened.viewer.can_act).toBe(true);
        expect((await svc.listActions(inB.id, ctx())).map((a) => a.action)).toEqual(['submit']);
      });

      it(`decides it with a normal answer, and the run is resumed, on ${envelope}`, async () => {
        const inB = await open(`decide_${envelope.length}`, ORG_B, PLATFORM);
        const before = RESUMED.length;
        const out = await svc.decide(inB.id, { decision: 'approve' } as any, ctx());
        expect([out.finalized, out.request.id, out.request.status]).toEqual([true, inB.id, 'approved']);
        expect(RESUMED.slice(before)).toEqual([{ runId: `run_decide_${envelope.length}`, requestId: inB.id }]);
        expect((await actionsOf(inB.id)).find((a) => a.action === 'approve'))
          .toMatchObject({ actor_id: 'u_root', acted_as: SLOT });
        // Decided under the slot: still in sight, as a position's decision is.
        expect(await listed(ctx(), { status: 'approved' })).toContain(inB.id);
        expect(await svc.getRequest(inB.id, ctx())).toMatchObject({ id: inB.id, status: 'approved' });
      });
    }

    it('lists a mixed slate that holds the slot', async () => {
      const mixed = await open('mixed', ORG_B, [...PLATFORM, { type: 'user', value: 'u_member_b' }]);
      expect(await svc.listRequests({ status: 'pending', approverId: [SLOT] }, as('u_root')))
        .toEqual(expect.arrayContaining([expect.objectContaining({ id: mixed.id })]));
    });

    it('names organization B on its row, in the list and by id, and names no row of organization A (#34302)', async () => {
      const inB = await open('org_name_b', ORG_B, PLATFORM);
      const inA = await open('org_name_a', ORG_A, PLATFORM);
      const rows = await svc.listRequests({ status: 'pending', approverId: ['u_root'] }, as('u_root'));
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(inB.id)?.organization_name).toBe('org-b');
      // CONTROL: a row of the reader's own organization carries no name.
      expect(byId.has(inA.id)).toBe(true);
      expect(byId.get(inA.id)?.organization_name).toBeUndefined();
      expect((await svc.getRequest(inB.id, as('u_root')))?.organization_name).toBe('org-b');
      expect((await svc.getRequest(inA.id, as('u_root')))?.organization_name).toBeUndefined();
      // CONTROL: the submitter in organization B reads their own request unnamed.
      expect((await svc.getRequest(inB.id, as('u_sub_b', ORG_B)))?.organization_name).toBeUndefined();
    });

    it('an approver filter naming the caller\'s own id serves the slot\'s requests, inside A and outside it', async () => {
      const inB = await open('own_id_b', ORG_B, PLATFORM);
      const inA = await open('own_id_a', ORG_A, PLATFORM);
      for (const targets of [['u_root'], ['u_root', 'u_root@example.com']]) {
        expect(await listed(as('u_root'), { status: 'pending', approverId: targets }))
          .toEqual(expect.arrayContaining([inB.id, inA.id]));
        expect(await svc.countRequests({ status: 'pending', approverId: targets } as any, as('u_root')))
          .toBeGreaterThanOrEqual(2);
      }
      // CONTROL: a member who holds no slot is served nothing by naming their own id.
      expect(await listed(as('u_member_a'), { status: 'pending', approverId: ['u_member_a'] })).toEqual([]);
    });

    it('an approver filter naming the caller\'s own id serves what waits on their email and on a position they hold, in the list and the count', async () => {
      const byEmail = await open('own_id_email', ORG_A, [{ type: 'user', value: 'u_reviewer_a@example.com' }]);
      // Nobody holds `a_reviewer`, so the slot keeps the position's literal address
      // (beside a named member, so the slate is not empty and is not rescued).
      const byPosition = await open('own_id_position', ORG_A, [{ type: 'position', value: 'a_reviewer' }, { type: 'user', value: 'u_member_a' }]);
      const reviewer = () => ({ ...as('u_reviewer_a'), positions: ['a_reviewer'] });
      expect((await stored(byEmail.id)).pending_approvers).toContain('u_reviewer_a@example.com');
      expect((await stored(byPosition.id)).pending_approvers).toContain('position:a_reviewer');

      const filter = { status: 'pending', approverId: ['u_reviewer_a'] };
      expect((await listed(reviewer(), filter)).sort()).toEqual([byEmail.id, byPosition.id].sort());
      expect(await svc.countRequests(filter as any, reviewer())).toBe(2);
      // CONTROL: the same reviewer without the position is served the email's request alone.
      expect(await listed(as('u_reviewer_a'), filter)).toEqual([byEmail.id]);
      expect(await svc.countRequests(filter as any, as('u_reviewer_a'))).toBe(1);
    });

    it('a free-text term finds organization B\'s slot request by the title it shows, in the list and the count', async () => {
      const inB = await open('text_b', ORG_B, PLATFORM, 'Quokka harbour expansion');
      const inA = await open('text_a', ORG_A, PLATFORM, 'Quokka depot refit');
      // A field-visibility authority is wired, as the security plugin wires one,
      // so the snapshot arm is withheld from a search across objects and the
      // title is found only as it is served to the caller.
      const dealFields = (object: string, context?: any) =>
        (context?.isSystem ? undefined : object === 'crm_deal' ? ['id', 'title', 'organization_id'] : undefined);
      svc.attachFieldVisibility({
        async getReadableFields(object: string, context?: any) { return dealFields(object, context); },
        async getQueryableFields(object: string, context?: any) { return dealFields(object, context); },
      } as any);
      try {
        for (const ctx of [() => asPlatform('u_root'), () => as('u_root')]) {
          const filter = { status: 'pending', q: 'Quokka' };
          expect((await listed(ctx(), filter)).sort()).toEqual([inA.id, inB.id].sort());
          expect(await svc.countRequests(filter as any, ctx())).toBe(2);
          expect(await listed(ctx(), { status: 'pending', q: 'harbour' })).toEqual([inB.id]);
        }
        // CONTROL: a member of organization A finds nothing of organization B by the same term.
        expect(await listed(as('u_member_a'), { status: 'pending', q: 'harbour' })).toEqual([]);
      } finally {
        svc.attachFieldVisibility(undefined as any);
      }
    });

    it('the reach reads outside the caller\'s organization in the index, so rows of that organization never fill its window', async () => {
      const inB = await open('window_b', ORG_B, PLATFORM);
      const inA = [];
      for (const n of [1, 2, 3]) inA.push((await open(`window_a_${n}`, ORG_A, PLATFORM)).id);
      const caller = await (svc as any).actors.actingCaller(as('u_root'));
      expect(caller.platformAdmin).toBe(true);
      const warned: unknown[] = [];
      const reach = await platformSlotReach(engine as any, caller, ORG_A, 2, { warn: (...a: unknown[]) => { warned.push(a); } });
      expect(reach.pending.has(inB.id), 'the newest rows of organization A do not crowd B out').toBe(true);
      for (const id of inA) expect(reach.all.has(id)).toBe(false);
      // A window that fills keeps the newest rows and says so.
      expect(reach.pending.size).toBe(2);
      expect(warned.length).toBeGreaterThan(0);
    });
  });

  describe('CONTROL: nothing else crosses', () => {
    it('an ordinary request of organization B stays absent from the platform administrator, and its override answers as before', async () => {
      const ordinary = await open('ordinary', ORG_B, [{ type: 'user', value: 'u_member_b' }]);
      const slot = await open('beside_ordinary', ORG_B, PLATFORM);
      for (const ctx of [() => asPlatform('u_root'), () => as('u_root')]) {
        const ids = await listed(ctx());
        expect(ids).toContain(slot.id);
        expect(ids).not.toContain(ordinary.id);
      }
      expect(await svc.getRequest(ordinary.id, as('u_root'))).toBeNull();
      await expect(svc.decide(ordinary.id, { decision: 'approve' } as any, as('u_root')))
        .rejects.toThrow(/^REQUEST_NOT_FOUND: /);
      expect((await stored(ordinary.id)).status).toBe('pending');
      // The override crosses organizations as it did: the decision lands and the echo is refused.
      await expect(svc.decide(ordinary.id, { decision: 'approve' } as any, asPlatform('u_root')))
        .rejects.toThrow(/^READ_BACK_FAILED: /);
      expect((await stored(ordinary.id)).status).toBe('approved');
    });

    it('a tenant administrator and a member of organization A see nothing of organization B', async () => {
      const inB = await open('walled', ORG_B, PLATFORM);
      for (const ctx of [() => as('u_admin_a', ORG_A, ['organization_admin']), () => as('u_member_a')]) {
        expect(await listed(ctx())).not.toContain(inB.id);
        expect(await listed(ctx(), { status: 'pending', approverId: [SLOT] })).not.toContain(inB.id);
        expect(await svc.getRequest(inB.id, ctx())).toBeNull();
        await expect(svc.decide(inB.id, { decision: 'approve' } as any, ctx())).rejects.toThrow(/^REQUEST_NOT_FOUND: /);
      }
      expect((await stored(inB.id)).status).toBe('pending');
    });

    it('the data door\'s read gate and its "waiting on me" are unchanged', async () => {
      const inB = await open('data_door', ORG_B, PLATFORM);
      const source = requestVisibilitySourceOf(svc);
      expect(await source.visibleRequestIdsFor(as('u_root'), {})).not.toContain(inB.id);
      expect(await source.visibleRequestIdsFor(as('u_root'), { requestId: inB.id })).not.toContain(inB.id);
      expect(await source.waitingOnCallerIds(as('u_root'))).not.toContain(inB.id);
    });

    it('a revoked administrator sees nothing of organization B', async () => {
      const inB = await open('revoked', ORG_B, PLATFORM);
      expect(await listed(as('u_revoked'))).toContain(inB.id);
      await engine.delete('sys_user_permission_set', { where: { id: 'ups_revoked' }, context: SYSTEM } as any);
      expect(await listed(as('u_revoked'))).not.toContain(inB.id);
      expect(await listed(as('u_revoked'), { status: 'pending', approverId: ['u_revoked'] })).not.toContain(inB.id);
      expect(await svc.getRequest(inB.id, as('u_revoked'))).toBeNull();
      await expect(svc.decide(inB.id, { decision: 'approve' } as any, as('u_revoked'))).rejects.toThrow(/^REQUEST_NOT_FOUND: /);
      expect((await stored(inB.id)).status).toBe('pending');
    });
  });

  // The flow engine itself, not the stand-in (ruling 7637183112 on the run
  // after the decision): the host's code flow pauses on the slot in
  // organization B and, once approved, writes the deal through the real
  // `update_record` node. A platform administrator narrowed to organization A
  // decides it. The data door the node writes through refuses a person's write
  // to a record of an organization they are not a member of, standing in for
  // the row-level security a live boot applies (the group-posture reading of
  // the card's PR measures that one). So the flow's own `runAs` decides:
  // declared `system`, the run writes and completes; under the default, the
  // step after the decision acts with the decider's permissions and is
  // refused, the decision stands and the run is stranded, repairable.
  describe('decided by a platform administrator outside organization B, the flow\'s runAs decides the run after it', () => {
    const quiet = { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any;
    quiet.child = () => quiet;
    let automation: AutomationEngine;
    let runner: ApprovalService;
    const FLOWS = { system: 'host_system_review', user: 'host_user_review' } as const;

    /** The real engine, with a person's write to a deal outside their organizations refused. */
    const memberGatedData = () => new Proxy(engine as any, {
      get(target, prop) {
        if (prop === 'update') {
          return async (object: string, data: any, options: any) => {
            const ctx = options?.context;
            if (object === 'crm_deal' && !ctx?.isSystem) {
              const where = options?.where ?? { id: data?.id };
              const rows: any[] = await engine.find('crm_deal', { where, context: SYSTEM });
              const held: any[] = await engine.find('sys_member', { where: { user_id: ctx?.userId }, context: SYSTEM });
              const orgs = new Set(held.map((m) => m.organization_id));
              if (rows.some((r) => !orgs.has(r.organization_id))) {
                throw Object.assign(
                  new Error(`PERMISSION_DENIED: not permitted to update this 'crm_deal' record`),
                  { code: 'PERMISSION_DENIED', status: 403 },
                );
              }
            }
            return target.update(object, data, options);
          };
        }
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const reviewFlow = (name: string, runAs?: 'system') => ({
      name, label: name, type: 'autolaunched', ...(runAs ? { runAs } : {}),
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { ...ARMED_NODE, config: { approvers: PLATFORM, behavior: 'first_response' } },
        {
          id: 'mark', type: 'update_record', label: 'Mark reviewed',
          config: { objectName: 'crm_deal', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { title: 'reviewed by the platform' } },
        },
        { id: 'ok', type: 'end', label: 'Approved' },
        { id: 'no', type: 'end', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'mark', label: 'approve' },
        { id: 'e3', source: 'review', target: 'no', label: 'reject' },
        { id: 'e4', source: 'mark', target: 'ok' },
      ],
    });

    beforeAll(() => {
      const data = memberGatedData();
      automation = new AutomationEngine(quiet);
      runner = new ApprovalService({ engine: data, clock: { now: () => new Date(now += 1000) }, logger: quiet });
      runner.attachAutomation(automation as any);
      registerCrudNodes(automation, { logger: quiet, getService: (n: string) => (n === 'data' ? data : undefined) } as any);
      registerApprovalNode(automation as any, runner, quiet);
      const hosted = new Set<string>(Object.values(FLOWS));
      automation.setPackagedFlowSource((name) => (hosted.has(name) ? 'com.host.review' : undefined));
      automation.registerFlow(FLOWS.system, reviewFlow(FLOWS.system, 'system') as any, { source: 'package', packageId: 'com.host.review' });
      automation.registerFlow(FLOWS.user, reviewFlow(FLOWS.user) as any, { source: 'package', packageId: 'com.host.review' });
    });

    /** Start `flow` on a fresh deal of organization B; answer the deal and its pending slot request. */
    const park = async (flow: string, key: string) => {
      const record = { id: `D_${key}`, title: key, organization_id: ORG_B };
      await engine.insert('crm_deal', record, { context: SYSTEM } as any);
      const started: any = await automation.execute(flow, {
        object: 'crm_deal', record, userId: 'u_sub_b', organizationId: ORG_B, tenantId: ORG_B,
      } as any);
      expect(started.status, 'the run pauses on the slot').toBe('paused');
      const [pending] = await engine.find('sys_approval_request', { where: { record_id: record.id, status: 'pending' }, context: SYSTEM });
      expect(pending).toMatchObject({ organization_id: ORG_B, pending_approvers: SLOT });
      return { record, pending };
    };
    const deal = async (id: string) => (await engine.find('crm_deal', { where: { id }, context: SYSTEM }))[0];

    for (const [envelope, ctx] of [['the transport envelope', () => asPlatform('u_root')], ['a bare envelope', () => as('u_root')]] as const) {
      it(`declared runAs 'system': a normal answer, the run completes and the write lands in organization B, on ${envelope}`, async () => {
        const { record, pending } = await park(FLOWS.system, `sys_${envelope.length}`);

        const out: any = await runner.decide(pending.id, { decision: 'approve' } as any, ctx());
        expect([out.finalized, out.resumed]).toEqual([true, true]);
        expect(out.request).toMatchObject({ id: pending.id, organization_id: ORG_B, status: 'approved' });
        expect(await deal(record.id)).toMatchObject({ title: 'reviewed by the platform', organization_id: ORG_B });
        expect((await automation.getRun(pending.flow_run_id))?.status).toBe('completed');
      });

      it(`CONTROL, the default runAs: the step after the decision is refused, the decision stands and the run is stranded, repairable, on ${envelope}`, async () => {
        const { record, pending } = await park(FLOWS.user, `usr_${envelope.length}`);

        const err: any = await runner.decide(pending.id, { decision: 'approve' } as any, ctx()).then(() => null, (e) => e);
        expect(err?.message).toMatch(/^RESUME_FAILED: the approve decision was recorded on request /);
        expect(strandedDecisionDetails(err)).toMatchObject({
          finalized: true, decision: 'approve', runId: pending.flow_run_id, repairable: true,
          innerRefusal: { code: 'PERMISSION_DENIED' },
        });
        const [decided] = await engine.find('sys_approval_request', { where: { id: pending.id }, context: SYSTEM });
        expect(decided.status).toBe('approved');
        expect(await actionsOf(pending.id)).toEqual(expect.arrayContaining([
          expect.objectContaining({ action: 'approve', acted_as: SLOT }),
        ]));
        expect((await deal(record.id)).title, 'nothing is written to the record').toBe(record.title);
      });
    }
  });
});
