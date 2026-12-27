// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The consumer half of #5852's cross-organization
// escalation, pinned at the resolver, in its POSTURE-AWARE terminal shape.
//
// The contract (`HierarchyScopeContext` / `IHierarchyScopeResolver` in
// `@objectstack/spec/contracts`, #5858 PR #5973 + #6139 PR
// #6366) names `organizationId` the AUTHORITATIVE tenancy field, keeps
// `tenantId` only as a `@deprecated` alias a resolver "MUST NOT depend on ...
// alone", and requires the two fields to be read TOGETHER:
//
//   "Read the two fields TOGETHER; neither alone carries the verdict. `null` +
//    `single` is legitimate and widens; `null` + `isolated` fails
//    closed. An implementation that keys only on `organizationId` is not
//    conformant — it is the shape this contract used to require, and it kills
//    single-posture DEPTH."
//
// Both halves are load-bearing and both are pinned here:
//   - the REFUSAL closes #5852 (the measured 201 on a sibling
//     organization's record), and
//   - the WALK keeps DEPTH working on org-less deployments
//     (maintainer ruling 2026-08-07).
//
// A resolver that got either half wrong would look "safe" in one direction and
// be a defect in the other, so the tests below never assert one without the
// contrasting case beside it.

import { describe, it, expect, vi } from 'vitest';
import {
  HierarchyScopeResolver,
  type HierarchyScopeContext,
  type ResolverEngine,
  type HierarchyFailClosedEvent,
} from './resolver.js';
import {
  singlePostureContext,
  walledProducerContext,
  walledMissingOrgContext,
} from './producer-context.fixture.js';

// ── A WALLED bench: two organizations, each with its own BU anchor ────────────
//   orgA: bu_a (alice, carol)      orgB: bu_b (mallory, victim)
// alice and mallory are in DIFFERENT organizations and share no unit. Under a
// walled posture, a tenant-correct owner set for alice can never contain mallory
// or victim.
//
// The fake engine honours the same three predicates the real ObjectQL engine
// does — `id: {$in}`, `parent_business_unit_id: {$in}`, and `organization_id` —
// because the resolver sends an org predicate on every hierarchy lookup under a
// walled posture. A fake that ignored `organization_id` (as the pre-#1148
// fixtures did) would silently answer cross-tenant queries and hide the very
// defect under test.
function twoOrgEngine(): ResolverEngine {
  const units = [
    { id: 'bu_a', parent_business_unit_id: null, organization_id: 'orgA' },
    { id: 'bu_b', parent_business_unit_id: null, organization_id: 'orgB' },
  ];
  const members = [
    { business_unit_id: 'bu_a', user_id: 'alice' },
    { business_unit_id: 'bu_a', user_id: 'carol' },
    { business_unit_id: 'bu_b', user_id: 'mallory' },
    { business_unit_id: 'bu_b', user_id: 'victim' },
  ];
  // alice is ALSO a member of orgB's unit — the cross-tenant membership row that
  // makes the escalation reachable once the org screen is skipped.
  members.push({ business_unit_id: 'bu_b', user_id: 'alice' });
  const users = [
    { id: 'alice', manager_id: null },
    { id: 'victim', manager_id: 'alice' }, // cross-org reporting line
  ];
  return fakeEngine(units, members, users, []);
}

// ── An ORG-LESS bench: ADR-0105 D1 `single` ──────────────────────────────────
// No `organization_id` on any row, because the deployment has no organization
// dimension at all. This is the shape the showcase / dogfood benches boot and
// the shape most single-posture installs run — the deployments the
// maintainer ruling requires DEPTH to keep working on.
//   bu_root (alice, carol) ⊃ bu_leaf (bob);  bu_other (dave)
//   manager chain: alice → bob
function orgLessEngine(): ResolverEngine {
  const units = [
    { id: 'bu_root', parent_business_unit_id: null },
    { id: 'bu_leaf', parent_business_unit_id: 'bu_root' },
    { id: 'bu_other', parent_business_unit_id: null },
  ];
  const members = [
    { business_unit_id: 'bu_root', user_id: 'alice' },
    { business_unit_id: 'bu_root', user_id: 'carol' },
    { business_unit_id: 'bu_leaf', user_id: 'bob' },
    { business_unit_id: 'bu_other', user_id: 'dave' },
  ];
  const users = [
    { id: 'alice', manager_id: null },
    { id: 'bob', manager_id: 'alice' },
  ];
  return fakeEngine(units, members, users, []);
}

