// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D8] Scoped-invitation placement.
 *
 * The load-bearing property: an invitation can never place what its ISSUER
 * could not have assigned directly. That is enforced by dry-running the very
 * same `DelegatedAdminGate` (ADR-0090 D12) against the `sys_user_position`
 * rows the acceptance would write — so these tests pin the WIRING (the gate
 * sees the right operation shape) rather than re-testing the gate's own
 * subtree/allowlist logic, which `delegated-admin-gate.test.ts` owns.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  createInvitationPlacementService,
  readPlacementIntent,
} from './invitation-placement.js';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { DelegatedAdminGate } from './delegated-admin-gate.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const INTENT = { businessUnitId: 'bu_plant_a', positions: ['qc_inspector', 'line_lead'] };

/**
 * A `find`-capable engine stub. `assertIssuable` resolves the issuer's grants
 * through the shared authz resolver, which reads the identity tables — so the
 * stub answers per-object like the real thing (unknown tables → empty, matching
 * the resolver's fail-closed reads).
 */
function makeQl(tables: Record<string, any[]> = {}) {
  const find = async (object: string, opts: any = {}) => {
    const rows = tables[object] ?? [];
    const where = opts?.where ?? {};
    return rows.filter((row) =>
      Object.entries(where).every(([k, v]) =>
        { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return v && typeof v === 'object' && '$in' in (v as any)
          ? (v as any).$in.includes(row[k])
          : row[k] === v; },
      ),
    );
  };
  return {
    tables,
    find: vi.fn(find),
    findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput): Promise<any> => {
      assertEngineFindOnePredicate(object, query);
      return (await find(object, query))[0] ?? null;
    }),
    insert: vi.fn(async (object: string, row: any, _opts?: any) => {
      const stored = { id: `${object}_${(tables[object] ??= []).length + 1}`, ...row };
      tables[object].push(stored);
      return stored;
    }),
  };
}

/** The acceptance half's engine: the unit the invitation names exists. */
const makeStore = (tables: Record<string, any[]> = {}) =>
  makeQl({ sys_business_unit: [{ id: 'bu_plant_a', organization_id: 'org_1' }], ...tables });

function makeService(overrides: { assert?: any; assertUnitPlacement?: any; ql?: any } = {}) {
  const assert = overrides.assert ?? vi.fn(async () => {});
  const assertUnitPlacement = overrides.assertUnitPlacement ?? vi.fn(async () => {});
  const ql = overrides.ql ?? makeQl();
  const svc = createInvitationPlacementService({ ql, gate: { assert, assertUnitPlacement }, logger: { info: vi.fn() } });
  return { svc, assert, assertUnitPlacement, ql };
}

describe('readPlacementIntent', () => {
  it('reads snake_case and camelCase rows alike', () => {
    expect(readPlacementIntent({ business_unit_id: 'bu1', positions: ['a'] })).toEqual({
      businessUnitId: 'bu1',
      positions: ['a'],
    });
    expect(readPlacementIntent({ businessUnitId: 'bu1', positions: ['a'] })).toEqual({
      businessUnitId: 'bu1',
      positions: ['a'],
    });
  });

  it('parses a positions value that round-tripped as JSON', () => {
    expect(readPlacementIntent({ business_unit_id: 'bu1', positions: '["a","b"]' })?.positions).toEqual(['a', 'b']);
  });

  it('a unit with no position is an intent', () => {
    expect(readPlacementIntent({ business_unit_id: 'bu1' })).toEqual({ businessUnitId: 'bu1', positions: [] });
    // Junk entries are dropped; the unit stands.
    expect(readPlacementIntent({ business_unit_id: 'bu1', positions: ['', 7, null] })).toEqual({
      businessUnitId: 'bu1',
      positions: [],
    });
  });

  it('positions with no unit are an intent', () => {
    expect(readPlacementIntent({ positions: ['a'] })).toEqual({ businessUnitId: null, positions: ['a'] });
    expect(readPlacementIntent({ business_unit_id: null, positions: '["a"]' })).toEqual({ businessUnitId: null, positions: ['a'] });
  });

  it('is null for an ordinary invitation — no unit and no position', () => {
    expect(readPlacementIntent({ business_unit_id: '', positions: ['', null] })).toBeNull();
    expect(readPlacementIntent({})).toBeNull();
    expect(readPlacementIntent(null)).toBeNull();
  });
});

