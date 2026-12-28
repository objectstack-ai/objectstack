// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 D1 — scope-depth WRITE grants on the real showcase app.
//
// `writeScope` widens the owner-set an owner-scoped (`private`) object accepts
// EDITS from, the way `readScope` widens reads — and the two axes are
// consulted INDEPENDENTLY (permission-evaluator.getEffectiveScope reads
// `op.writeScope` for the write class, absent → 'own'; sharing-service.canEdit
// widens its owner-match by `__writeScope`). The sibling proof
// (showcase-scope-depth) covers the read axis; until the 2026-07 security-
// subset re-verification the write axis was `live` on two cited readers but
// carried no runtime proof — this file is that proof.
//
// Two postures, each asserted on POST-STATE (a SYSTEM read of the row after
// the attempt), not just the HTTP status:
//   1. writeScope 'unit'  → a BU co-member's note IS editable; a CHILD-BU
//      member's note is NOT ('unit' does not descend).
//   2. writeScope absent under readScope 'unit' → the co-member's note is
//      READABLE yet NOT editable — the write axis defaults to 'own' and gates
//      on its own, independent of how wide reads are.
//
// @proof: showcase-scope-depth-write

import { describe, it, expect, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';

const OBJ = '/data/showcase_private_note';
const WHO = ['alice', 'bob', 'carol'] as const;
type Who = (typeof WHO)[number];

function writeProfile(tag: string, writeScope?: 'unit') {
  return PermissionSetSchema.parse({
    name: `wscope_${tag}_profile`,
    label: `Write-scope ${tag}`,
    isDefault: true,
    objects: {
      showcase_private_note: {
        allowRead: true,
        allowCreate: true,
        allowEdit: true,
        readScope: 'unit',
        // Posture 2 authors NO writeScope at all — the axis under test must
        // come from the schema-default 'own', not from an explicit value.
        ...(writeScope ? { writeScope } : {}),
      },
    },
  });
}

interface World {
  stack: VerifyStack;
  tokens: Record<Who, string>;
  noteIds: Record<Who, string>;
  ql: any;
}

// BU world: alice+carol ∈ bu_parent, bob ∈ bu_child (child of parent).
// Each owns one note. The platform's own hierarchy resolver applies the depth.
async function bootWriteWorld(tag: string, opts: { writeScope?: 'unit' }): Promise<World> {
  const stack = await bootShowcase({
    security: new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, writeProfile(tag, opts.writeScope)],
    }),
  });
  await stack.signIn();
  const tokens = {} as Record<Who, string>;
  for (const who of WHO) tokens[who] = await stack.signUp(`wscope-${who}-${tag}@verify.test`);

  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const SYS = { isSystem: true } as const;
  const sys = (o: string, d: any) => ql.insert(o, d, { context: SYS });

  const id = {} as Record<Who, string>;
  for (const who of WHO) {
    id[who] = (await ql.findOne('sys_user', { where: { email: `wscope-${who}-${tag}@verify.test` }, context: SYS }))?.id;
    expect(id[who], `${who} resolved`).toBeTruthy();
  }

  // [ADR-0131 D3/D9, C8 stage 8b] The showcase boots `single`, so the Default
  // Organization exists before the first sign-up and owns every row this fixture
  // seeds — asked of the `tenancy` service. (An empty-`where` `findOne` is refused
  // as an arbitrary pick; the refusal was swallowed and a second organization
  // minted, which under `single` makes every organization-less insert ambiguous.)
  const orgId = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId());
  if (!orgId) throw new Error('fixture: the showcase boot has no Default Organization to own the business units');

  await sys('sys_business_unit', { id: `bu_wparent_${tag}`, name: 'Parent', kind: 'division', organization_id: orgId, active: true });
  await sys('sys_business_unit', { id: `bu_wchild_${tag}`, name: 'Child', kind: 'department', parent_business_unit_id: `bu_wparent_${tag}`, organization_id: orgId, active: true });
  await sys('sys_business_unit_member', { id: `wm_a_${tag}`, business_unit_id: `bu_wparent_${tag}`, user_id: id.alice });
  await sys('sys_business_unit_member', { id: `wm_c_${tag}`, business_unit_id: `bu_wparent_${tag}`, user_id: id.carol });
  await sys('sys_business_unit_member', { id: `wm_b_${tag}`, business_unit_id: `bu_wchild_${tag}`, user_id: id.bob });

  const noteIds = {} as Record<Who, string>;
  for (const who of WHO) {
    const r = await stack.apiAs(tokens[who], 'POST', OBJ, { title: `${who} ${tag} note` });
    expect(r.status, `${who} creates note`).toBeLessThan(300);
    const body: any = await r.json().catch(() => ({}));
    noteIds[who] = body?.id ?? body?.record?.id
      ?? (await ql.findOne('showcase_private_note', { where: { title: `${who} ${tag} note` }, context: SYS }))?.id;
    expect(noteIds[who], `${who} note id resolved`).toBeTruthy();
  }
  return { stack, tokens, noteIds, ql };
}

/** PATCH as `who`, then report the row's REAL title from a system read. */
async function tryEdit(w: World, who: Who, targetId: string, newTitle: string): Promise<{ status: number; titleAfter: string }> {
  const r = await w.stack.apiAs(w.tokens[who], 'PATCH', `${OBJ}/${targetId}`, { title: newTitle });
  const row = await w.ql.findOne('showcase_private_note', { where: { id: targetId }, context: { isSystem: true } });
  return { status: r.status, titleAfter: String(row?.title ?? '') };
}

describe('showcase: scope-depth write — `unit` widens edits to BU co-members (ADR-0057 D1)', () => {
  let w: World;
  afterAll(async () => { await w?.stack?.stop(); });

  it('boots', async () => { w = await bootWriteWorld('u', { writeScope: 'unit' }); }, 120_000);

  it("a co-member's note IS editable under writeScope 'unit'", async () => {
    const r = await tryEdit(w, 'alice', w.noteIds.carol, 'edited by alice');
    expect(r.status, 'co-member edit accepted').toBeLessThan(300);
    expect(r.titleAfter, 'the write actually landed').toBe('edited by alice');
  });

  it("a CHILD-BU member's note is NOT editable — 'unit' does not descend", async () => {
    const r = await tryEdit(w, 'alice', w.noteIds.bob, 'must not land');
    expect(r.status, 'child-BU edit rejected').toBeGreaterThanOrEqual(400);
    expect(r.titleAfter, 'row untouched').toBe('bob u note');
  });
});

describe('showcase: scope-depth write — absent writeScope stays owner-only even under a wide readScope', () => {
  let w: World;
  afterAll(async () => { await w?.stack?.stop(); });

  it('boots', async () => { w = await bootWriteWorld('d', { /* no writeScope */ }); }, 120_000);

  it("the co-member's note is READABLE (readScope 'unit')…", async () => {
    const r = await w.stack.apiAs(w.tokens.alice, 'GET', `${OBJ}/${w.noteIds.carol}`);
    expect(r.status, 'read widened by readScope').toBe(200);
  });

  it('…yet NOT editable — the write axis defaults to own and gates independently', async () => {
    const r = await tryEdit(w, 'alice', w.noteIds.carol, 'must not land');
    expect(r.status, 'write denied despite readability').toBeGreaterThanOrEqual(400);
    expect(r.titleAfter, 'row untouched').toBe('carol d note');
  });

  it('the owner still edits their own note', async () => {
    const r = await tryEdit(w, 'alice', w.noteIds.alice, 'alice edits herself');
    expect(r.status).toBeLessThan(300);
    expect(r.titleAfter).toBe('alice edits herself');
  });
});