/** Shared fake honouring the predicates the real engine honours — nothing more. */
function fakeEngine(
  units: Array<Record<string, unknown>>,
  members: Array<Record<string, unknown>>,
  users: Array<Record<string, unknown>>,
  positions: Array<Record<string, unknown>>,
): ResolverEngine {
  const inOf = (w: any, k: string) => w?.[k]?.$in as string[] | undefined;
  return {
    async find(object, query) {
      const w: any = (query as any)?.where ?? {};
      const org = w.organization_id as string | undefined;
      if (object === 'sys_business_unit') {
        const idIn = inOf(w, 'id');
        const parentIn = inOf(w, 'parent_business_unit_id');
        return units.filter((u) => {
          if (org !== undefined && u.organization_id !== org) return false;
          if (idIn) return idIn.includes(u.id as string);
          if (parentIn) return parentIn.includes(u.parent_business_unit_id as string);
          return true;
        });
      }
      if (object === 'sys_business_unit_member') {
        if (w.user_id) return members.filter((m) => m.user_id === w.user_id);
        const f = inOf(w, 'business_unit_id');
        return members.filter((m) => (f ? f.includes(m.business_unit_id as string) : true));
      }
      if (object === 'sys_user_position') {
        return positions.filter(
          (p) => p.user_id === w.user_id && (org === undefined || p.organization_id === org),
        );
      }
      if (object === 'sys_user') {
        const f = inOf(w, 'manager_id');
        return users.filter((u) => (f ? f.includes(u.manager_id as string) : true));
      }
      return [];
    },
  };
}

/** Resolver with the diagnostic muted — the cases below assert outcomes, not logs. */
function quiet(engine: ResolverEngine): HierarchyScopeResolver {
  return new HierarchyScopeResolver(engine, { onFailClosed: () => {} });
}

/**
 * The owner set the PRE-#1148 resolver produced, re-implemented over the same
 * engine. This is the "before" half of the escalation pair, kept executable so
 * the comparison is a measurement rather than a claim in a comment: the old code
 * read `organizationId` and, on null, passed `org = null` down — which made
 * `withOrg()` add no predicate, `unitsInOrg()` a passthrough, and the subtree BFS
 * unbounded by organization. Note it takes NO posture: having no posture to read
 * is exactly why that shape had to guess, and why it guessed "widen".
 */
async function legacyOwnerIds(engine: ResolverEngine, userId: string): Promise<string[]> {
  const rows = (await engine.find('sys_business_unit_member', {
    where: { user_id: userId },
    fields: ['business_unit_id'],
    limit: 10000,
    context: { isSystem: true },
  })) as Array<{ business_unit_id: string }>;
  const seedUnits = [...new Set(rows.map((r) => r.business_unit_id).filter(Boolean))];
  // `unitsInOrg(units, null)` was a passthrough — no org screen at all.
  const members = (await engine.find('sys_business_unit_member', {
    where: { business_unit_id: { $in: seedUnits } },
    fields: ['user_id'],
    limit: 10000,
    context: { isSystem: true },
  })) as Array<{ user_id: string }>;
  return [...new Set([userId, ...members.map((m) => m.user_id).filter(Boolean)])];
}

// ─────────────────────────────────────────────────────────────────────────────

