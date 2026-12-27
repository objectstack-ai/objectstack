// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0090 Addendum — assignment-level BU anchor] `unit` / `unit_and_below`
// anchor to the caller's non-null `sys_user_position.business_unit_id` (union
// across currently-valid assignments), PREFERRING that over raw
// `sys_business_unit_member` membership, and FALLING BACK to membership when the
// caller has no valid anchored assignment. These tests pin that behavior — the
// anchoring source, the fallback (no-regression), multi-position union, validity
// fail-closed, and cache consistency.
//
// [#5852] Contexts here were hand-built `{ userId }` with
// no organization — a shape the runtime never emits. They now come from the
// contract-conforming producer fixture, and the fixture BUs / positions carry the
// `organization_id` the resolver's tenant predicate selects on. Anchor semantics
// are unchanged; only the feed is now realistic.
import { describe, it, expect } from 'vitest';
import { HierarchyScopeResolver, type ResolverEngine } from './resolver.js';
import { walledProducerContext } from './producer-context.fixture.js';

const ORG = 'org_anchor';

// Fixed clock so validity windows are deterministic.
const NOW = Date.parse('2026-07-15T00:00:00Z');
const PAST = '2000-01-01T00:00:00Z';
const FUTURE = '2999-01-01T00:00:00Z';

