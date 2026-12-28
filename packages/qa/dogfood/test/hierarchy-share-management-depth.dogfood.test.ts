// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0111 D1 (DEPTH extension) — end-to-end proof that a HIERARCHY MANAGER may
// MANAGE shares on a subordinate's record, over HTTP on the showcase, with
// nothing registered beside it.
//
// `SharingService.canManageShares` is unit-tested with a stubbed resolver; here
// the whole chain runs: the REST `POST /data/:object/:id/shares` route →
// `SharingService.grant` → `canManageShares` → the caller's effective write DEPTH
// → the owner set of the platform's own resolver.
//
// Setup: bu_parent ⊃ bu_child, and an unrelated bu_other. The default profile
// grants `writeScope: 'unit_and_below'` on `showcase_private_note`, so DEPTH is
// decided purely by where each caller sits in the org chart:
//   - `manager` is anchored to bu_parent → its unit_and_below owner-set covers
//     the whole subtree, including `sub` in bu_child.
//   - `sub` is anchored to bu_child and OWNS the note.
//   - `peer` is anchored to the unrelated bu_other → its owner-set never covers `sub`.
// So the manager may share `sub`'s note (canManageShares via DEPTH), the peer may
// not (403). Ownership + Modify-All are covered by unit tests; this
// isolates the DEPTH path.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';

const OBJ = 'showcase_private_note';
const WHO = ['manager', 'sub', 'peer'] as const;
type Who = (typeof WHO)[number];

// Everyone gets unit_and_below WRITE depth on the note; the org chart decides who
// each caller's depth actually reaches.
const managerProfile = PermissionSetSchema.parse({
  name: 'share_depth_profile',
  label: 'Share Depth',
  isDefault: true,
  objects: {
    showcase_private_note: {
      allowRead: true, allowCreate: true, allowEdit: true,
      readScope: 'unit_and_below', writeScope: 'unit_and_below',
    },
  },
});

/** The organization the caller of `token` acts in: a unit or a post counts only there. */
async function actingOrganization(stack: VerifyStack, token: string): Promise<string> {
  const org = (await stack.contextFor(token)).tenantId;
  if (typeof org !== 'string' || org === '') throw new Error('fixture: the caller resolves no active organization');
  return org;
}

interface World {
  stack: VerifyStack;
  tokens: Record<Who, string>;
  ids: Record<Who, string>;
  noteId: string;
}

let world: World;

beforeAll(async () => {
  const stack = await bootShowcase({
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, managerProfile] }),
  });
  await stack.signIn();
  const tokens = {} as Record<Who, string>;
  for (const who of WHO) tokens[who] = await stack.signUp(`sharedepth-${who}@verify.test`);

  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const sys = (o: string, d: any) => ql.insert(o, d, { context: { isSystem: true } });

  const uid = async (who: Who) =>
    (await ql.findOne('sys_user', { where: { email: `sharedepth-${who}@verify.test` }, context: { isSystem: true } }))?.id;
  const ids = {} as Record<Who, string>;
  for (const who of WHO) ids[who] = await uid(who);

  // The hierarchy lives in the organization the callers act in (see
  // `actingOrganization`); the resolver reads units and anchors only there.
  const org = await actingOrganization(stack, tokens.manager);

  // bu_parent ⊃ bu_child; bu_other unrelated.
  await sys('sys_business_unit', { id: 'bu_parent', name: 'Parent', kind: 'division', organization_id: org, active: true });
  await sys('sys_business_unit', { id: 'bu_child', name: 'Child', kind: 'department', parent_business_unit_id: 'bu_parent', organization_id: org, active: true });
  await sys('sys_business_unit', { id: 'bu_other', name: 'Other', kind: 'division', organization_id: org, active: true });

  // Anchor each caller via a position assignment (the resolver prefers the
  // position anchor, ADR-0090 Addendum).
  await sys('sys_user_position', { id: 'up_manager', user_id: ids.manager, position: 'staff', business_unit_id: 'bu_parent', organization_id: org, valid_from: '2000-01-01T00:00:00Z' });
  await sys('sys_user_position', { id: 'up_sub', user_id: ids.sub, position: 'staff', business_unit_id: 'bu_child', organization_id: org, valid_from: '2000-01-01T00:00:00Z' });
  await sys('sys_user_position', { id: 'up_peer', user_id: ids.peer, position: 'staff', business_unit_id: 'bu_other', organization_id: org, valid_from: '2000-01-01T00:00:00Z' });
  // Membership mirrors the anchor (resolver expands members of the subtree units).
  await sys('sys_business_unit_member', { id: 'bm_manager', business_unit_id: 'bu_parent', user_id: ids.manager });
  await sys('sys_business_unit_member', { id: 'bm_sub', business_unit_id: 'bu_child', user_id: ids.sub });
  await sys('sys_business_unit_member', { id: 'bm_peer', business_unit_id: 'bu_other', user_id: ids.peer });

  // The subordinate creates (and thereby owns) the note.
  const created = await stack.apiAs(tokens.sub, 'POST', `/data/${OBJ}`, { title: 'sub note' });
  expect(created.status, 'sub creates note').toBeLessThan(300);
  const body: any = await created.json();
  const noteId = body?.data?.id ?? body?.id ?? body?.record?.id;
  expect(noteId, 'note id resolved from create response').toBeTruthy();

  world = { stack, tokens, ids, noteId };
}, 120_000);

afterAll(async () => { await world?.stack?.stop?.(); });

describe('ADR-0111 D1 DEPTH — hierarchy manager may manage a subordinate\'s shares (e2e)', () => {
  it('the manager (unit_and_below covers the owner) may POST a share on the subordinate\'s note', async () => {
    const { stack, tokens, ids, noteId } = world;
    const res = await stack.apiAs(tokens.manager, 'POST', `/data/${OBJ}/${noteId}/shares`, {
      recipientId: ids.peer, // recipient is immaterial to the manage gate — the CALLER is what's checked
      accessLevel: 'read',
    });
    expect(res.status, 'manager POST /shares').toBe(201);
  });

  it('an unrelated peer (depth does NOT cover the owner) is denied (403)', async () => {
    const { stack, tokens, ids, noteId } = world;
    const res = await stack.apiAs(tokens.peer, 'POST', `/data/${OBJ}/${noteId}/shares`, {
      recipientId: ids.manager,
      accessLevel: 'read',
    });
    expect(res.status, 'peer POST /shares is forbidden').toBe(403);
  });

  it('the record owner may still manage its own shares (sanity)', async () => {
    const { stack, tokens, ids, noteId } = world;
    const res = await stack.apiAs(tokens.sub, 'POST', `/data/${OBJ}/${noteId}/shares`, {
      recipientId: ids.peer,
      accessLevel: 'read',
    });
    expect(res.status, 'owner POST /shares').toBe(201);
  });
});
