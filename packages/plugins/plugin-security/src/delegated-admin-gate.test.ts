// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// ADR-0090 D12 — delegated administration: scoped admin, no self-escalation.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach } from 'vitest';
import { bindSecurityCatalogReader, createSecurityCatalogReader } from '@objectstack/core';
import { mapDataError } from '@objectstack/types';
import { DelegatedAdminGate, isUnreadableAddressedRowRefusal } from './delegated-admin-gate';
import { isPermissionDeniedError } from './errors.js';
import { bindCatalogFromTables, catalogFromTables, bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

/**
 * Fixture topology
 *
 *   hq (bu_hq)
 *   ├── east (bu_east)          ← delegate's subtree root
 *   │   └── east_sales (bu_es)
 *   └── west (bu_west)
 *
 * Permission sets: sales_user (allowlisted, plain), finance_admin (NOT
 * allowlisted), sub_admin (carries the delegate's adminScope), admin_full
 * (tenant superuser wildcard).
 * Positions: sales_rep → [sales_user]; mixed_pos → [sales_user, finance_admin];
 * everyone (anchor).
 */

const EAST_SCOPE = {
  businessUnit: 'east',
  includeSubtree: true,
  manageAssignments: true,
  assignablePermissionSets: ['sales_user', 'sub_admin'],
};

/**
 * [ADR-0123 D2] The organization the harness tree belongs to, and that every
 * harness context names: a delegated scope covers units of the caller's active
 * organization only, and a context that names no organization holds nothing.
 */
const HARNESS_ORG = 'org_a';

function makeHarness() {
  const tables: Record<string, any[]> = {
    sys_business_unit: [
      { id: 'bu_hq', name: 'hq', parent_business_unit_id: null, organization_id: HARNESS_ORG },
      { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq', organization_id: HARNESS_ORG },
      { id: 'bu_es', name: 'east_sales', parent_business_unit_id: 'bu_east', organization_id: HARNESS_ORG },
      { id: 'bu_west', name: 'west', parent_business_unit_id: 'bu_hq', organization_id: HARNESS_ORG },
    ],
    sys_position: [
      { id: 'pos_sales', name: 'sales_rep' },
      { id: 'pos_mixed', name: 'mixed_pos' },
      { id: 'pos_everyone', name: 'everyone' },
    ],
    sys_permission_set: [
      { id: 'ps_sales', name: 'sales_user' },
      { id: 'ps_fin', name: 'finance_admin' },
      { id: 'ps_sub', name: 'sub_admin', admin_scope: JSON.stringify(EAST_SCOPE) },
    ],
    sys_position_permission_set: [
      { id: 'b1', position_id: 'pos_sales', permission_set_id: 'ps_sales' },
      { id: 'b2', position_id: 'pos_mixed', permission_set_id: 'ps_sales' },
      { id: 'b3', position_id: 'pos_mixed', permission_set_id: 'ps_fin' },
    ],
    sys_user_position: [
      { id: 'a_prev', user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es' },
    ],
    sys_business_unit_member: [
      { id: 'm1', business_unit_id: 'bu_es', user_id: 'u_east_1' },
      { id: 'm2', business_unit_id: 'bu_west', user_id: 'u_west_1' },
    ],
    sys_user: [
      { id: 'u_delegate' }, { id: 'u_east_1' }, { id: 'u_west_1' },
    ],
  };

  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
        return (v as any).$in.includes(row[k]);
      }
      return row[k] === v;
    });

  const ql = {
    tables,
    async find(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
      return rows[0] ?? null;
    },
  } as any;
  // [ADR-0131 D3/D4] The gate reads positions, their bindings and the set
  // bodies from the security catalog: the one these rows convert to.
  bindCatalogFromTables(ql, tables);

  // Resolved permission sets per principal — mirrors what
  // resolvePermissionSetsForContext would return for each context.
  const SETS: Record<string, any[]> = {
    tenant_admin: [{ name: 'admin_full', objects: { '*': { allowRead: true, modifyAllRecords: true } } }],
    delegate: [
      { name: 'member_default', objects: {} },
      { name: 'sub_admin', objects: { sys_user_position: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } }, adminScope: EAST_SCOPE },
    ],
    crud_only: [{ name: 'rbac_crud', objects: { sys_user_position: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } } }],
  };

  const gate = new DelegatedAdminGate({
    ql,
    resolveSets: async (context: any) => SETS[context?.principal ?? ''] ?? [],
  });

  const ctxOf = (principal: string, userId = `u_${principal}`) =>
    ({ principal, userId, positions: [principal], organizationId: HARNESS_ORG });
  return { gate, ql, tables, ctxOf, SETS };
}

let h: ReturnType<typeof makeHarness>;
beforeEach(() => { h = makeHarness(); });

const insertAssignment = (ctx: any, row: any) => h.gate.assert({
  object: 'sys_user_position', operation: 'insert', data: row, context: ctx,
});

describe('DelegatedAdminGate — tenant admins and outsiders', () => {
  it('tenant-level admin (superuser wildcard) passes — the ordinary CRUD/RLS checks decide', async () => {
    await expect(insertAssignment(h.ctxOf('tenant_admin'), {
      user_id: 'u_west_1', position: 'mixed_pos', business_unit_id: 'bu_west',
    })).resolves.toBeUndefined();
  });

  it('plain CRUD on RBAC tables no longer makes a permission administrator', async () => {
    await expect(insertAssignment(h.ctxOf('crud_only'), {
      user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es',
    })).rejects.toThrow(/delegated adminScope/);
  });

  it('principal-less non-system writes to RBAC tables fail closed', async () => {
    await expect(insertAssignment({}, {
      user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es',
    })).rejects.toThrow(/authenticated administrator/);
  });

  // #3712 — a schedule-triggered flow run reaches the data layer carrying only
  // its run id. That is PROVENANCE, not a principal: it must not buy the write
  // anything the same write would not get with no context at all.
  it('a provenance-only context is still principal-less — no run id opens this gate', async () => {
    await expect(insertAssignment({ flowRunId: 'run_1' }, {
      user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es',
    })).rejects.toThrow(/authenticated administrator/);
  });

  it('reads and non-governed objects are untouched', async () => {
    await expect(h.gate.assert({ object: 'sys_user_position', operation: 'find', context: {} }))
      .resolves.toBeUndefined();
    await expect(h.gate.assert({ object: 'task', operation: 'insert', data: {}, context: {} }))
      .resolves.toBeUndefined();
  });
});

// ── [#3697 follow-up] Organization membership is governed, and NOT delegable ──
//
// A `sys_member` row whose `role` is admin-grade is auto-elevated to
// `organization_admin` (`auto-org-admin-grant.ts`), whose wildcard
// `modifyAllRecords` IS `isTenantAdmin()`. Writing one therefore mints a tenant
// admin — the same escalation the invitation role cap closes on the issuance
// path, one layer down at the table.
//
// Unreachable today: every writer is a better-auth path running under
// `isSystem`, which short-circuits the whole security middleware before this
// gate. These cases exist so the chain cannot silently reopen the day a direct
// write surface is added — the defence has to live at the CALL SITE, not in a
// comment (AGENTS.md Prime Directive #10).
describe('DelegatedAdminGate — organization membership (sys_member)', () => {
  const writeMember = (ctx: any, row: any, operation = 'insert') =>
    h.gate.assert({ object: 'sys_member', operation, data: row, context: ctx });

  it('a tenant admin still passes — delegation constrains delegates, not HQ', async () => {
    await expect(
      writeMember(h.ctxOf('tenant_admin'), { user_id: 'u_x', organization_id: 'org_1', role: 'admin' }),
    ).resolves.toBeUndefined();
  });

  it('a DELEGATE holding a real adminScope is refused — membership is not a delegable axis', async () => {
    // The escalation this closes: `role: 'admin'` here resolves to
    // organization_admin, i.e. authority strictly greater than the delegate's.
    await expect(
      writeMember(h.ctxOf('delegate'), { user_id: 'u_east_1', organization_id: 'org_1', role: 'admin' }),
    ).rejects.toThrow(/tenant-level only/);
  });

  it('a delegate is refused even for a plain member row — no adminScope axis approves any of it', async () => {
    await expect(
      writeMember(h.ctxOf('delegate'), { user_id: 'u_east_1', organization_id: 'org_1', role: 'member' }),
    ).rejects.toThrow(/not a delegable capability/);
  });

  it('the refusal points at the delegable path that DOES exist', async () => {
    await expect(
      writeMember(h.ctxOf('delegate'), { user_id: 'u_east_1', organization_id: 'org_1', role: 'member' }),
    ).rejects.toThrow(/invitation/);
  });

  it('plain CRUD on the table buys nothing', async () => {
    await expect(
      writeMember(h.ctxOf('crud_only'), { user_id: 'u_east_1', organization_id: 'org_1', role: 'admin' }),
    ).rejects.toThrow(/tenant-level only/);
  });

  it('a principal-less non-system write fails closed', async () => {
    await expect(
      writeMember({}, { user_id: 'u_east_1', organization_id: 'org_1', role: 'admin' }),
    ).rejects.toThrow(/authenticated administrator/);
  });

  it('every governed mutation verb is covered, not just insert', async () => {
    for (const op of ['update', 'delete', 'transfer', 'restore', 'purge']) {
      await expect(
        writeMember(h.ctxOf('delegate'), { id: 'mem_1', role: 'admin' }, op),
      ).rejects.toThrow(/tenant-level only/);
    }
  });

  it('reads are untouched — this governs writes only', async () => {
    await expect(
      h.gate.assert({ object: 'sys_member', operation: 'find', context: h.ctxOf('delegate') }),
    ).resolves.toBeUndefined();
  });
});

