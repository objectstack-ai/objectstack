// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The delegated-admin gate resolves a scope's business-unit anchor INSIDE the
 * caller's own organization — pinned over a real engine, at the crossing.
 *
 * ## The defect this exists to keep closed
 *
 * `sys_business_unit.name` carries no uniqueness (the object's only unique
 * index is `(code, organization_id)`), so in a single-database multi-org
 * posture — ADR-0105 D1 `group` / `isolated`, which ADR-0132 ships open — two
 * organizations may each hold a unit called `sales`. The gate looked the
 * anchor up by NAME alone under a bare `{ isSystem: true }` context, which
 * carries no tenant: the engine threads a tenant to the driver only when
 * `execCtx.tenantId` is defined, and `SqlDriver.applyTenantScope` returns
 * early without one. So nothing scoped that read, `limit: 1` answered
 * whichever id the driver ordered first, and which organization won was an id
 * ordering.
 *
 * Both directions were wrong at once, and both are pinned below:
 *   - the org A delegate LOST its own subtree (denied inside its own unit);
 *   - the gate APPROVED a delegated write anchored in org B, and
 *     `describeDelegableScope` handed org B's unit ids to the org A caller.
 *
 * ## Why a real engine and a real driver
 *
 * The crossing IS the tenant scoping, so a fake `ql` that ignores `context`
 * cannot exercise it — it would only re-assert this file's own beliefs. Here
 * the ids are ordered so org B's sort first (`bu_0_*` before `bu_a_*`): under
 * the old resolution every assertion below flips, and insertion order makes no
 * difference because the SQL driver's `limit` read is `ORDER BY id ASC`.
 * `delegated-admin-gate.test.ts` pins the complementary half on a fake `ql`
 * that scopes NOTHING — the arm that stands even where a driver has no tenant
 * scoping at all.
 *
 * Harness lineage: `tenant-layer0-verdict-end-to-end.test.ts` (a real
 * `ObjectQL` over a real `SqlDriver` on in-memory SQLite).
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { PermissionSet } from '@objectstack/spec/security';
import { resolveThrownHttpError } from '@objectstack/types';
import { DelegatedAdminGate } from './delegated-admin-gate.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const ORG_A = 'org_a_acme';
/** Deliberately sorts BEFORE every `org_a`/`bu_a` id — the losing side of the defect. */
const ORG_B = 'org_0_globex';

const text = (name: string) => ({ name, type: 'text' as const });
const object = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    organization_id: text('organization_id'),
    ...Object.fromEntries(fields.map((f) => [f, text(f)])),
  },
});

const OBJECTS = [
  object('sys_business_unit', ['name', 'parent_business_unit_id', 'active']),
  object('sys_position', ['name', 'delegatable']),
  object('sys_permission_set', ['name', 'admin_scope']),
  object('sys_position_permission_set', ['position_id', 'permission_set_id']),
  object('sys_user_position', ['user_id', 'position', 'business_unit_id', 'granted_by', 'delegated_from']),
  object('sys_business_unit_member', ['user_id', 'business_unit_id']),
  object('sys_user', ['primary_business_unit_id']),
];

/** The delegate's scope: anchored at the unit NAMED `sales`, subtree included. */
const SALES_SCOPE = {
  businessUnit: 'sales',
  includeSubtree: true,
  manageAssignments: true,
  assignablePermissionSets: ['sales_user'],
};

const DELEGATE_SETS = [
  { name: 'member_default', objects: {} },
  {
    name: 'sales_admin',
    objects: { sys_user_position: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    adminScope: SALES_SCOPE,
  },
] as unknown as PermissionSet[];

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

const sysCtx = (organizationId: string) => ({ isSystem: true, tenantId: organizationId });

async function bootEngine() {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.delegated-admin-cross-organization',
    name: 'Delegated admin cross-organization anchor',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: OBJECTS,
  } as any);
  await engine.syncSchemas();
  engines.push(engine);
  return engine;
}