describe('assertIssuable — the gate decides, verbatim', () => {
  it('dry-runs the gate against the sys_user_position rows the acceptance would write', async () => {
    const { svc, assert } = makeService({ ql: makeStore() });

    await svc.assertIssuable({ intent: INTENT, actorUserId: 'u_issuer', organizationId: 'org_1' });

    expect(assert).toHaveBeenCalledTimes(1);
    const opCtx = assert.mock.calls[0][0];
    expect(opCtx.object).toBe('sys_user_position');
    expect(opCtx.operation).toBe('insert');
    expect(opCtx.context).toMatchObject({ userId: 'u_issuer', tenantId: 'org_1' });
    // One row per requested position, each anchored to the target unit — the
    // exact shape `assertAssignmentWrite` boundary-checks.
    expect(opCtx.data).toEqual([
      { position: 'qc_inspector', business_unit_id: 'bu_plant_a', organization_id: 'org_1' },
      { position: 'line_lead', business_unit_id: 'bu_plant_a', organization_id: 'org_1' },
    ]);
  });

  // ── Regression (#3663): the gate reads authority off `context.positions` /
  //    `context.permissions`. Issuance used to hand it a hand-built
  //    `{ userId, tenantId }`, which resolves to the additive baseline and
  //    nothing else — so EVERY delegate was refused and the whole feature was
  //    fail-closed but dead. The issuer's grants must be RESOLVED, not assumed.
  it("carries the issuer's real grants — a delegate's adminScope reaches the gate", async () => {
    const ql = makeStore({
      sys_user: [{ id: 'u_issuer', email: 'plant.admin@x.test' }],
      sys_member: [{ user_id: 'u_issuer', organization_id: 'org_1', role: 'member' }],
      sys_user_position: [
        { user_id: 'u_issuer', position: 'plant_admin', organization_id: 'org_1' },
      ],
    });
    const { svc, assert } = makeService({ ql });

    await svc.assertIssuable({ intent: INTENT, actorUserId: 'u_issuer', organizationId: 'org_1' });

    const ctx = assert.mock.calls[0][0].context;
    expect(ctx.positions).toContain('plant_admin');
    // The gate's own set resolution turns positions into permission sets — the
    // wiring's job is only to make sure they are THERE to resolve.
    expect(Array.isArray(ctx.permissions)).toBe(true);
  });

  it('a unit with no position is judged by the unit check, with the issuer\'s context', async () => {
    const { svc, assert, assertUnitPlacement } = makeService({ ql: makeStore() });
    await svc.assertIssuable({
      intent: { businessUnitId: 'bu_plant_a', positions: [] },
      actorUserId: 'u_issuer',
      organizationId: 'org_1',
    });
    expect(assert).not.toHaveBeenCalled();
    expect(assertUnitPlacement).toHaveBeenCalledWith(
      'bu_plant_a',
      expect.objectContaining({ userId: 'u_issuer', tenantId: 'org_1' }),
    );
  });

  it('propagates the gate refusal — an unauthorized placement is not swallowed', async () => {
    const assert = vi.fn(async () => {
      throw new Error("business unit 'bu_plant_b' is outside the delegated subtree");
    });
    const { svc } = makeService({ assert, ql: makeStore() });
    await expect(
      svc.assertIssuable({ intent: INTENT, actorUserId: 'u', organizationId: 'org_1' }),
    ).rejects.toThrow(/outside the delegated subtree/);
  });

  it('does not stamp organization_id when the deployment has no org context (single posture)', async () => {
    const { svc, assert } = makeService({ ql: makeStore() });
    await svc.assertIssuable({ intent: INTENT, actorUserId: 'u', organizationId: null });
    expect(assert.mock.calls[0][0].data[0]).toEqual({
      position: 'qc_inspector',
      business_unit_id: 'bu_plant_a',
    });
  });

  it('an issuer-less call reaches the gate with no principal — it owns that refusal', async () => {
    const { svc, assert } = makeService({ ql: makeStore() });
    await svc.assertIssuable({ intent: INTENT, actorUserId: null, organizationId: 'org_1' });
    // Empty context ⇒ the gate's principal-less branch denies. Deciding here
    // instead would put a second refusal path on the security boundary.
    expect(assert.mock.calls[0][0].context).toEqual({});
  });
});

