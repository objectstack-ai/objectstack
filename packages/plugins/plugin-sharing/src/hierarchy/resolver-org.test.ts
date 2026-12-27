// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [Defense in depth] The resolver weaves the
// caller's `organizationId` into every hierarchy lookup that carries an
// `organization_id` column (`sys_user_position`, `sys_business_unit`) and
// screens membership-derived seed units against it, so the OWNER SET itself is
// tenant-correct — cross-tenant BUs, positions, and members never enter it,
// rather than relying on the caller's Layer-0 filter (inert for org-less
// objects). These tests pin that isolation across two tenants.
//
// [#5852] `inOrg()` used to hand-build `{ userId,
// organizationId }`; it now delegates to the shared contract-conforming producer
// fixture, so these tenant-weaving assertions and the fail-closed suite agree on
// exactly one definition of "the shape a producer sends".
import { describe, it, expect } from 'vitest';
import { HierarchyScopeResolver, type ResolverEngine } from './resolver.js';
import { walledProducerContext } from './producer-context.fixture.js';

// Two tenants, orgA & orgB.
//   BUs (sys_business_unit, HAS organization_id):
//     a1(orgA, root) ⊃ a2(orgA);  am(orgA);  af(orgA);  b1(orgB, root)
//   Membership (sys_business_unit_member, NO org column):
//     alice ∈ {a1, b1}   carol ∈ a1   bob ∈ a2
//     erin  ∈ {am, b1}   dave ∈ b1    frank ∈ af   gwen ∈ af
//   Positions (sys_user_position, HAS organization_id) — the ANCHORS:
//     alice → a1 @orgA   alice → b1 @orgB   frank → b1 @orgB (orgB-only anchor)
//   Manager chain (sys_user, NO org column): bob → alice.
function engine(): ResolverEngine {
  const units = [
    { id: 'a1', parent_business_unit_id: null, organization_id: 'orgA' },
    { id: 'a2', parent_business_unit_id: 'a1', organization_id: 'orgA' },
    { id: 'am', parent_business_unit_id: null, organization_id: 'orgA' },
    { id: 'af', parent_business_unit_id: null, organization_id: 'orgA' },
    { id: 'b1', parent_business_unit_id: null, organization_id: 'orgB' },
  ];
  const members = [
    { business_unit_id: 'a1', user_id: 'alice' },
    { business_unit_id: 'b1', user_id: 'alice' }, // cross-tenant membership
    { business_unit_id: 'a1', user_id: 'carol' },
    { business_unit_id: 'a2', user_id: 'bob' },
    { business_unit_id: 'am', user_id: 'erin' },
    { business_unit_id: 'b1', user_id: 'erin' }, // cross-tenant membership, no position
    { business_unit_id: 'b1', user_id: 'dave' },
    { business_unit_id: 'af', user_id: 'frank' },
    { business_unit_id: 'af', user_id: 'gwen' },
  ];
  const positions = [
    { user_id: 'alice', business_unit_id: 'a1', organization_id: 'orgA', valid_from: null, valid_until: null },
    { user_id: 'alice', business_unit_id: 'b1', organization_id: 'orgB', valid_from: null, valid_until: null },
    { user_id: 'frank', business_unit_id: 'b1', organization_id: 'orgB', valid_from: null, valid_until: null },
  ];
  const users = [
    { id: 'alice', manager_id: null },
    { id: 'bob', manager_id: 'alice' },
  ];
  // Organization membership (sys_member) — the evidence `own_and_reports` is
  // screened by. alice is a genuine multi-org member; bob
  // belongs to orgA only, which is what makes the manager chain resolve
  // DIFFERENTLY per tenant below instead of "by identity" in both.
  const memberships = [
    { user_id: 'alice', organization_id: 'orgA' },
    { user_id: 'alice', organization_id: 'orgB' },
    { user_id: 'bob', organization_id: 'orgA' },
  ];
  const inOf = (w: any, k: string) => w?.[k]?.$in as string[] | undefined;
  return {
    async find(object, query) {
      const w: any = (query as any)?.where ?? {};
      const org = w.organization_id as string | undefined;
      if (object === 'sys_business_unit') {
        const idIn = inOf(w, 'id');
        const parentIn = inOf(w, 'parent_business_unit_id');
        return units.filter((u) => {
          if (org != null && u.organization_id !== org) return false;
          if (idIn) return idIn.includes(u.id);
          if (parentIn) return parentIn.includes(u.parent_business_unit_id as any);
          return true;
        });
      }
      if (object === 'sys_business_unit_member') {
        if (w.user_id) return members.filter((m) => m.user_id === w.user_id);
        const f = inOf(w, 'business_unit_id');
        return members.filter((m) => (f ? f.includes(m.business_unit_id) : true));
      }
      if (object === 'sys_user_position') {
        return positions.filter((p) => p.user_id === w.user_id && (org == null || p.organization_id === org));
      }
      if (object === 'sys_user') {
        const f = inOf(w, 'manager_id');
        return users.filter((u) => (f ? f.includes(u.manager_id as any) : true));
      }
      if (object === 'sys_member') {
        const f = inOf(w, 'user_id');
        return memberships.filter((m) => (f ? f.includes(m.user_id) : true));
      }
      return [];
    },
  };
}