describe('DelegatedAdminGate — assignments (sys_user_position)', () => {
  it('delegate assigns an allowlisted position inside the subtree; granted_by is stamped', async () => {
    const row: any = { user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es' };
    await expect(insertAssignment(h.ctxOf('delegate'), row)).resolves.toBeUndefined();
    expect(row.granted_by).toBe('u_delegate'); // audit stamp
  });

  it('denies when the position distributes a set outside the allowlist', async () => {
    await expect(insertAssignment(h.ctxOf('delegate'), {
      user_id: 'u_east_1', position: 'mixed_pos', business_unit_id: 'bu_es',
    })).rejects.toThrow(/finance_admin.*not in the scope's allowlist/);
  });

  it('denies assignments anchored outside the subtree', async () => {
    await expect(insertAssignment(h.ctxOf('delegate'), {
      user_id: 'u_west_1', position: 'sales_rep', business_unit_id: 'bu_west',
    })).rejects.toThrow(/outside the delegated subtree/);
  });

  it('denies unanchored assignments (no business_unit_id)', async () => {
    await expect(insertAssignment(h.ctxOf('delegate'), {
      user_id: 'u_east_1', position: 'sales_rep',
    })).rejects.toThrow(/no business_unit_id anchor/);
  });

  it('no self-carve-out: delegate self-assigning a non-allowlisted position is denied', async () => {
    await expect(insertAssignment(h.ctxOf('delegate'), {
      user_id: 'u_delegate', position: 'mixed_pos', business_unit_id: 'bu_es',
    })).rejects.toThrow(/allowlist/);
  });

  it('anchors are never assignable — for delegates AND tenant admins', async () => {
    for (const principal of ['delegate', 'tenant_admin']) {
      await expect(insertAssignment(h.ctxOf(principal), {
        user_id: 'u_east_1', position: 'everyone', business_unit_id: 'bu_es',
      })).rejects.toThrow(/audience anchor is implicit/);
    }
  });

  it('update cannot move an assignment out of the subtree', async () => {
    await expect(h.gate.assert({
      object: 'sys_user_position', operation: 'update',
      data: { id: 'a_prev', business_unit_id: 'bu_west' },
      context: h.ctxOf('delegate'),
    })).rejects.toThrow(/outside the delegated subtree/);
  });

  it('delete of an in-subtree assignment is allowed; filter writes are not', async () => {
    await expect(h.gate.assert({
      object: 'sys_user_position', operation: 'delete',
      options: { where: { id: 'a_prev' } },
      context: h.ctxOf('delegate'),
    })).resolves.toBeUndefined();

    await expect(h.gate.assert({
      object: 'sys_user_position', operation: 'delete',
      options: { where: { position: 'sales_rep' } },
      context: h.ctxOf('delegate'),
    })).rejects.toThrow(/single rows by id/);
  });
});

describe('DelegatedAdminGate — direct grants (sys_user_permission_set)', () => {
  it('delegate grants an allowlisted set to a user inside the subtree; granted_by stamped', async () => {
    const row: any = { user_id: 'u_east_1', permission_set: 'sales_user' };
    await expect(h.gate.assert({
      object: 'sys_user_permission_set', operation: 'insert', data: row, context: h.ctxOf('delegate'),
    })).resolves.toBeUndefined();
    expect(row.granted_by).toBe('u_delegate');
  });

  it('denies grants to users outside the subtree', async () => {
    await expect(h.gate.assert({
      object: 'sys_user_permission_set', operation: 'insert',
      data: { user_id: 'u_west_1', permission_set: 'sales_user' },
      context: h.ctxOf('delegate'),
    })).rejects.toThrow(/outside the delegated subtree/);
  });

  it('denies non-allowlisted sets — including to the delegate themselves', async () => {
    await expect(h.gate.assert({
      object: 'sys_user_permission_set', operation: 'insert',
      data: { user_id: 'u_delegate', permission_set: 'finance_admin' },
      context: h.ctxOf('delegate'),
    })).rejects.toThrow(/not in the scope's allowlist/);
  });

  it('granting a set that carries an adminScope requires STRICT containment (equal scope refused)', async () => {
    // sub_admin carries the delegate's own EXACT scope — lateral propagation banned.
    await expect(h.gate.assert({
      object: 'sys_user_permission_set', operation: 'insert',
      data: { user_id: 'u_east_1', permission_set: 'sub_admin' },
      context: h.ctxOf('delegate'),
    })).rejects.toThrow(/not strictly contained/);
  });

  describe('a scope that covers no unit contains no scope a grant hands out', () => {
    // The delegate holds `east`, which allowlists `west_sub`, and `west`, which
    // contains the scope `west_sub` carries.
    const scope = (businessUnit: string, includeSubtree: boolean, assignablePermissionSets: string[]) =>
      ({ businessUnit, includeSubtree, manageAssignments: true, assignablePermissionSets });
    const SETS = [
      { name: 'west_lead', objects: {}, adminScope: scope('west', true, ['sales_user']) },
      { name: 'east_lead', objects: {}, adminScope: scope('east', true, ['sales_user', 'west_sub']) },
    ];
    beforeEach(() => {
      h.SETS.delegate = SETS;
      h.tables.sys_permission_set.push({ id: 'ps_wsub', name: 'west_sub', admin_scope: JSON.stringify(scope('west', false, ['sales_user'])) });
      h.tables.sys_position.push({ id: 'pos_wsub', name: 'west_sub_pos' });
      h.tables.sys_position_permission_set.push({ id: 'b_wsub', position_id: 'pos_wsub', permission_set_id: 'ps_wsub' });
    });
    const west = () => h.tables.sys_business_unit.find((u) => u.id === 'bu_west');
    const answers = async () => {
      const ctx = h.ctxOf('delegate');
      const answerOf = (run: Promise<unknown>) => run.then(() => 'admitted', (e: any) => [e.status, e.code]);
      const report = await h.gate.describeDelegableScope(SETS as any, ctx);
      return {
        grant: await answerOf(h.gate.assert({
          object: 'sys_user_permission_set', operation: 'insert', context: ctx,
          data: { user_id: 'u_east_1', permission_set: 'west_sub' },
        })),
        assignment: await answerOf(insertAssignment(ctx, { user_id: 'u_east_1', position: 'west_sub_pos', business_unit_id: 'bu_es' })),
        offered: report.assignablePositions.includes('west_sub_pos'),
        // The scope that covers its unit is not affected.
        own: await answerOf(insertAssignment(ctx, { user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es' })),
      };
    };
    const REFUSED = { grant: [403, 'PERMISSION_DENIED'], assignment: [403, 'PERMISSION_DENIED'], offered: false, own: 'admitted' };

    it('one unit has the name of the containing scope: the grant is admitted', async () => {
      expect(await answers()).toEqual({ grant: 'admitted', assignment: 'admitted', offered: true, own: 'admitted' });
    });

    it('no unit has it: the grant is refused', async () => {
      west().name = 'west_coast';
      expect(await answers()).toEqual(REFUSED);
    });

    it('two units have it: the grant is refused', async () => {
      h.tables.sys_business_unit.push({ ...west(), id: 'bu_west_2' });
      expect(await answers()).toEqual(REFUSED);
    });

    it('a delegate whose only scope covers no unit is offered no position', async () => {
      const report = () => h.gate.describeDelegableScope([SETS[0]] as any, h.ctxOf('delegate'));
      expect((await report()).assignablePositions).toEqual(['sales_rep']);
      west().name = 'west_coast';
      expect(await report()).toMatchObject({ assignablePositions: [], placeableBusinessUnitIds: [] });
    });
  });

  // [#23488] `manageBindings` / `authorEnvironmentSets` are retired: no door
  // honoured either, so the containment comparison reads neither. Both scopes
  // below are what a stored row the D2 conversion has not yet rewritten could
  // hand the gate — the keys are written on purpose, as raw data.
  describe('[#23488] the retired binding/authoring flags count on no containment axis', () => {
    const RETIRED_FLAGS = { manageBindings: true, authorEnvironmentSets: true } as const;
    /** A delegate whose held scope is EAST_SCOPE plus an inert `true` on both retired flags. */
    const gateFor = (adminScope: Record<string, unknown>) => new DelegatedAdminGate({
      ql: h.ql,
      resolveSets: async () => [{ name: 'east_admin', objects: {}, adminScope }] as any[],
    });
    const grantSubAdmin = (gate: DelegatedAdminGate) => gate.assert({
      object: 'sys_user_permission_set', operation: 'insert',
      data: { user_id: 'u_east_1', permission_set: 'sub_admin' },
      context: h.ctxOf('east_delegate', 'u_east_delegate'),
    });

    it('an inert `true` on the delegate\'s side no longer makes an otherwise EQUAL scope strictly contained — 403 PERMISSION_DENIED', async () => {
      // Before the retirement the delegate's `true` against sub_admin's
      // absent flag counted as the strictly-larger axis, so the equal-scope
      // refusal let sub_admin's identical scope through.
      const refusal = await grantSubAdmin(gateFor({ ...EAST_SCOPE, ...RETIRED_FLAGS })).then(
        () => undefined,
        (e: unknown) => e as { code?: string; status?: number; message?: string },
      );
      expect(refusal, 'the grant must be refused').toBeDefined();
      expect(refusal?.code).toBe('PERMISSION_DENIED');
      expect(refusal?.status).toBe(403);
      expect(refusal?.message).toMatch(/would hand out an adminScope not strictly contained by yours/);
    });

    it('CONTROL: the same delegate grants a scope narrower on a REAL axis (the subtree)', async () => {
      // sub_admin's scope stops covering descendants: strictly contained on
      // the tree axis, so the same delegate, retired flags and all, may grant it.
      const row = h.tables.sys_permission_set.find((r: any) => r.name === 'sub_admin');
      row.admin_scope = JSON.stringify({ ...EAST_SCOPE, includeSubtree: false });
      await expect(grantSubAdmin(gateFor({ ...EAST_SCOPE, ...RETIRED_FLAGS }))).resolves.toBeUndefined();
    });

    it('the granted side\'s retired `true` no longer out-reaches a delegate that lacks it', async () => {
      // Before the retirement sub_admin's `manageBindings: true` against the
      // delegate's absent flag failed the rights axis. Narrower on the tree
      // axis and otherwise equal, it is strictly contained now.
      const row = h.tables.sys_permission_set.find((r: any) => r.name === 'sub_admin');
      row.admin_scope = JSON.stringify({ ...EAST_SCOPE, includeSubtree: false, ...RETIRED_FLAGS });
      await expect(grantSubAdmin(gateFor({ ...EAST_SCOPE }))).resolves.toBeUndefined();
    });
  });

  // [ADR-0131 D4] A stored grant's pre-image is judged by the set it NAMES
  // (`permission_set`), read from the catalog by that name; an insert, or an
  // update that re-points the id, is judged by the id it writes, as before.
  describe('[ADR-0131 D4] the pre-image is judged by the name the grant holds', () => {
    const storedGrant = (row: Record<string, unknown>) => {
      for (const set of h.tables.sys_permission_set) set.organization_id ??= null;
      h.tables.sys_user_permission_set = [{ id: 'g1', user_id: 'u_east_1', ...row }];
    };
    const remove = () => h.gate.assert({
      object: 'sys_user_permission_set', operation: 'delete',
      options: { where: { id: 'g1' } }, context: h.ctxOf('delegate'),
    });

    it('a grant naming an allowlisted set may be revoked by the delegate — whatever its id says', async () => {
      storedGrant({ permission_set_id: 'ps_fin', permission_set: 'sales_user' });
      await expect(remove()).resolves.toBeUndefined();
    });

    it('a grant naming a set outside the allowlist is refused — whatever its id says', async () => {
      storedGrant({ permission_set_id: 'ps_sales', permission_set: 'finance_admin' });
      await expect(remove()).rejects.toThrow(/'finance_admin' is not in the scope's allowlist/);
    });

    it('a grant that names NO set is refused: the delegate cannot be shown to hold authority over it', async () => {
      storedGrant({ permission_set_id: 'ps_sales', permission_set: null });
      await expect(remove()).rejects.toThrow(/names no permission set/);
    });

    it('a grant naming a set the security catalog does not hold is refused', async () => {
      storedGrant({ permission_set_id: 'ps_sales', permission_set: 'sales_user_retired' });
      await expect(remove()).rejects.toThrow(/is not in the security catalog/);
    });

    it('an update keeping the set is judged by the stored name; one re-pointing the id by the new id', async () => {
      storedGrant({ permission_set_id: 'ps_sales', permission_set: 'sales_user' });
      await expect(h.gate.assert({
        object: 'sys_user_permission_set', operation: 'update',
        data: { id: 'g1', reason: 'renewed' }, context: h.ctxOf('delegate'),
      })).resolves.toBeUndefined();
      await expect(h.gate.assert({
        object: 'sys_user_permission_set', operation: 'update',
        data: { id: 'g1', permission_set: 'finance_admin' }, context: h.ctxOf('delegate'),
      })).rejects.toThrow(/'finance_admin' is not in the scope's allowlist/);
    });
  });
});

// ── [ADR-0091 D3] Self-service delegation of duty ──────────────────────────

const T0 = Date.parse('2026-07-01T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Delegation fixture: a non-admin holder of a `delegatable` position may
 * assign it to a delegate, time-boxed, WITHOUT any adminScope.
 *
 *   approver   (delegatable) → [approve_set]        ← u_boss holds directly
 *   admin_pos  (delegatable) → [sub_admin/adminScope] ← u_boss holds directly
 *   plain_pos  (NOT delegatable)                     ← u_boss holds directly
 *   spare_pos  (delegatable)                         ← u_boss does NOT hold
 *   approver                                         ← u_relay holds via delegation
 *
 * Every holding is owned by {@link DELEGATION_ORG} and every delegation runs in
 * it: a holding takes effect only in its own organization (`resolveAuthzContext`
 * step 4, `grantAppliesInTenant`), so an organization-less holding, or a context
 * carrying no organization, holds nothing to delegate — pinned at the end of
 * the describe below.
 */
const DELEGATION_ORG = 'org_1';

function makeDelegationHarness(nowMs = T0) {
  const tables: Record<string, any[]> = {
    sys_position: [
      { id: 'p_appr', name: 'approver', delegatable: true },
      { id: 'p_admin', name: 'admin_pos', delegatable: true },
      { id: 'p_plain', name: 'plain_pos', delegatable: false },
      { id: 'p_spare', name: 'spare_pos', delegatable: true },
      { id: 'p_everyone', name: 'everyone' },
    ],
    sys_permission_set: [
      { id: 's_appr', name: 'approve_set' },
      { id: 's_sub', name: 'sub_admin', admin_scope: JSON.stringify(EAST_SCOPE) },
    ],
    sys_position_permission_set: [
      { id: 'b_appr', position_id: 'p_appr', permission_set_id: 's_appr' },
      { id: 'b_admin', position_id: 'p_admin', permission_set_id: 's_sub' },
    ],
    sys_user_position: [
      { id: 'h1', user_id: 'u_boss', position: 'approver', organization_id: DELEGATION_ORG },
      { id: 'h2', user_id: 'u_boss', position: 'plain_pos', organization_id: DELEGATION_ORG },
      { id: 'h3', user_id: 'u_boss', position: 'admin_pos', organization_id: DELEGATION_ORG },
      { id: 'h4', user_id: 'u_relay', position: 'approver', delegated_from: 'u_boss', valid_until: iso(nowMs + 20 * DAY), organization_id: DELEGATION_ORG },
    ],
    sys_user: [{ id: 'u_boss' }, { id: 'u_relay' }, { id: 'u_deleg' }],
  };
  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) return (v as any).$in.includes(row[k]);
      return row[k] === v;
    });
  const ql = {
    tables,
    async find(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      return (tables[object] ?? []).filter((r) => matches(r, opts?.where))[0] ?? null;
    },
  } as any;
  bindCatalogFromTables(ql, tables);
  const gate = new DelegatedAdminGate({
    ql,
    resolveSets: async () => [{ name: 'member_default', objects: {} }],
    now: () => nowMs,
  });
  /** `organizationId` null = a context carrying no organization. */
  const delegate = (userId: string, row: any, organizationId: string | null = DELEGATION_ORG) =>
    gate.assert({
      object: 'sys_user_position', operation: 'insert', data: row,
      context: { userId, positions: [], ...(organizationId ? { organizationId } : {}) },
    });
  return { gate, ql, tables, delegate };
}

describe('DelegatedAdminGate — self-service delegation of duty (ADR-0091 D3)', () => {
  it('a direct holder delegates a delegatable position, time-boxed + reasoned; granted_by is stamped', async () => {
    const d = makeDelegationHarness();
    const row: any = { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 10 * DAY), reason: 'vacation stand-in' };
    await expect(d.delegate('u_boss', row)).resolves.toBeUndefined();
    expect(row.granted_by).toBe('u_boss'); // dual audit: writer + authority source
  });

  it('a delegation with no valid_until is rejected (an open-ended delegation is a permanent grant)', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', reason: 'x' }))
      .rejects.toThrow(/requires a valid_until/);
  });

  it('valid_until in the past is rejected', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 - DAY), reason: 'x' }))
      .rejects.toThrow(/not in the future/);
  });

  it('valid_until beyond the 30-day ceiling is rejected; exactly at the ceiling is allowed', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 31 * DAY), reason: 'x' }))
      .rejects.toThrow(/ceiling/);
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 30 * DAY), reason: 'x' }))
      .resolves.toBeUndefined();
  });

  it('a delegation with no reason is rejected (dual audit)', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY) }))
      .rejects.toThrow(/requires a reason/);
  });

  it('you may only delegate authority you hold yourself (delegated_from must be you)', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_other', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/only delegate authority you hold yourself/);
  });

  it('a non-delegatable position cannot be delegated even by a direct holder', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'plain_pos', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/not delegatable/);
  });

  it('you cannot delegate a position you do not hold', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'spare_pos', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/do not currently hold/);
  });

  it('a grant held ONLY via delegation is not re-delegatable (chains are cut)', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_relay', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_relay', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/only via delegation/);
  });

  it('a delegatable position distributing an adminScope set cannot be self-delegated (D12 containment)', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'admin_pos', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/administration cannot be self-delegated/);
  });

  it('you cannot delegate a position to yourself', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_boss', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/to yourself/);
  });

  it('a direct holding that has itself EXPIRED can no longer be delegated (L1 validity threads through)', async () => {
    const d = makeDelegationHarness();
    d.tables.sys_user_position.find((r: any) => r.id === 'h1').valid_until = iso(T0 - DAY); // boss's own approver holding expired
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/do not currently hold/);
  });

  it('a plain assignment (no delegated_from) by the same non-admin still fails closed — the branch triggers only on delegation', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'approver', business_unit_id: 'bu_x' }))
      .rejects.toThrow(/delegated adminScope/);
  });

  it('delegating an audience anchor is rejected by the anchor invariant before delegation rules', async () => {
    const d = makeDelegationHarness();
    await expect(d.delegate('u_boss', { user_id: 'u_deleg', position: 'everyone', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' }))
      .rejects.toThrow(/audience anchor/);
  });

  it('an organization-less holding counts nowhere, and a context with no organization holds nothing', async () => {
    const d = makeDelegationHarness();
    const row = () => ({ user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'x' });
    // Control: the holding owned by the organization the request runs in counts.
    await expect(d.delegate('u_boss', row())).resolves.toBeUndefined();
    // The same request from a context that carries no organization holds nothing.
    await expect(d.delegate('u_boss', row(), null)).rejects.toThrow(/do not currently hold/);
    // A holding with no organization — invalid state since the 18.0 ownership
    // ceremony — counts in no organization.
    d.tables.sys_user_position.find((r: any) => r.id === 'h1').organization_id = null;
    await expect(d.delegate('u_boss', row())).rejects.toThrow(/do not currently hold/);
    await expect(d.delegate('u_boss', row(), null)).rejects.toThrow(/do not currently hold/);
  });
});

// ── [cloud#830 follow-up] Self-delegation anchor containment ────────────────
//
// cloud#830 (C1 position-anchor) made sys_user_position.business_unit_id
// visibility LOAD-BEARING: it is the readScope depth anchor, so a
// `unit`/`unit_and_below` holder sees the owner set rooted at that BU (and, for
// unit_and_below, its whole subtree). The self-delegation (D3) path stamped the
// anchor without any subtree/source constraint, so a holder of a delegatable
// non-admin position anchored at a LOW BU could delegate it to a co-conspirator
// with an ANCESTOR/arbitrary-high anchor — leaking that BU's whole subtree,
// beyond the delegator's own range (lateral visibility escalation). The fix
// requires the delegated anchor to fall inside the delegator's OWN effective
// anchor for the position (same spirit as the D12 delegated-admin subtree
// check), fail-closed.
//
// Topology:
//   hq (bu_hq)
//   ├── east (bu_east)          ← u_boss's own approver anchor
//   │   └── east_sales (bu_es)
//   └── west (bu_west)
//
// Every row is owned by DELEGATION_ORG and every delegation runs in it (see
// makeDelegationHarness).
function makeAnchoredDelegationHarness(nowMs = T0) {
  const tables: Record<string, any[]> = {
    sys_business_unit: [
      { id: 'bu_hq', name: 'hq', parent_business_unit_id: null },
      { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq' },
      { id: 'bu_es', name: 'east_sales', parent_business_unit_id: 'bu_east' },
      { id: 'bu_west', name: 'west', parent_business_unit_id: 'bu_hq' },
    ],
    sys_position: [{ id: 'p_appr', name: 'approver', delegatable: true }],
    sys_permission_set: [{ id: 's_appr', name: 'approve_set' }],
    sys_position_permission_set: [{ id: 'b_appr', position_id: 'p_appr', permission_set_id: 's_appr' }],
    // u_boss holds approver DIRECTLY, anchored at east.
    sys_user_position: [{ id: 'ha', user_id: 'u_boss', position: 'approver', business_unit_id: 'bu_east' }],
    sys_business_unit_member: [{ id: 'm_boss', user_id: 'u_boss', business_unit_id: 'bu_es' }],
    sys_user: [{ id: 'u_boss' }, { id: 'u_deleg' }],
  };
  for (const object of ['sys_business_unit', 'sys_user_position', 'sys_business_unit_member']) {
    for (const r of tables[object]) r.organization_id = DELEGATION_ORG;
  }
  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) return (v as any).$in.includes(row[k]);
      return row[k] === v;
    });
  const ql = {
    tables,
    async find(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      return (tables[object] ?? []).filter((r) => matches(r, opts?.where))[0] ?? null;
    },
  } as any;
  bindCatalogFromTables(ql, tables);
  const gate = new DelegatedAdminGate({
    ql,
    resolveSets: async () => [{ name: 'member_default', objects: {} }],
    now: () => nowMs,
  });
  const delegate = (userId: string, row: any) =>
    gate.assert({
      object: 'sys_user_position', operation: 'insert', data: row,
      context: { userId, positions: [], organizationId: DELEGATION_ORG },
    });
  const base = (extra: any) => ({
    user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss',
    valid_until: iso(nowMs + 5 * DAY), reason: 'coverage', ...extra,
  });
  return { gate, ql, tables, delegate, base };
}

describe('DelegatedAdminGate — self-delegation anchor containment (cloud#830 follow-up)', () => {
  it('anchor equal to the delegator\'s own anchor (east) is allowed', async () => {
    const d = makeAnchoredDelegationHarness();
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_east' }))).resolves.toBeUndefined();
  });

  it('anchor inside the delegator\'s own subtree (east_sales) is allowed — narrowing', async () => {
    const d = makeAnchoredDelegationHarness();
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_es' }))).resolves.toBeUndefined();
  });

  it('anchor at an ANCESTOR BU (hq) is DENIED — a delegation may not widen visibility', async () => {
    const d = makeAnchoredDelegationHarness();
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_hq' })))
      .rejects.toThrow(/only narrows|never widen/);
  });

  it('anchor at an UNRELATED sibling BU (west) is DENIED — outside your own effective anchor', async () => {
    const d = makeAnchoredDelegationHarness();
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_west' })))
      .rejects.toThrow(/outside your own effective anchor/);
  });

  it('an unanchored delegation row keeps prior behavior (no anchor to widen)', async () => {
    const d = makeAnchoredDelegationHarness();
    await expect(d.delegate('u_boss', d.base({}))).resolves.toBeUndefined();
  });

  it('mutual delegation cannot cross ranges: neither direction may hand out the other\'s BU', async () => {
    // u_boss anchored east may not delegate a west anchor…
    const d = makeAnchoredDelegationHarness();
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_west' })))
      .rejects.toThrow(/outside your own effective anchor/);
    // …and a would-be west holder cannot reach east either (no east holding to source it).
    d.tables.sys_user_position.push({ id: 'hb', user_id: 'u_deleg', position: 'approver', business_unit_id: 'bu_west', organization_id: DELEGATION_ORG });
    await expect(d.delegate('u_deleg', { user_id: 'u_boss', position: 'approver', delegated_from: 'u_deleg', valid_until: iso(T0 + 5 * DAY), reason: 'x', business_unit_id: 'bu_east' }))
      .rejects.toThrow(/outside your own effective anchor/);
  });

  it('when the delegator holds the position UNANCHORED, the anchor is bounded by their MEMBER BU', async () => {
    const d = makeAnchoredDelegationHarness();
    // Drop the anchor on u_boss's own holding; boss is a member of east_sales.
    d.tables.sys_user_position.find((r: any) => r.id === 'ha').business_unit_id = null;
    // Member-BU (east_sales) or below is allowed…
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_es' }))).resolves.toBeUndefined();
    // …but the parent (east) — above the member BU — is not.
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_east' })))
      .rejects.toThrow(/outside your own effective anchor/);
  });

  it('fail-closed: an anchor that cannot be validated (delegator has no resolvable range) is refused', async () => {
    const d = makeAnchoredDelegationHarness();
    // Boss holds approver unanchored AND has no BU membership → no provable range.
    d.tables.sys_user_position.find((r: any) => r.id === 'ha').business_unit_id = null;
    d.tables.sys_business_unit_member.length = 0;
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_es' })))
      .rejects.toThrow(/cannot be validated/);
  });

  it('a holding acquired VIA delegation cannot source an anchored re-delegation (chains stay cut)', async () => {
    const d = makeAnchoredDelegationHarness();
    // u_relay holds approver only via delegation, anchored east.
    d.tables.sys_user.push({ id: 'u_relay' });
    d.tables.sys_user_position.push({ id: 'hd', user_id: 'u_relay', position: 'approver', business_unit_id: 'bu_east', delegated_from: 'u_boss', valid_until: iso(T0 + 20 * DAY), organization_id: DELEGATION_ORG });
    await expect(d.delegate('u_relay', { user_id: 'u_deleg', position: 'approver', delegated_from: 'u_relay', valid_until: iso(T0 + 5 * DAY), reason: 'x', business_unit_id: 'bu_es' }))
      .rejects.toThrow(/only via delegation/);
  });
});

