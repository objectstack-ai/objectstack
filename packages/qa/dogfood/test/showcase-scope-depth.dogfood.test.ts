// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 D1 — scope-depth read grants on the REAL showcase app.
// A grant's `readScope` widens the owner-match for an owner-scoped (`private`)
// object: `unit` → records owned by my business-unit co-members; `unit_and_below`
// → my BU plus all descendant BUs (BFS). Sharing still widens on top; cross-BU
// stays isolated. ('own' depth is already proven by showcase-private-owd.)
//
// Nothing is registered here: the depths are applied by the resolver the sharing
// plugin brings on every deployment (ADR-0057). A distribution's own resolver in
// its place is `hierarchy-default-resolver.dogfood.test.ts`.
//
// @proof: showcase-scope-depth
//
// ADR-0056 D10 — the authz-conformance matrix row this file is the cited proof
// for; `authz-conformance.test.ts` asserts the pairing is mutual (#7976). It
// drives `unit`, `unit_and_below` and `own_and_reports`; `own` is proven by showcase-private-owd.
// authz-row: scope-depth

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';

const OBJ = '/data/showcase_private_note';
const WHO = ['alice', 'bob', 'carol', 'dave'] as const;
type Who = (typeof WHO)[number];

function scopeProfile(scope: 'unit' | 'unit_and_below' | 'own_and_reports') {
  return PermissionSetSchema.parse({
    name: `scope_${scope}_profile`,
    label: `Scope ${scope}`,
    isDefault: true,
    objects: {
      showcase_private_note: {
        allowRead: true, allowCreate: true, allowEdit: true,
        readScope: scope, writeScope: scope,
      },
    },
  });
}

interface World { stack: VerifyStack; tokens: Record<Who, string>; }

// Build a BU world: bu_parent ⊃ bu_child (sibling bu_other is separate).
// alice+carol ∈ bu_parent, bob ∈ bu_child, dave ∈ bu_other. Each owns one note.
async function bootScopeWorld(scope: 'unit' | 'unit_and_below' | 'own_and_reports'): Promise<World> {
  const stack = await bootShowcase({
    security: new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, scopeProfile(scope)],
    }),
  });
  await stack.signIn();
  const tokens = {} as Record<Who, string>;
  for (const who of WHO) tokens[who] = await stack.signUp(`scope-${who}-${scope}@verify.test`);

  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const sys = (o: string, d: any) => ql.insert(o, d, { context: { isSystem: true } });

  const uid = async (who: Who) =>
    (await ql.findOne('sys_user', { where: { email: `scope-${who}-${scope}@verify.test` }, context: { isSystem: true } }))?.id;
  const id = {} as Record<Who, string>;
  for (const who of WHO) id[who] = await uid(who);

  // [ADR-0131 D3/D9, C8 stage 8b] The showcase boots `single`, so the Default
  // Organization exists before the first sign-up and owns every row this fixture
  // seeds — asked of the `tenancy` service. (An empty-`where` `findOne` is refused
  // as an arbitrary pick; the refusal was swallowed and a second organization
  // minted, which under `single` makes every organization-less insert ambiguous.)
  const orgId = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId());
  if (!orgId) throw new Error('fixture: the showcase boot has no Default Organization to own the business units');

  const p = `${scope}`;
  await sys('sys_business_unit', { id: `bu_parent_${p}`, name: 'Parent', kind: 'division', organization_id: orgId, active: true });
  await sys('sys_business_unit', { id: `bu_child_${p}`, name: 'Child', kind: 'department', parent_business_unit_id: `bu_parent_${p}`, organization_id: orgId, active: true });
  await sys('sys_business_unit', { id: `bu_other_${p}`, name: 'Other', kind: 'division', organization_id: orgId, active: true });
  await sys('sys_business_unit_member', { id: `m_a_${p}`, business_unit_id: `bu_parent_${p}`, user_id: id.alice });
  await sys('sys_business_unit_member', { id: `m_c_${p}`, business_unit_id: `bu_parent_${p}`, user_id: id.carol });
  await sys('sys_business_unit_member', { id: `m_b_${p}`, business_unit_id: `bu_child_${p}`, user_id: id.bob });
  await sys('sys_business_unit_member', { id: `m_d_${p}`, business_unit_id: `bu_other_${p}`, user_id: id.dave });

  // `own_and_reports` walks the sys_user.manager_id chain instead of the BU tree:
  // alice ← bob ← carol (dave is off the chain). The BU rows above are inert for
  // this scope — the resolver only reads manager_id here.
  if (scope === 'own_and_reports') {
    await ql.update('sys_user', { id: id.bob, manager_id: id.alice }, { context: { isSystem: true } });
    await ql.update('sys_user', { id: id.carol, manager_id: id.bob }, { context: { isSystem: true } });
  }

  for (const who of WHO) {
    const r = await stack.apiAs(tokens[who], 'POST', OBJ, { title: `${who} note` });
    expect(r.status, `${who} creates note`).toBeLessThan(300);
  }
  return { stack, tokens };
}