describe('apply — accept-time placement', () => {
  it('creates one assignment per position, stamped with the issuer as granted_by', async () => {
    const { svc, ql } = makeService({ ql: makeStore() });
    const result = await svc.apply({
      intent: INTENT,
      userId: 'u_invitee',
      organizationId: 'org_1',
      grantedBy: 'u_issuer',
    });

    expect(result).toEqual({ created: 2, skipped: 0 });
    const assignments = ql.insert.mock.calls.filter(([o]: any[]) => o === 'sys_user_position');
    expect(assignments).toHaveLength(2);
    const [object, row, opts] = assignments[0];
    expect(object).toBe('sys_user_position');
    expect(row).toMatchObject({
      user_id: 'u_invitee',
      position: 'qc_inspector',
      business_unit_id: 'bu_plant_a',
      organization_id: 'org_1',
      granted_by: 'u_issuer',
    });
    // Applied under system context: the acceptance actor is the INVITEE, who
    // holds no RBAC-write authority. The authorization already happened at
    // issuance, against the issuer.
    expect(opts.context).toMatchObject({ isSystem: true });
  });

  it('is idempotent — a replayed acceptance converges instead of duplicating', async () => {
    const { svc, ql } = makeService({ ql: makeStore() });
    const accept = () => svc.apply({ intent: INTENT, userId: 'u_invitee', organizationId: 'org_1' });
    await accept();
    const written = structuredClone(ql.tables);

    expect(await accept()).toEqual({ created: 0, skipped: 2 });
    expect(ql.tables).toEqual(written);
  });

  it('an unreadable pre-image does not block an assignment (treated as absent)', async () => {
    const ql = makeStore();
    const findOne = ql.findOne;
    ql.findOne = vi.fn(async (object: string, query?: any) => {
      if (object === 'sys_user_position') throw new Error('driver hiccup');
      return findOne(object, query);
    });
    const { svc } = makeService({ ql });
    const result = await svc.apply({ intent: INTENT, userId: 'u', organizationId: 'org_1' });
    expect(result.created).toBe(2);
  });
});