describe('[#6139] the posture gate — which (posture, organizationId) pairs widen', () => {
  // The whole verdict table, on ONE bench, so no case can be green because it
  // was fed a friendlier fixture than its neighbour. `single` + a stamped org
  // still scopes by the org: the authoritative field wins wherever it is
  // supplied; posture only decides what its ABSENCE means.
  const CASES: Array<[HierarchyScopeContext, string[], string]> = [
    [
      singlePostureContext('alice'),
      ['alice', 'carol', 'mallory', 'victim'],
      // No wall is in force, so this bench's `organization_id` stamps are inert
      // — a deployment cannot both have no organization dimension and enforce a
      // wall between two organizations. The row proves the gate OPENS; the
      // walled rows below prove the wall still stands.
      'single + null org → walks (the one implicit tenant), no org predicate woven',
    ],
    [
      walledProducerContext('alice', 'orgA', 'isolated'),
      ['alice', 'carol'],
      'isolated + org supplied → walks, scoped to that org',
    ],
    [
      { userId: 'alice', organizationId: 'orgA', posture: 'single' },
      ['alice', 'carol'],
      'single + org supplied → the authoritative field still scopes the walk',
    ],
    [
      walledMissingOrgContext('alice', 'orgA', 'isolated'),
      ['alice'],
      'isolated + null org → REFUSES (#5852: this is the 201 vector)',
    ],
  ];

  for (const [context, expected, label] of CASES) {
    it(label, async () => {
      const ids = (await quiet(twoOrgEngine()).resolveOwnerIds(context, 'unit')).sort();
      expect(ids).toEqual(expected);
    });
  }

  it('an unresolvable posture is NOT evidence of `single` — every non-`single` spelling refuses', async () => {
    // The contract puts the same rule on the producer ("a producer that cannot
    // resolve the posture MUST report the strictest WALLED posture"), and the
    // producer's own derivation answers `isolated` when its tenancy probe is
    // missing. A resolver that read `undefined` as "probably single" would
    // restore the widening on exactly the deployments whose configuration is
    // already suspect — including a JS producer that never learned about #6139.
    const notSingle = [undefined, null, '', 'SINGLE', 'Single', 'multi', 'group', 'isolated', 0, {}];
    const r = quiet(twoOrgEngine());
    for (const posture of notSingle) {
      const ctx = { userId: 'alice', organizationId: null, posture } as unknown as HierarchyScopeContext;
      expect(await r.resolveOwnerIds(ctx, 'unit'), `posture=${JSON.stringify(posture)}`).toEqual(['alice']);
    }
  });
});

describe('[#6139] single posture — DEPTH keeps working on an org-less deployment', () => {
  // The half the maintainer ruling of 2026-08-07 is about, on the realistic
  // bench: no organization rows anywhere. Every one of these was owner-only
  // under the unconditional refusal this PR replaces — i.e. hierarchy scoping
  // was retired for every org-less install.
  const r = quiet(orgLessEngine());

  it('unit → BU co-members', async () => {
    expect((await r.resolveOwnerIds(singlePostureContext('alice'), 'unit')).sort()).toEqual(['alice', 'carol']);
  });
  it('unit_and_below → BU subtree', async () => {
    expect((await r.resolveOwnerIds(singlePostureContext('alice'), 'unit_and_below')).sort()).toEqual([
      'alice', 'bob', 'carol',
    ]);
  });
  it('own_and_reports → manager-chain subordinates', async () => {
    expect((await r.resolveOwnerIds(singlePostureContext('alice'), 'own_and_reports')).sort()).toEqual([
      'alice', 'bob',
    ]);
  });
  it('a user in no unit still gets owner-only (unchanged, and NOT a refusal)', async () => {
    expect(await r.resolveOwnerIds(singlePostureContext('nobody'), 'unit')).toEqual(['nobody']);
  });

  it('the SAME bench and the SAME null org refuse under a walled posture', async () => {
    // The contrast that proves the posture decides, not the bench: identical
    // engine, identical `organizationId: null`, opposite verdicts.
    const walled = quiet(orgLessEngine());
    for (const scope of ['unit', 'unit_and_below', 'own_and_reports'] as const) {
      expect(await walled.resolveOwnerIds(walledMissingOrgContext('alice', null, 'isolated'), scope)).toEqual(['alice']);
    }
  });
});