async function titles(stack: VerifyStack, token: string): Promise<string[]> {
  const r = await stack.apiAs(token, 'GET', OBJ);
  expect(r.status).toBe(200);
  const b: any = await r.json();
  return (b.records ?? b.data ?? b ?? []).map((x: any) => x.title).filter(Boolean);
}

describe('showcase: scope-depth read — `unit` (ADR-0057 D1)', () => {
  let world: World;
  beforeAll(async () => { world = await bootScopeWorld('unit'); }, 120_000);
  afterAll(async () => { await world?.stack?.stop(); });

  it('widens to BU co-members, NOT child or sibling BUs', async () => {
    const t = await titles(world.stack, world.tokens.alice);
    expect(t).toContain('alice note');   // own
    expect(t).toContain('carol note');   // same BU (widened)
    expect(t).not.toContain('bob note');  // child BU — `unit` does not descend
    expect(t).not.toContain('dave note'); // sibling BU — isolated
  });

  it('a lone child member sees only their own', async () => {
    const t = await titles(world.stack, world.tokens.bob);
    expect(t.sort()).toEqual(['bob note']);
  });
});

describe('showcase: scope-depth read — `unit_and_below` (ADR-0057 D1)', () => {
  let world: World;
  beforeAll(async () => { world = await bootScopeWorld('unit_and_below'); }, 120_000);
  afterAll(async () => { await world?.stack?.stop(); });

  it('descends into child BUs (BFS subtree)', async () => {
    const t = await titles(world.stack, world.tokens.alice);
    expect(t).toContain('alice note');   // own
    expect(t).toContain('carol note');   // same BU
    expect(t).toContain('bob note');     // child BU — subtree descent
    expect(t).not.toContain('dave note'); // sibling root — still isolated
  });

  it('the child member does NOT roll up into the parent', async () => {
    const t = await titles(world.stack, world.tokens.bob);
    expect(t.sort()).toEqual(['bob note']); // child has no descendants; no upward visibility
  });
});

describe('showcase: scope-depth read — `own_and_reports` (ADR-0057 D1)', () => {
  let world: World;
  beforeAll(async () => { world = await bootScopeWorld('own_and_reports'); }, 120_000);
  afterAll(async () => { await world?.stack?.stop(); });

  it('widens down the manager chain (BFS), not laterally', async () => {
    const t = await titles(world.stack, world.tokens.alice);
    expect(t).toContain('alice note');    // own
    expect(t).toContain('bob note');      // direct report
    expect(t).toContain('carol note');    // report's report (chain descends)
    expect(t).not.toContain('dave note'); // off the manager chain
  });

  it('a leaf report sees only their own', async () => {
    const t = await titles(world.stack, world.tokens.carol);
    expect(t.sort()).toEqual(['carol note']);
  });
});