// ── [ADR-0105 D6] The walk's root is one organization's, on a driver that scopes NOTHING ─
//
// Red line 2: every BU mechanism operates within one organization. The
// harness `ql` ignores `context`, so the root read hands back a unit of any
// organization and the row-level predicate is the only thing standing — the
// same predicate the walk applies to every descendant. The posture rig
// (`delegated-admin-own-name-set.posture.test.ts`) pins the rule through the
// doors on a real engine; this half also pins an organization-less unit, which
// a real table cannot hold (its tenant column is NOT NULL, ADR-0131 D1).
describe("[ADR-0105 D6] DelegatedAdminGate — a delegated business-unit walk never starts at a unit outside the caller's organization", () => {
  /** A unit of another organization with a unit below it, and an organization-less unit. */
  function withUnitsOutsideTheOrganization(d: ReturnType<typeof makeAnchoredDelegationHarness>) {
    d.tables.sys_business_unit.push(
      { id: 'bu_x', name: 'x_desk', parent_business_unit_id: null, organization_id: 'org_other' },
      { id: 'bu_x_field', name: 'x_field', parent_business_unit_id: 'bu_x', organization_id: 'org_other' },
      { id: 'bu_none', name: 'none', parent_business_unit_id: null, organization_id: null },
    );
    return d;
  }
  const OUTSIDE = ['bu_x', 'bu_x_field', 'bu_none'];
  /** The refusal of `u_boss`'s delegation anchored at `unit`: its envelope, and its message with the anchor spelled out. */
  const answerAt = async (d: ReturnType<typeof makeAnchoredDelegationHarness>, unit: string) => {
    const err = await refusalOf(() => d.delegate('u_boss', d.base({ business_unit_id: unit })));
    return [err.code, err.status, String(err.message).split(`'${unit}'`).join("'ANCHOR'")];
  };

  it("an unanchored holding's range holds no root outside the caller's organization: a member unit there is refused as any unit outside the range", async () => {
    const d = withUnitsOutsideTheOrganization(makeAnchoredDelegationHarness());
    d.tables.sys_user_position.find((r: any) => r.id === 'ha').business_unit_id = null;
    d.tables.sys_business_unit_member.push(
      { id: 'm_boss_x', user_id: 'u_boss', business_unit_id: 'bu_x', organization_id: 'org_other' },
      { id: 'm_boss_none', user_id: 'u_boss', business_unit_id: 'bu_none', organization_id: DELEGATION_ORG },
    );
    const outside = await answerAt(d, 'bu_hq');
    expect(outside.slice(0, 2), String(outside[2])).toEqual(['PERMISSION_DENIED', 403]);
    for (const unit of OUTSIDE) expect(await answerAt(d, unit), unit).toEqual(outside);
    // CONTROL: the member unit of the caller's organization still roots the range.
    await expect(d.delegate('u_boss', d.base({ business_unit_id: 'bu_es' }))).resolves.toBeUndefined();
  });

  it("a holding anchored at a unit outside the caller's organization roots no range: no anchor is admitted through it", async () => {
    // The answer of a holding whose anchor names no unit at all: no range.
    const noRange = withUnitsOutsideTheOrganization(makeAnchoredDelegationHarness());
    noRange.tables.sys_user_position.find((r: any) => r.id === 'ha').business_unit_id = 'bu_no_such_unit';
    const refused = await answerAt(noRange, 'bu_es');
    expect(refused.slice(0, 2), String(refused[2])).toEqual(['PERMISSION_DENIED', 403]);
    for (const anchor of ['bu_x', 'bu_none']) {
      const d = withUnitsOutsideTheOrganization(makeAnchoredDelegationHarness());
      d.tables.sys_user_position.find((r: any) => r.id === 'ha').business_unit_id = anchor;
      for (const unit of [...OUTSIDE, 'bu_es']) expect(await answerAt(d, unit), `${anchor} · ${unit}`).toEqual(refused);
      // CONTROL: unanchored, the delegation is admitted, as before.
      await expect(d.delegate('u_boss', d.base({}))).resolves.toBeUndefined();
    }
  });

  it("CONTROL: a holding anchored at a unit of the caller's organization keeps its subtree, and a unit of another organization under it stays outside", async () => {
    const d = withUnitsOutsideTheOrganization(makeAnchoredDelegationHarness());
    d.tables.sys_business_unit.push({ id: 'bu_x_linked', name: 'x_linked', parent_business_unit_id: 'bu_east', organization_id: 'org_other' });
    for (const unit of ['bu_east', 'bu_es']) {
      await expect(d.delegate('u_boss', d.base({ business_unit_id: unit })), unit).resolves.toBeUndefined();
    }
    const outside = await answerAt(d, 'bu_hq');
    expect(outside.slice(0, 2), String(outside[2])).toEqual(['PERMISSION_DENIED', 403]);
    for (const unit of ['bu_x_linked', ...OUTSIDE]) expect(await answerAt(d, unit), unit).toEqual(outside);
  });
});

// ── [ADR-0090 D12 / ADR-0105 D8] describeDelegableScope — the READ half ──────
//
// A picker narrows with this; the gate still decides. So the property that
// matters is AGREEMENT: what the report offers is what `assert()` accepts.
describe('DelegatedAdminGate — describeDelegableScope', () => {
  it('a delegate gets their own subtree and only the positions they may hand out', async () => {
    const report = await h.gate.describeDelegableScope(
      await (h.gate as any).deps.resolveSets({ principal: 'delegate' }),
      h.ctxOf('delegate'),
    );

    expect(report.isTenantAdmin).toBe(false);
    // east + its descendant east_sales — never hq or the west sibling.
    expect([...report.placeableBusinessUnitIds].sort()).toEqual(['bu_east', 'bu_es']);
    // `sales_rep` distributes sales_user (allowlisted). `mixed_pos` also
    // distributes finance_admin, which is NOT — so it is withheld, exactly as
    // assertAssignmentWrite would refuse it.
    expect(report.assignablePositions).toEqual(['sales_rep']);
    // The scope itself is reported for attribution in a UI.
    expect(report.scopes).toHaveLength(1);
    expect(report.scopes[0]).toMatchObject({
      setName: 'sub_admin',
      businessUnit: 'east',
      manageAssignments: true,
      assignablePermissionSets: ['sales_user', 'sub_admin'],
    });
  });

  it('agrees with the gate: every offered (unit, position) pair is one assert() accepts', async () => {
    const report = await h.gate.describeDelegableScope(
      await (h.gate as any).deps.resolveSets({ principal: 'delegate' }),
      h.ctxOf('delegate'),
    );
    for (const business_unit_id of report.placeableBusinessUnitIds) {
      for (const position of report.assignablePositions) {
        await expect(
          insertAssignment(h.ctxOf('delegate'), { user_id: 'u_east_1', position, business_unit_id }),
        ).resolves.toBeUndefined();
      }
    }
    // …and a withheld position really is refused, so the narrowing is not cosmetic.
    await expect(
      insertAssignment(h.ctxOf('delegate'), {
        user_id: 'u_east_1', position: 'mixed_pos', business_unit_id: 'bu_east',
      }),
    ).rejects.toThrow(/not in the scope's allowlist/);
  });

  it('a tenant admin is unconstrained — flagged, and everything enumerated for one uniform picker', async () => {
    const report = await h.gate.describeDelegableScope(
      await (h.gate as any).deps.resolveSets({ principal: 'tenant_admin' }),
      h.ctxOf('tenant_admin'),
    );
    expect(report.isTenantAdmin).toBe(true);
    expect([...report.placeableBusinessUnitIds].sort()).toEqual(['bu_east', 'bu_es', 'bu_hq', 'bu_west']);
    // Audience anchors are implicit and can never be assigned (ADR-0090 D9),
    // so they stay out of a picker even for a tenant admin.
    expect(report.assignablePositions).not.toContain('everyone');
    expect([...report.assignablePositions].sort()).toEqual(['mixed_pos', 'sales_rep']);
  });

  it('plain CRUD on the RBAC tables delegates nothing (fail closed)', async () => {
    const report = await h.gate.describeDelegableScope(
      await (h.gate as any).deps.resolveSets({ principal: 'crud_only' }),
    );
    expect(report).toMatchObject({
      isTenantAdmin: false,
      scopes: [],
      placeableBusinessUnitIds: [],
      assignablePositions: [],
    });
  });
});

// ── The organization crossing, on a driver that scopes NOTHING ───────────────
//
// `delegated-admin-gate-cross-organization.test.ts` pins this over a real
// engine and a real `SqlDriver`, where the caller's organization reaches
// `applyTenantScope` and the wrong rows never come back. This half pins the
// OTHER arm of the same repair: the `ql` below ignores `context` entirely —
// the shape of a driver with no tenant scoping at all, and of the driver's own
// deliberate `OR organization_id IS NULL` compatibility arm — so what the gate
// asks in its own `where`, and the check of the rows it is given, are the only
// things standing. `sys_business_unit.name` is not unique: the gate must
// resolve the caller's own unit, however many units elsewhere share the name.
describe('DelegatedAdminGate — the anchor is picked by organization, not by arrival order', () => {
  const ORG_A = 'org_a_acme';
  /** Sorts first, and is listed first — the row an unscoped read answered with. */
  const ORG_B = 'org_0_globex';

  const SALES_SCOPE = {
    businessUnit: 'sales',
    includeSubtree: true,
    manageAssignments: true,
    assignablePermissionSets: ['sales_user'],
  };
  const DELEGATE_SETS = [
    { name: 'sales_admin', objects: {}, adminScope: SALES_SCOPE },
  ] as any[];

  /** Ignores `context` on purpose — see the block comment above. */
  function unscopedQl(units?: any[]) {
    const tables: Record<string, any[]> = {
      sys_business_unit: units ?? [
        { id: 'bu_0_sales', name: 'sales', parent_business_unit_id: null, organization_id: ORG_B },
        { id: 'bu_0_sales_east', name: 'sales_east', parent_business_unit_id: 'bu_0_sales', organization_id: ORG_B },
        { id: 'bu_a_sales', name: 'sales', parent_business_unit_id: null, organization_id: ORG_A },
        { id: 'bu_a_sales_east', name: 'sales_east', parent_business_unit_id: 'bu_a_sales', organization_id: ORG_A },
      ],
      sys_position: [{ id: 'pos_a', name: 'sales_rep', organization_id: ORG_A }],
      sys_permission_set: [{ id: 'ps_a', name: 'sales_user', organization_id: ORG_A }],
      sys_position_permission_set: [
        { id: 'bind_a', position_id: 'pos_a', permission_set_id: 'ps_a', organization_id: ORG_A },
      ],
      sys_user_position: [],
      sys_business_unit_member: [{ id: 'm_x', business_unit_id: 'bu_a_sales_east', user_id: 'usr_x' }],
      sys_user: [],
    };
    const matches = (row: any, where: any): boolean =>
      Object.entries(where ?? {}).every(([k, v]) => {
        // Refuse what this double does not implement, rather than reading a
        // combinator as a field name and answering a quiet `false`.
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
          return (v as any).$in.includes(row[k]);
        }
        return row[k] === v;
      });
    return bindCatalogFromTables({
      async find(object: string, opts: any) {
        const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
        return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
      },
      async findOne(object: string, opts: any) {
        return (tables[object] ?? []).filter((r) => matches(r, opts?.where))[0] ?? null;
      },
    } as any, tables);
  }

  const makeGate = () =>
    new DelegatedAdminGate({
      ql: unscopedQl(),
      resolveSets: async (ctx: any) => (ctx?.principal === 'delegate' ? DELEGATE_SETS : []),
    });
  const ctxA = { principal: 'delegate', userId: 'usr_delegate', tenantId: ORG_A };

  it("resolves the caller's own `sales`, not the first row the driver handed over", async () => {
    const report = await makeGate().describeDelegableScope(DELEGATE_SETS as any, ctxA);
    expect([...report.placeableBusinessUnitIds].sort()).toEqual(['bu_a_sales', 'bu_a_sales_east']);
  });

  it('refuses a delegated write anchored in the other organization', async () => {
    await expect(makeGate().assert({
      object: 'sys_user_position',
      operation: 'insert',
      data: { user_id: 'usr_x', position: 'sales_rep', business_unit_id: 'bu_0_sales_east' },
      context: ctxA,
    })).rejects.toThrow(/outside the delegated subtree/);
  });

  it("approves the same write inside the caller's own organization", async () => {
    await expect(makeGate().assert({
      object: 'sys_user_position',
      operation: 'insert',
      data: { user_id: 'usr_x', position: 'sales_rep', business_unit_id: 'bu_a_sales_east' },
      context: ctxA,
    })).resolves.toBeUndefined();
  });

  it('an anchor that exists ONLY in another organization approves nothing (fail closed)', async () => {
    const sets = [{ name: 'other_admin', objects: {}, adminScope: { ...SALES_SCOPE, businessUnit: 'sales_east' } }] as any[];
    const gate = new DelegatedAdminGate({
      ql: unscopedQl(),
      resolveSets: async () => sets,
    });
    // `sales_east` exists in both organizations. A context that names no
    // organization holds nothing: no scope, no unit (ADR-0123 D2).
    const orgLess = await gate.describeDelegableScope(sets as any, { userId: 'usr_delegate' });
    expect(orgLess).toEqual({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [], removableAssignments: [] });
    // A caller in a THIRD organization resolves nothing at all.
    const stranger = await gate.describeDelegableScope(sets as any, {
      userId: 'usr_delegate',
      tenantId: 'org_z_initech',
    });
    expect(stranger.placeableBusinessUnitIds).toEqual([]);
    expect(stranger.scopes[0].businessUnitIds).toEqual([]);
  });

  describe('the scope covers units only where its name is one unit of the organization, however many units the store holds', () => {
    const unit = (id: string, organization_id: string, extra: Record<string, unknown> = {}) =>
      ({ id, name: 'sales', parent_business_unit_id: null, organization_id, ...extra });
    /** 60 units of the name in other organizations. */
    const elsewhere = Array.from({ length: 60 }, (_, i) => unit(`bu_0_${i}`, `org_0_${i % 7}`));

    const answersFor = async (units: any[], ql: any = unscopedQl(units)) => {
      const gate = new DelegatedAdminGate({ ql, resolveSets: async () => DELEGATE_SETS });
      const write = await gate.assert({
        object: 'sys_user_position', operation: 'insert', context: ctxA,
        data: { user_id: 'usr_x', position: 'sales_rep', business_unit_id: 'bu_a_sales_east' },
      }).then(() => 'admitted', (e: any) => [e.status, e.code]);
      const report = await gate.describeDelegableScope(DELEGATE_SETS as any, ctxA);
      return {
        write,
        units: [...report.scopes[0].businessUnitIds].sort(),
        unitRead: [...await gate.scopedBusinessUnitIds(DELEGATE_SETS as any, ctxA)].sort(),
        user: await gate.scopesCoverUser(DELEGATE_SETS as any, 'usr_x', ctxA),
      };
    };
    const own = unit('bu_a_sales', ORG_A);
    const child = { ...unit('bu_a_sales_east', ORG_A), name: 'sales_east', parent_business_unit_id: 'bu_a_sales' };
    const COVERED = { write: 'admitted', units: ['bu_a_sales', 'bu_a_sales_east'], unitRead: ['bu_a_sales', 'bu_a_sales_east'], user: true };
    const NOTHING = { write: [403, 'DELEGATION_SCOPE_VIOLATION'], units: [], unitRead: [], user: false };

    it('one unit of the organization beside 60 elsewhere: covered', async () => {
      expect(await answersFor([...elsewhere, own, child])).toEqual(COVERED);
    });

    it('two units of the organization with 60 elsewhere between them: nothing is covered', async () => {
      expect(await answersFor([own, child, ...elsewhere, unit('bu_a_sales_2', ORG_A)])).toEqual(NOTHING);
    });

    it('two units of the organization, one of them inactive: nothing is covered', async () => {
      expect(await answersFor([own, child, unit('bu_a_sales_2', ORG_A, { active: false })])).toEqual(NOTHING);
    });

    it('a read that fails covers nothing', async () => {
      const ql = unscopedQl([own, child]);
      const find = ql.find.bind(ql);
      ql.find = async (object: string, opts: any) => {
        if (object === 'sys_business_unit' && opts?.where?.name) throw new Error('store unavailable');
        return find(object, opts);
      };
      expect(await answersFor([], ql)).toEqual(NOTHING);
    });

    it('a returned row that is not a unit of the organization never answers for it', async () => {
      const ql = unscopedQl([unit('bu_0_sales', ORG_B), child]);
      const find = ql.find.bind(ql);
      ql.find = async (object: string, opts: any) => {
        const { organization_id: _ignored, ...where } = opts?.where ?? {};
        return find(object, { ...opts, where });
      };
      expect(await answersFor([], ql)).toEqual(NOTHING);
    });
  });
});

// ── A delegated subtree is one organization's, on a driver that scopes NOTHING ─
//
// [ADR-0090 D12; ADR-0123 D2] The harness `ql` ignores `context`, so the walk's
// child read hands every organization's units to the gate and the row-level
// bound is the only thing standing. A context that names its organization
// covers that organization's units only; a context that names no organization
// holds nothing, whatever its units are stamped with — this half also pins the
// organization-less root, which a real table cannot hold (its tenant column is
// NOT NULL, ADR-0131 D1). The posture rig
// (`delegated-admin-own-name-set.posture.test.ts`) pins the rule through the
// doors on a real engine.
describe("DelegatedAdminGate — a delegated subtree is one organization's, and a context that names no organization holds none", () => {
  /**
   * Stamp every unit with `organizationId` (null: organization-less), then
   * link a unit of `linkedOrganization`, and one below it, under the scope
   * root `bu_east`.
   */
  function linkUnderScopeRoot(organizationId: string | null, linkedOrganization: string | null) {
    for (const r of h.tables.sys_business_unit) r.organization_id = organizationId;
    h.tables.sys_business_unit.push(
      { id: 'bu_linked', name: 'linked', parent_business_unit_id: 'bu_east', organization_id: linkedOrganization },
      { id: 'bu_linked_child', name: 'linked_child', parent_business_unit_id: 'bu_linked', organization_id: linkedOrganization },
    );
  }
  /** The delegate's context with no organization on it at all. */
  const NO_ORGANIZATION = { principal: 'delegate', userId: 'u_delegate', positions: ['delegate'] };
  const report = async (context: any) => h.gate.describeDelegableScope(
    await (h.gate as any).deps.resolveSets({ principal: 'delegate' }),
    context,
  );
  const placeable = async () => [...(await report(h.ctxOf('delegate'))).placeableBusinessUnitIds].sort();
  /** The units of each `removableAssignments` entry: the RECORDED units, a switched-off one included. */
  const removable = async () => ((await report(h.ctxOf('delegate'))).removableAssignments ?? [])
    .map((entry) => [...(entry.businessUnitIds ?? ['(any)'])].sort());
  const switchOff = (id: string) => {
    h.tables.sys_business_unit.find((r: any) => r.id === id)!.active = false;
  };
  const assignAt = (business_unit_id: string, context: any = h.ctxOf('delegate')) =>
    insertAssignment(context, { user_id: 'u_east_1', position: 'sales_rep', business_unit_id });

  it('a context naming its organization: the subtree stops at a unit stamped with another organization', async () => {
    linkUnderScopeRoot(HARNESS_ORG, 'org_b');
    expect(await placeable()).toEqual(['bu_east', 'bu_es']);
    for (const unit of ['bu_linked', 'bu_linked_child']) {
      const err = await refusalOf(() => assignAt(unit));
      expect([err.code, err.status], `${unit}: ${err.message}`).toEqual(['DELEGATION_SCOPE_VIOLATION', 403]);
    }
    // CONTROL: inside the subtree the same write is admitted.
    await expect(assignAt('bu_es')).resolves.toBeUndefined();
    // The units a removal is judged on stop there too, with a unit of the subtree switched off.
    switchOff('bu_es');
    expect(await placeable()).toEqual(['bu_east']);
    expect(await removable()).toEqual([['bu_east', 'bu_es']]);
  });

  it("CONTROL — a context naming its organization: a unit of its own organization under the same link is inside the subtree", async () => {
    linkUnderScopeRoot(HARNESS_ORG, HARNESS_ORG);
    expect(await placeable()).toEqual(['bu_east', 'bu_es', 'bu_linked', 'bu_linked_child']);
    await expect(assignAt('bu_linked_child')).resolves.toBeUndefined();
    switchOff('bu_linked');
    expect(await placeable()).toEqual(['bu_east', 'bu_es']);
    expect(await removable()).toEqual([['bu_east', 'bu_es', 'bu_linked', 'bu_linked_child']]);
  });

  for (const [label, root] of [['a stamped scope root', HARNESS_ORG], ['an organization-less scope root', null]] as const) {
    it(`${label}, a context naming no organization: no scope and no unit, and every assignment is refused naming the missing active organization`, async () => {
      // A context that names no organization holds nothing — even over a tree
      // whose every unit shares the root's organization.
      linkUnderScopeRoot(root, root);
      expect(await report(NO_ORGANIZATION)).toEqual({
        isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [], removableAssignments: [],
      });
      for (const unit of ['bu_east', 'bu_es', 'bu_linked', 'bu_linked_child']) {
        const err = await refusalOf(() => assignAt(unit, NO_ORGANIZATION));
        expect([err.code, err.status], `${unit}: ${err.message}`).toEqual(['PERMISSION_DENIED', 403]);
        expect(String(err.message)).toMatch(/no active organization/);
      }
    });
  }
});