describe('#5852 escalation pair — cross-organization owner set, before vs after', () => {
  // What production sent before #5859 fixed the producer, and what a
  // producer that cannot resolve the caller's org must still send today: a wall
  // in force, the authoritative field empty, the active org stranded in the
  // deprecated alias.
  const WALLED_NO_ORG = walledMissingOrgContext('alice', 'orgA');

  it('BEFORE: the old null-org read built an owner set spanning BOTH organizations', async () => {
    // The 201-eligibility from #5852: alice's owner set contains orgB
    // principals, so a share POST against an orgB-owned record passes the
    // ownership/DEPTH gate.
    const before = (await legacyOwnerIds(twoOrgEngine(), 'alice')).sort();
    expect(before).toEqual(['alice', 'carol', 'mallory', 'victim']);
    expect(before).toContain('mallory'); // sibling organization's principal
    expect(before).toContain('victim');
  });

  it('AFTER: the same walled input yields owner-only — no cross-org principal survives', async () => {
    // 403-eligibility: nothing outside the caller is in the set, so the DEPTH
    // branch can no longer reach another organization's record.
    const after = await quiet(twoOrgEngine()).resolveOwnerIds(WALLED_NO_ORG, 'unit');
    expect(after).toEqual(['alice']);
    expect(after).not.toContain('mallory');
    expect(after).not.toContain('victim');
  });

  it('AFTER: unit_and_below and own_and_reports are closed on the same input', async () => {
    const r = quiet(twoOrgEngine());
    expect(await r.resolveOwnerIds(WALLED_NO_ORG, 'unit_and_below')).toEqual(['alice']);
    // own_and_reports walks the GLOBAL sys_user manager chain, which has no org
    // column to weave — with a wall in force and no authoritative org it too
    // must refuse, or the cross-org reporting line (alice → victim) widens
    // across the wall.
    expect(await r.resolveOwnerIds(WALLED_NO_ORG, 'own_and_reports')).toEqual(['alice']);
  });

  it('the posture gate does NOT re-open the walled door (#5852 stays closed)', async () => {
    // The specific regression this rework could have introduced: relaxing the
    // refusal by posture must not relax it for `isolated`. Measured
    // against the executable legacy replay, principal by principal.
    const engine = twoOrgEngine();
    const legacy = await legacyOwnerIds(engine, 'alice');
    const crossOrgPrincipals = legacy.filter((id) => id === 'mallory' || id === 'victim');
    expect(crossOrgPrincipals.sort()).toEqual(['mallory', 'victim']); // the leak exists to be closed
    const r = quiet(engine);
    for (const scope of ['unit', 'unit_and_below', 'own_and_reports'] as const) {
      const ids = await r.resolveOwnerIds(walledMissingOrgContext('alice', 'orgA'), scope);
      expect(ids, scope).toEqual(['alice']);
      for (const leaked of crossOrgPrincipals) expect(ids).not.toContain(leaked);
    }
  });

  it('a conforming walled producer still gets real widening, scoped to its own organization', async () => {
    // The fix is not "hierarchy scoping off": with the authoritative field
    // supplied, widening runs — and stays inside orgA.
    const ids = (await new HierarchyScopeResolver(twoOrgEngine())
      .resolveOwnerIds(walledProducerContext('alice', 'orgA'), 'unit')).sort();
    expect(ids).toEqual(['alice', 'carol']);
    expect(ids).not.toContain('mallory');
    expect(ids).not.toContain('victim');
  });
});

