// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { RLS_DENY_FILTER } from '@objectstack/spec/data';
import {
  anyOrganizationScope,
  callerOfOrganizationFace,
  ORGANIZATION_FACE_KEY,
  organizationFaceFor,
  organizationFacesOf,
  organizationScopeOf,
} from './organization-grants.js';

const BASELINE = { positions: ['org_member', 'everyone'], permissions: [], systemPermissions: [], posture: 'MEMBER' };
const HELD_IN_A = { positions: ['org_admin'], permissions: ['set_a'], systemPermissions: ['cap_a'], posture: 'TENANT_ADMIN' };
const HELD_IN_B = { positions: ['org_member', 'everyone', 'seller'], permissions: ['set_b'], systemPermissions: [], posture: 'MEMBER' };

const caller = (over: Record<string, unknown> = {}): any => ({
  userId: 'u1', tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_b', 'org_c'], email: 'u1@example.com', ...HELD_IN_A, ...over,
});
const grantsOf = ({ positions, permissions, systemPermissions, posture }: any) => ({ positions, permissions, systemPermissions, posture });

describe('[ADR-0105 D4] organizationFacesOf', () => {
  it('judges each organization by the grants held there, the active one first', () => {
    const faces = organizationFacesOf(
      caller({ organization_grants: [{ organization_ids: ['org_b'], ...HELD_IN_B }, { organization_ids: ['org_c'], ...BASELINE }] }),
      ['org_c', 'org_b', 'org_a'],
    )!;
    expect(faces.map((f) => [f.organizationIds, grantsOf(f.context)])).toEqual([
      [['org_a'], HELD_IN_A],
      [['org_c'], BASELINE],
      [['org_b'], HELD_IN_B],
    ]);
  });

  it('gives an organization no entry covers the member baseline, never the active grants', () => {
    const faces = organizationFacesOf(caller(), ['org_a', 'org_b', 'org_c'])!;
    expect(faces.map((f) => [f.organizationIds, grantsOf(f.context)])).toEqual([
      [['org_a'], HELD_IN_A],
      [['org_b', 'org_c'], BASELINE],
    ]);
  });

  it('keeps an external caller external, and an agent account empty, where no entry covers the organization', () => {
    const external = organizationFacesOf(caller({ posture: 'EXTERNAL', audience: 'external' }), ['org_a', 'org_b'])!;
    expect(external[1].context).toMatchObject({ positions: ['org_external'], permissions: [], posture: 'EXTERNAL', audience: 'external' });
    const agent = organizationFacesOf(caller({ principalKind: 'agent' }), ['org_a', 'org_b'])!;
    expect(grantsOf(agent[1].context)).toEqual({ ...BASELINE, positions: [] });
  });

  it('answers null where the envelope as it stands judges every organization', () => {
    expect(organizationFacesOf(caller(), ['org_a'])).toBeNull();
    expect(organizationFacesOf(caller(), [])).toBeNull();
    expect(organizationFacesOf(caller({ organization_grants: [{ organization_ids: ['org_b', 'org_c'], ...HELD_IN_A }] }), ['org_a', 'org_b', 'org_c'])).toBeNull();
    // A platform operator's standing is the deployment's.
    expect(organizationFacesOf(caller({ posture: 'PLATFORM_ADMIN' }), ['org_a', 'org_b'])).toBeNull();
  });

  it('changes the grants and nothing else: the active organization stays the active one', () => {
    const face = organizationFaceFor(caller({ organization_grants: [{ organization_ids: ['org_b'], ...HELD_IN_B }] }), 'org_b');
    expect(face).toMatchObject({ userId: 'u1', tenantId: 'org_a', email: 'u1@example.com', ...HELD_IN_B });
  });

  it('judges a caller with no active organization by each entry, and an uncovered organization by the baseline', () => {
    const faces = organizationFacesOf(
      { ...caller({ organization_grants: [{ organization_ids: ['org_b'], ...HELD_IN_B }] }), tenantId: undefined }, ['org_a', 'org_b'],
    )!;
    expect(faces.map((f) => [f.organizationIds, grantsOf(f.context)])).toEqual([[['org_a'], BASELINE], [['org_b'], HELD_IN_B]]);
  });

  it('is undone by callerOfOrganizationFace, and is the same again when planned from a face', () => {
    const own = caller({ organization_grants: [{ organization_ids: ['org_b'], ...HELD_IN_B }] });
    const plan = (context: any) => organizationFacesOf(context, own.accessible_org_ids)!.map((f) => [f.organizationIds, grantsOf(f.context)]);
    for (const { context } of organizationFacesOf(own, own.accessible_org_ids)!) {
      const back = callerOfOrganizationFace(context);
      expect(grantsOf(back)).toEqual(HELD_IN_A);
      expect(back).not.toHaveProperty(ORGANIZATION_FACE_KEY);
      expect(plan(back)).toEqual(plan(own));
      // A copy that lost the operation-private keys plans the same.
      const { [ORGANIZATION_FACE_KEY]: _mark, ...stripped } = context;
      expect(plan(callerOfOrganizationFace(stripped))).toEqual(plan(own));
    }
  });

  it('never gives a delegated principal the grants of an organization in place of its ceiling', () => {
    const delegated = caller({
      permissions: ['ceiling'], positions: [], onBehalfOf: { userId: 'u2' },
      organization_grants: [{ organization_ids: ['org_a'], ...HELD_IN_A }],
    });
    expect(callerOfOrganizationFace(delegated)).toMatchObject({ permissions: ['ceiling'], positions: [] });
  });
});

describe('[ADR-0105 D4] anyOrganizationScope', () => {
  const owned = () => ({ owner_id: 'u1' });

  it('gives organizations that ask the same of their rows one term', () => {
    expect(anyOrganizationScope([
      organizationScopeOf(['org_a'], owned()),
      organizationScopeOf(['org_b'], { $and: [{ organization_id: { $in: ['org_b'] } }, owned()] }),
    ])).toEqual({ $and: [{ organization_id: { $in: ['org_a', 'org_b'] } }, owned()] });
    expect(anyOrganizationScope([organizationScopeOf(['org_a'], null), organizationScopeOf(['org_b'], null)]))
      .toEqual({ organization_id: { $in: ['org_a', 'org_b'] } });
  });

  it('keeps organizations that ask different things apart, each bounded to its own rows', () => {
    expect(anyOrganizationScope([organizationScopeOf(['org_a'], null), organizationScopeOf(['org_b'], owned())])).toEqual({
      $or: [{ organization_id: { $in: ['org_a'] } }, { $and: [{ organization_id: { $in: ['org_b'] } }, owned()] }],
    });
  });

  it('drops an organization whose rows are denied, and answers null where every one is', () => {
    const denied = organizationScopeOf(['org_a'], RLS_DENY_FILTER as Record<string, unknown>);
    expect(anyOrganizationScope([denied, organizationScopeOf(['org_b'], null)])).toEqual({ organization_id: { $in: ['org_b'] } });
    expect(anyOrganizationScope([denied])).toBeNull();
    // A scope that names only other organizations admits none of these rows.
    expect(anyOrganizationScope([organizationScopeOf(['org_a'], { organization_id: { $in: ['org_b'] } })])).toBeNull();
  });
});