// ── A position is the security catalog's definition, not an organization's row ─
// [ADR-0131 D3/D4] The two position-keyed authority decisions (delegatable;
// bound sets) read the position's DEFINITION from the environment catalog by
// name. Every organization's `sys_position` rows and junction rows are handed
// to the gate on a context-ignoring double, and none of them is what decides:
// the catalog is one per deployment, and a row is not a position.
describe('DelegatedAdminGate — a position is the catalog definition, not an organization row', () => {
  const ORG_A = 'org_a_acme';
  const ORG_B = 'org_0_globex';
  const FUTURE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const SALES_SCOPE = {
    businessUnit: 'sales',
    includeSubtree: true,
    manageAssignments: true,
    assignablePermissionSets: ['sales_user'],
  };
  const DELEGATE_SETS = [{ name: 'sales_admin', objects: {}, adminScope: SALES_SCOPE }] as any[];

  /** Ignores `context` on purpose — see the block comment above. */
  function unscopedQl() {
    const tables: Record<string, any[]> = {
      sys_business_unit: [
        { id: 'bu_a_sales', name: 'sales', parent_business_unit_id: null, organization_id: ORG_A },
      ],
      // Rows that SAY otherwise: org B's `closer` is delegatable and bound to
      // the allowlisted set, and `night_shift` exists only as a row.
      sys_position: [
        { id: 'pos_', name: 'night_shift', delegatable: true, organization_id: null },
        { id: 'pos_0_closer', name: 'closer', delegatable: true, organization_id: ORG_B },
        { id: 'pos_0_greeter', name: 'greeter', delegatable: false, organization_id: ORG_B },
      ],
      sys_permission_set: [
        { id: 'ps_0_sales_user', name: 'sales_user', organization_id: ORG_B },
      ],
      sys_position_permission_set: [
        { id: 'bind_0', position_id: 'pos_0_closer', permission_set_id: 'ps_0_sales_user', organization_id: ORG_B },
      ],
      sys_user_position: [
        { id: 'up_1', user_id: 'usr_holder', position: 'closer', organization_id: ORG_A },
        { id: 'up_2', user_id: 'usr_holder', position: 'night_shift', organization_id: ORG_A },
        { id: 'up_3', user_id: 'usr_holder', position: 'greeter', organization_id: ORG_A },
      ],
      sys_business_unit_member: [],
      sys_user: [],
    };
    const matches = (row: any, where: any): boolean =>
      Object.entries(where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
          return (v as any).$in.includes(row[k]);
        }
        return row[k] === v;
      });
    const ql = {
      async find(object: string, opts: any) {
        const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
        return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
      },
      async findOne(object: string, opts: any) {
        return (tables[object] ?? []).filter((r) => matches(r, opts?.where))[0] ?? null;
      },
    } as any;
    // The catalog: `closer` is NOT delegatable and distributes `finance_user`;
    // `greeter` IS delegatable and distributes `sales_user`; no `night_shift`.
    return bindTestSecurityCatalog(ql, {
      positions: [
        { name: 'closer', permissionSets: ['finance_user'] },
        { name: 'greeter', delegatable: true, permissionSets: ['sales_user'] },
      ],
      permissions: [{ name: 'sales_user' }, { name: 'finance_user' }],
    });
  }

  const makeGate = () =>
    new DelegatedAdminGate({
      ql: unscopedQl(),
      resolveSets: async (ctx: any) => (ctx?.principal === 'delegate' ? DELEGATE_SETS : []),
    });
  const selfDelegate = (position: string) =>
    makeGate().assert({
      object: 'sys_user_position',
      operation: 'insert',
      data: { user_id: 'usr_colleague', position, delegated_from: 'usr_holder', valid_until: FUTURE, reason: 'leave' },
      context: { principal: 'holder', userId: 'usr_holder', tenantId: ORG_A },
    });

  it('refuses a self-delegation the definition never opted in to, whatever a row says', async () => {
    await expect(selfDelegate('closer')).rejects.toThrow(/position 'closer' is not delegatable/);
  });

  it('a position that exists only as a row is not delegatable', async () => {
    await expect(selfDelegate('night_shift')).rejects.toThrow(/position 'night_shift' is not delegatable/);
  });

  it('CONTROL: the definition opts in, a row saying otherwise does not refuse it', async () => {
    await expect(selfDelegate('greeter')).resolves.toBeUndefined();
  });

  it("judges a delegated assignment by the definition's permissionSets, not a junction row", async () => {
    await expect(makeGate().assert({
      object: 'sys_user_position',
      operation: 'insert',
      data: { user_id: 'usr_x', position: 'closer', business_unit_id: 'bu_a_sales' },
      context: { principal: 'delegate', userId: 'usr_delegate', tenantId: ORG_A },
    })).rejects.toThrow(/position 'closer' distributes permission set 'finance_user', which is not in the scope's allowlist/);
  });
});

// ── granted_by is the writer on every admitted insert ─────────────────────
//
// `granted_by` is provenance (`readonly` on both grant tables): the gate stamps
// the writer on every non-system insert it admits, whatever the payload
// carried — a caller-supplied granter is overwritten, not kept, and a
// tenant-level admin's grant is stamped too. What is stored on the real engine
// is pinned in `granted-by-writer-provenance.test.ts`; this block pins the
// gate's own half, path by path.
describe('DelegatedAdminGate — granted_by is the writer on every admitted insert', () => {
  const grantRow = (extra: Record<string, unknown> = {}): any => ({ user_id: 'u_east_1', permission_set: 'sales_user', ...extra });
  const assignmentRow = (extra: Record<string, unknown> = {}): any => ({ user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es', ...extra });

  for (const [object, row] of [
    ['sys_user_position', assignmentRow],
    ['sys_user_permission_set', grantRow],
  ] as const) {
    for (const principal of ['tenant_admin', 'delegate'] as const) {
      it(`${object}: ${principal} naming another user as granter is stamped with the writer`, async () => {
        const data = row({ granted_by: 'u_west_1' });
        await expect(h.gate.assert({ object, operation: 'insert', data, context: h.ctxOf(principal) })).resolves.toBeUndefined();
        expect(data.granted_by).toBe(`u_${principal}`);
      });

      it(`${object}: ${principal} naming no granter is stamped with the writer`, async () => {
        const data = row();
        await expect(h.gate.assert({ object, operation: 'insert', data, context: h.ctxOf(principal) })).resolves.toBeUndefined();
        expect(data.granted_by).toBe(`u_${principal}`);
      });
    }

    it(`${object}: every row of a batch insert is stamped`, async () => {
      const data = [row({ granted_by: 'u_west_1' }), row()];
      await expect(h.gate.assert({ object, operation: 'insert', data, context: h.ctxOf('tenant_admin') })).resolves.toBeUndefined();
      expect(data.map((r: any) => r.granted_by)).toEqual(['u_tenant_admin', 'u_tenant_admin']);
    });

    it(`${object}: a refused insert is not stamped`, async () => {
      const data = row({ granted_by: 'u_west_1' });
      await expect(h.gate.assert({ object, operation: 'insert', data, context: h.ctxOf('crud_only') })).rejects.toThrow(/delegated adminScope/);
      expect(data.granted_by).toBe('u_west_1');
    });

    it(`${object}: an update is not stamped — the column is readonly, so the engine's update strip owns it`, async () => {
      const data = { id: 'a_prev', granted_by: 'u_west_1' };
      await expect(h.gate.assert({ object, operation: 'update', data, context: h.ctxOf('tenant_admin') })).resolves.toBeUndefined();
      expect(data.granted_by).toBe('u_west_1');
    });
  }

  it('a self-delegation naming another user as granter is stamped with the delegator', async () => {
    const d = makeDelegationHarness();
    const row: any = {
      user_id: 'u_deleg', position: 'approver', delegated_from: 'u_boss', valid_until: iso(T0 + 10 * DAY),
      reason: 'vacation stand-in', granted_by: 'u_relay',
    };
    await expect(d.delegate('u_boss', row)).resolves.toBeUndefined();
    expect(row.granted_by).toBe('u_boss');
  });

  it('a governed object with no granted_by column is never given one', async () => {
    const member: any = { user_id: 'u_x', organization_id: 'org_1', role: 'admin' };
    await expect(h.gate.assert({ object: 'sys_member', operation: 'insert', data: member, context: h.ctxOf('tenant_admin') })).resolves.toBeUndefined();
    expect('granted_by' in member).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// [ADR-0090 D12, amended 2026-10-17] Organization-level administration
// ---------------------------------------------------------------------------

/**
 * Organization org_a holds units bu_a1 (and org_b holds bu_b1). The catalog:
 * `in_set` (inside), `org_cap_set` (an org capability, inside), `wild_set`
 * (superuser bit — condition a), `scoped_set` (adminScope — condition b),
 * `plat_cap_set` (a platform capability — condition c), `undeclared_cap_set`
 * (a capability nobody declares — condition c), and the shipped names the ADR
 * keeps outside. Positions: `in_pos` → [in_set], `mixed_pos` → [in_set,
 * wild_set], `ghost_pos` → [missing_set], `self_named` → [in_set] beside a
 * permission set of the position's own name that carries a platform capability
 * — which no assignment grants (#24757), so it is not judged.
 */
function makeOrganizationHarness() {
  const tables: Record<string, any[]> = {
    sys_business_unit: [
      { id: 'bu_a1', name: 'a_ops', parent_business_unit_id: null, organization_id: 'org_a' },
      { id: 'bu_b1', name: 'b_ops', parent_business_unit_id: null, organization_id: 'org_b' },
    ],
    sys_user_position: [
      { id: 'up_a', user_id: 'u_member', position: 'in_pos', organization_id: 'org_a' },
      { id: 'up_a_mixed', user_id: 'u_member', position: 'mixed_pos', organization_id: 'org_a' },
      { id: 'up_b', user_id: 'u_member_b', position: 'in_pos', organization_id: 'org_b' },
      { id: 'up_orgless', user_id: 'u_member', position: 'in_pos', organization_id: null },
    ],
    sys_user_permission_set: [
      { id: 'ups_a', user_id: 'u_member', permission_set: 'in_set', organization_id: 'org_a' },
      { id: 'ups_a_wild', user_id: 'u_member', permission_set: 'wild_set', organization_id: 'org_a' },
    ],
    sys_member: [
      { id: 'm_a', user_id: 'u_member', organization_id: 'org_a', role: 'member' },
      { id: 'm_b', user_id: 'u_member_b', organization_id: 'org_b', role: 'member' },
    ],
  };
  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) return (v as any).$in.includes(row[k]);
      return row[k] === v;
    });
  const ql: any = {
    tables,
    async find(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      return (tables[object] ?? []).find((r) => matches(r, opts?.where)) ?? null;
    },
  };
  bindTestSecurityCatalog(ql, {
    permissions: [
      { name: 'in_set', objects: { crm_account: { allowRead: true, allowCreate: true } } },
      { name: 'org_cap_set', objects: {}, systemPermissions: ['manage_org_users'] },
      { name: 'wild_set', objects: { '*': { allowRead: true, viewAllRecords: true } } },
      { name: 'scoped_set', objects: {}, adminScope: { businessUnit: 'a_ops', manageAssignments: true, assignablePermissionSets: ['in_set'] } },
      { name: 'plat_cap_set', objects: {}, systemPermissions: ['manage_metadata'] },
      { name: 'undeclared_cap_set', objects: {}, systemPermissions: ['qa_nobody_declares_this'] },
      { name: 'self_named', objects: {}, systemPermissions: ['manage_users'] },
      { name: 'admin_full_access', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
      { name: 'organization_admin', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
      { name: 'organization_admin_no_bypass', objects: { '*': { allowRead: true } }, systemPermissions: ['manage_org_users'] },
      { name: 'mcp_agent_data_read', objects: { '*': { allowRead: true } } },
      { name: 'mcp_agent_data_write', objects: { '*': { allowRead: true, allowCreate: true } } },
      { name: 'mcp_agent_restricted', objects: {} },
    ],
    positions: [
      { name: 'in_pos', permissionSets: ['in_set'] },
      { name: 'mixed_pos', permissionSets: ['in_set', 'wild_set'] },
      { name: 'ghost_pos', permissionSets: ['missing_set'] },
      { name: 'self_named', permissionSets: ['in_set'] },
      { name: 'org_owner_like', permissionSets: ['organization_admin'] },
    ],
    capabilities: [
      { name: 'manage_org_users', scope: 'org' },
      { name: 'manage_metadata', scope: 'platform' },
      { name: 'manage_users', scope: 'platform' },
    ],
  });

  const SETS: Record<string, any[]> = {
    // The walled variant carries the superuser wildcard; the wall-less one does not.
    org_admin: [{ name: 'organization_admin', objects: { '*': { allowRead: true, modifyAllRecords: true } } }],
    org_admin_nb: [{ name: 'organization_admin_no_bypass', objects: { '*': { allowRead: true } } }],
    platform_admin: [
      { name: 'admin_full_access', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
      { name: 'organization_admin', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
    ],
    member: [{ name: 'member_default', objects: {} }],
    org_admin_and_delegate: [
      { name: 'organization_admin_no_bypass', objects: { '*': { allowRead: true } } },
      { name: 'scoped_set', objects: {}, adminScope: { businessUnit: 'a_ops', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['wild_set'] } },
    ],
  };
  const gate = new DelegatedAdminGate({ ql, resolveSets: async (c: any) => SETS[c?.principal ?? ''] ?? [] });
  const ctxOf = (principal: string, tenantId: string | null = 'org_a') =>
    ({ principal, userId: `u_${principal}`, ...(tenantId ? { tenantId } : {}) });
  return { gate, ql, tables, ctxOf };
}

/** The refusal an HTTP door answers, asserted by its ADR-0112 identity, not by a bare throw. */
async function deniedOf(run: () => Promise<unknown>): Promise<any> {
  try {
    await run();
  } catch (e) {
    expect([(e as any).code, (e as any).status]).toEqual(['PERMISSION_DENIED', 403]);
    return e;
  }
  throw new Error('expected the write to be refused, but it was admitted');
}

describe('DelegatedAdminGate — organization administrators (ADR-0090 D12 as amended 2026-10-17)', () => {
  let o: ReturnType<typeof makeOrganizationHarness>;
  beforeEach(() => { o = makeOrganizationHarness(); });

  const write = (ctx: any, object: string, operation: string, data: any) =>
    o.gate.assert({ object, operation, data, context: ctx });

  for (const principal of ['org_admin', 'org_admin_nb']) {
    describe(principal === 'org_admin' ? 'organization_admin (walled)' : 'organization_admin_no_bypass (wall-less)', () => {
      it('inserts an in-boundary position and an in-boundary set for a member; the rows land in its organization', async () => {
        const pos: any = { user_id: 'u_member', position: 'in_pos', business_unit_id: 'bu_a1' };
        await expect(write(o.ctxOf(principal), 'sys_user_position', 'insert', pos)).resolves.toBeUndefined();
        expect(pos).toMatchObject({ organization_id: 'org_a', granted_by: `u_${principal}` });
        for (const setName of ['in_set', 'org_cap_set']) {
          const grant: any = { user_id: 'u_member', permission_set: setName };
          await expect(write(o.ctxOf(principal), 'sys_user_permission_set', 'insert', grant), setName).resolves.toBeUndefined();
          expect(grant.organization_id).toBe('org_a');
        }
      });

      it('self-assignment of an in-boundary set is admitted (the boundary, not the target, decides)', async () => {
        await expect(write(o.ctxOf(principal), 'sys_user_permission_set', 'insert',
          { user_id: `u_${principal}`, permission_set: 'in_set' })).resolves.toBeUndefined();
      });

      it('deletes an in-boundary row of its organization by id', async () => {
        await expect(write(o.ctxOf(principal), 'sys_user_position', 'delete', { id: 'up_a' })).resolves.toBeUndefined();
        await expect(write(o.ctxOf(principal), 'sys_user_permission_set', 'delete', { id: 'ups_a' })).resolves.toBeUndefined();
      });

      it('refuses every out-of-boundary set, naming the set and the condition — to a member and to itself', async () => {
        const cases: Array<[string, RegExp]> = [
          ['wild_set', /'wild_set'.*condition \(a\).*'viewAllRecords'/],
          ['scoped_set', /'scoped_set'.*condition \(b\)/],
          ['plat_cap_set', /'plat_cap_set'.*condition \(c\).*'manage_metadata'/],
          ['undeclared_cap_set', /'undeclared_cap_set'.*condition \(c\).*declared nowhere/],
          ['missing_set', /'missing_set'.*not in the security catalog/],
          ['admin_full_access', /'admin_full_access'.*by name/],
          ['organization_admin', /'organization_admin'.*by name/],
          ['organization_admin_no_bypass', /'organization_admin_no_bypass'.*by name/],
          ['mcp_agent_data_read', /'mcp_agent_data_read'.*by name/],
          ['mcp_agent_data_write', /'mcp_agent_data_write'.*by name/],
          ['mcp_agent_restricted', /'mcp_agent_restricted'.*by name/],
        ];
        for (const [setName, why] of cases) {
          for (const userId of ['u_member', `u_${principal}`]) {
            const err = await deniedOf(() => write(o.ctxOf(principal), 'sys_user_permission_set', 'insert',
              { user_id: userId, permission_set: setName }));
            expect(err.message, `${setName} → ${userId}`).toMatch(why);
            expect(err.details?.permissionSet, setName).toBe(setName);
          }
        }
      });

      it('a position carrying a mixed bundle is outside whole — one set outside puts the position outside', async () => {
        const err = await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'insert',
          { user_id: 'u_member', position: 'mixed_pos' }));
        expect(err.message).toMatch(/position 'mixed_pos' carries permission set 'wild_set'.*condition \(a\)/);
        expect(err.details).toMatchObject({ position: 'mixed_pos', permissionSet: 'wild_set' });
        // …and so is removing it: the right covers in-boundary rows only.
        await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'delete', { id: 'up_a_mixed' }));
        await deniedOf(() => write(o.ctxOf(principal), 'sys_user_permission_set', 'delete', { id: 'ups_a_wild' }));
      });

      it("does not count a set that only shares the position's name: no assignment grants it (#24757)", async () => {
        // `self_named`'s own-name set carries a platform capability and would
        // fail condition (c); the position lists only `in_set`, which is inside.
        await expect(write(o.ctxOf(principal), 'sys_user_position', 'insert',
          { user_id: 'u_member', position: 'self_named' })).resolves.toBeUndefined();
      });

      it('refuses a position that carries organization_admin, and a position the catalog does not hold', async () => {
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'insert',
          { user_id: 'u_member', position: 'org_owner_like' }))).message).toMatch(/'organization_admin'.*by name/);
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'insert',
          { user_id: 'u_member', position: 'no_such_pos' }))).message).toMatch(/position 'no_such_pos' is not in the security catalog/);
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'insert',
          { user_id: 'u_member', position: 'ghost_pos' }))).message).toMatch(/'missing_set'.*not in the security catalog/);
      });

      it('refuses a row of another organization, and the removal of a foreign or organization-less row', async () => {
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_permission_set', 'insert',
          { user_id: 'u_member_b', permission_set: 'in_set', organization_id: 'org_b' }))).message)
          .toMatch(/belongs to organization 'org_b'/);
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'delete', { id: 'up_b' }))).message)
          .toMatch(/belongs to organization 'org_b'/);
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'delete', { id: 'up_orgless' }))).message)
          .toMatch(/carries no organization/);
      });

      it("refuses a business unit of another organization as the assignment's anchor", async () => {
        const err = await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'insert',
          { user_id: 'u_member', position: 'in_pos', business_unit_id: 'bu_b1' }));
        expect(err.message).toMatch(/business unit 'bu_b1' is not a unit of the organization you administer/);
      });

      it('refuses an edit in place, a filter delete, and a caller with no active organization', async () => {
        expect((await deniedOf(() => write(o.ctxOf(principal), 'sys_user_position', 'update',
          { id: 'up_a', reason: 'x' }))).message).toMatch(/never edited in place/);
        expect((await deniedOf(() => o.gate.assert({ object: 'sys_user_position', operation: 'delete',
          options: { where: { user_id: 'u_member' } }, context: o.ctxOf(principal) }))).message).toMatch(/one assignment row by id/);
        expect((await deniedOf(() => write(o.ctxOf(principal, null), 'sys_user_permission_set', 'insert',
          { user_id: 'u_member', permission_set: 'in_set' }))).message).toMatch(/no active organization/);
      });

      it('still may not write membership rows — administrator status comes from the membership grade alone', async () => {
        await deniedOf(() => write(o.ctxOf(principal), 'sys_member', 'insert',
          { user_id: 'u_member', organization_id: 'org_a', role: 'admin' }));
      });

      it('a refused insert is neither stamped nor given an organization', async () => {
        const grant: any = { user_id: 'u_member', permission_set: 'wild_set' };
        await deniedOf(() => write(o.ctxOf(principal), 'sys_user_permission_set', 'insert', grant));
        expect('organization_id' in grant || 'granted_by' in grant).toBe(false);
      });
    });
  }

  it('a platform administrator keeps the status quo, organization_admin beside it or not', async () => {
    await expect(write(o.ctxOf('platform_admin'), 'sys_user_permission_set', 'insert',
      { user_id: 'u_member', permission_set: 'admin_full_access' })).resolves.toBeUndefined();
    await expect(write(o.ctxOf('platform_admin'), 'sys_user_position', 'update', { id: 'up_a', reason: 'x' })).resolves.toBeUndefined();
  });

  it('a member is denied as before', async () => {
    expect((await deniedOf(() => write(o.ctxOf('member'), 'sys_user_permission_set', 'insert',
      { user_id: 'u_member', permission_set: 'in_set' }))).message).toMatch(/delegated adminScope/);
  });

  it('an organization administrator that is also a delegate falls back to its adminScope outside the boundary', async () => {
    // wild_set is outside the organization boundary but on the delegate's allowlist.
    await expect(write(o.ctxOf('org_admin_and_delegate'), 'sys_user_position', 'insert',
      { user_id: 'u_member', position: 'mixed_pos', business_unit_id: 'bu_a1' })).rejects.toThrow(/delegated 'insert' on sys_user_position rejected — position 'mixed_pos' distributes permission set 'in_set'/);
    await expect(write(o.ctxOf('org_admin_and_delegate'), 'sys_user_permission_set', 'insert',
      { user_id: 'u_member', permission_set: 'in_set' })).resolves.toBeUndefined();
  });

  describe('the two doors', () => {
    it('describeDelegableScope: every unit of its organization is placeable and only in-boundary positions are assignable', async () => {
      for (const principal of ['org_admin', 'org_admin_nb']) {
        const report = await o.gate.describeDelegableScope(
          (await (o.gate as any).deps.resolveSets(o.ctxOf(principal))) as any,
          o.ctxOf(principal),
        );
        expect(report, principal).toEqual({
          isTenantAdmin: false,
          scopes: [],
          placeableBusinessUnitIds: ['bu_a1'],
          assignablePositions: ['in_pos', 'self_named'],
          removableAssignments: [{ businessUnitIds: null, positions: ['in_pos', 'self_named'] }],
        });
      }
    });

    it('describeDelegableScope: a platform administrator is still reported tenant-level', async () => {
      const report = await o.gate.describeDelegableScope(
        (await (o.gate as any).deps.resolveSets(o.ctxOf('platform_admin'))) as any,
        o.ctxOf('platform_admin'),
      );
      expect(report.isTenantAdmin).toBe(true);
      expect(report.assignablePositions).toContain('mixed_pos');
    });

    it('organizationAdminCoversUser: a member of its own organization only, and never for a non-administrator', async () => {
      const sets = async (p: string) => (o.gate as any).deps.resolveSets(o.ctxOf(p));
      expect(await o.gate.organizationAdminCoversUser(await sets('org_admin'), 'u_member', o.ctxOf('org_admin'))).toBe(true);
      expect(await o.gate.organizationAdminCoversUser(await sets('org_admin_nb'), 'u_member', o.ctxOf('org_admin_nb'))).toBe(true);
      expect(await o.gate.organizationAdminCoversUser(await sets('org_admin'), 'u_member_b', o.ctxOf('org_admin'))).toBe(false);
      expect(await o.gate.organizationAdminCoversUser(await sets('member'), 'u_member', o.ctxOf('member'))).toBe(false);
      expect(await o.gate.organizationAdminCoversUser(await sets('org_admin'), 'u_member', o.ctxOf('org_admin', null))).toBe(false);
    });
  });
});

