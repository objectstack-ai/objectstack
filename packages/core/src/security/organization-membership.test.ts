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
  organizationsAdmit,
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

describe('organizationsAdmit — the same rule for a service handed the organizations alone', () => {
  it.each([
    [['org_a']],
    [['org_a', 'org_b']],
    [['org_b']],
    [[]],
  ])('answers for %j what the rule answers for a member of exactly those', (organizations) => {
    for (const named of ['org_a', 'org_b', '', null, undefined]) {
      expect(organizationsAdmit(organizations, named)).toBe(admitsOrganizationRecord(person(organizations), named));
    }
  });

  it('admits nothing for an empty list, and a record that names none for any other', () => {
    expect(organizationsAdmit([], 'org_a')).toBe(false);
    expect(organizationsAdmit([], null)).toBe(false);
    expect(organizationsAdmit(['org_a'], null)).toBe(true);
  });
});
