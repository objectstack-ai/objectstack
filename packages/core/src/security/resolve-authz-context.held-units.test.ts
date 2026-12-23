// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] Each permission-set address states the business units the
 * set is held at: the unit every assignment that brings it is anchored to, and
 * `null` for a holding without one (an assignment that names no unit, a direct
 * grant, the `everyone` baseline, a membership role). The list is canonical:
 * each unit once, ids sorted, `null` last.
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

/** The units of each address `resolveUserAuthzGrants` answers for these posts, by set name. */
async function unitsHeld(
  posts: ReadonlyArray<Record<string, unknown>>,
  opts: { role?: string; direct?: string[] } = {},
): Promise<Record<string, Array<string | null> | undefined>> {
  const ql = bindStaticSecurityCatalog(makeRecordingQl({
    sys_user: [{ id: 'u1', email: 'u1@example.com' }],
    sys_member: [{ user_id: 'u1', organization_id: ORG, role: opts.role ?? 'member' }],
    sys_user_position: [...posts],
    sys_user_permission_set: (opts.direct ?? []).map((name) => ({ id: `g_${name}`, user_id: 'u1', permission_set: name, organization_id: ORG })),
    sys_metadata_activation: [],
  }), CATALOG);
  const grants = await resolveUserAuthzGrants(ql, 'u1', { tenantId: ORG, nowMs: NOW });
  for (const address of grants.permissionSetAddresses ?? []) PermissionSetAddressSchema.parse(address);
  return Object.fromEntries((grants.permissionSetAddresses ?? []).map((a) => [a.name, a.units]));
}

describe('[ADR-0090 Addendum] a permission-set address states the units the set is held at', () => {
  it('an anchored post: its unit', async () => {
    expect((await unitsHeld([post('lead', 'bu_east')])).lead_set).toEqual(['bu_east']);
  });

  it('a post without a unit: null', async () => {
    expect((await unitsHeld([post('lead', null)])).lead_set).toEqual([null]);
  });

  it('a direct grant, the everyone baseline and a membership role: null', async () => {
    const held = await unitsHeld([post('viewer', 'bu_west')], { role: 'admin', direct: ['direct_set'] });
    expect(held).toEqual({ direct_set: [null], role_set: [null], base_set: [null], view_set: ['bu_west'] });
  });

  it('the everyone baseline stays held without a unit beside an everyone assignment that names one', async () => {
    expect((await unitsHeld([post('everyone', 'bu_east')])).base_set).toEqual(['bu_east', null]);
  });

  it('an expired post and one not yet valid state nothing, for a set another post still brings too', async () => {
    const lapsed = post('lead', 'bu_east', { valid_until: at(-DAY) });
    const pending = post('lead', 'bu_north', { id: 'p_pending', valid_from: at(DAY) });
    expect((await unitsHeld([lapsed, pending])).lead_set).toBeUndefined();
    expect((await unitsHeld([lapsed, pending, post('clerk', 'bu_west')])).lead_set).toEqual(['bu_west']);
  });

  it('a post in another organization states nothing', async () => {
    const elsewhere = post('lead', 'bu_east', { organization_id: 'org_b' });
    expect((await unitsHeld([elsewhere])).lead_set).toBeUndefined();
    expect((await unitsHeld([elsewhere, post('clerk', 'bu_west')])).lead_set).toEqual(['bu_west']);
  });

  it('one set through two posts, two positions or one: every unit once, sorted, null last', async () => {
    expect((await unitsHeld([post('lead', 'bu_west'), post('clerk', 'bu_east')])).lead_set).toEqual(['bu_east', 'bu_west']);
    expect((await unitsHeld([post('lead', null), post('lead', 'bu_west'), post('clerk', 'bu_west'), post('lead', 'bu_east')])).lead_set)
      .toEqual(['bu_east', 'bu_west', null]);
  });

  it('one set through a post and a direct grant is held at both', async () => {
    expect((await unitsHeld([post('lead', 'bu_east')], { direct: ['lead_set'] })).lead_set).toEqual(['bu_east', null]);
  });

  it('the order of the rows does not reach the answer', async () => {
    const posts = [post('lead', 'bu_west'), post('viewer', 'bu_east'), post('clerk', null), post('lead', 'bu_east')];
    expect(await unitsHeld([...posts].reverse())).toEqual(await unitsHeld(posts));
  });
});