/**
 * One organization's slice of the fixture: a unit named `sales` with one
 * child, a `sales_rep` position distributing the allowlisted `sales_user`
 * set, and one member. `idPrefix` decides how this organization's ids sort.
 */
async function seedOrganization(engine: ObjectQL, organizationId: string, idPrefix: string) {
  const ctx = sysCtx(organizationId);
  const ids = {
    sales: `bu_${idPrefix}_sales`,
    salesEast: `bu_${idPrefix}_sales_east`,
    position: `pos_${idPrefix}_sales_rep`,
    set: `ps_${idPrefix}_sales_user`,
    user: `usr_${idPrefix}_member`,
  };
  await engine.insert('sys_business_unit', [
    { id: ids.sales, name: 'sales', parent_business_unit_id: null },
    { id: ids.salesEast, name: 'sales_east', parent_business_unit_id: ids.sales },
  ], { context: ctx } as any);
  await engine.insert('sys_position', [{ id: ids.position, name: 'sales_rep' }], { context: ctx } as any);
  await engine.insert('sys_permission_set', [{ id: ids.set, name: 'sales_user' }], { context: ctx } as any);
  await engine.insert('sys_position_permission_set', [
    { id: `bind_${idPrefix}`, position_id: ids.position, permission_set_id: ids.set },
  ], { context: ctx } as any);
  await engine.insert('sys_user', [{ id: ids.user, primary_business_unit_id: ids.salesEast }], { context: ctx } as any);
  await engine.insert('sys_business_unit_member', [
    { id: `mem_${idPrefix}`, user_id: ids.user, business_unit_id: ids.salesEast },
  ], { context: ctx } as any);
  return ids;
}

function gateOn(engine: ObjectQL) {
  // [ADR-0131 D3] The gate reads a position's sets from the catalog, one per deployment.
  bindTestSecurityCatalog(engine, {
    positions: [{ name: 'sales_rep', permissionSets: ['sales_user'] }],
    permissions: [{ name: 'sales_user' }],
  });
  return new DelegatedAdminGate({
    ql: engine,
    resolveSets: async (context: any) => (context?.principal === 'delegate' ? DELEGATE_SETS : []),
  });
}

/** The org A delegate's own execution context, as a transport would carry it. */
const delegateCtx = (organizationId: string) => ({
  principal: 'delegate',
  userId: 'usr_delegate',
  tenantId: organizationId,
  positions: ['sales_admin'],
});

const assignInto = (gate: DelegatedAdminGate, organizationId: string, businessUnitId: string, userId: string) =>
  gate.assert({
    object: 'sys_user_position',
    operation: 'insert',
    data: { user_id: userId, position: 'sales_rep', business_unit_id: businessUnitId },
    context: delegateCtx(organizationId),
  });