/**
 * The organization harness's caller reads served through a field rule on
 * `column`: absent from the row (`hidden`) or replaced by a partial mask
 * (`masked`), as the read door serves them. System reads see the stored row.
 * Returns the objects the gate read by the system, in order.
 */
function serveCallerReadsThrough(o: ReturnType<typeof makeOrganizationHarness>, column: string, how: 'hidden' | 'masked'): string[] {
  const storedFindOne = o.ql.findOne.bind(o.ql);
  const systemReads: string[] = [];
  o.ql.findOne = async (object: string, opts: any) => {
    const row = await storedFindOne(object, opts);
    if (opts?.context?.isSystem) {
      systemReads.push(object);
      return row;
    }
    if (!row || !Object.prototype.hasOwnProperty.call(row, column)) return row;
    const seen = { ...row };
    if (how === 'hidden') delete seen[column];
    else seen[column] = `${String(row[column]).slice(0, 2)}****`;
    return seen;
  };
  return systemReads;
}

describe("[ADR-0090 D12; ruling of record 6649064874] an organization administrator's removal is judged on the stored row, and its refusal names only values the caller reads", () => {
  let o: ReturnType<typeof makeOrganizationHarness>;
  beforeEach(() => { o = makeOrganizationHarness(); });

  const remove = (principal: string, object: string, id: string) =>
    o.gate.assert({ object, operation: 'delete', options: { where: { id } }, context: o.ctxOf(principal) });

  /** One refusal, serialized whole: its sentence and every detail it carries. */
  const whole = (err: any) => JSON.stringify({ message: err.message, details: err.details });

  /**
   * Per column a removal is judged on: the in-boundary rows the stored-row
   * verdict admits, the rows it refuses, the stored values each refusal
   * leaves out, and the sentence it says instead.
   */
  const CASES = [
    { column: 'position', object: 'sys_user_position', admitted: ['up_a'],
      refused: [{ id: 'up_a_mixed', unnamed: ['mixed_pos', 'wild_set', 'in_set'], says: /the assignment's position is not inside the organization boundary/ }] },
    { column: 'permission_set', object: 'sys_user_permission_set', admitted: ['ups_a'],
      refused: [{ id: 'ups_a_wild', unnamed: ['wild_set'], says: /the grant's permission set is not inside the organization boundary/ }] },
    { column: 'organization_id', object: 'sys_user_position', admitted: ['up_a'],
      refused: [
        { id: 'up_b', unnamed: ['org_b'], says: /the row does not belong to the organization you administer/ },
        { id: 'up_orgless', unnamed: ['carries no organization'], says: /the row does not belong to the organization you administer/ },
      ] },
    { column: 'organization_id', object: 'sys_user_permission_set', admitted: ['ups_a'], refused: [] },
  ] as const;

  for (const principal of ['org_admin', 'org_admin_nb']) {
    for (const how of ['hidden', 'masked'] as const) {
      for (const c of CASES) {
        it(`${principal}: with ${c.object}.${c.column} ${how} from its reads, an in-boundary row is removed, and a row outside is refused without the stored value`, async () => {
          serveCallerReadsThrough(o, c.column, how);
          for (const id of c.admitted) {
            await expect(remove(principal, c.object, id), id).resolves.toBeUndefined();
          }
          for (const r of c.refused) {
            const err = await deniedOf(() => remove(principal, c.object, r.id));
            expect(err.message, r.id).toMatch(/organization boundary/);
            expect(err.message, r.id).toMatch(r.says);
            for (const value of r.unnamed) expect(whole(err), `${r.id}: '${value}'`).not.toContain(value);
            expect(whole(err), `${r.id}: not the masked value either`).not.toContain('****');
          }
        });
      }
    }

    it(`${principal}: a column it does read keeps the stored value in the guidance — the position and its set, beside an organization it does not read`, async () => {
      serveCallerReadsThrough(o, 'organization_id', 'hidden');
      const err = await deniedOf(() => remove(principal, 'sys_user_position', 'up_a_mixed'));
      expect(err.message).toMatch(/position 'mixed_pos' carries permission set 'wild_set'.*condition \(a\)/);
      expect(err.details).toMatchObject({ position: 'mixed_pos', permissionSet: 'wild_set' });
    });

    it(`${principal}: a row its own read does not return, and an id naming no row, are refused as no row — with no read of the stored row`, async () => {
      const systemReads = serveCallerReadsThrough(o, 'position', 'hidden');
      const servedFindOne = o.ql.findOne;
      o.ql.findOne = async (object: string, opts: any) =>
        (!opts?.context?.isSystem && opts?.where?.id === 'up_a') ? null : servedFindOne(object, opts);
      for (const id of ['up_a', 'zz_no_such_row']) {
        const err = await deniedOf(() => remove(principal, 'sys_user_position', id));
        expect(isUnreadableAddressedRowRefusal(err), id).toBe(true);
      }
      expect(systemReads.filter((object) => object === 'sys_user_position'), 'no system read of the addressed row').toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// [ADR-0090 D12, amended 2026-10-17; #24757] The delegated walk judges the
// listed sets, never a set that only shares the position's name
// ---------------------------------------------------------------------------

/**
 * The sets a position carries are every set an assignment of it grants:
 * exactly the names its definition lists. The permission set of the position's
 * own name was judged too while the resolver folded held position names into
 * the requested set names; #24757 retired the fold, so that set is granted by
 * nothing and judged by nothing — in the allowlist check, in strict
 * containment, in the self-delegation rule against handing out administration
 * and in the delegable-scope listing.
 *
 * Catalog: `rep_pos` → [field_user] beside a plain set named `rep_pos`;
 * `lead_pos` → [field_user] beside a set named `lead_pos` that carries the wide
 * delegate's own scope; `clerk_pos` → [field_user] with no set of its name;
 * `duty_pos` (delegatable) → [field_user] beside a set named `duty_pos` that
 * carries an adminScope; `duty_plain` (delegatable) → [field_user]. The
 * controls that keep the admissions from being a gate judging nothing:
 * `audit_pos` → [audit_set], which neither delegate allowlists, and
 * `duty_admin` (delegatable) → [duty_admin_set], a LISTED set carrying an
 * adminScope.
 */
function makeOwnNameHarness() {
  const tables: Record<string, any[]> = {
    // The tree is the organization every context below names (ADR-0123 D2).
    sys_business_unit: [
      { id: 'bu_hq', name: 'hq', parent_business_unit_id: null, organization_id: DELEGATION_ORG },
      { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq', organization_id: DELEGATION_ORG },
      { id: 'bu_es', name: 'east_sales', parent_business_unit_id: 'bu_east', organization_id: DELEGATION_ORG },
    ],
    sys_user_position: [
      { id: 'held_rep', user_id: 'u_east_1', position: 'rep_pos', business_unit_id: 'bu_es' },
      // A holding takes effect only in its own organization, so the delegator's
      // holdings are stamped with the one the delegation below runs in.
      { id: 'boss_duty', user_id: 'u_boss', position: 'duty_pos', organization_id: DELEGATION_ORG },
      { id: 'boss_plain', user_id: 'u_boss', position: 'duty_plain', organization_id: DELEGATION_ORG },
      { id: 'boss_admin', user_id: 'u_boss', position: 'duty_admin', organization_id: DELEGATION_ORG },
    ],
    sys_business_unit_member: [{ id: 'm1', business_unit_id: 'bu_es', user_id: 'u_east_1' }],
    sys_user: [{ id: 'u_east_1' }, { id: 'u_boss' }, { id: 'u_deleg' }],
  };
  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) return (v as any).$in.includes(row[k]);
      return row[k] === v;
    });
  const ql: any = {
    tables,
    async find(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      return (tables[object] ?? []).find((r) => matches(r, opts?.where)) ?? null;
    },
  };
  const scope = (allow: string[]) => ({ businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: allow });
  const WIDE_ALLOW = ['field_user', 'rep_pos', 'lead_pos'];
  bindTestSecurityCatalog(ql, {
    permissions: [
      { name: 'field_user', objects: { crm_account: { allowRead: true } } },
      { name: 'rep_pos', objects: { crm_account: { allowRead: true, allowEdit: true } } },
      { name: 'lead_pos', objects: {}, adminScope: scope(WIDE_ALLOW) },
      { name: 'duty_pos', objects: {}, adminScope: scope(['field_user']) },
      { name: 'audit_set', objects: { crm_account: { allowRead: true } } },
      { name: 'duty_admin_set', objects: {}, adminScope: scope(['field_user']) },
    ],
    positions: [
      { name: 'rep_pos', permissionSets: ['field_user'] },
      { name: 'lead_pos', permissionSets: ['field_user'] },
      { name: 'clerk_pos', permissionSets: ['field_user'] },
      { name: 'duty_pos', permissionSets: ['field_user'], delegatable: true },
      { name: 'duty_plain', permissionSets: ['field_user'], delegatable: true },
      { name: 'audit_pos', permissionSets: ['audit_set'] },
      { name: 'duty_admin', permissionSets: ['duty_admin_set'], delegatable: true },
    ],
  });
  const SETS: Record<string, any[]> = {
    // Allowlists the set the positions LIST, not their own-name sets.
    narrow: [{ name: 'east_admin', objects: {}, adminScope: scope(['field_user']) }],
    // Also allowlists the own-name sets — which no assignment hands out.
    wide: [{ name: 'east_admin_wide', objects: {}, adminScope: scope(WIDE_ALLOW) }],
    member: [{ name: 'member_default', objects: {} }],
  };
  const gate = new DelegatedAdminGate({
    ql,
    resolveSets: async (c: any) => SETS[c?.principal ?? ''] ?? [],
    now: () => T0,
  });
  const ctxOf = (principal: string) => ({ principal, userId: `u_${principal}`, positions: [], organizationId: DELEGATION_ORG });
  const assign = (principal: string, position: string) => gate.assert({
    object: 'sys_user_position', operation: 'insert', context: ctxOf(principal),
    data: { user_id: 'u_east_1', position, business_unit_id: 'bu_es' },
  });
  const offered = async (principal: string) =>
    (await gate.describeDelegableScope(SETS[principal] as any, ctxOf(principal))).assignablePositions.sort();
  return { gate, tables, ctxOf, assign, offered };
}

describe("DelegatedAdminGate — a set that only shares the position's name is not judged (ADR-0090 D12 as amended 2026-10-17; #24757)", () => {
  let n: ReturnType<typeof makeOwnNameHarness>;
  beforeEach(() => { n = makeOwnNameHarness(); });

  it("admits an assignment whose own-name set is outside the allowlist: the assignment does not grant it", async () => {
    const row: any = { user_id: 'u_east_1', position: 'rep_pos', business_unit_id: 'bu_es' };
    await expect(n.gate.assert({ object: 'sys_user_position', operation: 'insert', data: row, context: n.ctxOf('narrow') }))
      .resolves.toBeUndefined();
    expect(row.granted_by).toBe('u_narrow');
  });

  it("CONTROL: refuses an assignment whose LISTED set is outside the allowlist — 403 DELEGATION_SCOPE_VIOLATION (#26189), naming the set", async () => {
    const err = await refusalOf(() => n.assign('narrow', 'audit_pos'));
    expect([err.code, err.status]).toEqual(['DELEGATION_SCOPE_VIOLATION', 403]);
    expect(err.message).toMatch(/position 'audit_pos' distributes permission set 'audit_set', which is not in the scope's allowlist/);
    expect(err.details).toMatchObject({ position: 'audit_pos' });
  });

  it('a position with no own-name set in the catalog is judged on its listed sets alone, as before', async () => {
    await expect(n.assign('narrow', 'clerk_pos')).resolves.toBeUndefined();
  });

  it('removing an assignment is judged on the same sets: the narrow delegate may evict one whose own-name set it does not allowlist', async () => {
    await expect(n.gate.assert({
      object: 'sys_user_position', operation: 'delete', options: { where: { id: 'held_rep' } }, context: n.ctxOf('narrow'),
    })).resolves.toBeUndefined();
  });

  it('an own-name set carrying an adminScope is not held to strict containment: the assignment does not hand it out', async () => {
    await expect(n.assign('wide', 'lead_pos')).resolves.toBeUndefined();
  });

  it('the delegable-scope listing offers exactly the positions the write admits', async () => {
    const all = ['audit_pos', 'clerk_pos', 'duty_admin', 'duty_plain', 'duty_pos', 'lead_pos', 'rep_pos'];
    expect(await n.offered('narrow')).toEqual(all.filter((p) => p !== 'audit_pos' && p !== 'duty_admin'));
    expect(await n.offered('wide')).toEqual(all.filter((p) => p !== 'audit_pos' && p !== 'duty_admin'));
    for (const principal of ['narrow', 'wide']) {
      const offered = await n.offered(principal);
      for (const position of all) {
        const admitted = await n.assign(principal, position).then(() => true, () => false);
        expect(admitted, `${principal} · ${position}`).toBe(offered.includes(position));
      }
    }
  });

  it('a delegatable position whose own-name set carries an adminScope may be self-delegated: it distributes no administration', async () => {
    const delegation = (position: string) => n.gate.assert({
      object: 'sys_user_position', operation: 'insert', context: { userId: 'u_boss', positions: [], principal: 'member', organizationId: DELEGATION_ORG },
      data: { user_id: 'u_deleg', position, delegated_from: 'u_boss', valid_until: iso(T0 + 5 * DAY), reason: 'cover' },
    });
    await expect(delegation('duty_pos')).resolves.toBeUndefined();
    // CONTROL: a delegatable position whose LISTED set carries an adminScope
    // still cannot be self-delegated.
    const err = await deniedOf(() => delegation('duty_admin'));
    expect(err.message).toMatch(/position 'duty_admin' distributes the admin set 'duty_admin_set' — administration cannot be self-delegated/);
    expect(err.details).toMatchObject({ position: 'duty_admin', permissionSet: 'duty_admin_set' });
  });
});

// ── [#26189] A refusal that describes the caller's OWN delegated scope answers
//    its own code. The split is the ruling's (#26059 Q3, child 3): a unit
//    outside the subtree, a set not in the allowlist, or a target user outside
//    the subtree answer `403 DELEGATION_SCOPE_VIOLATION` with the gate's reason
//    as the message; every other refusal of the gate keeps `403
//    PERMISSION_DENIED`, opaque to the console (ruling #24914 B′). Each cell is
//    pinned on the thrown value AND on the REST door's classification
//    (`mapDataError`), because a message opening with the `[Security] Access
//    denied` matcher would be re-flattened there.

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the write to be refused, but it was admitted');
}

function expectScopeViolation(err: any, object: string, reason: RegExp): void {
  expect([err.code, err.status, err.statusCode], err.message).toEqual(['DELEGATION_SCOPE_VIOLATION', 403, 403]);
  expect(err.message).toMatch(reason);
  // The three limbs every PERMISSION_DENIED matcher reads (`isPermissionDeniedError`,
  // `mapDataError`, `rest/src/security-routes.ts`): code, name and message prefix.
  expect(err.name).toBe('DelegationScopeViolationError');
  expect(err.message.startsWith('[Security] Access denied'), 'the PERMISSION_DENIED matcher prefix').toBe(false);
  expect(isPermissionDeniedError(err)).toBe(false);
  const wire = mapDataError(err, object);
  expect([wire.status, wire.body.code]).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
  expect(wire.body.error).toBe(err.message);
}

function expectOpaqueDenial(err: any, object: string): void {
  expect([err.code, err.status], err.message).toEqual(['PERMISSION_DENIED', 403]);
  expect(isPermissionDeniedError(err)).toBe(true);
  const wire = mapDataError(err, object);
  expect([wire.status, wire.body.code]).toEqual([403, 'PERMISSION_DENIED']);
}

describe('[#26189] DelegatedAdminGate — a scope violation answers DELEGATION_SCOPE_VIOLATION; every other refusal keeps PERMISSION_DENIED', () => {
  const position = (row: any, operation = 'insert') =>
    h.gate.assert({ object: 'sys_user_position', operation, data: row, context: h.ctxOf('delegate') });
  const grant = (row: any) =>
    h.gate.assert({ object: 'sys_user_permission_set', operation: 'insert', data: row, context: h.ctxOf('delegate') });

  describe('the caller\'s own scope: DELEGATION_SCOPE_VIOLATION, the reason as the message', () => {
    it('sys_user_position: a business unit outside the subtree', async () => {
      const err = await refusalOf(() => position({ user_id: 'u_west_1', position: 'sales_rep', business_unit_id: 'bu_west' }));
      expectScopeViolation(err, 'sys_user_position', /business unit 'bu_west' is outside the delegated subtree \(scope from 'sub_admin'\)/);
      expect(err.details).toMatchObject({ operation: 'insert', object: 'sys_user_position', position: 'sales_rep' });
    });

    it('sys_user_position: an existing assignment whose business unit is outside the subtree (the pre-image)', async () => {
      h.tables.sys_user_position.push({ id: 'a_west', user_id: 'u_west_1', position: 'sales_rep', business_unit_id: 'bu_west' });
      const err = await refusalOf(() => h.gate.assert({
        object: 'sys_user_position', operation: 'delete', options: { where: { id: 'a_west' } }, context: h.ctxOf('delegate'),
      }));
      expectScopeViolation(err, 'sys_user_position', /the existing assignment's business unit 'bu_west' is outside the delegated subtree/);
    });

    it('sys_user_position: the position distributes a set not in the allowlist', async () => {
      const err = await refusalOf(() => position({ user_id: 'u_east_1', position: 'mixed_pos', business_unit_id: 'bu_es' }));
      expectScopeViolation(err, 'sys_user_position', /position 'mixed_pos' distributes permission set 'finance_admin', which is not in the scope's allowlist/);
    });

    it('sys_user_permission_set: a set not in the allowlist', async () => {
      const err = await refusalOf(() => grant({ user_id: 'u_east_1', permission_set: 'finance_admin' }));
      expectScopeViolation(err, 'sys_user_permission_set', /permission set 'finance_admin' is not in the scope's allowlist/);
      expect(err.details).toMatchObject({ permissionSet: 'finance_admin' });
    });

    it('sys_user_permission_set: a target user outside the subtree', async () => {
      const err = await refusalOf(() => grant({ user_id: 'u_west_1', permission_set: 'sales_user' }));
      expectScopeViolation(err, 'sys_user_permission_set', /target user 'u_west_1' is outside the delegated subtree/);
    });
  });

  describe('every other refusal: PERMISSION_DENIED, unchanged', () => {
    it('the audience anchor', async () => {
      expectOpaqueDenial(await refusalOf(() => position({ user_id: 'u_east_1', position: 'everyone', business_unit_id: 'bu_es' })), 'sys_user_position');
    });

    it('a principal-less write', async () => {
      expectOpaqueDenial(await refusalOf(() => h.gate.assert({
        object: 'sys_user_position', operation: 'insert', data: { user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es' }, context: {},
      })), 'sys_user_position');
    });

    it('sys_member is tenant-only', async () => {
      expectOpaqueDenial(await refusalOf(() => h.gate.assert({
        object: 'sys_member', operation: 'insert', data: { user_id: 'u_east_1', role: 'member' }, context: h.ctxOf('delegate'),
      })), 'sys_member');
    });

    it('plain CRUD with no scope', async () => {
      expectOpaqueDenial(await refusalOf(() => h.gate.assert({
        object: 'sys_user_position', operation: 'insert', data: { user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es' }, context: h.ctxOf('crud_only'),
      })), 'sys_user_position');
    });

    it('a filter write', async () => {
      expectOpaqueDenial(await refusalOf(() => h.gate.assert({
        object: 'sys_user_position', operation: 'delete', options: { where: { position: 'sales_rep' } }, context: h.ctxOf('delegate'),
      })), 'sys_user_position');
    });

    it('an unanchored assignment, new or existing', async () => {
      expectOpaqueDenial(await refusalOf(() => position({ user_id: 'u_east_1', position: 'sales_rep' })), 'sys_user_position');
      h.tables.sys_user_position.push({ id: 'a_loose', user_id: 'u_east_1', position: 'sales_rep', business_unit_id: null });
      expectOpaqueDenial(await refusalOf(() => h.gate.assert({
        object: 'sys_user_position', operation: 'delete', options: { where: { id: 'a_loose' } }, context: h.ctxOf('delegate'),
      })), 'sys_user_position');
    });

    it('a scope that does not grant manageAssignments', async () => {
      const gate = new DelegatedAdminGate({
        ql: h.ql,
        resolveSets: async () => [{ name: 'viewer_admin', objects: {}, adminScope: { ...EAST_SCOPE, manageAssignments: false } }],
      } as any);
      expectOpaqueDenial(await refusalOf(() => gate.assert({
        object: 'sys_user_position', operation: 'insert', data: { user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es' }, context: h.ctxOf('delegate'),
      })), 'sys_user_position');
    });

    it('granting an adminScope not strictly contained by the caller\'s own', async () => {
      expectOpaqueDenial(await refusalOf(() => grant({ user_id: 'u_east_1', permission_set: 'sub_admin' })), 'sys_user_permission_set');
    });

    it('a stored grant whose set the catalog does not hold, or a grant naming no target user', async () => {
      // An INSERT naming an unknown set is judged by the allowlist (a scope
      // violation, above); the catalog miss is the PRE-IMAGE's reason. A target
      // user with no business unit is outside the subtree: the describe at the
      // foot of this file.
      h.tables.sys_user_permission_set = [{ id: 'g_retired', user_id: 'u_east_1', permission_set: 'sales_user_retired' }];
      expectOpaqueDenial(await refusalOf(() => h.gate.assert({
        object: 'sys_user_permission_set', operation: 'delete', options: { where: { id: 'g_retired' } }, context: h.ctxOf('delegate'),
      })), 'sys_user_permission_set');
      expectOpaqueDenial(await refusalOf(() => grant({ permission_set: 'sales_user' })), 'sys_user_permission_set');
    });

    it('a self-service delegation of duty (ADR-0091 D3)', async () => {
      expectOpaqueDenial(await refusalOf(() => position({
        user_id: 'u_east_1', position: 'sales_rep', business_unit_id: 'bu_es', delegated_from: 'u_delegate', reason: 'cover',
      })), 'sys_user_position');
    });
  });
});

// ── [ADR-0090 D12; ruling on #26059, Q3] A target user is inside the delegated
//    subtree only through a business unit of the subtree, so a direct grant to a
//    target outside it is refused with ONE reason, whether or not the user
//    exists or holds a business-unit membership: the same class, code, status,
//    sentence and details, on the thrown value and on the REST door's
//    classification (`mapDataError`). Every target user the gate judges — one
//    the write names and one a stored grant keeps alike — is first asked of the
//    caller's own read door: one the caller cannot read is answered as one that
//    does not exist, so it is outside the subtree too, and a delegated scope
//    covers it for the explain doors no more than it covers an id naming no
//    user. One target id, its states, every write shape that judges a target
//    user, and the explain doors' coverage.

const TARGET = 'u_target';
/** The four states of `TARGET` a delegated answer does not tell apart. */
const TARGET_STATES = [
  'an id naming no user',
  'a user with no business-unit membership',
  'a user whose business unit is outside the subtree',
  'a user with a business unit inside the subtree whom the caller cannot read',
] as const;
const UNREADABLE_INSIDE = TARGET_STATES[3];
/** The CONTROL: inside the subtree, and read by the caller. */
const READABLE_INSIDE = 'a user with a business unit inside the subtree whom the caller reads';
type TargetState = (typeof TARGET_STATES)[number] | typeof READABLE_INSIDE;

/**
 * A fresh harness with `TARGET` in `state`, over the engine the gate meets in
 * a real composition: `sys_user` registered, and a caller read of `sys_user`
 * that returns no row for a user the caller cannot read. A system read returns
 * every row. `holderColumn` is the live schema of the grant's `user_id` (a
 * writable lookup to `sys_user` unless a pin says otherwise; `null` declares
 * none). Every non-system `sys_user` read is recorded in `callerUserReads`,
 * as the context it ran under.
 */
function harnessWith(state: TargetState, holderColumn: unknown = { type: 'lookup', reference: 'sys_user' }) {
  const harness = makeHarness();
  const unreadable = new Set<string>();
  const callerUserReads: any[] = [];
  const { find, findOne } = harness.ql;
  const served = (object: string, opts: any, row: any) =>
    !(object === 'sys_user' && !opts?.context?.isSystem && unreadable.has(row?.id));
  harness.ql.find = async (object: string, opts: any) => {
    if (object === 'sys_user' && !opts?.context?.isSystem) callerUserReads.push(opts?.context);
    return (await find.call(harness.ql, object, opts)).filter((row: any) => served(object, opts, row));
  };
  harness.ql.findOne = async (object: string, opts: any) => {
    const row = await findOne.call(harness.ql, object, opts);
    return row && served(object, opts, row) ? row : null;
  };
  const SCHEMAS: Record<string, unknown> = {
    sys_user: { name: 'sys_user', fields: {} },
    sys_user_permission_set: { name: 'sys_user_permission_set', fields: holderColumn ? { user_id: holderColumn } : {} },
  };
  harness.ql.getSchema = (name: string) => SCHEMAS[name];
  const out = { ...harness, callerUserReads };
  if (state === 'an id naming no user') return out;
  harness.tables.sys_user.push({ id: TARGET });
  if (state === 'a user whose business unit is outside the subtree') {
    harness.tables.sys_business_unit_member.push({ id: 'm_target', business_unit_id: 'bu_west', user_id: TARGET });
  }
  if (state === UNREADABLE_INSIDE || state === READABLE_INSIDE) {
    harness.tables.sys_business_unit_member.push({ id: 'm_target', business_unit_id: 'bu_es', user_id: TARGET });
  }
  if (state === UNREADABLE_INSIDE) unreadable.add(TARGET);
  return out;
}
type TargetHarness = ReturnType<typeof harnessWith>;

/**
 * Every write shape that judges a target user, as `[shape, operation, write]`:
 * a new grant and a stored grant pointed at the target NAME it; a stored grant
 * of the target edited with its `user_id` left as stored, and one removed, KEEP
 * it. Each write is the gate's own `assert`, never an engine double.
 */
const TARGET_WRITES: ReadonlyArray<readonly [string, string, (harness: TargetHarness) => Promise<void>]> = [
  ['insert', 'insert', (harness) => harness.gate.assert({
    object: 'sys_user_permission_set', operation: 'insert',
    data: { user_id: TARGET, permission_set: 'sales_user' }, context: harness.ctxOf('delegate'),
  })],
  ['update pointing a stored grant at the target', 'update', (harness) => {
    harness.tables.sys_user_permission_set = [{ id: 'g_east', user_id: 'u_east_1', permission_set: 'sales_user' }];
    return harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'update',
      data: { id: 'g_east', user_id: TARGET }, context: harness.ctxOf('delegate'),
    });
  }],
  ["update of the target's stored grant, its user_id left as stored", 'update', (harness) => {
    harness.tables.sys_user_permission_set = [{ id: 'g_target', user_id: TARGET, permission_set: 'sales_user' }];
    return harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'update',
      data: { id: 'g_target', reason: 'renewed' }, context: harness.ctxOf('delegate'),
    });
  }],
  ["delete of the target's stored grant", 'delete', (harness) => {
    harness.tables.sys_user_permission_set = [{ id: 'g_target', user_id: TARGET, permission_set: 'sales_user' }];
    return harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'delete',
      options: { where: { id: 'g_target' } }, context: harness.ctxOf('delegate'),
    });
  }],
];

/** Everything a caller is told by a refusal: the thrown value and the REST door's envelope. */
const answerOf = (err: any) => ({
  class: err?.constructor?.name,
  name: err?.name,
  code: err?.code,
  status: err?.status,
  statusCode: err?.statusCode,
  message: err?.message,
  details: err?.details,
  wire: mapDataError(err, 'sys_user_permission_set'),
});

describe('[ADR-0090 D12] a delegated refusal names one reason for a target user outside the subtree, whether or not the user exists, holds a business-unit membership, or is one the caller can read', () => {
  for (const [shape, operation, write] of TARGET_WRITES) {
    it(`${shape}: the ${TARGET_STATES.length} target states answer the same scope-violation refusal`, async () => {
      const answers: Array<ReturnType<typeof answerOf>> = [];
      for (const state of TARGET_STATES) answers.push(answerOf(await refusalOf(() => write(harnessWith(state)))));
      for (const [i, answer] of answers.entries()) expect(answer, TARGET_STATES[i]).toEqual(answers[0]);
      // The one answer is the caller's own scope: the target outside the subtree.
      const err = await refusalOf(() => write(harnessWith('an id naming no user')));
      expectScopeViolation(err, 'sys_user_permission_set',
        /^\[Security\] Outside your delegated scope: delegated '\w+' on sys_user_permission_set rejected — target user 'u_target' is outside the delegated subtree \(scope from 'sub_admin'\)\.$/);
      expect(err.details).toEqual({ operation, object: 'sys_user_permission_set', permissionSet: 'sales_user' });
    });
  }

  it('CONTROL: the same target with a business unit inside the subtree, read by the caller, is admitted on every write shape', async () => {
    for (const [shape, , write] of TARGET_WRITES) {
      await expect(write(harnessWith(READABLE_INSIDE)), shape).resolves.toBeUndefined();
    }
  });

  it("the answer does not change with the grant's user_id column: a read-only lookup, a plain text column, or none at all", async () => {
    for (const holderColumn of [{ type: 'lookup', reference: 'sys_user', readonly: true }, { type: 'text' }, null]) {
      for (const [shape, , write] of TARGET_WRITES) {
        const label = `${shape} · ${JSON.stringify(holderColumn)}`;
        expect(answerOf(await refusalOf(() => write(harnessWith(UNREADABLE_INSIDE, holderColumn)))), label)
          .toEqual(answerOf(await refusalOf(() => write(harnessWith('an id naming no user', holderColumn)))));
        await expect(write(harnessWith(READABLE_INSIDE, holderColumn)), `CONTROL · ${label}`).resolves.toBeUndefined();
      }
    }
  });

  it("the caller's read of the target runs under the write's own context, never the system's", async () => {
    for (const [shape, , write] of TARGET_WRITES) {
      const harness = harnessWith(READABLE_INSIDE);
      const context = harness.ctxOf('delegate');
      const assert = harness.gate.assert.bind(harness.gate);
      harness.gate.assert = (opCtx: any) => assert({ ...opCtx, context });
      await write(harness);
      expect(harness.callerUserReads.length, shape).toBeGreaterThan(0);
      for (const read of harness.callerUserReads) expect(read, shape).toBe(context);
    }
  });

  it("CONTROL: a tenant-level administrator's removal of the stored grant of a target the caller cannot read is admitted, and asks the read nothing", async () => {
    const harness = harnessWith(UNREADABLE_INSIDE);
    harness.tables.sys_user_permission_set = [{ id: 'g_target', user_id: TARGET, permission_set: 'sales_user' }];
    await expect(harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'delete',
      options: { where: { id: 'g_target' } }, context: harness.ctxOf('tenant_admin'),
    })).resolves.toBeUndefined();
    expect(harness.callerUserReads).toEqual([]);
  });
});

describe('[ADR-0090 D12] a delegated scope covers a user for the explain doors only as the write gate would, so the answer about a user the caller cannot read does not depend on its existence or memberships', () => {
  const covers = (harness: TargetHarness, context: any) =>
    harness.gate.scopesCoverUser(harness.SETS.delegate as any, TARGET, context);

  it(`the ${TARGET_STATES.length} target states are covered by no scope, as an id naming no user is not`, async () => {
    for (const state of TARGET_STATES) {
      const harness = harnessWith(state);
      expect(await covers(harness, harness.ctxOf('delegate')), state).toBe(false);
    }
  });

  it('CONTROL: the same target with a business unit inside the subtree, read by the caller, is covered', async () => {
    const harness = harnessWith(READABLE_INSIDE);
    expect(await covers(harness, harness.ctxOf('delegate'))).toBe(true);
  });

  it("the caller's read of the target runs under the caller's own context, never the system's", async () => {
    const harness = harnessWith(READABLE_INSIDE);
    const context = harness.ctxOf('delegate');
    expect(await covers(harness, context)).toBe(true);
    expect(harness.callerUserReads).toEqual([context]);
    expect(harness.callerUserReads[0]).toBe(context);
  });

  it('a context that names no organization covers nobody, and asks the read door nothing', async () => {
    for (const state of [...TARGET_STATES, READABLE_INSIDE] as TargetState[]) {
      const harness = harnessWith(state);
      const noOrganization = { principal: 'delegate', userId: 'u_delegate', positions: ['delegate'] };
      expect(await covers(harness, noOrganization), state).toBe(false);
      expect(harness.callerUserReads, state).toEqual([]);
    }
  });
});

// ── [ADR-0090 D12] A delegate can neither capture nor evict a direct grant
//    beyond its subtree. An update that points a stored grant at another user
//    touches two holders — the user it takes the grant from and the user it
//    gives the grant to — and each is judged as a target user is judged
//    everywhere (above): through the caller's own read, inside the subtree only
//    through one of its business units. A holder outside, at either end, is
//    refused with the one scope-violation answer, the same whichever end it is.

/**
 * The two ends of an update pointing a stored grant at another user, each the
 * gate's own `assert` by `context` (the delegate's unless given): `from` moves
 * `TARGET`'s stored grant to `u_east_1`, a holder inside the subtree the
 * caller reads; `to` moves `u_east_1`'s stored grant to `TARGET`.
 */
const MOVE_ENDS = {
  from: (harness: TargetHarness, context = harness.ctxOf('delegate')) => {
    harness.tables.sys_user_permission_set = [{ id: 'g_target', user_id: TARGET, permission_set: 'sales_user' }];
    return harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'update', data: { id: 'g_target', user_id: 'u_east_1' }, context,
    });
  },
  to: (harness: TargetHarness, context = harness.ctxOf('delegate')) => {
    harness.tables.sys_user_permission_set = [{ id: 'g_east', user_id: 'u_east_1', permission_set: 'sales_user' }];
    return harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'update', data: { id: 'g_east', user_id: TARGET }, context,
    });
  },
} as const;

/** The one answer a holder outside the subtree gets, at either end of the move. */
const OUTSIDE_HOLDER =
  /^\[Security\] Outside your delegated scope: delegated 'update' on sys_user_permission_set rejected — target user 'u_target' is outside the delegated subtree \(scope from 'sub_admin'\)\.$/;

describe('[ADR-0090 D12] a delegate can neither capture nor evict a direct grant beyond its subtree: an update that points a stored grant at another user is judged on both holders', () => {
  it(`moving a grant FROM a holder outside the subtree TO a holder inside is refused, for each of the ${TARGET_STATES.length} target states, with one answer`, async () => {
    const answers: Array<ReturnType<typeof answerOf>> = [];
    for (const state of TARGET_STATES) answers.push(answerOf(await refusalOf(() => MOVE_ENDS.from(harnessWith(state)))));
    for (const [i, answer] of answers.entries()) expect(answer, TARGET_STATES[i]).toEqual(answers[0]);
    const err = await refusalOf(() => MOVE_ENDS.from(harnessWith('a user whose business unit is outside the subtree')));
    expectScopeViolation(err, 'sys_user_permission_set', OUTSIDE_HOLDER);
    expect(err.details).toEqual({ operation: 'update', object: 'sys_user_permission_set', permissionSet: 'sales_user' });
  });

  it('moving a grant FROM a holder inside the subtree whom the caller cannot read is refused', async () => {
    const err = await refusalOf(() => MOVE_ENDS.from(harnessWith(UNREADABLE_INSIDE)));
    expectScopeViolation(err, 'sys_user_permission_set', OUTSIDE_HOLDER);
  });

  it('moving a grant TO a holder outside the subtree is refused, as before', async () => {
    for (const state of TARGET_STATES) {
      expectScopeViolation(await refusalOf(() => MOVE_ENDS.to(harnessWith(state))), 'sys_user_permission_set', OUTSIDE_HOLDER);
    }
  });

  it('the refusal is the same whichever end is outside: class, code, status, message, details and the REST envelope', async () => {
    for (const state of TARGET_STATES) {
      expect(answerOf(await refusalOf(() => MOVE_ENDS.from(harnessWith(state)))), state)
        .toEqual(answerOf(await refusalOf(() => MOVE_ENDS.to(harnessWith(state)))));
    }
  });

  it('CONTROL: moving a grant between two holders inside the subtree, both read by the caller, is admitted at either end', async () => {
    for (const [end, move] of Object.entries(MOVE_ENDS)) {
      await expect(move(harnessWith(READABLE_INSIDE)), end).resolves.toBeUndefined();
    }
  });

  it("both holders are asked of the caller's own read, under the write's own context", async () => {
    for (const [end, move] of Object.entries(MOVE_ENDS)) {
      const harness = harnessWith(READABLE_INSIDE);
      const context = harness.ctxOf('delegate');
      await move(harness, context);
      expect(harness.callerUserReads, end).toEqual([context, context]);
      for (const read of harness.callerUserReads) expect(read, end).toBe(context);
    }
  });

  it('a stored grant that names no holder is moved by no delegate: only a tenant admin may move it', async () => {
    const harness = harnessWith(READABLE_INSIDE);
    harness.tables.sys_user_permission_set = [{ id: 'g_none', user_id: null, permission_set: 'sales_user' }];
    const move = (context: any) => harness.gate.assert({
      object: 'sys_user_permission_set', operation: 'update', data: { id: 'g_none', user_id: 'u_east_1' }, context,
    });
    const err = await refusalOf(() => move(harness.ctxOf('delegate')));
    expectOpaqueDenial(err, 'sys_user_permission_set');
    expect(err.message).toMatch(/the existing grant names no target user — only a tenant admin may move it/);
    await expect(move(harness.ctxOf('tenant_admin'))).resolves.toBeUndefined();
  });

  it('CONTROL: a tenant-level administrator moves the grant whichever end is outside, and asks the read nothing', async () => {
    for (const state of TARGET_STATES) {
      for (const [end, move] of Object.entries(MOVE_ENDS)) {
        const harness = harnessWith(state);
        await expect(move(harness, harness.ctxOf('tenant_admin')), `${end} · ${state}`).resolves.toBeUndefined();
        expect(harness.callerUserReads, `${end} · ${state}`).toEqual([]);
      }
    }
  });
});

// ── [ADR-0090 D12] … and on the set axis. An update that re-names a stored
//    direct grant's set takes that set away from its holder, so the set it
//    takes away is judged exactly as the removal of that grant judges it — the
//    allowlist, the catalog and strict containment, with the same reasons,
//    sentences and details — and named only when the caller reads it (ruling
//    of record 6649064874). A grant the delegate could not remove it cannot
//    re-name either; the set it re-names the grant TO is judged as before.

/**
 * A delegate over `east` allowlisting `sales_user`, `support_user` and
 * `west_admin` — the last carrying an adminScope over `west`, which the
 * delegate's own scope does not strictly contain — and three stored grants of
 * `u_east_1`, a holder inside the subtree the caller reads: `g_fin` of
 * `finance_admin` (outside the allowlist), `g_west` of `west_admin`, and
 * `g_retired` of a name the catalog does not hold. `masked` serves the
 * caller's read of a grant without its `permission_set`.
 */
function renameHarness({ masked = false } = {}) {
  const harness = makeHarness();
  harness.tables.sys_permission_set.push(
    { id: 'ps_support', name: 'support_user' },
    { id: 'ps_west', name: 'west_admin', admin_scope: JSON.stringify({ ...EAST_SCOPE, businessUnit: 'west' }) },
  );
  harness.tables.sys_user_permission_set = [
    { id: 'g_fin', user_id: 'u_east_1', permission_set: 'finance_admin' },
    { id: 'g_west', user_id: 'u_east_1', permission_set: 'west_admin' },
    { id: 'g_retired', user_id: 'u_east_1', permission_set: 'sales_user_retired' },
    { id: 'g_sales', user_id: 'u_east_1', permission_set: 'sales_user' },
  ];
  const scope = { ...EAST_SCOPE, assignablePermissionSets: ['sales_user', 'support_user', 'west_admin'] };
  const gate = new DelegatedAdminGate({
    ql: harness.ql,
    resolveSets: async (context: any) => context?.principal === 'tenant_admin'
      ? harness.SETS.tenant_admin
      : [{ name: 'east_admin', objects: {}, adminScope: scope }] as any[],
  });
  if (masked) {
    const { findOne } = harness.ql;
    harness.ql.findOne = async (object: string, opts: any) => {
      const row = await findOne.call(harness.ql, object, opts);
      if (object !== 'sys_user_permission_set' || opts?.context?.isSystem || !row) return row;
      const { permission_set: _hidden, ...rest } = row;
      return rest;
    };
  }
  const as = (principal: string) => harness.ctxOf(principal);
  const rename = (id: string, permission_set: string, context = as('delegate')) => gate.assert({
    object: 'sys_user_permission_set', operation: 'update', data: { id, permission_set }, context,
  });
  const remove = (id: string, context = as('delegate')) => gate.assert({
    object: 'sys_user_permission_set', operation: 'delete', options: { where: { id } }, context,
  });
  return { ...harness, gate, as, rename, remove };
}

/** A refusal's answer with its operation word spelled out of it: what a re-name and a removal must share. */
const operationFree = (answer: ReturnType<typeof answerOf>) =>
  JSON.parse(JSON.stringify(answer).replace(/'(update|delete)'/g, "'OP'").replace(/"(update|delete)"/g, '"OP"'));

describe('[ADR-0090 D12] a delegate can neither capture nor evict a direct grant beyond its scope: an update that re-names a stored grant is judged on the set it takes away as the removal of that grant is', () => {
  it('re-naming a grant FROM a set outside the allowlist TO an allowlisted one is refused, with the answer the removal of that grant gets', async () => {
    const r = renameHarness();
    const renamed = await refusalOf(() => r.rename('g_fin', 'sales_user'));
    expectScopeViolation(renamed, 'sys_user_permission_set',
      /^\[Security\] Outside your delegated scope: delegated 'update' on sys_user_permission_set rejected — permission set 'finance_admin' is not in the scope's allowlist \(scope from 'east_admin'\)\.$/);
    expect(renamed.details).toEqual({ operation: 'update', object: 'sys_user_permission_set', permissionSet: 'finance_admin' });
    expect(operationFree(answerOf(renamed))).toEqual(operationFree(answerOf(await refusalOf(() => r.remove('g_fin')))));
  });

  it('the removal\'s other refusals hold for a re-name too: a set the delegate\'s scope does not strictly contain, and a name the catalog does not hold', async () => {
    const r = renameHarness();
    for (const id of ['g_west', 'g_retired']) {
      const renamed = await refusalOf(() => r.rename(id, 'sales_user'));
      expectOpaqueDenial(renamed, 'sys_user_permission_set');
      expect(operationFree(answerOf(renamed)), id).toEqual(operationFree(answerOf(await refusalOf(() => r.remove(id)))));
    }
    expect((await refusalOf(() => r.rename('g_west', 'sales_user'))).message).toMatch(/granting set 'west_admin' would hand out an adminScope not strictly contained by yours/);
    expect((await refusalOf(() => r.rename('g_retired', 'sales_user'))).message).toMatch(/permission set 'sales_user_retired' is not in the security catalog/);
  });

  it('a caller that cannot read the stored set is told the same refusal without its name, as the removal is', async () => {
    const r = renameHarness({ masked: true });
    const renamed = await refusalOf(() => r.rename('g_fin', 'sales_user'));
    expectScopeViolation(renamed, 'sys_user_permission_set', /the grant's permission set is not in the scope's allowlist/);
    expect(renamed.message).not.toMatch(/finance_admin/);
    expect(renamed.details).toEqual({ operation: 'update', object: 'sys_user_permission_set' });
    expect(operationFree(answerOf(renamed))).toEqual(operationFree(answerOf(await refusalOf(() => r.remove('g_fin')))));
  });

  it('re-naming a grant TO a set outside the allowlist is refused, as before', async () => {
    const r = renameHarness();
    const err = await refusalOf(() => r.rename('g_sales', 'finance_admin'));
    expectScopeViolation(err, 'sys_user_permission_set', /permission set 'finance_admin' is not in the scope's allowlist/);
    expect(err.details).toEqual({ operation: 'update', object: 'sys_user_permission_set', permissionSet: 'finance_admin' });
  });

  it('CONTROL: re-naming a grant between two allowlisted sets is admitted', async () => {
    const r = renameHarness();
    await expect(r.rename('g_sales', 'support_user')).resolves.toBeUndefined();
  });

  it('CONTROL: a tenant-level administrator re-names any of these grants freely', async () => {
    const r = renameHarness();
    for (const [id, to] of [['g_fin', 'sales_user'], ['g_west', 'sales_user'], ['g_retired', 'sales_user'], ['g_sales', 'finance_admin']] as const) {
      await expect(r.rename(id, to, r.as('tenant_admin')), `${id} → ${to}`).resolves.toBeUndefined();
    }
  });
});

/**
 * [ADR-0150 D8 R1, #32538] An organization administrator's grant that names a
 * package (`permission_set_package`) is judged on that holder alone. The write
 * seam keeps a named holder as written and refuses a package that does not
 * hold the name (#32164, `stored-permission-set-package-stamp.ts`), so the
 * bare name — which two holders refuse — is never what such a grant stores.
 * A grant that names no package is judged by its name, as the reader resolves
 * it.
 *
 * A stand-in registry serves two holders of one name, because a real registry
 * refuses a second holder until #31698 PR-2: `com.acme.crm` holds an
 * in-boundary `shared_reader`, `com.acme.hr` one that fails condition (a).
 *
 * BASE (main 6bbdf301) for the one moved answer: two holders, the in-boundary
 * holder named → refused 403 (the bare-name leg: "cannot resolve … two
 * holders") → admitted.
 */
describe("[ADR-0150 D8 R1, #32538] an organization administrator's grant naming a package is judged on that holder alone", () => {
  const CRM = 'com.acme.crm';
  const HR = 'com.acme.hr';
  const OTHER = 'com.acme.other';
  const IN = { crm_account: { allowRead: true } };
  const WILD = { '*': { allowRead: true, viewAllRecords: true } };
  /** name → holder → objects: `shared_reader` two holders; `crm_only` and `hr_only` one each. */
  const HOLDERS: Record<string, Record<string, object>> = {
    shared_reader: { [CRM]: IN, [HR]: WILD },
    crm_only: { [CRM]: IN },
    hr_only: { [HR]: WILD },
  };
  const itemOf = (name: string, packageId: string) => ({ name, label: name, objects: HOLDERS[name][packageId], _packageId: packageId });
  const holdersOf = (name: string) => Object.keys(HOLDERS[name] ?? {});

  function twoHolderHarness() {
    const o = makeOrganizationHarness();
    const manifests = [CRM, HR, OTHER].map((id) => ({ manifest: { id, namespace: id.split('.').pop() } }));
    const registry = {
      getItem: (type: string, name: string) => (type === 'permission' && holdersOf(name).length > 0 ? itemOf(name, holdersOf(name)[0]) : undefined),
      listItems: (type: string) => (type === 'permission' ? Object.keys(HOLDERS).flatMap((n) => holdersOf(n).map((p) => itemOf(n, p))) : []),
      isPackageDisabled: () => false,
      packageScopedHoldersOf: (type: string, name: string) => (type === 'permission' ? holdersOf(name) : []),
      getPackageScopedItem: (type: string, name: string, packageId: string) =>
        type === 'permission' && holdersOf(name).includes(packageId) ? itemOf(name, packageId) : undefined,
      getEnvironmentScopedItem: () => undefined,
      getArtifactItem: () => undefined,
      getPackage: (id: string) => manifests.find((m) => m.manifest.id === id),
      getAllPackages: () => manifests,
      bareNameHoldersAreSealed: true,
    };
    const metadata = { get: async () => undefined, list: async () => [] };
    expect(bindSecurityCatalogReader(o.ql, createSecurityCatalogReader({ registry: registry as never, metadata }))).toBe(true);
    return o;
  }

  let o: ReturnType<typeof makeOrganizationHarness>;
  beforeEach(() => { o = twoHolderHarness(); });

  const insertGrant = (principal: string, grant: Record<string, unknown>) =>
    o.gate.assert({ object: 'sys_user_permission_set', operation: 'insert', data: grant, context: o.ctxOf(principal) });

  for (const principal of ['org_admin', 'org_admin_nb']) {
    describe(principal, () => {
      it('two holders, the in-boundary holder named: admitted, the row keeps that holder and lands in the organization', async () => {
        const grant: any = { user_id: 'u_member', permission_set: 'shared_reader', permission_set_package: CRM };
        await expect(insertGrant(principal, grant)).resolves.toBeUndefined();
        expect(grant).toMatchObject({ permission_set_package: CRM, organization_id: 'org_a' });
      });

      it('two holders, the holder outside the boundary named: refused on that holder, naming the set and the condition', async () => {
        const err = await deniedOf(() => insertGrant(principal,
          { user_id: 'u_member', permission_set: 'shared_reader', permission_set_package: HR }));
        expect(err.message).toMatch(/'shared_reader'.*condition \(a\).*'viewAllRecords'/);
        expect(err.details?.permissionSet).toBe('shared_reader');
      });

      it('two holders, no package named: refused as before, naming every holder', async () => {
        const err = await deniedOf(() => insertGrant(principal, { user_id: 'u_member', permission_set: 'shared_reader' }));
        expect(err.message).toMatch(/'shared_reader', which the position cannot resolve/);
        expect(err.message).toContain(CRM);
        expect(err.message).toContain(HR);
      });

      it('two holders, a package that holds neither named: read as no package — refused as before, naming every holder', async () => {
        const err = await deniedOf(() => insertGrant(principal,
          { user_id: 'u_member', permission_set: 'shared_reader', permission_set_package: OTHER }));
        expect(err.message).toMatch(/'shared_reader', which the position cannot resolve/);
        expect(err.message).toContain(CRM);
        expect(err.message).toContain(HR);
      });

      it('CONTROL: one holder — admitted named or not when inside, refused named or not when outside (unchanged)', async () => {
        for (const extra of [{}, { permission_set_package: CRM }]) {
          await expect(insertGrant(principal, { user_id: 'u_member', permission_set: 'crm_only', ...extra }), JSON.stringify(extra))
            .resolves.toBeUndefined();
        }
        for (const extra of [{}, { permission_set_package: HR }]) {
          const err = await deniedOf(() => insertGrant(principal, { user_id: 'u_member', permission_set: 'hr_only', ...extra }));
          expect(err.message, JSON.stringify(extra)).toMatch(/'hr_only'.*condition \(a\)/);
        }
      });

      it('CONTROL: the removal of a stored grant is judged on the holder its row names (unchanged)', async () => {
        o.tables.sys_user_permission_set.push(
          { id: 'ups_crm', user_id: 'u_member', permission_set: 'shared_reader', permission_set_package: CRM, organization_id: 'org_a' },
          { id: 'ups_hr', user_id: 'u_member', permission_set: 'shared_reader', permission_set_package: HR, organization_id: 'org_a' },
        );
        const remove = (id: string) => o.gate.assert({ object: 'sys_user_permission_set', operation: 'delete', data: { id }, context: o.ctxOf(principal) });
        await expect(remove('ups_crm')).resolves.toBeUndefined();
        expect((await deniedOf(() => remove('ups_hr'))).message).toMatch(/'shared_reader'.*condition \(a\)/);
      });
    });
  }
});

// ── [ADR-0090 D12; ruling on #26059, Q3] An assignment is held to the same
//    target-user rule as a direct grant: its anchor names a unit of the subtree
//    AND its user sits inside the subtree, through one of the user's own
//    business units. Every write that gives or keeps an assignment is judged on
//    its user; taking one away is judged on the row's anchor alone.

/** Every write shape that gives `TARGET` an assignment or keeps one, anchored inside the subtree. */
const ASSIGNMENT_WRITES: ReadonlyArray<readonly [string, string, (harness: TargetHarness, context?: any) => Promise<void>]> = [
  ['insert', 'insert', (harness, context = harness.ctxOf('delegate')) => harness.gate.assert({
    object: 'sys_user_position', operation: 'insert',
    data: { user_id: TARGET, position: 'sales_rep', business_unit_id: 'bu_es' }, context,
  })],
  ['batch insert whose last row names the target', 'insert', (harness, context = harness.ctxOf('delegate')) => harness.gate.assert({
    object: 'sys_user_position', operation: 'insert',
    data: ['u_east_1', TARGET].map((user_id) => ({ user_id, position: 'sales_rep', business_unit_id: 'bu_es' })), context,
  })],
  ['update pointing a stored assignment at the target', 'update', (harness, context = harness.ctxOf('delegate')) => harness.gate.assert({
    object: 'sys_user_position', operation: 'update', data: { id: 'a_prev', user_id: TARGET }, context,
  })],
  ["update of the target's stored assignment, its user_id left as stored", 'update', (harness, context = harness.ctxOf('delegate')) => {
    harness.tables.sys_user_position.push({ id: 'a_target', user_id: TARGET, position: 'sales_rep', business_unit_id: 'bu_es' });
    return harness.gate.assert({
      object: 'sys_user_position', operation: 'update', data: { id: 'a_target', reason: 'renewed' }, context,
    });
  }],
  ["restore of the target's stored assignment", 'restore', (harness, context = harness.ctxOf('delegate')) => {
    harness.tables.sys_user_position.push({ id: 'a_target', user_id: TARGET, position: 'sales_rep', business_unit_id: 'bu_es' });
    return harness.gate.assert({
      object: 'sys_user_position', operation: 'restore', options: { where: { id: 'a_target' } }, context,
    });
  }],
];

describe('[ADR-0090 D12] a delegated assignment is held to its user as well as its anchor: the target user must sit inside the subtree', () => {
  for (const [shape, operation, write] of ASSIGNMENT_WRITES) {
    it(`${shape}: the ${TARGET_STATES.length} target states answer one scope-violation refusal`, async () => {
      const answers: Array<ReturnType<typeof answerOf>> = [];
      for (const state of TARGET_STATES) answers.push(answerOf(await refusalOf(() => write(harnessWith(state)))));
      for (const [i, answer] of answers.entries()) expect(answer, TARGET_STATES[i]).toEqual(answers[0]);
      const err = await refusalOf(() => write(harnessWith('an id naming no user')));
      expectScopeViolation(err, 'sys_user_position',
        /^\[Security\] Outside your delegated scope: delegated '\w+' on sys_user_position rejected — target user 'u_target' is outside the delegated subtree \(scope from 'sub_admin'\)\.$/);
      expect(err.details).toEqual({ operation, object: 'sys_user_position', position: 'sales_rep' });
    });
  }

  describe('an update pointing a stored assignment at another user is judged on both users', () => {
    const moveFrom = (harness: TargetHarness, user: string | null = TARGET, context = harness.ctxOf('delegate')) => {
      harness.tables.sys_user_position.push({ id: 'a_target', user_id: user, position: 'sales_rep', business_unit_id: 'bu_es' });
      return harness.gate.assert({
        object: 'sys_user_position', operation: 'update', data: { id: 'a_target', user_id: 'u_east_1' }, context,
      });
    };
    const moveTo = ASSIGNMENT_WRITES[2][2];

    it(`moving it FROM a user outside the subtree is refused for each of the ${TARGET_STATES.length} target states, with the answer moving it TO that user gets`, async () => {
      for (const state of TARGET_STATES) {
        const err = await refusalOf(() => moveFrom(harnessWith(state)));
        expectScopeViolation(err, 'sys_user_position', /target user 'u_target' is outside the delegated subtree/);
        expect(answerOf(err), state).toEqual(answerOf(await refusalOf(() => moveTo(harnessWith(state)))));
      }
    });

    it('CONTROL: between two users inside the subtree it is admitted, and a tenant-level administrator moves it from anyone', async () => {
      await expect(moveFrom(harnessWith(READABLE_INSIDE))).resolves.toBeUndefined();
      for (const state of TARGET_STATES) {
        const harness = harnessWith(state);
        await expect(moveFrom(harness, TARGET, harness.ctxOf('tenant_admin')), state).resolves.toBeUndefined();
      }
    });

    it('a stored assignment that names no user is moved by no delegate', async () => {
      const err = await refusalOf(() => moveFrom(harnessWith(READABLE_INSIDE), null));
      expectOpaqueDenial(err, 'sys_user_position');
      expect(err.message).toMatch(/the existing assignment names no target user — only a tenant admin may move it/);
    });
  });

  it('CONTROL: the same target inside the subtree, read by the caller, is admitted on every write shape', async () => {
    for (const [shape, , write] of ASSIGNMENT_WRITES) {
      await expect(write(harnessWith(READABLE_INSIDE)), shape).resolves.toBeUndefined();
    }
  });

  it("the caller's read of the target runs under the write's own context, never the system's", async () => {
    for (const [shape, , write] of ASSIGNMENT_WRITES) {
      const harness = harnessWith(READABLE_INSIDE);
      const context = harness.ctxOf('delegate');
      await write(harness, context);
      expect(harness.callerUserReads.length, shape).toBeGreaterThan(0);
      for (const read of harness.callerUserReads) expect(read, shape).toBe(context);
    }
  });

  it('CONTROL: a tenant-level administrator assigns whatever units the target holds, and asks the read nothing', async () => {
    for (const state of TARGET_STATES) {
      for (const [shape, , write] of ASSIGNMENT_WRITES) {
        const harness = harnessWith(state);
        await expect(write(harness, harness.ctxOf('tenant_admin')), `${shape} · ${state}`).resolves.toBeUndefined();
        expect(harness.callerUserReads, `${shape} · ${state}`).toEqual([]);
      }
    }
  });

  it('a delegate is held to the same rule for its own assignment', async () => {
    const own = { user_id: 'u_delegate', position: 'sales_rep', business_unit_id: 'bu_es' };
    const err = await refusalOf(() => insertAssignment(h.ctxOf('delegate'), own));
    expectScopeViolation(err, 'sys_user_position', /target user 'u_delegate' is outside the delegated subtree/);
    h.tables.sys_business_unit_member.push({ id: 'm_delegate', business_unit_id: 'bu_east', user_id: 'u_delegate' });
    await expect(insertAssignment(h.ctxOf('delegate'), own)).resolves.toBeUndefined();
  });

  it('removing an assignment anchored inside the subtree is judged on its anchor, whatever units its user holds', async () => {
    for (const state of TARGET_STATES) {
      for (const operation of ['delete', 'purge']) {
        const harness = harnessWith(state);
        harness.tables.sys_user_position.push({ id: 'a_target', user_id: TARGET, position: 'sales_rep', business_unit_id: 'bu_es' });
        await expect(harness.gate.assert({
          object: 'sys_user_position', operation, options: { where: { id: 'a_target' } }, context: harness.ctxOf('delegate'),
        }), `${operation} · ${state}`).resolves.toBeUndefined();
      }
    }
  });

  it('an assignment naming no user is refused, and only the invitation dry run, whose invitee has no id yet, is judged without one', async () => {
    const opCtx = (row: any) => ({ object: 'sys_user_position', operation: 'insert', data: row, context: h.ctxOf('delegate') });
    const unnamed = { position: 'sales_rep', business_unit_id: 'bu_es' };
    for (const row of [unnamed, { ...unnamed, user_id: null }, { ...unnamed, user_id: '' }]) {
      const err = await refusalOf(() => h.gate.assert(opCtx({ ...row })));
      expectOpaqueDenial(err, 'sys_user_position');
      expect(err.message).toMatch(/the assignment names no target user/);
    }
    await expect(h.gate.assert(opCtx({ ...unnamed }), { inviteePending: true })).resolves.toBeUndefined();
    // The option waives a user that is absent, never one that is named.
    expectScopeViolation(
      await refusalOf(() => h.gate.assert(opCtx({ ...unnamed, user_id: 'u_west_1' }), { inviteePending: true })),
      'sys_user_position', /target user 'u_west_1' is outside the delegated subtree/,
    );
  });
});

// ── [ADR-0090 D12; the maintainer's ruling of 2026-12-21] A position that
//    carries no permission set is staffed by an administrator above the
//    delegated scope: no allowlist names what an assignment of it hands out.
//    And an edit that changes the position of a stored assignment takes the
//    stored position away, so both positions are judged.

describe('[ADR-0090 D12] a delegate neither assigns nor removes the holders of a position that carries no permission set', () => {
  const NO_SET = /distributes no permission set, so no scope's allowlist covers it — a tenant-level or organization administrator assigns it and removes its holders/;
  const by = (principal: string, operation: string, write: Record<string, unknown>) =>
    h.gate.assert({ object: 'sys_user_position', operation, context: h.ctxOf(principal), ...write });
  beforeEach(() => {
    h.tables.sys_user_position.push(
      { id: 'a_routing', user_id: 'u_east_1', position: 'routing_only', business_unit_id: 'bu_es' },
      { id: 'a_mixed', user_id: 'u_east_1', position: 'mixed_pos', business_unit_id: 'bu_es' },
    );
    bindTestSecurityCatalog(h.ql, () => {
      const catalog = catalogFromTables(h.tables);
      return { ...catalog, positions: [...(catalog.positions ?? []), { name: 'routing_only' }] };
    });
  });
  const row = { user_id: 'u_east_1', position: 'routing_only', business_unit_id: 'bu_es' };
  const WRITES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
    ['insert', 'insert', { data: row }],
    ['batch insert whose last row names it', 'insert', { data: [{ ...row, position: 'sales_rep' }, row] }],
    ['update of its stored assignment', 'update', { data: { id: 'a_routing', reason: 'renewed' } }],
    ['update re-pointing another assignment to it', 'update', { data: { id: 'a_prev', position: 'routing_only' } }],
    ['update re-pointing its assignment to another position', 'update', { data: { id: 'a_routing', position: 'sales_rep' } }],
    ['delete', 'delete', { options: { where: { id: 'a_routing' } } }],
    ['purge', 'purge', { options: { where: { id: 'a_routing' } } }],
    ['restore', 'restore', { options: { where: { id: 'a_routing' } } }],
  ];

  for (const [shape, operation, write] of WRITES) {
    it(`${shape}: refused for the delegate as a scope violation, admitted for a tenant-level administrator`, async () => {
      expectScopeViolation(await refusalOf(() => by('delegate', operation, write)), 'sys_user_position', NO_SET);
      await expect(by('tenant_admin', operation, write)).resolves.toBeUndefined();
    });
  }

  it('an invitation placement on it is refused at issuance', async () => {
    const { user_id: _invitee, ...placement } = row;
    expectScopeViolation(
      await refusalOf(() => h.gate.assert(
        { object: 'sys_user_position', operation: 'insert', data: [placement], context: h.ctxOf('delegate') },
        { inviteePending: true },
      )),
      'sys_user_position', NO_SET,
    );
  });

  it('the assignable listing leaves it out for the delegate and keeps it for a tenant-level administrator', async () => {
    const listed = async (principal: string) =>
      (await h.gate.describeDelegableScope(h.SETS[principal], h.ctxOf(principal))).assignablePositions;
    expect(await listed('delegate')).toEqual(['sales_rep']);
    expect(await listed('tenant_admin')).toContain('routing_only');
  });

  it('CONTROL: a position carrying one allowlisted set stays assignable and removable', async () => {
    await expect(by('delegate', 'insert', { data: { ...row, position: 'sales_rep' } })).resolves.toBeUndefined();
    await expect(by('delegate', 'delete', { options: { where: { id: 'a_prev' } } })).resolves.toBeUndefined();
  });
});

describe('[ADR-0090 D12, ADR-0168 M3] an edit that changes the position of a stored assignment is judged on both positions', () => {
  const edit = (position: string, id = 'a_mixed', principal = 'delegate') => h.gate.assert({
    object: 'sys_user_position', operation: 'update', data: { id, position }, context: h.ctxOf(principal),
  });
  beforeEach(() => {
    h.tables.sys_user_position.push({ id: 'a_mixed', user_id: 'u_east_1', position: 'mixed_pos', business_unit_id: 'bu_es' });
    h.tables.sys_position.push({ id: 'pos_sales_2', name: 'sales_lead' });
    h.tables.sys_position_permission_set.push({ id: 'b_lead', position_id: 'pos_sales_2', permission_set_id: 'ps_sales' });
  });

  it('refused when the stored position is one whose assignment the delegate could not remove', async () => {
    const reason = /distributes permission set 'finance_admin', which is not in the scope's allowlist/;
    expectScopeViolation(await refusalOf(() => h.gate.assert({
      object: 'sys_user_position', operation: 'delete', options: { where: { id: 'a_mixed' } }, context: h.ctxOf('delegate'),
    })), 'sys_user_position', reason);
    expectScopeViolation(await refusalOf(() => edit('sales_rep')), 'sys_user_position', reason);
  });

  it('CONTROL: between two positions inside the allowlist it is admitted, and a tenant-level administrator makes either edit', async () => {
    await expect(edit('sales_lead', 'a_prev')).resolves.toBeUndefined();
    await expect(edit('sales_rep', 'a_mixed', 'tenant_admin')).resolves.toBeUndefined();
  });
});

describe('[ADR-0105 D8] inviteePending speaks for an insert alone, and one caller passes it', () => {
  it('waives no missing user on an update or a restore', async () => {
    h.tables.sys_user_position.push({ id: 'a_nobody', user_id: null, position: 'sales_rep', business_unit_id: 'bu_es' });
    for (const [operation, write] of [
      ['update', { data: { id: 'a_nobody', reason: 'renewed' } }],
      ['update', { data: { id: 'a_prev', user_id: null } }],
      ['restore', { options: { where: { id: 'a_nobody' } } }],
    ] as const) {
      const err = await refusalOf(() => h.gate.assert(
        { object: 'sys_user_position', operation, context: h.ctxOf('delegate'), ...write }, { inviteePending: true },
      ));
      expectOpaqueDenial(err, 'sys_user_position');
      expect(err.message).toMatch(/the assignment names no target user/);
    }
  });

  it('the invitation-placement service is its only caller', () => {
    const src = dirname(fileURLToPath(import.meta.url));
    const callers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) => /inviteePending\s*:\s*true/.test(readFileSync(join(src, file), 'utf8')));
    expect(callers).toEqual(['invitation-placement.ts']);
  });
});

describe('[ADR-0105 D8] assertUnitPlacement — an invitation that names a unit and no position', () => {
  const place = (unit: string, context: any, gate = h.gate) =>
    gate.assertUnitPlacement(unit, context).then(() => 'admit', (e: any) => [e?.code, e?.status]);
  const DENIED = ['PERMISSION_DENIED', 403];
  const OUTSIDE = ['DELEGATION_SCOPE_VIOLATION', 403];

  /** The harness's units and one of another organization, for an organization administrator of `org_a`. */
  const organizationGate = (sets: any[] = [{ name: 'organization_admin', objects: { '*': { allowRead: true, modifyAllRecords: true } } }]) => {
    h.tables.sys_business_unit.push({ id: 'bu_foreign', name: 'foreign', parent_business_unit_id: null, organization_id: 'org_b' });
    bindTestSecurityCatalog(h.ql, () => catalogFromTables(h.tables));
    return new DelegatedAdminGate({ ql: h.ql, resolveSets: async () => sets });
  };

  it('a tenant-level administrator places into any unit; a caller with no authority into none', async () => {
    expect(await place('bu_west', h.ctxOf('tenant_admin'))).toBe('admit');
    expect(await place('bu_west', h.ctxOf('crud_only'))).toEqual(DENIED);
  });

  it('an organization administrator places into a unit of its organization only', async () => {
    const gate = organizationGate();
    expect(await place('bu_west', h.ctxOf('org_admin'), gate)).toBe('admit');
    expect(await place('bu_foreign', h.ctxOf('org_admin'), gate)).toEqual(DENIED);
    expect(await place('bu_nowhere', h.ctxOf('org_admin'), gate)).toEqual(DENIED);
  });

  it('a delegate places into its own subtree only', async () => {
    expect(await place('bu_es', h.ctxOf('delegate'))).toBe('admit');
    expect(await place('bu_west', h.ctxOf('delegate'))).toEqual(OUTSIDE);
  });

  it.each([['the unit', 'bu_es'], ["the scope's own unit above it", 'bu_east']])(
    'a delegate places nobody once %s is switched off',
    async (_which, off) => {
      h.tables.sys_business_unit.find((u: any) => u.id === off)!.active = false;
      expect(await place('bu_es', h.ctxOf('delegate'))).toEqual(OUTSIDE);
    },
  );

  it('a scope without manageAssignments places nobody', async () => {
    const gate = organizationGate([{ name: 'sub_admin', objects: {}, adminScope: { ...EAST_SCOPE, manageAssignments: false } }]);
    expect(await place('bu_es', h.ctxOf('delegate'), gate)).toEqual(DENIED);
  });

  it('no principal, no unit, or no active organization is refused', async () => {
    expect(await place('bu_es', {})).toEqual(DENIED);
    expect(await place('', h.ctxOf('tenant_admin'))).toEqual(DENIED);
    expect(await place('bu_es', { ...h.ctxOf('delegate'), organizationId: undefined })).toEqual(DENIED);
    expect(await place('bu_es', { ...h.ctxOf('org_admin'), organizationId: undefined }, organizationGate())).toEqual(DENIED);
  });

  it('admits exactly the units the delegable-scope report offers', async () => {
    const offered = (await h.gate.describeDelegableScope(h.SETS.delegate, h.ctxOf('delegate'))).placeableBusinessUnitIds;
    const admitted: string[] = [];
    for (const { id } of h.tables.sys_business_unit) {
      if (await place(id, h.ctxOf('delegate')) === 'admit') admitted.push(id);
    }
    expect(admitted.sort()).toEqual([...offered].sort());
    expect(admitted.length).toBeGreaterThan(0);
  });
});