describe('#5852 fail-closed — every "org not stated" spelling, under both verdicts', () => {
  // `null` and `undefined` are the two the type admits; `''` / whitespace are the
  // ones that would otherwise become the predicate `organization_id: ''`, which
  // matches nothing while reading like a working tenant filter.
  const absent: Array<[string, unknown]> = [
    ['null', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['whitespace', '   '],
  ];

  for (const [label, value] of absent) {
    it(`WALLED + organizationId ${label} → refuses on every scope`, async () => {
      const r = quiet(twoOrgEngine());
      const ctx = { userId: 'alice', organizationId: value, posture: 'isolated' } as unknown as HierarchyScopeContext;
      expect(await r.resolveOwnerIds(ctx, 'unit')).toEqual(['alice']);
      expect(await r.resolveOwnerIds(ctx, 'unit_and_below')).toEqual(['alice']);
      expect(await r.resolveOwnerIds(ctx, 'own_and_reports')).toEqual(['alice']);
    });

    it(`SINGLE + organizationId ${label} → resolves (no org dimension to be missing)`, async () => {
      // A blank org under `single` is not a producer bug to fail closed on: that
      // deployment has nothing to put there. Refusing here is the shape #6139
      // ruled out.
      const r = quiet(orgLessEngine());
      const ctx = { userId: 'alice', organizationId: value, posture: 'single' } as unknown as HierarchyScopeContext;
      expect((await r.resolveOwnerIds(ctx, 'unit')).sort()).toEqual(['alice', 'carol']);
    });
  }

  it('the deprecated tenantId alias NEVER stands in for a missing organizationId', async () => {
    // The contract: a resolver "MUST NOT treat it as a substitute for a null
    // organizationId ... Falling back to tenantId instead is not fail-closed
    // either." A populated alias must change nothing under a walled posture.
    const r = quiet(twoOrgEngine());
    const withAlias = walledMissingOrgContext('alice', 'orgA');
    const withoutAlias = walledMissingOrgContext('alice');
    expect(await r.resolveOwnerIds(withAlias, 'unit')).toEqual(['alice']);
    expect(await r.resolveOwnerIds(withoutAlias, 'unit')).toEqual(['alice']);
    // Identical outcomes: the alias is inert, which is the whole point.
    expect(await r.resolveOwnerIds(withAlias, 'unit')).toEqual(
      await r.resolveOwnerIds(withoutAlias, 'unit'),
    );
  });

  it('refusal never touches the cache — no entry can hand back an org-less set', async () => {
    const r = quiet(twoOrgEngine());
    await r.resolveOwnerIds(walledMissingOrgContext('alice', 'orgA'), 'unit');
    expect(r.cacheStats()).toMatchObject({ size: 0 });
  });

  it('a single-posture resolve, by contrast, IS cached (it is a resolve, not a refusal)', async () => {
    const r = quiet(orgLessEngine());
    await r.resolveOwnerIds(singlePostureContext('alice'), 'unit');
    expect(r.cacheStats()).toMatchObject({ size: 1 });
  });

  it('emits ONE structured diagnostic per (user, scope), naming the missing field AND the posture', async () => {
    const events: HierarchyFailClosedEvent[] = [];
    const r = new HierarchyScopeResolver(twoOrgEngine(), { onFailClosed: (e) => events.push(e) });
    const ctx = walledMissingOrgContext('alice', 'orgA');
    for (let i = 0; i < 3; i++) await r.resolveOwnerIds(ctx, 'unit');
    await r.resolveOwnerIds(ctx, 'unit_and_below');
    expect(events).toHaveLength(2); // deduped per (user, scope), not per call
    expect(events[0]).toMatchObject({
      reason: 'missing-authoritative-organization',
      userId: 'alice',
      scope: 'unit',
      // The posture is what makes this a refusal — a diagnostic without it
      // cannot tell an operator why the same null org resolves elsewhere.
      supplied: { organizationId: null, posture: 'isolated', tenantId: 'orgA' },
    });
  });

  it('a single-posture resolve emits NO fail-closed diagnostic', async () => {
    // Otherwise every org-less deployment would log a security warning on every
    // read for behaviour the contract calls correct.
    const events: HierarchyFailClosedEvent[] = [];
    const r = new HierarchyScopeResolver(orgLessEngine(), { onFailClosed: (e) => events.push(e) });
    for (const scope of ['unit', 'unit_and_below', 'own_and_reports'] as const) {
      await r.resolveOwnerIds(singlePostureContext('alice'), scope);
    }
    expect(events).toEqual([]);
  });

  it('a throwing diagnostic sink cannot change the authorization outcome', async () => {
    const r = new HierarchyScopeResolver(twoOrgEngine(), {
      onFailClosed: () => { throw new Error('log sink exploded'); },
    });
    await expect(
      r.resolveOwnerIds(walledMissingOrgContext('alice', 'orgA'), 'unit'),
    ).resolves.toEqual(['alice']);
  });

  it('the default sink warns (no silent degradation)', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = new HierarchyScopeResolver(twoOrgEngine());
      await r.resolveOwnerIds(walledMissingOrgContext('alice', 'orgA'), 'unit');
      expect(spy).toHaveBeenCalledTimes(1);
      const msg = String(spy.mock.calls[0]?.[0]);
      expect(msg).toContain('FAILED CLOSED');
      expect(msg).toContain('organizationId');
      expect(msg).toContain('posture');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('#5852 feeding gate — the resolver is fed the shapes the runtime produces', () => {
  it('the producer fixtures carry `posture`, which the contract made REQUIRED', () => {
    // #6139 made it required precisely so a producer that forgets it
    // fails to COMPILE rather than hand a resolver an `undefined` to guess
    // about. A fixture that omitted it would be re-creating the guess.
    for (const ctx of [
      singlePostureContext('alice'),
      walledProducerContext('alice', 'orgA'),
      walledMissingOrgContext('alice', 'orgA'),
    ]) {
      expect(Object.keys(ctx).sort()).toEqual(['organizationId', 'posture', 'tenantId', 'userId']);
      expect(ctx.posture).toBeTruthy();
    }
  });

  it('every WIDENING fixture is either `single` or carries a non-empty authoritative org', () => {
    // The gate the issue asks for, in its posture-aware form: what a widening
    // assertion is fed must be one of the two shapes the contract lets widen —
    // never blank, never alias-only, never a walled posture without an org.
    const wideningFeeds = [singlePostureContext('alice'), walledProducerContext('alice', 'orgA')];
    for (const ctx of wideningFeeds) {
      const orgIsReal = typeof ctx.organizationId === 'string' && ctx.organizationId.trim() !== '';
      expect(ctx.posture === 'single' || orgIsReal).toBe(true);
      if (ctx.posture !== 'single') expect(orgIsReal).toBe(true);
    }
    // …and the refusal fixture is neither.
    const refused = walledMissingOrgContext('alice', 'orgA');
    expect(refused.posture).not.toBe('single');
    expect(refused.organizationId).toBeNull();
  });

  it('executable form: widening implies the context passed the gate, refusal implies it did not', async () => {
    // A non-owner in the result proves the (posture, org) pair was one the
    // contract lets widen; owner-only on the walled-no-org shape proves the
    // other half. Both on the same engine, so neither can be an artefact of the
    // bench.
    const r = new HierarchyScopeResolver(twoOrgEngine(), { onFailClosed: () => {} });
    expect((await r.resolveOwnerIds(walledProducerContext('alice', 'orgA'), 'unit')).length).toBeGreaterThan(1);
    expect((await r.resolveOwnerIds(singlePostureContext('alice'), 'unit')).length).toBeGreaterThan(1);
    expect(await r.resolveOwnerIds(walledMissingOrgContext('alice', 'orgA'), 'unit')).toEqual(['alice']);
  });
});