// The invitee joins the unit the invitation names. Whether it is their primary
// one is for the write rules of `sys_business_unit_member` to decide
// (plugin-sharing), so the row must not name a flag; the outcome is pinned over
// HTTP in the dogfood suite, `delegated-admin-invite.dogfood.test.ts`.
describe('apply — the unit membership', () => {
  const UNIT_ONLY = { businessUnitId: 'bu_plant_a', positions: [] };
  const UNITS = [
    { id: 'bu_plant_a', organization_id: 'org_1' },
    { id: 'bu_plant_b', organization_id: 'org_1' },
    { id: 'bu_elsewhere', organization_id: 'org_2' },
  ];
  const acceptWith = async (memberships: any[], intent = UNIT_ONLY as typeof INTENT) => {
    const ql = makeStore({ sys_business_unit: UNITS, sys_business_unit_member: memberships });
    const { svc } = makeService({ ql });
    await svc.apply({ intent, userId: 'u', organizationId: 'org_1' });
    return ql;
  };

  it('a unit with no position places the invitee, names no primary flag, and assigns nothing', async () => {
    const ql = await acceptWith([]);
    expect(ql.insert.mock.calls.map(([object, row]) => [object, row])).toEqual([
      ['sys_business_unit_member', { user_id: 'u', business_unit_id: 'bu_plant_a', organization_id: 'org_1' }],
    ]);
    expect(ql.insert.mock.calls[0][2].context).toMatchObject({ isSystem: true });
    expect(ql.tables.sys_user_position ?? []).toEqual([]);
  });

  it('an invitation with positions writes the membership too', async () => {
    const ql = await acceptWith([], INTENT);
    expect(ql.tables.sys_business_unit_member.map((m: any) => m.business_unit_id)).toEqual(['bu_plant_a']);
    expect(ql.tables.sys_user_position).toHaveLength(2);
  });

  it('a person already in the unit gets no second row, and theirs is not touched', async () => {
    for (const is_primary of [true, false]) {
      const mine = { id: 'm1', user_id: 'u', business_unit_id: 'bu_plant_a', is_primary };
      const ql = await acceptWith([{ ...mine }]);
      expect(ql.tables.sys_business_unit_member).toEqual([mine]);
    }
  });

  it('a membership of the unit that has ended is reported and not reopened; one still to come is left as it is', async () => {
    const accept = async (dates: Record<string, string>) => {
      const mine = { id: 'm1', user_id: 'u', business_unit_id: 'bu_plant_a', is_primary: false, ...dates };
      const ql = makeStore({ sys_business_unit_member: [{ ...mine }] });
      const { svc } = makeService({ ql });
      const err: any = await svc.apply({ intent: INTENT, userId: 'u', organizationId: 'org_1' }).then(() => null, (e) => e);
      expect(ql.tables.sys_business_unit_member).toEqual([mine]);
      expect(ql.tables.sys_user_position).toHaveLength(2);
      return err?.message ?? null;
    };
    expect(await accept({ effective_to: '2020-01-01T00:00:00Z' })).toMatch(/^unit membership: .*that membership has ended/);
    expect(await accept({ effective_from: '2999-01-01T00:00:00Z' })).toBeNull();
  });

  /** Accept with inserts refused where `refuses` says so; the error `apply` throws. */
  const acceptRefusing = async (refuses: (object: string, row: any) => boolean) => {
    const ql = makeStore();
    const insert = ql.insert;
    ql.insert = vi.fn(async (object: string, row: any, opts?: any) => {
      if (refuses(object, row)) throw new Error(`${object} refused`);
      return insert(object, row, opts);
    });
    const { svc } = makeService({ ql });
    const err: any = await svc.apply({ intent: INTENT, userId: 'u', organizationId: 'org_1' }).then(() => null, (e) => e);
    return { ql, reason: err?.message };
  };

  it('a membership that cannot be written is reported, and the assignments are still written', async () => {
    const { ql, reason } = await acceptRefusing((object) => object === 'sys_business_unit_member');
    expect(reason).toBe('unit membership: sys_business_unit_member refused');
    expect(ql.tables.sys_user_position).toHaveLength(2);
  });

  it('when a position fails too, every reason is reported and the other position is written', async () => {
    const { ql, reason } = await acceptRefusing(
      (object, row) => object === 'sys_business_unit_member' || row.position === 'qc_inspector',
    );
    expect(reason).toBe("unit membership: sys_business_unit_member refused; position 'qc_inspector': sys_user_position refused");
    expect(ql.tables.sys_user_position.map((r: any) => r.position)).toEqual(['line_lead']);
  });

  it('a unit of another organization, one switched off, or one that does not exist, places nobody', async () => {
    for (const businessUnitId of ['bu_elsewhere', 'bu_off', 'bu_off_text', 'bu_nowhere']) {
      for (const positions of [[], ['qc_inspector']]) {
        const ql = makeStore({ sys_business_unit: [
          ...UNITS,
          { id: 'bu_off', organization_id: 'org_1', active: false },
          { id: 'bu_off_text', organization_id: 'org_1', active: 'false' },
        ] });
        const { svc } = makeService({ ql });
        const err: any = await svc.apply({ intent: { businessUnitId, positions }, userId: 'u', organizationId: 'org_1' })
          .then(() => null, (e) => e);
        expect([err?.code, err?.status]).toEqual(['PERMISSION_DENIED', 403]);
        expect(ql.insert).not.toHaveBeenCalled();
      }
    }
  });

  it("a unit with no position is judged again on the issuer's authority at acceptance", async () => {
    const accept = async (assertUnitPlacement: any) => {
      const ql = makeStore();
      const { svc } = makeService({ ql, assertUnitPlacement });
      const err: any = await svc.apply({ intent: UNIT_ONLY, userId: 'u', organizationId: 'org_1', grantedBy: 'u_issuer' })
        .then(() => null, (e) => e);
      return { ql, err };
    };
    const admits = vi.fn(async () => {});
    expect((await accept(admits)).ql.tables.sys_business_unit_member).toHaveLength(1);
    expect(admits).toHaveBeenCalledWith('bu_plant_a', expect.objectContaining({ userId: 'u_issuer', tenantId: 'org_1' }));

    const refused = await accept(vi.fn(async () => { throw new Error('outside the delegated subtree'); }));
    expect(refused.err?.message).toBe('outside the delegated subtree');
    expect(refused.ql.insert).not.toHaveBeenCalled();
  });

  it('when it cannot be read whether the person is in the unit, no membership is written and the reason is reported', async () => {
    const ql = makeStore();
    const findOne = ql.findOne;
    ql.findOne = vi.fn(async (object: string, query?: any) => {
      if (object === 'sys_business_unit_member') throw new Error('driver hiccup');
      return findOne(object, query);
    });
    const { svc } = makeService({ ql });
    await expect(svc.apply({ intent: UNIT_ONLY, userId: 'u', organizationId: 'org_1' })).rejects.toThrow('unit membership: driver hiccup');
    expect(ql.insert).not.toHaveBeenCalled();
  });
});

