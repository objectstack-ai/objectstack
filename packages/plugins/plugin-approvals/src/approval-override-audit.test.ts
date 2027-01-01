// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An admin override of a STAFFED approver slate is recorded as an override (#4466).
 *
 * The reproduction is the issue's: `showcase_dynamic_approval` stage 2 resolved
 * its `expression` approvers correctly to exactly one designated user, and the
 * admin — who was not in that slate — approved it anyway through the #3424
 * privileged path. The designated approver then got `409 INVALID_STATE`.
 *
 * The override itself is defensible; what was not is the audit trail. Before
 * this, `sys_approval_action` had no override column at all, so an admin
 * overriding a properly-staffed slate wrote a row byte-for-byte identical to the
 * designated approver approving normally. A reader of the timeline saw `approve`
 * by the admin and could not tell which had happened, and the bypassed
 * approver's 409 was the only trace — existing only if they happened to try.
 *
 * The platform KNOWS at decision time: it took the `isOverrideActor` branch to
 * admit the call. This was dropped information, not unavailable information.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import { ApprovalService, type ApprovalNodeAutoOutcome } from './approval-service.js';

interface FakeRow { [k: string]: any }

/**
 * The accounts this suite routes `user` approver slots to: a `user` approver
 * holds a slot only when an account carries it (#27397), so the double's
 * directory starts with them.
 */
const ROUTED_USERS = ['u9'];

/** The same minimal engine shape `approval-service.test.ts` uses. */
function makeFakeEngine() {
  const tables: Record<string, FakeRow[]> = { sys_user: ROUTED_USERS.map((id) => ({ id })) };
  const ensure = (n: string) => (tables[n] ??= []);
  function matches(row: FakeRow, filter: any): boolean {
    if (!filter || typeof filter !== 'object') return true;
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or') {
        if (!(v as any[]).some(sub => matches(row, sub))) return false;
        continue;
      }
      if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
      const rv = row[k];
      if (v != null && typeof v === 'object' && '$in' in (v as any)) {
        if (!(v as any).$in.includes(rv)) return false;
        continue;
      }
      if (rv !== v) return false;
    }
    return true;
  }
  return {
    _tables: tables,
    async find(object: string, options?: any) {
      const rows = ensure(object).filter(r => matches(r, options?.filter ?? options?.where));
      if (options?.orderBy?.[0]) {
        const { field, order } = options.orderBy[0];
        rows.sort((a, b) => {
          const av = a[field]; const bv = b[field];
          if (av === bv) return 0;
          const cmp = av > bv ? 1 : -1;
          return order === 'desc' ? -cmp : cmp;
        });
      }
      const start = options?.offset ?? 0;
      return rows.slice(start, start + (options?.limit ?? 1000));
    },
    async insert(object: string, data: any) { ensure(object).push({ ...data }); return { ...data }; },
    async update(object: string, idOrData: any, _opts?: any) {
      const data = typeof idOrData === 'object' ? idOrData : _opts;
      const id = typeof idOrData === 'object' ? idOrData.id : idOrData;
      const table = ensure(object);
      const i = table.findIndex(r => r.id === id);
      if (i >= 0) table[i] = { ...table[i], ...data };
      return table[i];
    },
    async delete(object: string, options?: any) {
      const table = ensure(object);
      const i = table.findIndex(r => r.id === (options?.where?.id ?? options?.id));
      if (i >= 0) table.splice(i, 1);
      return {};
    },
    registerHook() {}, unregisterHooksByPackage() { return 0; }, async fire() {},
  };
}