// Org:
//   region ⊃ team;  proj, other, and per-user singleton BUs are standalone.
// Membership (sys_business_unit_member):
//   alice ∈ {region, proj}   carol ∈ region   erin ∈ proj
//   bob ∈ team   dave ∈ other
//   frank ∈ bu_frank   ivan ∈ bu_ivan   henry ∈ bu_henry   karl ∈ bu_karl
// Positions (sys_user_position) — the ANCHORS:
//   alice → region (valid)
//   grace → team + other (two valid rows → union; grace is a member of nothing)
//   ivan  → null anchor (unanchored row → fallback to membership)
//   henry → region but EXPIRED (valid_until in the past → fail closed → fallback)
//   karl  → region but NOT-YET-ACTIVE (valid_from in the future → fallback)
//   frank → no position row at all (→ fallback)
// Manager chain (sys_user.manager_id): bob → alice.
function engine(): ResolverEngine {
  const units = [
    { id: 'region', parent_business_unit_id: null, organization_id: ORG },
    { id: 'team', parent_business_unit_id: 'region', organization_id: ORG },
    { id: 'proj', parent_business_unit_id: null, organization_id: ORG },
    { id: 'other', parent_business_unit_id: null, organization_id: ORG },
    { id: 'bu_frank', parent_business_unit_id: null, organization_id: ORG },
    { id: 'bu_ivan', parent_business_unit_id: null, organization_id: ORG },
    { id: 'bu_henry', parent_business_unit_id: null, organization_id: ORG },
    { id: 'bu_karl', parent_business_unit_id: null, organization_id: ORG },
  ];
  const members = [
    { business_unit_id: 'region', user_id: 'alice' },
    { business_unit_id: 'proj', user_id: 'alice' },
    { business_unit_id: 'region', user_id: 'carol' },
    { business_unit_id: 'proj', user_id: 'erin' },
    { business_unit_id: 'team', user_id: 'bob' },
    { business_unit_id: 'other', user_id: 'dave' },
    { business_unit_id: 'bu_frank', user_id: 'frank' },
    { business_unit_id: 'bu_ivan', user_id: 'ivan' },
    { business_unit_id: 'bu_henry', user_id: 'henry' },
    { business_unit_id: 'bu_karl', user_id: 'karl' },
  ];
  const positions = [
    { user_id: 'alice', business_unit_id: 'region', organization_id: ORG, valid_from: null, valid_until: null },
    { user_id: 'grace', business_unit_id: 'team', organization_id: ORG, valid_from: null, valid_until: null },
    { user_id: 'grace', business_unit_id: 'other', organization_id: ORG, valid_from: null, valid_until: null },
    { user_id: 'ivan', business_unit_id: null, organization_id: ORG, valid_from: null, valid_until: null },
    { user_id: 'henry', business_unit_id: 'region', organization_id: ORG, valid_from: null, valid_until: PAST },
    { user_id: 'karl', business_unit_id: 'region', organization_id: ORG, valid_from: FUTURE, valid_until: null },
  ];
  const users = [
    { id: 'alice', manager_id: null }, { id: 'bob', manager_id: 'alice' },
  ];
  const inOf = (w: any, k: string) => w?.[k]?.$in as string[] | undefined;
  return {
    async find(object, query) {
      const w: any = (query as any)?.where ?? {};
      if (object === 'sys_business_unit') {
        // Honour org + `id: {$in}`: the resolver sends both on every lookup now.
        const org = w.organization_id as string | undefined;
        const idIn = inOf(w, 'id');
        const parentIn = inOf(w, 'parent_business_unit_id');
        return units.filter((u) => {
          if (org !== undefined && u.organization_id !== org) return false;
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
        const org = w.organization_id as string | undefined;
        return positions.filter((p) => p.user_id === w.user_id && (org === undefined || p.organization_id === org));
      }
      if (object === 'sys_user') {
        const f = inOf(w, 'manager_id');
        return users.filter((u) => (f ? f.includes(u.manager_id as any) : true));
      }
      return [];
    },
  };
}

const opts = { now: () => NOW } as const;
// The bench stamps `organization_id: ORG` on every BU and position, so the feed
// is the walled one: a wall is in force and the authoritative org is supplied.
// (`posture` is REQUIRED on `HierarchyScopeContext` since #6139 — the
// fact that says what a `null` org would MEAN. Nothing here is null.)
const ctx = (u: string) => walledProducerContext(u, ORG);

describe('anchor: unit / unit_and_below prefer sys_user_position.business_unit_id', () => {
  const r = new HierarchyScopeResolver(engine(), opts);

  it('anchored user narrows to the ANCHOR BU, excluding a co-membership BU', async () => {
    // alice ∈ {region, proj} but is anchored to region → sees region co-members
    // only; erin (proj) is NOT visible even though alice shares the proj BU.
    expect((await r.resolveOwnerIds(ctx('alice'), 'unit')).sort()).toEqual(['alice', 'carol']);
  });

  it('anchored unit_and_below descends from the ANCHOR BU subtree', async () => {
    // region subtree = region + team → alice, carol (region) + bob (team); proj excluded.
    expect((await r.resolveOwnerIds(ctx('alice'), 'unit_and_below')).sort()).toEqual(['alice', 'bob', 'carol']);
  });

  it('multi-position anchors take the UNION of every valid anchor BU', async () => {
    // grace holds two positions (team, other); anchors to both → union of members.
    expect((await r.resolveOwnerIds(ctx('grace'), 'unit')).sort()).toEqual(['bob', 'dave', 'grace']);
    // unit_and_below: team & other have no children → same union.
    expect((await r.resolveOwnerIds(ctx('grace'), 'unit_and_below')).sort()).toEqual(['bob', 'dave', 'grace']);
  });
});

describe('anchor fallback: no valid anchored assignment → membership (no regression)', () => {
  const r = new HierarchyScopeResolver(engine(), opts);

  it('a user with NO position row falls back to membership', async () => {
    expect((await r.resolveOwnerIds(ctx('frank'), 'unit')).sort()).toEqual(['frank']);
  });

  it('a position row with a NULL anchor does not anchor → membership fallback', async () => {
    expect((await r.resolveOwnerIds(ctx('ivan'), 'unit')).sort()).toEqual(['ivan']);
  });

  it('an EXPIRED anchor fails closed → membership fallback (not the stale region depth)', async () => {
    // henry's region anchor expired; had we honored it, henry.unit would be region
    // members [alice, carol]. Fail-closed validity means henry falls back to his
    // own BU → [henry].
    expect((await r.resolveOwnerIds(ctx('henry'), 'unit')).sort()).toEqual(['henry']);
  });

  it('a NOT-YET-ACTIVE anchor fails closed → membership fallback', async () => {
    expect((await r.resolveOwnerIds(ctx('karl'), 'unit')).sort()).toEqual(['karl']);
  });
});

describe('anchor does not touch own_and_reports (manager chain only)', () => {
  const r = new HierarchyScopeResolver(engine(), opts);
  it('own_and_reports ignores position anchors entirely', async () => {
    expect((await r.resolveOwnerIds(ctx('alice'), 'own_and_reports')).sort()).toEqual(['alice', 'bob']);
  });
});

describe('anchor: cache never changes the resolved set', () => {
  it('cached result equals the uncached result for anchored + fallback users', async () => {
    const cached = new HierarchyScopeResolver(engine(), opts);
    const uncached = new HierarchyScopeResolver(engine(), { ...opts, cache: false });
    const c = (u: string) => walledProducerContext(u, ORG);
    for (const scope of ['unit', 'unit_and_below', 'own_and_reports'] as const) {
      for (const u of ['alice', 'grace', 'frank', 'ivan', 'henry', 'karl', 'nobody']) {
        const a = (await cached.resolveOwnerIds(c(u), scope)).sort();
        const b = (await uncached.resolveOwnerIds(c(u), scope)).sort();
        expect(a, `${u}/${scope}`).toEqual(b);
        const a2 = (await cached.resolveOwnerIds(c(u), scope)).sort(); // hit path
        expect(a2, `${u}/${scope} (hit)`).toEqual(b);
      }
    }
  });
});