describe('assertIssuable — the unit belongs to the organization the invitation is for, and is switched on', () => {
  const issue = (businessUnitId: string, positions: string[]) =>
    // A gate that admits everything, as it does for a tenant-level administrator.
    makeService({ ql: makeStore({
      sys_business_unit: [
        { id: 'bu_plant_a', organization_id: 'org_1' },
        { id: 'bu_shared', organization_id: null },
        { id: 'bu_other', organization_id: 'org_2' },
        { id: 'bu_on', organization_id: 'org_1', active: 1 },
        { id: 'bu_off', organization_id: 'org_1', active: false },
        { id: 'bu_off_sql', organization_id: 'org_1', active: 0 },
        { id: 'bu_off_text', organization_id: 'org_1', active: '0' },
      ],
    }) }).svc
      .assertIssuable({ intent: { businessUnitId, positions }, actorUserId: 'u_root', organizationId: 'org_1' })
      .then(() => 'issued', (e: any) => [e?.code, e?.status]);

  it("a missing unit and another organization's unit answer alike", async () => {
    const refusal = async (businessUnitId: string) => {
      const { svc } = makeService({ ql: makeStore({ sys_business_unit: [{ id: 'bu_other', organization_id: 'org_2', active: false }] }) });
      const err: any = await svc
        .assertIssuable({ intent: { businessUnitId, positions: [] }, actorUserId: 'u_root', organizationId: 'org_1' })
        .then(() => null, (e) => e);
      return String(err?.message).replace(businessUnitId, 'UNIT');
    };
    expect(await refusal('bu_other')).toBe(await refusal('bu_nowhere'));
  });

  it.each([[[]], [['qc_inspector']]])('positions %j', async (positions: string[]) => {
    expect(await issue('bu_plant_a', positions)).toBe('issued');
    expect(await issue('bu_shared', positions)).toBe('issued');
    expect(await issue('bu_other', positions)).toEqual(['PERMISSION_DENIED', 403]);
    expect(await issue('bu_nowhere', positions)).toEqual(['PERMISSION_DENIED', 403]);
    expect(await issue('bu_on', positions)).toBe('issued');
    expect(await issue('bu_off', positions)).toEqual(['PERMISSION_DENIED', 403]);
    expect(await issue('bu_off_sql', positions)).toEqual(['PERMISSION_DENIED', 403]);
    expect(await issue('bu_off_text', positions)).toEqual(['PERMISSION_DENIED', 403]);
  });
});

