// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0093 D8.1] The rule a service door asks before it serves a person what an
// organization holds: a current membership in that organization, read off the
// execution context's own membership set.

import { describe, expect, it } from 'vitest';
import {
  admitsOrganizationRecord,
  memberOrganizationsOf,
  memberOrganizationsWhere,
  servedOrganizations,
  servedOrganizationsWhere,
  servesOrganization,
} from './organization-membership.js';

const person = (accessible_org_ids: unknown, extra: Record<string, unknown> = {}) =>
  ({ userId: 'u1', accessible_org_ids, ...extra });

describe('memberOrganizationsOf — whose records a caller may be served', () => {
  it('is the membership set of a person, deduplicated, an empty one included', () => {
    expect(memberOrganizationsOf(person(['org_a', 'org_b', 'org_a']))).toEqual(['org_a', 'org_b']);
    expect(memberOrganizationsOf(person([]))).toEqual([]);
  });

  it.each([
    ['a system context', person([], { isSystem: true })],
    ['a caller at the platform rung', person([], { posture: 'PLATFORM_ADMIN' })],
    ['a context that names no user', { accessible_org_ids: [] }],
    ['a context that carries no membership set', { userId: 'u1', tenantId: 'org_a' }],
    ['no context', undefined],
  ])('does not bound %s', (_name, context) => {
    expect(memberOrganizationsOf(context)).toBeUndefined();
    expect(admitsOrganizationRecord(context, 'org_a')).toBe(true);
    expect(admitsOrganizationRecord(context, null)).toBe(true);
    expect(memberOrganizationsWhere(memberOrganizationsOf(context))).toBeUndefined();
  });

  it.each(['TENANT_ADMIN', 'MEMBER', 'EXTERNAL'])('bounds a caller at the %s rung', (posture) => {
    expect(admitsOrganizationRecord(person(['org_b'], { posture }), 'org_a')).toBe(false);
  });
});

describe('admitsOrganizationRecord — a record of an organization, and a record of none', () => {
  it('a record that names an organization is for its current members', () => {
    expect(admitsOrganizationRecord(person(['org_a']), 'org_a')).toBe(true);
    expect(admitsOrganizationRecord(person(['org_a', 'org_b']), 'org_b')).toBe(true);
    expect(admitsOrganizationRecord(person(['org_b']), 'org_a')).toBe(false);
    expect(admitsOrganizationRecord(person([]), 'org_a')).toBe(false);
  });

  it('an active organization is not a membership', () => {
    expect(admitsOrganizationRecord(person(['org_b'], { tenantId: 'org_a' }), 'org_a')).toBe(false);
  });

  it.each([[null], [undefined], ['']])('a record that names none (%j) is refused only to a member of no organization', (none) => {
    expect(admitsOrganizationRecord(person(['org_b']), none)).toBe(true);
    expect(admitsOrganizationRecord(person([]), none)).toBe(false);
  });
});

describe('memberOrganizationsWhere — the same rule as a filter', () => {
  it('keeps the rows of the organizations named and the rows of none, as one $and member', () => {
    expect(memberOrganizationsWhere(['org_a'])).toEqual({
      $and: [{ $or: [{ organization_id: 'org_a' }, { organization_id: null }] }],
    });
    expect(memberOrganizationsWhere(['org_a', 'org_b'], 'org')).toEqual({
      $and: [{ $or: [{ org: { $in: ['org_a', 'org_b'] } }, { org: null }] }],
    });
  });

  it('keeps only the rows of no organization for a member of none', () => {
    expect(memberOrganizationsWhere([])).toEqual({ $and: [{ organization_id: null }] });
  });
});

describe('servedOrganizations — whose records a door that asks a grant serves', () => {
  const both = (tenantId?: string) => person(['org_a', 'org_b'], { tenantId });

  it.each([['single'], [undefined]] as const)('where no wall stands (%s) the memberships decide, and a record of none is for a member of any', (posture) => {
    for (const active of ['org_a', 'org_b', undefined]) {
      const served = servedOrganizations(both(active), posture)!;
      expect(served).toEqual(['org_a', 'org_b', null]);
      for (const id of ['org_a', 'org_b', 'org_c', '', null, undefined]) {
        expect(servesOrganization(served, id)).toBe(admitsOrganizationRecord(both(active), id));
      }
    }
    expect(servedOrganizations(person([]), posture)).toEqual([]);
    expect(servedOrganizations({ userId: 'u1', tenantId: 'org_a' }, posture)).toBeUndefined();
  });

  it('under `isolated`, the active organization alone, and no record that names none', () => {
    expect(servedOrganizations(both('org_a'), 'isolated')).toEqual(['org_a']);
    expect(servedOrganizations(both('org_b'), 'isolated')).toEqual(['org_b']);
    expect(servedOrganizations(both(), 'isolated')).toEqual([]);
    expect(servedOrganizations(person([], { tenantId: 'org_a' }), 'isolated')).toEqual([]);
    expect(servedOrganizations({ userId: 'u1', tenantId: 'org_a' }, 'isolated')).toEqual(['org_a']);
    expect(servedOrganizations(undefined, 'isolated')).toEqual([]);
    expect(servesOrganization(['org_a'], null)).toBe(false);
  });

  it('an active organization is no membership of it', () => {
    expect(servedOrganizations(person(['org_b'], { tenantId: 'org_a' }), 'isolated')).toEqual([]);
  });

  it('under `group`, every organization of the caller, and no record that names none', () => {
    expect(servedOrganizations(both('org_a'), 'group')).toEqual(['org_a', 'org_b']);
    expect(servedOrganizations(person([]), 'group')).toEqual([]);
  });

  it.each(['single', 'group', 'isolated'] as const)('does not bound the system or platform standing (%s)', (posture) => {
    expect(servedOrganizations(person([], { isSystem: true }), posture)).toBeUndefined();
    expect(servedOrganizations(person([], { posture: 'PLATFORM_ADMIN' }), posture)).toBeUndefined();
  });

  it('as a filter, one $and member', () => {
    expect(servedOrganizationsWhere(['org_a', null])).toEqual(memberOrganizationsWhere(['org_a']));
    expect(servedOrganizationsWhere([null])).toEqual({ $and: [{ organization_id: null }] });
    expect(servedOrganizationsWhere(['org_a'])).toEqual({ $and: [{ organization_id: 'org_a' }] });
    expect(servedOrganizationsWhere(['org_a', 'org_b'], 'org')).toEqual({ $and: [{ org: { $in: ['org_a', 'org_b'] } }] });
  });
});
