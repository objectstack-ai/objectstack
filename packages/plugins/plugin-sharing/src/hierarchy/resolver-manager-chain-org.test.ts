// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The READ side. `own_and_reports` used to be the ONE branch of
// `computeOwnerIds` with no tenant constraint at all: it walked
// `sys_user.manager_id` by identity, so a single cross-organization link put
// another tenant's users into the owner set — and the Layer-0 organization
// filter that would otherwise wall the rows is INERT for an object with no
// `organization_id` column (`tenant-scope-gate.ts`).
//
// The write-side gate (`manager-chain-org-gate.test.ts`) stops NEW crossing
// links. This file covers what a write-side constraint structurally cannot: rows
// that predate it, and chains made crossing afterwards by a `sys_member` change
// that never touches `sys_user`.
//
// SENTINEL. `chainWidensWithoutScreening()` below asserts the crossing owner is
// reachable on this bench by the raw manager BFS — the same walk the resolver
// ran before the screen. That is what makes the absence of `brep` from the
// resolved set evidence rather than an empty fixture: revert `screenToTenant`
// and this file goes red, which was measured.
import { describe, it, expect } from 'vitest';
import { HierarchyScopeResolver, type IncompleteReadEvent, type ResolverEngine } from './resolver.js';
import { hierarchyWorld } from './hierarchy-world.fixture.js';
import { singlePostureContext, walledProducerContext } from './producer-context.fixture.js';

const ORG_A = 'org_acme';
const ORG_B = 'org_rival';

// The bench, as data:
//   manager chain (sys_user.manager_id):  amgr → {arep, brep, ghost};  brep → {bsub}
//   membership   (sys_member):            amgr, arep, bsub ∈ orgA
//                                         brep            ∈ orgB   ← the crossing link
//                                         ghost           ∈ (none) ← unplaced
//
// `bsub` is deliberately an orgA user sitting UNDER the crossing node: it is the
// case that separates "screen each frontier" from "filter the final set". A
// post-hoc filter would keep bsub and, with it, the descent through another
// tenant's manager into their org chart.
function engine(): ResolverEngine {
  const users = [
    { id: 'amgr', manager_id: null as string | null },
    { id: 'arep', manager_id: 'amgr' },
    { id: 'brep', manager_id: 'amgr' },
    { id: 'ghost', manager_id: 'amgr' },
    { id: 'bsub', manager_id: 'brep' },
  ];
  const members = [
    { user_id: 'amgr', organization_id: ORG_A },
    { user_id: 'arep', organization_id: ORG_A },
    { user_id: 'brep', organization_id: ORG_B },
    { user_id: 'bsub', organization_id: ORG_A },
  ];
  return hierarchyWorld({ sys_user: users, sys_member: members }).engine;
}

/**
 * The unscreened manager BFS — a local copy of what `subordinates()` did before
 * the screen. Proves the crossing owner IS reachable on this bench, so an
 * assertion that the resolver excludes it can actually fail.
 */
async function chainWidensWithoutScreening(e: ResolverEngine, root: string): Promise<string[]> {
  const out = new Set<string>();
  const seen = new Set<string>([root]);
  let frontier = [root];
  for (let depth = 0; depth < 20 && frontier.length > 0; depth++) {
    const rows = (await e.find('sys_user', { where: { manager_id: { $in: frontier } }, fields: ['id'] })) as Array<{ id: string }>;
    const next: string[] = [];
    for (const r of rows) {
      if (r.id && !seen.has(r.id)) { seen.add(r.id); out.add(r.id); next.push(r.id); }
    }
    frontier = next;
  }
  return [...out].sort();
}