// Two real tenants with `organization_id` on every BU and position ⇒ a wall IS in
// force, which ADR-0105 D1 spells `isolated` (`single` would be a contradiction:
// it means there is no organization dimension at all). `posture` is REQUIRED on
// `HierarchyScopeContext` since #6139; these cases are the walled half
// of that contract, and the fail-closed obligation they belong to is what closed
// the #5852 cross-organization leak.
const inOrg = (u: string, org: string) => walledProducerContext(u, org, 'isolated');

describe('resolver tenant weaving — cross-org BUs / positions / members never enter the owner set', () => {
  const r = new HierarchyScopeResolver(engine());

  it('unit: anchored to the in-org BU only; the caller’s other-org anchor and cross-tenant membership are excluded', async () => {
    // alice anchors to a1 @orgA (her b1 @orgB anchor is filtered out), and her
    // cross-tenant b1 membership never contributes → only a1 co-members.
    expect((await r.resolveOwnerIds(inOrg('alice', 'orgA'), 'unit')).sort()).toEqual(['alice', 'carol']);
  });

  it('unit_and_below: subtree stays inside the tenant org chart', async () => {
    // a1 subtree = a1 + a2 (both orgA) → alice, carol, bob. b1 (orgB) excluded.
    expect((await r.resolveOwnerIds(inOrg('alice', 'orgA'), 'unit_and_below')).sort()).toEqual(['alice', 'bob', 'carol']);
  });

  it('membership fallback is tenant-screened: cross-tenant member BU is dropped before expansion', async () => {
    // erin has no position → membership = {am, b1}; only am (orgA) survives the
    // org screen → erin sees am co-members only, never dave (b1 @orgB).
    expect((await r.resolveOwnerIds(inOrg('erin', 'orgA'), 'unit')).sort()).toEqual(['erin']);
    expect(await r.resolveOwnerIds(inOrg('erin', 'orgA'), 'unit')).not.toContain('dave');
  });

  it('an other-org anchor does NOT suppress the in-org membership fallback', async () => {
    // frank is anchored ONLY in orgB (→ b1). In orgA context his anchor set is
    // empty, so he correctly falls back to his orgA membership (af) instead of
    // being stripped to owner-only — the load-bearing reason positions are
    // org-filtered.
    expect((await r.resolveOwnerIds(inOrg('frank', 'orgA'), 'unit')).sort()).toEqual(['frank', 'gwen']);
  });

  it('per-tenant symmetry: the same user resolves a DIFFERENT, in-tenant set in orgB', async () => {
    // alice in orgB anchors to b1 → b1 members {alice, dave, erin}; a1 excluded.
    expect((await r.resolveOwnerIds(inOrg('alice', 'orgB'), 'unit')).sort()).toEqual(['alice', 'dave', 'erin']);
  });

  // This case used to assert the opposite — "own_and_reports is
  // identity-based (sys_user has no org column) — unaffected by tenant", the
  // same two ids under both orgs. That was the widening, pinned as intent: one
  // cross-organization `manager_id` row put the other tenant's users into the
  // owner set. `sys_user` still has no org column; the org-membership fact lives
  // in `sys_member`, and the chain is screened against it per frontier.
  it('own_and_reports is tenant-screened: the chain resolves DIFFERENTLY per tenant', async () => {
    // In orgA, bob (∈ orgA) is alice's report as before.
    expect((await r.resolveOwnerIds(inOrg('alice', 'orgA'), 'own_and_reports')).sort()).toEqual(['alice', 'bob']);
    // In orgB, alice is a legitimate member too — but bob is provably outside
    // orgB, so her orgB owner set must not reach him.
    expect((await r.resolveOwnerIds(inOrg('alice', 'orgB'), 'own_and_reports')).sort()).toEqual(['alice']);
  });
});

describe('resolver tenant weaving — cache determinism holds (org already in cache key)', () => {
  it('cached result equals the uncached result for every user/scope in each org', async () => {
    const cached = new HierarchyScopeResolver(engine());
    const uncached = new HierarchyScopeResolver(engine(), { cache: false });
    for (const org of ['orgA', 'orgB']) {
      for (const scope of ['unit', 'unit_and_below', 'own_and_reports'] as const) {
        for (const u of ['alice', 'carol', 'bob', 'erin', 'dave', 'frank', 'gwen', 'nobody']) {
          const a = (await cached.resolveOwnerIds(inOrg(u, org), scope)).sort();
          const b = (await uncached.resolveOwnerIds(inOrg(u, org), scope)).sort();
          expect(a, `${u}/${scope}/${org}`).toEqual(b);
          const a2 = (await cached.resolveOwnerIds(inOrg(u, org), scope)).sort(); // hit path
          expect(a2, `${u}/${scope}/${org} (hit)`).toEqual(b);
        }
      }
    }
  });

  it('the same user in different orgs never shares an owner set (org-keyed)', async () => {
    const r = new HierarchyScopeResolver(engine());
    const a = (await r.resolveOwnerIds(inOrg('alice', 'orgA'), 'unit')).sort();
    const b = (await r.resolveOwnerIds(inOrg('alice', 'orgB'), 'unit')).sort();
    expect(a).toEqual(['alice', 'carol']);
    expect(b).toEqual(['alice', 'dave', 'erin']);
  });
});
