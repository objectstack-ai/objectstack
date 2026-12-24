// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] Each permission-set address states the posts the set is
 * held through: one (position, unit) pair per assignment that brings it, with
 * the unit the assignment is anchored to or `null`. A direct grant is the post
 * `{ position: null, unit: null }`; the `everyone` baseline and a membership
 * role are their position's name without a unit. The list is canonical: each
 * post once, by position and then by unit, `null` last.
 */

import { describe, it, expect } from 'vitest';
import { PermissionSetAddressSchema } from '@objectstack/spec/kernel';
import { resolveUserAuthzGrants } from './resolve-authz-context.js';
import { makeRecordingQl } from './__tests__/resolve-authz-context.batch-equivalence.testkit.js';
import { bindStaticSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const ORG = 'org_a';
const NOW = Date.parse('2026-01-15T00:00:00.000Z');
const DAY = 86_400_000;
const at = (offset: number) => new Date(NOW + offset).toISOString();

const CATALOG = {
  permissions: ['lead_set', 'view_set', 'base_set', 'role_set', 'direct_set'].map((name) => ({ name })),
  positions: [
    { name: 'lead', permissionSets: ['lead_set'] },
    { name: 'clerk', permissionSets: ['lead_set'] },
    { name: 'viewer', permissionSets: ['view_set'] },
    { name: 'org_admin', permissionSets: ['role_set'] },
    { name: 'everyone', permissionSets: ['base_set'] },
  ],
};

const post = (position: string, business_unit_id: string | null, more: Record<string, unknown> = {}) => ({
  id: `p_${position}_${business_unit_id}`, user_id: 'u1', position, organization_id: ORG, business_unit_id, valid_from: null, valid_until: null, ...more,
});

type Held = Array<[position: string | null, unit: string | null]>;

/** The posts of each address `resolveUserAuthzGrants` answers for these assignments, by set name. */
async function postsHeld(
  posts: ReadonlyArray<Record<string, unknown>>,
  opts: { role?: string; direct?: string[] } = {},
): Promise<Record<string, Held>> {
  const ql = bindStaticSecurityCatalog(makeRecordingQl({
    sys_user: [{ id: 'u1', email: 'u1@example.com' }],
    sys_member: [{ user_id: 'u1', organization_id: ORG, role: opts.role ?? 'member' }],
    sys_user_position: [...posts],
    sys_user_permission_set: (opts.direct ?? []).map((name) => ({ id: `g_${name}`, user_id: 'u1', permission_set: name, organization_id: ORG })),
    sys_metadata_activation: [],
  }), CATALOG);
  const grants = await resolveUserAuthzGrants(ql, 'u1', { tenantId: ORG, nowMs: NOW });
  for (const address of grants.permissionSetAddresses ?? []) PermissionSetAddressSchema.parse(address);
  return Object.fromEntries((grants.permissionSetAddresses ?? []).map((a) => [a.name, a.posts!.map((p) => [p.position, p.unit])]));
}

describe('[ADR-0090 Addendum] a permission-set address states the posts the set is held through', () => {
  it('an assignment: its position with its unit, or without one', async () => {
    expect((await postsHeld([post('lead', 'bu_east')])).lead_set).toEqual([['lead', 'bu_east']]);
    expect((await postsHeld([post('lead', null)])).lead_set).toEqual([['lead', null]]);
    expect((await postsHeld([post('lead', '')])).lead_set).toEqual([['lead', null]]);
  });

  it('a direct grant names no position; the everyone baseline and a membership role name theirs, without a unit', async () => {
    const held = await postsHeld([post('viewer', 'bu_west')], { role: 'admin', direct: ['direct_set'] });
    expect(held).toEqual({
      direct_set: [[null, null]], role_set: [['org_admin', null]], base_set: [['everyone', null]], view_set: [['viewer', 'bu_west']],
    });
  });

  it('the everyone baseline stays held without a unit beside an everyone assignment that names one', async () => {
    expect((await postsHeld([post('everyone', 'bu_east')])).base_set).toEqual([['everyone', 'bu_east'], ['everyone', null]]);
  });

  it('an expired post and one not yet valid state nothing, for a set another post still brings too', async () => {
    const lapsed = post('lead', 'bu_east', { valid_until: at(-DAY) });
    const pending = post('lead', 'bu_north', { id: 'p_pending', valid_from: at(DAY) });
    expect((await postsHeld([lapsed, pending])).lead_set).toBeUndefined();
    expect((await postsHeld([lapsed, pending, post('clerk', 'bu_west')])).lead_set).toEqual([['clerk', 'bu_west']]);
  });

  it('a post in another organization states nothing', async () => {
    const elsewhere = post('lead', 'bu_east', { organization_id: 'org_b' });
    expect((await postsHeld([elsewhere])).lead_set).toBeUndefined();
    expect((await postsHeld([elsewhere, post('clerk', 'bu_west')])).lead_set).toEqual([['clerk', 'bu_west']]);
  });

  it('one set through two positions in one unit is held through two posts', async () => {
    expect((await postsHeld([post('lead', 'bu_east'), post('clerk', 'bu_east')])).lead_set)
      .toEqual([['clerk', 'bu_east'], ['lead', 'bu_east']]);
  });

  it('canonical: each post once, by position and then by unit, null last', async () => {
    const posts = [
      post('lead', null), post('lead', 'bu_west'), post('clerk', 'bu_west'), post('lead', 'bu_east'),
      post('lead', 'bu_east', { id: 'p_twice' }),
    ];
    const expected = [['clerk', 'bu_west'], ['lead', 'bu_east'], ['lead', 'bu_west'], ['lead', null], [null, null]];
    expect((await postsHeld(posts, { direct: ['lead_set', 'lead_set'] })).lead_set).toEqual(expected);
    expect((await postsHeld([...posts].reverse(), { direct: ['lead_set', 'lead_set'] })).lead_set).toEqual(expected);
  });
});