const SYS = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = { userId: 'u1', tenantId: 't1', positions: [], permissions: [] } as any;
/** The designated approver the slate actually names. */
const DESIGNATED = { userId: 'u9', tenantId: 't1', positions: [], permissions: [] } as any;
/** An admin who is NOT in the slate — the issue's actor. */
const ADMIN = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
/** An admin who IS a designated approver — approving normally, not overriding. */
const ADMIN_ON_SLATE = { userId: 'u9', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;

describe('approval override audit marker (#4466)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(baseTime + (n++) * 1000) },
    });
    // The reassign target has an account: a reassign target must name one (#25485).
    engine._tables['sys_user'].push({ id: 'u7' });
  });

  /** A request whose slate is properly STAFFED — one real, designated user. */
  const staffedInput = (extra: Record<string, any> = {}) => ({
    object: 'opportunity', recordId: 'opp1', runId: 'run_1', nodeId: 'co_sign',
    flowName: 'showcase_dynamic_approval',
    config: {
      approvers: [{ type: 'user' as const, value: 'u9' }],
      behavior: 'first_response' as const, lockRecord: true,
    },
    record: { id: 'opp1', amount: 100 },
    ...extra,
  });

  it('the repro: the slate names exactly one designated user, and the admin is not on it', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    expect(req.pending_approvers).toEqual(['u9']);
    expect(req.pending_approvers).not.toContain('root');
  });

  it('marks an admin override of a STAFFED slate as `via_override`', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'root', comment: 'not mine' }, ADMIN);

    const acts = await svc.listActions(req.id, SYS);
    const decision = acts.at(-1)!;
    expect(decision).toMatchObject({ action: 'approve', actor_id: 'root', comment: 'not mine' });
    // The bit the audit trail used to drop entirely.
    expect(decision.via_override).toBe(true);
  });

  it('does NOT mark the designated approver’s own approval', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, DESIGNATED);

    const decision = (await svc.listActions(req.id, SYS)).at(-1)!;
    expect(decision).toMatchObject({ action: 'approve', actor_id: 'u9' });
    // An explicit `false`, not absent: "checked, and it was not an override" is
    // a different claim from a legacy row's "not recorded".
    expect(decision.via_override).toBe(false);
  });

  it('does NOT mark an admin who is ALSO a designated approver — that is an ordinary approval', async () => {
    // The marker is about which BRANCH admitted the call, not about whether the
    // actor happens to hold admin rights. Collapsing the two would make every
    // admin's ordinary decision read as a slate bypass.
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, ADMIN_ON_SLATE);

    expect((await svc.listActions(req.id, SYS)).at(-1)!.via_override).toBe(false);
  });

  it('marks an override REJECTION too — the direction of the decision is irrelevant', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.decideNode(req.id, { decision: 'reject', actorId: 'root' }, ADMIN);

    const decision = (await svc.listActions(req.id, SYS)).at(-1)!;
    expect(decision).toMatchObject({ action: 'reject', via_override: true });
  });

  it('the override and the ordinary approval are no longer identical rows', async () => {
    // The issue's core claim, asserted directly: before the column, these two
    // decisions differed only in `actor_id` — and an `actor_id` alone cannot
    // answer "were they entitled to?".
    const a = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.decideNode(a.id, { decision: 'approve', actorId: 'root' }, ADMIN);
    const overrideRow = (await svc.listActions(a.id, SYS)).at(-1)!;

    const b = await svc.openNodeRequest(
      staffedInput({ recordId: 'opp2', runId: 'run_2', record: { id: 'opp2', amount: 100 } }),
      SUBMITTER,
    );
    await svc.decideNode(b.id, { decision: 'approve', actorId: 'u9' }, DESIGNATED);
    const normalRow = (await svc.listActions(b.id, SYS)).at(-1)!;

    expect(overrideRow.action).toBe(normalRow.action);
    expect(overrideRow.via_override).not.toBe(normalRow.via_override);
  });

  it('marks an admin RESCUE reassign of a slate they hold no slot in', async () => {
    // #3424's other privileged action: handing a stuck (or staffed) request to
    // a real approver. Same fact, same column.
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.reassign(req.id, { actorId: 'root', to: 'u7' }, ADMIN);

    const row = (await svc.listActions(req.id, SYS)).at(-1)!;
    expect(row).toMatchObject({ action: 'reassign', reassign_to: 'u7', via_override: true });
    // The slot handed over is the pending approver's: the admin held none.
    expect([row.reassign_from, row.acted_as ?? null, row.actor_id]).toEqual(['u9', null, 'root']);
  });

  it('records a slot the caller NAMES, and a system call\'s own actor, as handed over', async () => {
    const named = await svc.openNodeRequest(staffedInput(), SUBMITTER) as ApprovalRequestRow;
    await svc.reassign(named.id, { actorId: 'root', from: 'u9', to: 'u7' }, ADMIN);
    expect((await svc.listActions(named.id, SYS)).at(-1)).toMatchObject({ reassign_from: 'u9', reassign_to: 'u7', via_override: true });

    // A system caller is no administrator moving a request: the slot is the
    // actor it names, on the slate or not, as before.
    const system = await svc.openNodeRequest(
      staffedInput({ recordId: 'opp2', runId: 'run_2', record: { id: 'opp2', amount: 100 } }), SUBMITTER,
    ) as ApprovalRequestRow;
    await svc.reassign(system.id, { actorId: 'sweeper', to: 'u7' }, SYS);
    expect((await svc.listActions(system.id, SYS)).at(-1)).toMatchObject({ reassign_from: 'sweeper', reassign_to: 'u7' });
  });

  it.each(['unanimous', 'per_group'] as const)('hands on what the last pending slot counts for: the new approver completes a %s step', async (behavior) => {
    const req = await svc.openNodeRequest(staffedInput({
      config: { approvers: [{ type: 'user' as const, value: 'u9', group: 'finance' }], behavior, lockRecord: true },
    }), SUBMITTER) as ApprovalRequestRow;
    await svc.reassign(req.id, { actorId: 'root', to: 'u7' }, ADMIN);
    const NEW_APPROVER = { userId: 'u7', tenantId: 't1', positions: [], permissions: [] } as any;
    const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u7' }, NEW_APPROVER);
    expect([out.finalized, out.request.status, out.request.pending_approvers]).toEqual([true, 'approved', []]);
  });

  it('names no slot as handed over when nobody was pending', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER) as ApprovalRequestRow;
    engine._tables['sys_approval_request'].find((r) => r.id === req.id)!.pending_approvers = null;
    await svc.reassign(req.id, { actorId: 'root', to: 'u7' }, ADMIN);

    const row = (await svc.listActions(req.id, SYS)).at(-1)!;
    expect(row).toMatchObject({ action: 'reassign', actor_id: 'root', reassign_to: 'u7', via_override: true });
    expect(row.reassign_from ?? null).toBeNull();
  });

  it('does NOT mark a slot holder handing over their own slot', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    await svc.reassign(req.id, { actorId: 'u9', to: 'u7' }, DESIGNATED);

    expect((await svc.listActions(req.id, SYS)).at(-1)!.via_override).toBe(false);
  });

  it('a legacy row (written before the column existed) reads as UNRECORDED, not as "not an override"', async () => {
    const req = await svc.openNodeRequest(staffedInput(), SUBMITTER);
    // Simulate a row persisted by an older build: the column is simply absent.
    const rows = engine._tables['sys_approval_action'];
    delete rows[rows.length - 1].via_override;

    const row = (await svc.listActions(req.id, SYS)).at(-1)!;
    expect(row.via_override).toBeUndefined();
    expect(row.via_override).not.toBe(false);
  });
});