// [ADR-0090 D12, amended 2026-10-17] The organization administrator's
// invitation is judged by the REAL gate, so it carries only positions inside
// the organization boundary — the property the module header now argues from.
describe("assertIssuable — an organization administrator's invitation stays inside the organization boundary", () => {
  const organizationStore = () => makeQl({
    sys_business_unit: [
      { id: 'bu_plant_a', name: 'plant_a', organization_id: 'org_1' },
      { id: 'bu_other', name: 'other', organization_id: 'org_2' },
    ],
  });
  function makeOrganizationService(ql = organizationStore(), isAdministrator = () => true) {
    bindTestSecurityCatalog(ql, {
      permissions: [
        { name: 'qc_set', objects: { qc_check: { allowRead: true, allowCreate: true } } },
        { name: 'admin_full_access', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
      ],
      positions: [
        { name: 'qc_inspector', permissionSets: ['qc_set'] },
        { name: 'plant_superuser', permissionSets: ['qc_set', 'admin_full_access'] },
      ],
    });
    const gate = new DelegatedAdminGate({
      ql,
      // The issuer holds the walled organization-administrator set for org_1.
      resolveSets: async (c: any) => (c?.userId === 'u_org_admin' && isAdministrator()
        ? [{ name: 'organization_admin', objects: { '*': { allowRead: true, modifyAllRecords: true } } } as any]
        : c?.userId === 'u_delegate'
          ? [{ name: 'plant_a_delegate', objects: {}, adminScope: {
              businessUnit: 'plant_a', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['qc_set'],
            } } as any]
          : []),
    });
    return createInvitationPlacementService({ ql, gate, logger: { info: vi.fn() } });
  }

  it('in-boundary positions into a unit of its organization are issuable', async () => {
    await expect(makeOrganizationService().assertIssuable({
      intent: { businessUnitId: 'bu_plant_a', positions: ['qc_inspector'] },
      actorUserId: 'u_org_admin',
      organizationId: 'org_1',
    })).resolves.toBeUndefined();
  });

  it('a position carrying a set outside the boundary is refused, naming the set and the condition', async () => {
    const err: any = await makeOrganizationService().assertIssuable({
      intent: { businessUnitId: 'bu_plant_a', positions: ['qc_inspector', 'plant_superuser'] },
      actorUserId: 'u_org_admin',
      organizationId: 'org_1',
    }).then(() => null, (e) => e);
    expect([err?.code, err?.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(err.message).toMatch(/position 'plant_superuser' carries permission set 'admin_full_access'.*by name/);
  });

  it('a position the security catalog does not hold: refused once by name past the gate, and a stored one is still applied', async () => {
    const svc = makeOrganizationService();
    const issue = (actorUserId: string, positions: string[]) => svc
      .assertIssuable({ intent: { businessUnitId: 'bu_plant_a', positions }, actorUserId, organizationId: 'org_1' })
      .then(() => null, (e: any) => e);

    // An issuer the gate lets through (a platform administrator).
    const admitted = makeService({ ql: bindTestSecurityCatalog(organizationStore(), { positions: [{ name: 'qc_inspector' }] }) });
    const err: any = await admitted.svc
      .assertIssuable({ intent: { businessUnitId: null, positions: ['qc_inspector', 'nope', 'nope'] }, organizationId: 'org_1' })
      .then(() => null, (e) => e);
    expect(err?.code).toBe('VALIDATION_FAILED');
    expect(err.fields).toEqual([expect.objectContaining({ field: 'positions', code: 'reference_not_found', value: 'nope' })]);

    // The gate answers first, as it does for the assignment itself: an
    // organization administrator and a delegate may hand out only what is shown
    // to be inside their bounds, and a person with no scope is told the same of
    // any name.
    expect((await issue('u_org_admin', ['nope']))?.code).toBe('PERMISSION_DENIED');
    const delegate = await issue('u_delegate', ['nope']);
    expect(delegate?.code).toBe('DELEGATION_SCOPE_VIOLATION');
    const [known, unknown] = [await issue('u_nobody', ['qc_inspector']), await issue('u_nobody', ['nope'])];
    expect(known?.code).toBe('PERMISSION_DENIED');
    expect([unknown?.code, unknown?.message]).toEqual([known.code, known.message]);

    const stored = { businessUnitId: 'bu_plant_a', positions: ['nope'] };
    expect(await svc.apply({ intent: stored, userId: 'u', organizationId: 'org_1', grantedBy: 'u_org_admin' }))
      .toEqual({ created: 1, skipped: 0 });
  });

  it('a unit with no position: its own organization is issuable, another is refused', async () => {
    const invite = (businessUnitId: string) => makeOrganizationService().assertIssuable({
      intent: { businessUnitId, positions: [] },
      actorUserId: 'u_org_admin',
      organizationId: 'org_1',
    }).then(() => null, (e: any) => [e?.code, e?.status]);
    expect(await invite('bu_plant_a')).toBeNull();
    expect(await invite('bu_other')).toEqual(['PERMISSION_DENIED', 403]);
  });

  it('a unit with no position is written while the issuer is an administrator, and not once they are not', async () => {
    for (const still of [true, false]) {
      const ql = organizationStore();
      let administrator = true;
      const svc = makeOrganizationService(ql, () => administrator);
      const intent = { businessUnitId: 'bu_plant_a', positions: [] };
      await svc.assertIssuable({ intent, actorUserId: 'u_org_admin', organizationId: 'org_1' });
      administrator = still;
      const code = await svc.apply({ intent, userId: 'u', organizationId: 'org_1', grantedBy: 'u_org_admin' })
        .then(() => null, (e: any) => e?.code);
      expect(code).toBe(still ? null : 'PERMISSION_DENIED');
      expect(ql.tables.sys_business_unit_member ?? []).toHaveLength(still ? 1 : 0);
    }
  });

  const NO_UNIT = { businessUnitId: null, positions: ['qc_inspector'] };

  it('positions with no unit: written without one, granted by the issuer, and once however often it is accepted', async () => {
    const ql = organizationStore();
    // The same position held in a unit stands beside the one without.
    ql.tables.sys_user_position = [
      { id: 'p0', user_id: 'u', position: 'qc_inspector', business_unit_id: 'bu_plant_a', organization_id: 'org_1' },
    ];
    // A driver answers a column that was not written as `null`.
    const insert = ql.insert;
    ql.insert = vi.fn(async (object: string, row: any, opts?: any) => insert(object, { business_unit_id: null, ...row }, opts));
    const svc = makeOrganizationService(ql);
    await svc.assertIssuable({ intent: NO_UNIT, actorUserId: 'u_org_admin', organizationId: 'org_1' });
    const accept = () => svc.apply({ intent: NO_UNIT, userId: 'u', organizationId: 'org_1', grantedBy: 'u_org_admin' });

    expect(await accept()).toEqual({ created: 1, skipped: 0 });
    expect(await accept()).toEqual({ created: 0, skipped: 1 });
    expect(ql.tables.sys_user_position.slice(1)).toEqual([expect.objectContaining({
      user_id: 'u', position: 'qc_inspector', business_unit_id: null, organization_id: 'org_1', granted_by: 'u_org_admin',
    })]);
    expect(ql.tables.sys_business_unit_member ?? []).toEqual([]);
  });

  it('positions with no unit: one outside the boundary is refused when it is issued, and a stored one when it is accepted', async () => {
    const ql = organizationStore();
    const svc = makeOrganizationService(ql);
    const intent = { businessUnitId: null, positions: ['qc_inspector', 'plant_superuser'] };
    const answers = [
      () => svc.assertIssuable({ intent, actorUserId: 'u_org_admin', organizationId: 'org_1' }),
      // Issued before such an invitation was judged: acceptance is its first check.
      () => svc.apply({ intent, userId: 'u', organizationId: 'org_1', grantedBy: 'u_org_admin' }),
      () => svc.apply({ intent: NO_UNIT, userId: 'u', organizationId: 'org_1', grantedBy: null }),
    ];
    for (const answer of answers) {
      const err: any = await answer().then(() => null, (e: any) => e);
      expect([err?.code, err?.status]).toEqual(['PERMISSION_DENIED', 403]);
    }
    expect(ql.insert).not.toHaveBeenCalled();
  });

  it('positions with no unit are not written once the issuer is no longer an administrator', async () => {
    const ql = organizationStore();
    let administrator = true;
    const svc = makeOrganizationService(ql, () => administrator);
    await svc.assertIssuable({ intent: NO_UNIT, actorUserId: 'u_org_admin', organizationId: 'org_1' });
    administrator = false;
    await expect(svc.apply({ intent: NO_UNIT, userId: 'u', organizationId: 'org_1', grantedBy: 'u_org_admin' }))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(ql.insert).not.toHaveBeenCalled();
  });

  it('a delegate may give a position in a unit of its scope and not without a unit, by hand or by invitation, issued or accepted', async () => {
    const ql = organizationStore();
    const svc = makeOrganizationService(ql);
    const answer = (run: Promise<unknown>) => run.then(() => 'given', (e: any) => [e?.code, e?.status]);
    const delegate = { actorUserId: 'u_delegate', organizationId: 'org_1' };

    expect(await answer(svc.assertIssuable({ intent: { ...NO_UNIT, businessUnitId: 'bu_plant_a' }, ...delegate }))).toBe('given');
    expect(await answer(svc.assertIssuable({ intent: NO_UNIT, ...delegate }))).toEqual(['PERMISSION_DENIED', 403]);
    expect(await answer(svc.apply({ intent: NO_UNIT, userId: 'u', organizationId: 'org_1', grantedBy: 'u_delegate' })))
      .toEqual(['PERMISSION_DENIED', 403]);
    expect(ql.insert).not.toHaveBeenCalled();
  });

  it("a unit of another organization is refused", async () => {
    const err: any = await makeOrganizationService().assertIssuable({
      intent: { businessUnitId: 'bu_other', positions: ['qc_inspector'] },
      actorUserId: 'u_org_admin',
      organizationId: 'org_1',
    }).then(() => null, (e) => e);
    expect([err?.code, err?.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(err.message).toMatch(/business unit 'bu_other' is not a unit of the organization you administer/);
  });
});
