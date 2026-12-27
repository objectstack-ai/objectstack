// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#5852] These cases used to feed `{ userId }` with no
// organization at all — a shape the runtime never produces, and the reason a
// live cross-organization escalation stayed green through this whole file. They
// now feed the shapes the RUNTIME produces (see producer-context.fixture.ts),
// and the fixture BUs carry the `organization_id` the resolver's tenant
// predicate selects on.
//
// [#6139] The depth matrix runs under BOTH verdicts the contract lets
// widen — `single` + null org (the org-less deployment, where `null` names the
// one implicit tenant) and a walled posture with the authoritative org supplied.
// Identical expectations under both is the point: the posture gate decides
// WHETHER the walk happens, never what it computes. The one shape that is NOT a
// variant of these cases is a WALLED posture with no org — that is a refusal,
// pinned in resolver-fail-closed.test.ts.
import { describe, it, expect } from 'vitest';
import { HierarchyScopeResolver, OwnerScopeCache, type ResolverEngine } from './resolver.js';
import { singlePostureContext, walledProducerContext } from './producer-context.fixture.js';

const ORG = 'org_main';
const ORG2 = 'org_other';

// Fixture org (all of ORG): region(parent) ⊃ team(child); sibling = other.
// alice,carol ∈ region; bob ∈ team; dave ∈ other. manager chain: alice→{bob}.
function engine(): ResolverEngine {
  const units = [
    { id: 'region', parent_business_unit_id: null, organization_id: ORG },
    { id: 'team', parent_business_unit_id: 'region', organization_id: ORG },
    { id: 'other', parent_business_unit_id: null, organization_id: ORG },
  ];
  const members = [
    { business_unit_id: 'region', user_id: 'alice' },
    { business_unit_id: 'region', user_id: 'carol' },
    { business_unit_id: 'team', user_id: 'bob' },
    { business_unit_id: 'other', user_id: 'dave' },
  ];
  const users = [
    { id: 'alice', manager_id: null }, { id: 'bob', manager_id: 'alice' },
    { id: 'carol', manager_id: null }, { id: 'dave', manager_id: null },
  ];
  const inOf = (w: any, k: string) => w?.[k]?.$in as string[] | undefined;
  return {
    async find(object, query) {
      const w: any = (query as any)?.where ?? {};
      if (object === 'sys_business_unit') {
        // Honour the org predicate + `id: {$in}` seed screen the resolver always
        // sends now; a fake that ignored them would answer cross-tenant queries
        // and hide the defect this suite exists to catch.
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
      if (object === 'sys_user') {
        const f = inOf(w, 'manager_id');
        return users.filter((u) => (f ? f.includes(u.manager_id as any) : true));
      }
      return [];
    },
  };
}

// The two producer verdicts under which the contract permits widening. The bench
// rows carry `organization_id: ORG`, so the `single` feed (no org predicate sent
// — that posture has no organization dimension) and the walled feed (predicate
// `organization_id: ORG`, which every row satisfies) MUST agree case for case.
const WIDENING_FEEDS = [
  ['single posture, org-less deployment', (u: string) => singlePostureContext(u)],
  ['isolated posture, authoritative org supplied', (u: string) => walledProducerContext(u, ORG)],
] as const;

describe.each(WIDENING_FEEDS)('HierarchyScopeResolver (ADR-0057) — %s', (_label, ctx) => {
  const r = new HierarchyScopeResolver(engine());

  it('unit → BU co-members, NOT child or sibling', async () => {
    expect((await r.resolveOwnerIds(ctx('alice'), 'unit')).sort()).toEqual(['alice', 'carol']);
    expect((await r.resolveOwnerIds(ctx('bob'), 'unit')).sort()).toEqual(['bob']);
  });
  it('unit_and_below → BU subtree (region sees team)', async () => {
    expect((await r.resolveOwnerIds(ctx('alice'), 'unit_and_below')).sort()).toEqual(['alice', 'bob', 'carol']);
    expect((await r.resolveOwnerIds(ctx('bob'), 'unit_and_below')).sort()).toEqual(['bob']); // child has no descendants
  });
  it('own_and_reports → manager-chain subordinates', async () => {
    expect((await r.resolveOwnerIds(ctx('alice'), 'own_and_reports')).sort()).toEqual(['alice', 'bob']);
    expect((await r.resolveOwnerIds(ctx('dave'), 'own_and_reports')).sort()).toEqual(['dave']);
  });
  it('a user in no unit gets owner-only', async () => {
    expect(await r.resolveOwnerIds(ctx('nobody'), 'unit')).toEqual(['nobody']);
  });
});

// A wrapper that counts engine.find calls, so we can prove a cache HIT skips the
// BFS entirely and an invalidation forces a fresh walk.
function countingEngine(): { engine: ResolverEngine; calls: () => number } {
  const base = engine();
  let calls = 0;
  return {
    engine: {
      async find(object, query) {
        calls++;
        return base.find(object, query);
      },
    },
    calls: () => calls,
  };
}

describe('HierarchyScopeResolver caching (GA)', () => {
  // The cache-key cases pass a real org to prove the key is org-scoped. The
  // posture travels WITH the org, as the contract requires them to be read
  // together: a named org ⇒ a wall is in force, i.e. `isolated`.
  const ctx = (u: string, org: string = ORG) => walledProducerContext(u, org);

  it('a repeated resolve is served from cache (no extra engine queries)', async () => {
    const { engine: e, calls } = countingEngine();
    const r = new HierarchyScopeResolver(e);
    const first = (await r.resolveOwnerIds(ctx('alice'), 'unit_and_below')).sort();
    const afterFirst = calls();
    expect(afterFirst).toBeGreaterThan(0);
    const second = (await r.resolveOwnerIds(ctx('alice'), 'unit_and_below')).sort();
    expect(second).toEqual(first); // identical result
    expect(calls()).toBe(afterFirst); // ZERO additional engine calls — pure cache hit
    expect(r.cacheStats()).toMatchObject({ hits: 1 });
  });

  it('distinct (user, scope, org) keys are cached independently', async () => {
    const { engine: e, calls } = countingEngine();
    const r = new HierarchyScopeResolver(e);
    await r.resolveOwnerIds(ctx('alice'), 'unit'); // miss → walk
    await r.resolveOwnerIds(ctx('alice'), 'unit_and_below'); // different scope → walk
    await r.resolveOwnerIds(ctx('bob'), 'unit'); // different user → walk
    await r.resolveOwnerIds(ctx('alice', ORG2), 'unit'); // different org → walk
    const afterMisses = calls();
    // Re-run all four — every one is now a hit, no new engine calls.
    await r.resolveOwnerIds(ctx('alice'), 'unit');
    await r.resolveOwnerIds(ctx('alice'), 'unit_and_below');
    await r.resolveOwnerIds(ctx('bob'), 'unit');
    await r.resolveOwnerIds(ctx('alice', ORG2), 'unit');
    expect(calls()).toBe(afterMisses);
    expect(r.cacheStats()).toMatchObject({ hits: 4, size: 4 });
  });

  it('[#6139] a single-posture resolve caches under its OWN key, never a walled org’s', async () => {
    // `single` has no org id to key on, so the cache uses a sentinel for the
    // tenant component. If that sentinel could collide with a real organization
    // id, one deployment's org-less set could be served to a walled caller in
    // that org — so the two must miss independently and both must be stored.
    const { engine: e, calls } = countingEngine();
    const r = new HierarchyScopeResolver(e);
    await r.resolveOwnerIds(singlePostureContext('alice'), 'unit'); // miss → walk
    const afterSingle = calls();
    expect(afterSingle).toBeGreaterThan(0);
    await r.resolveOwnerIds(walledProducerContext('alice', ORG), 'unit'); // must ALSO miss
    expect(calls()).toBeGreaterThan(afterSingle);
    expect(r.cacheStats()).toMatchObject({ hits: 0, size: 2 });
    // …and each is then served from its own entry.
    await r.resolveOwnerIds(singlePostureContext('alice'), 'unit');
    await r.resolveOwnerIds(walledProducerContext('alice', ORG), 'unit');
    expect(r.cacheStats()).toMatchObject({ hits: 2, size: 2 });
  });

  it('invalidate() forces the next resolve to walk again (correctness on structural change)', async () => {
    const { engine: e, calls } = countingEngine();
    const r = new HierarchyScopeResolver(e);
    await r.resolveOwnerIds(ctx('alice'), 'own_and_reports');
    const afterFirst = calls();
    r.invalidate();
    await r.resolveOwnerIds(ctx('alice'), 'own_and_reports');
    expect(calls()).toBeGreaterThan(afterFirst); // walked again, not served stale
  });

  it('cached result equals the uncached result (cache never changes visibility)', async () => {
    const cached = new HierarchyScopeResolver(engine());
    const uncached = new HierarchyScopeResolver(engine(), { cache: false });
    for (const scope of ['unit', 'unit_and_below', 'own_and_reports'] as const) {
      for (const u of ['alice', 'bob', 'carol', 'dave', 'nobody']) {
        const a = (await cached.resolveOwnerIds(ctx(u), scope)).sort();
        const b = (await uncached.resolveOwnerIds(ctx(u), scope)).sort();
        expect(a, `${u}/${scope}`).toEqual(b);
        // Second cached call (hit path) must still match.
        const a2 = (await cached.resolveOwnerIds(ctx(u), scope)).sort();
        expect(a2, `${u}/${scope} (hit)`).toEqual(b);
      }
    }
    expect(uncached.cacheStats()).toBeUndefined(); // caching disabled
  });

  it('a shared OwnerScopeCache can back multiple resolvers', async () => {
    const shared = new OwnerScopeCache();
    const { engine: e1, calls: c1 } = countingEngine();
    const { engine: e2, calls: c2 } = countingEngine();
    const r1 = new HierarchyScopeResolver(e1, { cache: shared });
    const r2 = new HierarchyScopeResolver(e2, { cache: shared });
    await r1.resolveOwnerIds(ctx('alice'), 'unit'); // r1 walks, populates shared cache
    expect(c1()).toBeGreaterThan(0);
    await r2.resolveOwnerIds(ctx('alice'), 'unit'); // r2 hits shared cache, never touches its engine
    expect(c2()).toBe(0);
  });
});