/**
 * [Maintainer ruling 2026-11-17, option B] The #3424 override never approves a
 * request its actor submitted, whatever `excludeSubmitter` says, and it never
 * hands the request's slot to its submitter. A rejection and a recall stay the
 * submitter's, and a real slot holder is judged by `excludeSubmitter` alone.
 * The door-level half (the real approvals routes on a booted app) is
 * `packages/qa/dogfood/test/approval-override-own-request.dogfood.test.ts`.
 */
describe('the override never approves its actor\'s own request', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-11-17T10:00:00Z').getTime();

  /** A second administrator, who did not submit the request. */
  const OTHER_ADMIN = { userId: 'root2', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
  /** A tenant administrator of the request's organization, who submitted it. */
  const TENANT_ADMIN = { userId: 'tadmin', tenantId: 't1', positions: [], permissions: ['organization_admin'] } as any;

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(baseTime + (n++) * 1000) },
    });
    for (const id of ['root', 'root2', 'tadmin', 'u1', 'u7']) {
      engine._tables['sys_user'].push({ id, email: `${id}@example.com` });
    }
  });

  const opened = (result: ApprovalRequestRow | ApprovalNodeAutoOutcome): ApprovalRequestRow => {
    if ('autoApproved' in result) throw new Error('expected an OPENED approval request, got an auto-approval outcome');
    return result;
  };
  /** A request whose slate names one designated user, `u9`, opened by `submitter`. */
  const open = async (submitter: any, extra: Record<string, any> = {}) => opened(await svc.openNodeRequest({
    object: 'opportunity', recordId: `opp_${n}`, runId: `run_${n}`, nodeId: 'gate', flowName: 'own_request',
    config: { approvers: [{ type: 'user' as const, value: 'u9' }], behavior: 'first_response' as const, ...extra },
    record: { id: `opp_${n}` },
  }, submitter));

  const actions = async (id: string) => (await svc.listActions(id, SYS)).map((a: any) => a.action);
  const statusOf = async (id: string) => (await svc.getRequest(id, SYS))!.status;

  it('refuses a platform administrator\'s override approval of a request they submitted, writing nothing', async () => {
    const req = await open(ADMIN);
    expect(req.submitter_id).toBe('root');
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'root' }, ADMIN))
      .rejects.toThrow(/^FORBIDDEN: 'root' submitted this request and holds no slot on it/);
    expect(await actions(req.id)).toEqual(['submit']);
    expect(await statusOf(req.id)).toBe('pending');
  });

  it('refuses it for a tenant administrator in their own organization too', async () => {
    const req = await open(TENANT_ADMIN);
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'tadmin' }, TENANT_ADMIN))
      .rejects.toThrow(/^FORBIDDEN/);
    expect(await statusOf(req.id)).toBe('pending');
  });

  it('refuses it with excludeSubmitter set false, and with it on (its own refusal)', async () => {
    const off = await open(ADMIN, { excludeSubmitter: false });
    await expect(svc.decideNode(off.id, { decision: 'approve', actorId: 'root' }, ADMIN))
      .rejects.toThrow(/^FORBIDDEN: 'root' submitted this request and holds no slot on it/);
    const on = await open(ADMIN, { excludeSubmitter: true });
    await expect(svc.decideNode(on.id, { decision: 'approve', actorId: 'root' }, ADMIN))
      .rejects.toThrow(/^FORBIDDEN: 'root' submitted this request, and its approval step sets excludeSubmitter/);
  });

  it('leaves the submitter-administrator their rejection, recorded as an override', async () => {
    const req = await open(ADMIN);
    await svc.decideNode(req.id, { decision: 'reject', actorId: 'root' }, ADMIN);
    expect((await svc.listActions(req.id, SYS)).at(-1)).toMatchObject({ action: 'reject', actor_id: 'root', via_override: true });
    expect(await statusOf(req.id)).toBe('rejected');
  });

  it('leaves the submitter-administrator their recall', async () => {
    const req = await open(ADMIN);
    await svc.recall(req.id, { actorId: 'root' }, ADMIN);
    expect(await statusOf(req.id)).toBe('recalled');
  });

  it('refuses an override reassign that hands the request to its submitter, by id or by email, leaving the slate', async () => {
    const own = await open(ADMIN);
    for (const to of ['root', 'root@example.com']) {
      await expect(svc.reassign(own.id, { actorId: 'root', to }, ADMIN))
        .rejects.toThrow(/^VALIDATION_FAILED: cannot reassign to '.+' — it names the request's submitter, and a reassign the submitter makes through the administrator override/);
    }
    // Another administrator's override may not hand it to the submitter either.
    const members = await open(SUBMITTER);
    await expect(svc.reassign(members.id, { actorId: 'root2', to: 'u1' }, OTHER_ADMIN))
      .rejects.toThrow(/^VALIDATION_FAILED: cannot reassign to 'u1' — it names the request's submitter, and a reassign made through the administrator override/);
    expect((await svc.getRequest(own.id, SYS))!.pending_approvers).toEqual(['u9']);
    expect((await svc.getRequest(members.id, SYS))!.pending_approvers).toEqual(['u9']);
    expect(await actions(own.id)).toEqual(['submit']);
  });

  it('refuses an override reassign to the submitter\'s email in another letter case, where the store matches emails that way', async () => {
    // A store whose collation folds letter case (MySQL's default) resolves a
    // differently-cased email to the submitter's account, and the decision door
    // admits a named email in any case: the comparison must not be narrower.
    // The double is rebuilt before every case; the original `find` is put back
    // here as well, so the case does not lean on that to stay contained.
    const original = engine.find;
    const find = original.bind(engine);
    engine.find = async (object: string, options?: any) => {
      const email = options?.where?.email;
      if (object === 'sys_user' && typeof email === 'string') {
        return engine._tables['sys_user'].filter((u) => String(u.email ?? '').toLowerCase() === email.toLowerCase());
      }
      return find(object, options);
    };
    try {
      const own = await open(ADMIN);
      await expect(svc.reassign(own.id, { actorId: 'root', to: 'ROOT@Example.COM' }, ADMIN))
        .rejects.toThrow(/^VALIDATION_FAILED: cannot reassign to 'ROOT@Example.COM' — it names the request's submitter/);
      const members = await open(SUBMITTER);
      await expect(svc.reassign(members.id, { actorId: 'root2', to: 'U1@EXAMPLE.com' }, OTHER_ADMIN))
        .rejects.toThrow(/^VALIDATION_FAILED: cannot reassign to 'U1@EXAMPLE.com' — it names the request's submitter/);
      expect((await svc.getRequest(own.id, SYS))!.pending_approvers).toEqual(['u9']);
      expect((await svc.getRequest(members.id, SYS))!.pending_approvers).toEqual(['u9']);
    } finally {
      engine.find = original;
    }
  });

  it('CONTROL: an administrator who did not submit the request still approves it through the override, audited', async () => {
    const req = await open(SUBMITTER);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'root2' }, OTHER_ADMIN);
    expect((await svc.listActions(req.id, SYS)).at(-1)).toMatchObject({ action: 'approve', actor_id: 'root2', via_override: true });
    expect(await statusOf(req.id)).toBe('approved');
  });

  it('CONTROL: an override reassign to someone other than the submitter still moves the request', async () => {
    const req = await open(ADMIN);
    await svc.reassign(req.id, { actorId: 'root', to: 'u7' }, ADMIN);
    expect((await svc.getRequest(req.id, SYS))!.pending_approvers).toEqual(['u7']);
  });

  it('CONTROL: a slot holder approving their own request is excludeSubmitter\'s question, and stays open with it off', async () => {
    // The designated approver submits a request routed to themselves, with
    // and without administrator rights: a slot holder decides, not the override.
    const plain = await open(DESIGNATED);
    await svc.decideNode(plain.id, { decision: 'approve', actorId: 'u9' }, DESIGNATED);
    expect((await svc.listActions(plain.id, SYS)).at(-1)).toMatchObject({ action: 'approve', via_override: false });
    const admin = await open(ADMIN_ON_SLATE);
    await svc.decideNode(admin.id, { decision: 'approve', actorId: 'u9' }, ADMIN_ON_SLATE);
    expect((await svc.listActions(admin.id, SYS)).at(-1)).toMatchObject({ action: 'approve', via_override: false });
    expect(await statusOf(admin.id)).toBe('approved');
  });

  it('serves viewer.can_override_approve false to the submitter-administrator and true to every other override actor', async () => {
    const req = await open(ADMIN);
    const viewerOf = async (ctx: any) => (await svc.getRequest(req.id, ctx))!.viewer as Record<string, unknown>;
    // Reassigning through the override never reaches the submitter (`root`), so it is served as refused.
    expect(await viewerOf(ADMIN)).toEqual({
      can_act: false, can_send_back: false, is_submitter: true, can_override: true, can_override_approve: false, reassign_refused_user_id: 'root', reassign_refused_user_ids: ['root', 'u9'], superseded: false, can_recall_as_editor: false, named_approvers_only: false, can_decide_as_standby: false, can_override_reassign: false,
    });
    expect(await viewerOf(OTHER_ADMIN)).toEqual({
      can_act: false, can_send_back: false, is_submitter: false, can_override: true, can_override_approve: true, reassign_refused_user_id: 'root', reassign_refused_user_ids: ['root', 'u9'], superseded: false, can_recall_as_editor: false, named_approvers_only: false, can_decide_as_standby: false, can_override_reassign: false,
    });
    expect((await viewerOf(SYS)).can_override_approve).toBe(true);
    // The slot holder approves through `can_act`; the override flag is not theirs.
    expect(await viewerOf(DESIGNATED)).toEqual({
      can_act: true, can_send_back: false, is_submitter: false, can_override: false, can_override_approve: false, reassign_refused_user_id: null, reassign_refused_user_ids: ['u9'], superseded: false, can_recall_as_editor: false, named_approvers_only: false, can_decide_as_standby: false, can_override_reassign: false,
    });
  });
});
