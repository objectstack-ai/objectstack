// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// objectstack#41280 — `describePermissionSetReach`: the positions that grant a
// set in force and the distinct people it reaches, read with the resolver's own
// rules (positions held by `heldPositionNames` and the `everyone` anchor, direct
// grants by organization, validity window and the ledger), each person once.

import { afterEach, describe, it, expect } from 'vitest';
import { describePermissionSetReach } from './resolve-authz-context.js';
import { resetPlatformAdminEmailMemo } from './platform-admin.js';
import { bindStaticSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const ALPHA = 'org_alpha';
const BETA = 'org_beta';
const NOW = Date.parse('2026-12-14T12:00:00Z');

function makeQl(tables: Record<string, any[]>) {
  return {
    async find(object: string, opts: any) {
      const rows = tables[object] ?? [];
      const where = opts?.where ?? {};
      const matched = rows.filter((r) =>
        Object.entries(where).every(([k, v]) => {
          if (k.startsWith('$')) throw new Error(`test double: combinator ${k} is not implemented`);
          if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(r[k]);
          if (v === null) return (r[k] ?? null) === null;
          return r[k] === v;
        }),
      );
      return typeof opts?.limit === 'number' ? matched.slice(0, opts.limit) : matched;
    },
  };
}

const definitions = {
  positions: [
    { name: 'everyone', permissionSets: ['member_default'] },
    { name: 'sales_rep', permissionSets: ['crm_sales_user'] },
    { name: 'sales_manager', permissionSets: ['crm_sales_user', 'crm_sales_mgr'] },
  ],
  permissions: [{ name: 'member_default' }, { name: 'crm_sales_user' }, { name: 'crm_sales_mgr' }, { name: 'region_export' }],
};

function rig(extra: Partial<Record<string, any[]>> = {}) {
  return bindStaticSecurityCatalog(
    makeQl({
      sys_member: [
        { user_id: 'u1', organization_id: ALPHA, role: 'member' },
        { user_id: 'u2', organization_id: ALPHA, role: 'member' },
        { user_id: 'u3', organization_id: ALPHA, role: 'member' },
        { user_id: 'u9', organization_id: BETA, role: 'member' },
      ],
      sys_user_position: [
        { user_id: 'u1', position: 'sales_rep', organization_id: ALPHA },
        { user_id: 'u2', position: 'sales_manager', organization_id: ALPHA },
        // u1 holds both positions that grant crm_sales_user: counted once.
        { user_id: 'u1', position: 'sales_manager', organization_id: ALPHA },
        // Expired: grants nothing.
        { user_id: 'u3', position: 'sales_rep', organization_id: ALPHA, valid_until: '2026-12-01T00:00:00Z' },
        // Another organization: not this one's.
        { user_id: 'u9', position: 'sales_rep', organization_id: BETA },
      ],
      sys_user_permission_set: [
        // A direct grant to a person who already holds the set through a position: counted once.
        { user_id: 'u2', permission_set: 'crm_sales_mgr', organization_id: ALPHA, granted_by: 'admin' },
        { user_id: 'u3', permission_set: 'region_export', organization_id: ALPHA, valid_until: '2026-12-31T00:00:00Z', granted_by: 'admin' },
        // Expired direct grant.
        { user_id: 'u1', permission_set: 'region_export', organization_id: ALPHA, valid_until: '2026-12-01T00:00:00Z', granted_by: 'admin' },
        { user_id: 'u9', permission_set: 'region_export', organization_id: BETA, granted_by: 'admin' },
        ...(extra.sys_user_permission_set ?? []),
      ],
      ...(extra.sys_metadata_activation ? { sys_metadata_activation: extra.sys_metadata_activation } : {}),
      ...(extra.sys_user ? { sys_user: extra.sys_user } : {}),
      ...(extra.sys_organization ? { sys_organization: extra.sys_organization } : {}),
    }),
    {
      ...definitions,
      permissions: [...definitions.permissions, { name: 'acme_export', _packageId: 'com.acme.app' }, { name: 'admin_full_access' }],
    },
  );
}

describe('describePermissionSetReach (objectstack#41280)', () => {
  it('inverts the positions that grant each set in force', async () => {
    const reach = await describePermissionSetReach(rig(), ALPHA, { nowMs: NOW });
    expect(reach.positionsBySet.get('crm_sales_user')).toEqual(['sales_rep', 'sales_manager']);
    expect(reach.positionsBySet.get('crm_sales_mgr')).toEqual(['sales_manager']);
    expect(reach.positionsBySet.get('member_default')).toEqual(['everyone']);
    expect(reach.positionsBySet.get('region_export')).toBeUndefined();
  });

  it('counts each person once, by the resolver’s holding and grant rules', async () => {
    const reach = await describePermissionSetReach(rig(), ALPHA, { nowMs: NOW });
    expect(reach.holders?.get('crm_sales_user')).toBe(2); // u1 (twice), u2
    expect(reach.holders?.get('crm_sales_mgr')).toBe(2); // u1 via position, u2 via position and directly
    expect(reach.holders?.get('member_default')).toBe(3); // every active member of ALPHA
    expect(reach.holders?.get('region_export')).toBe(1); // u3 directly; u1's grant expired; u9 is BETA's
    expect(reach.directHolders?.get('crm_sales_mgr')).toBe(1);
    expect(reach.directHolders?.get('region_export')).toBe(1);
    expect(reach.directHolders?.get('crm_sales_user')).toBeUndefined();
  });

  it('serves no count without an active organization, or past a truncated read', async () => {
    const none = await describePermissionSetReach(rig(), undefined, { nowMs: NOW });
    expect(none.holders).toBeNull();
    expect(none.directHolders).toBeNull();
    expect(none.positionsBySet.get('crm_sales_user')).toEqual(['sales_rep', 'sales_manager']);
    const truncated = await describePermissionSetReach(rig(), ALPHA, { nowMs: NOW, limit: 2 });
    expect(truncated.holders).toBeNull();
  });

  it('judges a direct grant by the holder it resolves to, as §6b does', async () => {
    // A grant naming a set no catalog body answers confers nothing: not counted.
    const unresolved = await describePermissionSetReach(
      rig({ sys_user_permission_set: [{ user_id: 'u1', permission_set: 'ghost_set', organization_id: ALPHA, granted_by: 'admin' }] }),
      ALPHA,
      { nowMs: NOW },
    );
    expect(unresolved.holders?.get('ghost_set')).toBeUndefined();
    expect(unresolved.directHolders?.get('ghost_set')).toBeUndefined();

    // A grant with no package column resolves to the package that holds the
    // set; that holder's switch-off is the one asked.
    const grant = { user_id: 'u1', permission_set: 'acme_export', organization_id: ALPHA, granted_by: 'admin' };
    const on = await describePermissionSetReach(rig({ sys_user_permission_set: [grant] }), ALPHA, { nowMs: NOW });
    expect(on.directHolders?.get('acme_export')).toBe(1);
    const off = await describePermissionSetReach(
      rig({
        sys_user_permission_set: [grant],
        sys_metadata_activation: [{ metadata_type: 'permission', name: 'acme_export', package_id: 'com.acme.app', active: false }],
      }),
      ALPHA,
      { nowMs: NOW },
    );
    expect(off.holders?.get('acme_export')).toBeUndefined();
    expect(off.directHolders?.get('acme_export')).toBeUndefined();
  });

  it('withholds a stale-column grant beside a grant bound to the holder it reads, as §6b does', async () => {
    // The column names a package that no longer serves the set: read as a null
    // one, it lands on com.acme.app, the package u1's other grant is bound to.
    const stale = { user_id: 'u1', permission_set: 'acme_export', permission_set_package: 'com.acme.gone', organization_id: ALPHA, granted_by: 'admin' };
    // The bound grant's window is closed: it grants nothing, and the stale grant does not grant in its place.
    const boundClosed = { ...stale, permission_set_package: 'com.acme.app', valid_until: '2026-12-01T00:00:00Z' };
    const withheld = await describePermissionSetReach(rig({ sys_user_permission_set: [stale, boundClosed] }), ALPHA, { nowMs: NOW });
    expect(withheld.holders?.get('acme_export')).toBeUndefined();
    expect(withheld.directHolders?.get('acme_export')).toBeUndefined();
    // CONTROL: beside no bound grant the stale grant reads as before.
    const alone = await describePermissionSetReach(rig({ sys_user_permission_set: [stale] }), ALPHA, { nowMs: NOW });
    expect(alone.directHolders?.get('acme_export')).toBe(1);
  });

  it('counts a grant the platform maintains in the reach, never as a personal exception (objectstack#41281)', async () => {
    const reach = await describePermissionSetReach(
      rig({
        sys_user_permission_set: [
          // Written by the system: `granted_by` null (ADR-0118 D1).
          { user_id: 'u1', permission_set: 'acme_export', organization_id: ALPHA, granted_by: null },
          // The reconcile's marker typed into the reason of a set the reconcile never grants: just text, an exception.
          { user_id: 'u2', permission_set: 'acme_export', organization_id: ALPHA, granted_by: 'u9', reason: 'auto-org-admin-grant: granted from membership grade' },
          // Given by hand: an exception.
          { user_id: 'u3', permission_set: 'acme_export', organization_id: ALPHA, granted_by: 'admin', reason: 'Q4 audit' },
        ],
      }),
      ALPHA,
      { nowMs: NOW },
    );
    expect(reach.holders?.get('acme_export')).toBe(3);
    expect(reach.directHolders?.get('acme_export')).toBe(2);
  });

  describe('exceptionPeople (objectstack#41282)', () => {
    afterEach(() => {
      delete process.env.OS_PLATFORM_OWNER_EMAIL;
      delete process.env.OS_TENANCY_POSTURE;
      resetPlatformAdminEmailMemo();
    });

    it('answers each member a personal exception reaches: held positions and exception sets', async () => {
      const ql = rig({
        sys_user_permission_set: [{ user_id: 'u1', permission_set: 'acme_export', permission_set_package: 'com.acme.app', organization_id: ALPHA, granted_by: null }],
      });
      const { exceptionPeople, directHolders } = await describePermissionSetReach(ql, ALPHA, { nowMs: NOW, exceptionPeople: true });
      // u1's only grant is the platform's: in the reach, never an exception.
      expect([...exceptionPeople!.keys()]).toEqual(['u2', 'u3']);
      expect(exceptionPeople!.get('u2')!.positions).toEqual(expect.arrayContaining(['sales_manager', 'everyone']));
      expect(exceptionPeople!.get('u2')!.sets).toEqual([{ packageId: null, name: 'crm_sales_mgr' }]);
      expect(exceptionPeople!.get('u3')!.positions).not.toContain('sales_rep');
      // The same people directHolders counts, set by set.
      expect(directHolders!.get('crm_sales_mgr')).toBe(1);
      expect(directHolders!.get('region_export')).toBe(1);
    });

    it('leaves out an AI service account and a configured platform administrator', async () => {
      process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@example.com';
      resetPlatformAdminEmailMemo();
      const ql = rig({
        sys_user: [
          { id: 'u2', principal_kind: 'agent' },
          { id: 'u3', email: 'owner@example.com', email_verified: true },
        ],
      });
      const { exceptionPeople } = await describePermissionSetReach(ql, ALPHA, { nowMs: NOW, exceptionPeople: true });
      expect([...exceptionPeople!.keys()]).toEqual([]);
    });

    it('leaves out a holder of an anchoring admin_full_access grant, and only them', async () => {
      process.env.OS_TENANCY_POSTURE = 'single';
      const ql = rig({
        sys_organization: [{ id: ALPHA, slug: 'default' }, { id: BETA, slug: 'beta' }],
        sys_user_permission_set: [
          // u2: the platform's admin_full_access in the Default Organization anchors standing.
          { user_id: 'u2', permission_set: 'admin_full_access', organization_id: ALPHA, granted_by: 'admin' },
          // u3: admin_full_access in another organization anchors nothing — still a person with an exception.
          { user_id: 'u3', permission_set: 'admin_full_access', organization_id: BETA, granted_by: 'admin' },
        ],
      });
      const { exceptionPeople } = await describePermissionSetReach(ql, ALPHA, { nowMs: NOW, exceptionPeople: true });
      expect([...exceptionPeople!.keys()]).toEqual(['u3']);

      // An expired anchoring grant confers no standing either: u2 is counted again.
      const expired = rig({
        sys_organization: [{ id: ALPHA, slug: 'default' }],
        sys_user_permission_set: [
          { user_id: 'u2', permission_set: 'admin_full_access', organization_id: ALPHA, granted_by: 'admin', valid_until: '2026-12-01T00:00:00Z' },
        ],
      });
      const again = await describePermissionSetReach(expired, ALPHA, { nowMs: NOW, exceptionPeople: true });
      expect([...again.exceptionPeople!.keys()]).toEqual(['u2', 'u3']);
    });

    it('is null without an organization, and absent unless asked', async () => {
      const ql = rig();
      expect((await describePermissionSetReach(ql, undefined, { exceptionPeople: true })).exceptionPeople).toBeNull();
      expect('exceptionPeople' in (await describePermissionSetReach(ql, ALPHA, { nowMs: NOW }))).toBe(false);
    });
  });
});