describe('DelegatedAdminGate — a scope anchor never crosses an organization', () => {
  it('ground truth: two organizations each hold a unit named `sales`, and org B sorts first', async () => {
    const engine = await bootEngine();
    const b = await seedOrganization(engine, ORG_B, '0');
    const a = await seedOrganization(engine, ORG_A, 'a');

    // Read past every scope: the population the by-name read chose from.
    const driver: any = (engine as any).getDriver('sys_business_unit');
    const raw = await driver.knex('sys_business_unit').where({ name: 'sales' }).orderBy('id', 'asc');
    expect(raw.map((r: any) => r.id)).toEqual([b.sales, a.sales]);
    expect(raw.map((r: any) => r.organization_id)).toEqual([ORG_B, ORG_A]);
  });

  it('the org A delegate KEEPS its own subtree — a write inside org A `sales` is approved', async () => {
    const engine = await bootEngine();
    await seedOrganization(engine, ORG_B, '0');
    const a = await seedOrganization(engine, ORG_A, 'a');
    const gate = gateOn(engine);

    await expect(assignInto(gate, ORG_A, a.salesEast, a.user)).resolves.toBeUndefined();
  });

  it('the org A delegate cannot reach org B — a write anchored in the other organization is REFUSED', async () => {
    const engine = await bootEngine();
    const b = await seedOrganization(engine, ORG_B, '0');
    await seedOrganization(engine, ORG_A, 'a');
    const gate = gateOn(engine);

    await expect(assignInto(gate, ORG_A, b.salesEast, b.user)).rejects.toThrow(
      /outside the delegated subtree/,
    );
  });

  it('describeDelegableScope names the caller\'s own units and NOTHING of the other organization', async () => {
    const engine = await bootEngine();
    const b = await seedOrganization(engine, ORG_B, '0');
    const a = await seedOrganization(engine, ORG_A, 'a');
    const gate = gateOn(engine);

    const report = await gate.describeDelegableScope(DELEGATE_SETS, delegateCtx(ORG_A));

    expect([...report.placeableBusinessUnitIds].sort()).toEqual([a.sales, a.salesEast].sort());
    expect(report.scopes).toHaveLength(1);
    expect([...report.scopes[0].businessUnitIds].sort()).toEqual([a.sales, a.salesEast].sort());
    // The refusal, stated as absence: no org B id appears anywhere in the report.
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(b.sales);
    expect(serialized).not.toContain(b.salesEast);
  });

  it('a tenant admin is unconstrained INSIDE its organization, never across organizations', async () => {
    const engine = await bootEngine();
    const b = await seedOrganization(engine, ORG_B, '0');
    const a = await seedOrganization(engine, ORG_A, 'a');
    const gate = new DelegatedAdminGate({
      ql: engine,
      resolveSets: async () => [
        { name: 'admin_full', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
      ] as unknown as PermissionSet[],
    });

    const report = await gate.describeDelegableScope([
      { name: 'admin_full', objects: { '*': { allowRead: true, modifyAllRecords: true } } },
    ] as unknown as PermissionSet[], { userId: 'usr_admin', tenantId: ORG_A });

    expect(report.isTenantAdmin).toBe(true);
    expect([...report.placeableBusinessUnitIds].sort()).toEqual([a.sales, a.salesEast].sort());
    expect(report.placeableBusinessUnitIds).not.toContain(b.sales);
  });

  // ── Controls: the assertions above must be able to fail, and a context
  //    that names no organization holds nothing. ──────────────────────────
  it('control (dark) — one organization holding `sales` resolves it, and the in-org write is approved', async () => {
    const engine = await bootEngine();
    const a = await seedOrganization(engine, ORG_A, 'a');
    const gate = gateOn(engine);

    const report = await gate.describeDelegableScope(DELEGATE_SETS, delegateCtx(ORG_A));
    expect([...report.placeableBusinessUnitIds].sort()).toEqual([a.sales, a.salesEast].sort());
    await expect(assignInto(gate, ORG_A, a.salesEast, a.user)).resolves.toBeUndefined();
  });

  it('control (firing) — an anchor naming no unit in the caller\'s organization approves nothing', async () => {
    const engine = await bootEngine();
    const a = await seedOrganization(engine, ORG_A, 'a');
    const gate = new DelegatedAdminGate({
      ql: engine,
      resolveSets: async (context: any) =>
        context?.principal === 'delegate'
          ? ([{ name: 'sales_admin', objects: {}, adminScope: { ...SALES_SCOPE, businessUnit: 'no_such_unit' } }] as unknown as PermissionSet[])
          : [],
    });

    const refusal: any = await assignInto(gate, ORG_A, a.salesEast, a.user).then(() => null, (e) => e);
    expect(refusal, 'expected a refusal').not.toBeNull();
    const r = resolveThrownHttpError(refusal);
    expect([r.status, r.code], refusal.message).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
  });

  it('a context that names no organization holds nothing: no scope, no placeable unit, and its write is refused naming the missing active organization', async () => {
    const engine = await bootEngine();
    const b = await seedOrganization(engine, ORG_B, '0');
    const a = await seedOrganization(engine, ORG_A, 'a');
    const gate = gateOn(engine);
    const noOrganization = { principal: 'delegate', userId: 'usr_delegate', positions: ['sales_admin'] };

    // A context that names no organization holds nothing (ADR-0123 D2).
    const report = await gate.describeDelegableScope(DELEGATE_SETS, noOrganization);
    expect(report).toEqual({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [], removableAssignments: [] });
    for (const [unit, user] of [[a.salesEast, a.user], [b.salesEast, b.user]]) {
      const refusal: any = await gate.assert({
        object: 'sys_user_position',
        operation: 'insert',
        data: { user_id: user, position: 'sales_rep', business_unit_id: unit },
        context: noOrganization,
      }).then(() => null, (e) => e);
      expect(refusal, `${unit}: expected a refusal`).not.toBeNull();
      const r = resolveThrownHttpError(refusal);
      expect([r.status, r.code], `${unit}: ${refusal.message}`).toEqual([403, 'PERMISSION_DENIED']);
      expect(String(refusal.message)).toMatch(/no active organization/);
    }
    // CONTROL: the same delegate, naming its organization, keeps its own subtree.
    await expect(assignInto(gate, ORG_A, a.salesEast, a.user)).resolves.toBeUndefined();
  });
});

// ── A scope's unit name is ONE unit of the organization ──────────────────────
describe("DelegatedAdminGate — a delegated scope covers units only where its name is one unit of the organization", () => {
  /** The wire answer of a refused write; fails when the write is admitted. */
  const refusalOf = async (run: () => Promise<unknown>) => {
    const refusal: any = await run().then(() => null, (e) => e);
    expect(refusal, 'expected a refusal').not.toBeNull();
    const { status, code } = resolveThrownHttpError(refusal);
    return { answer: [status, code], message: String(refusal.message) };
  };
  const SCOPE_VIOLATION = [403, 'DELEGATION_SCOPE_VIOLATION'];

  /** Org A's slice plus `rows` in org A, its stored assignment, and a gate whose scope sets `includeSubtree`. */
  async function rig(includeSubtree: boolean, rows: Array<Record<string, unknown>>) {
    const engine = await bootEngine();
    const a = await seedOrganization(engine, ORG_A, 'a');
    const ctx = { context: sysCtx(ORG_A) } as any;
    if (rows.length) await engine.insert('sys_business_unit', rows, ctx);
    // The member sits in the root itself, so a scope without its subtree covers it too.
    await engine.insert('sys_business_unit_member', [{ id: 'mem_a_root', user_id: a.user, business_unit_id: a.sales }], ctx);
    await engine.insert('sys_user_position', [
      { id: 'up_a', user_id: a.user, position: 'sales_rep', business_unit_id: a.sales },
    ], ctx);
    gateOn(engine); // binds the catalog
    const sets = [{ ...DELEGATE_SETS[1], adminScope: { ...SALES_SCOPE, includeSubtree } }] as unknown as PermissionSet[];
    const gate = new DelegatedAdminGate({ ql: engine, resolveSets: async () => sets });
    const context = delegateCtx(ORG_A);
    const writes: Array<[string, () => Promise<unknown>]> = [
      ...[a.sales, ...rows.map((r) => String(r.id))].map((unit): [string, () => Promise<unknown>] =>
        [`assignment insert at ${unit}`, () => assignInto(gate, ORG_A, unit, a.user)]),
      ['assignment delete', () => gate.assert({
        object: 'sys_user_position', operation: 'delete', options: { where: { id: 'up_a' } }, context,
      })],
      ['direct grant', () => gate.assert({
        object: 'sys_user_permission_set', operation: 'insert', data: { user_id: a.user, permission_set: 'sales_user' }, context,
      })],
    ];
    const covered = async () => {
      const report = await gate.describeDelegableScope(sets, context);
      expect(report.scopes).toHaveLength(1);
      return {
        scope: [...report.scopes[0].businessUnitIds].sort(),
        placeable: [...report.placeableBusinessUnitIds].sort(),
        unitRead: [...await gate.scopedBusinessUnitIds(sets, context)].sort(),
        user: await gate.scopesCoverUser(sets, a.user, context),
      };
    };
    return { engine, a, ctx, writes, covered };
  }
  const NOTHING = { scope: [], placeable: [], unitRead: [], user: false };

  for (const includeSubtree of [true, false]) {
    describe(`includeSubtree: ${includeSubtree}`, () => {
      for (const [label, second] of [
        ['an active unit', { active: 'true' }],
        ['an inactive unit', { active: 'false' }],
      ] as const) {
        it(`a name two units of the organization hold covers nothing: every write is refused and no unit or user is covered (the second is ${label})`, async () => {
          const { writes, covered } = await rig(includeSubtree, [
            { id: 'bu_a_sales_2', name: 'sales', parent_business_unit_id: null, ...second },
          ]);
          for (const [write, run] of writes) expect((await refusalOf(run)).answer, write).toEqual(SCOPE_VIOLATION);
          expect(await covered()).toEqual(NOTHING);
        });
      }

      it('a name one unit of the organization holds covers it, whatever units of other organizations share the name', async () => {
        const { engine, a, writes, covered } = await rig(includeSubtree, []);
        await engine.insert('sys_business_unit', [1, 2, 3].map((n) => (
          { id: `bu_0_sales_${n}`, name: 'sales', parent_business_unit_id: null }
        )), { context: sysCtx(ORG_B) } as any);
        for (const [write, run] of writes) await expect(run(), write).resolves.toBeUndefined();
        const units = includeSubtree ? [a.sales, a.salesEast].sort() : [a.sales];
        expect(await covered()).toEqual({ scope: units, placeable: units, unitRead: units, user: true });
      });

      it('giving the two units different names makes the scope cover its unit again', async () => {
        const { engine, ctx, writes, covered } = await rig(includeSubtree, [
          { id: 'bu_a_sales_2', name: 'sales', parent_business_unit_id: null },
        ]);
        expect(await covered()).toEqual(NOTHING);
        await engine.update('sys_business_unit', { id: 'bu_a_sales_2', name: 'sales_north' }, ctx);
        expect((await covered()).user).toBe(true);
        for (const [write, run] of writes) {
          if (write.endsWith('bu_a_sales_2')) expect((await refusalOf(run)).answer, write).toEqual(SCOPE_VIOLATION);
          else await expect(run(), write).resolves.toBeUndefined();
        }
      });
    });
  }

  it('a scope that covers no unit answers one reason, whether no unit or several hold its name, and it is not the reason of a scope that covers one', async () => {
    const several = await rig(true, [{ id: 'bu_a_sales_2', name: 'sales', parent_business_unit_id: null }]);
    const none = await rig(true, []);
    await none.engine.update('sys_business_unit', { id: none.a.sales, name: 'sales_north' }, none.ctx);
    const one = await rig(true, []);
    // The same write in each: an insert at a unit no scope covers.
    const outside = async (r: Awaited<ReturnType<typeof rig>>) => {
      await r.engine.insert('sys_business_unit', [{ id: 'bu_a_other', name: 'other', parent_business_unit_id: null }], r.ctx);
      const gate = new DelegatedAdminGate({ ql: r.engine, resolveSets: async () => DELEGATE_SETS });
      return refusalOf(() => assignInto(gate, ORG_A, 'bu_a_other', r.a.user));
    };
    const [forSeveral, forNone, forOne] = [await outside(several), await outside(none), await outside(one)];
    for (const r of [forSeveral, forNone, forOne]) expect(r.answer).toEqual(SCOPE_VIOLATION);
    expect(forSeveral.message).toBe(forNone.message);
    expect(forSeveral.message).toContain("'sales'");
    expect(forSeveral.message).not.toBe(forOne.message);
  });
});