describe('own_and_reports — the manager chain is screened to the caller’s tenant', () => {
  it('SENTINEL: the unscreened walk really does reach the other tenant on this bench', async () => {
    // If this ever stops holding, every assertion below is vacuous.
    expect(await chainWidensWithoutScreening(engine(), 'amgr')).toEqual(['arep', 'brep', 'bsub', 'ghost']);
  });

  it('the cross-organization report is excluded from the owner set', async () => {
    const r = new HierarchyScopeResolver(engine());
    const owners = await r.resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports');
    expect(owners).not.toContain('brep');
    // NEGATIVE CONTROL on the same call: the in-org report is still there. A
    // screen that dropped everyone would satisfy the line above and be an outage.
    expect(owners).toContain('arep');
    expect(owners).toContain('amgr');
  });

  it('the walk does not DESCEND THROUGH a foreign manager (frontier screen, not a final filter)', async () => {
    const r = new HierarchyScopeResolver(engine());
    const owners = await r.resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports');
    // bsub is an orgA user, but the only path to them runs through orgB's brep.
    // Filtering the final set by org would have kept bsub; screening the frontier
    // stops the walk at the crossing link, which is the point.
    expect(owners).not.toContain('bsub');
    expect(owners.sort()).toEqual(['amgr', 'arep', 'ghost']);
  });

  it('an unplaced user (no membership row) is kept — absence of evidence is not a refusal', async () => {
    const r = new HierarchyScopeResolver(engine());
    const owners = await r.resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports');
    expect(owners).toContain('ghost');
  });

  it('per-tenant symmetry: the same caller under orgB keeps the orgB report and drops the orgA one', async () => {
    const r = new HierarchyScopeResolver(engine());
    const owners = await r.resolveOwnerIds(walledProducerContext('amgr', ORG_B), 'own_and_reports');
    // The screen follows the AUTHORITATIVE org the producer supplies, not the
    // caller's own membership — same rule, opposite verdict, which is what makes
    // it a tenant predicate rather than a deny-list. bsub (∈ orgA) is now the
    // one dropped, and brep is now the one kept; `ghost` is unplaced and is kept
    // under both, since absence of evidence is never a refusal.
    expect(owners.sort()).toEqual(['amgr', 'brep', 'ghost']);
  });

  it('`single` posture is unchanged: an org-less deployment keeps its whole chain', async () => {
    const r = new HierarchyScopeResolver(engine());
    // No organization dimension exists, so there is nothing to screen against and
    // the walk must behave exactly as it did before the screen.
    expect((await r.resolveOwnerIds(singlePostureContext('amgr'), 'own_and_reports')).sort()).toEqual([
      'amgr', 'arep', 'brep', 'bsub', 'ghost',
    ]);
  });

  it('a deployment with no sys_member surface at all is unaffected', async () => {
    // No membership object: nobody holds a membership, which is no evidence.
    const base = engine();
    const noMembership: ResolverEngine = {
      async find(object, query) {
        if (object === 'sys_member') throw Object.assign(new Error("Object 'sys_member' not found"), { code: 'OBJECT_NOT_FOUND' });
        return base.find(object, query);
      },
    };
    const r = new HierarchyScopeResolver(noMembership);
    expect((await r.resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports')).sort()).toEqual([
      'amgr', 'arep', 'brep', 'bsub', 'ghost',
    ]);
  });

  it('a membership read that fails keeps nobody below, and the next request asks again', async () => {
    const base = engine();
    let down = true;
    const said: IncompleteReadEvent[] = [];
    const r = new HierarchyScopeResolver({
      find: async (object, query) => { if (down && object === 'sys_member') throw new Error('store down'); return base.find(object, query); },
    }, { onIncompleteRead: (event) => said.push(event) });
    expect(await r.resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports')).toEqual(['amgr']);
    expect(said).toEqual([{ object: 'sys_member', why: 'failed', error: 'store down' }]);
    down = false;
    const healthy = await new HierarchyScopeResolver(base).resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports');
    expect(healthy.length).toBeGreaterThan(1);
    expect(await r.resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports')).toEqual(healthy);
  });

  it('the memberships are read over more than one page', async () => {
    const { engine: many } = hierarchyWorld({
      sys_user: [{ id: 'wide', manager_id: 'amgr' }, { id: 'zoe', manager_id: 'amgr' }],
      sys_member: [
        ...[...Array(1_500).keys()].map((n) => ({ id: `a${String(n).padStart(5, '0')}`, user_id: 'wide', organization_id: n === 0 ? ORG_A : `org_${n}` })),
        { id: 'z', user_id: 'zoe', organization_id: ORG_B },
      ],
    });
    expect(await new HierarchyScopeResolver(many).resolveOwnerIds(walledProducerContext('amgr', ORG_A), 'own_and_reports')).toEqual(['amgr', 'wide']);
  });

  it('cached and uncached resolves agree, per tenant (the screen did not break cache determinism)', async () => {
    const cached = new HierarchyScopeResolver(engine());
    const uncached = new HierarchyScopeResolver(engine(), { cache: false });
    for (const org of [ORG_A, ORG_B]) {
      for (const u of ['amgr', 'arep', 'brep', 'bsub', 'ghost']) {
        const a = (await cached.resolveOwnerIds(walledProducerContext(u, org), 'own_and_reports')).sort();
        const b = (await uncached.resolveOwnerIds(walledProducerContext(u, org), 'own_and_reports')).sort();
        expect(a, `${u}/${org}`).toEqual(b);
        const hit = (await cached.resolveOwnerIds(walledProducerContext(u, org), 'own_and_reports')).sort();
        expect(hit, `${u}/${org} (hit)`).toEqual(b);
      }
    }
  });
});
