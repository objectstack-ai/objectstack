// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { AUTO_ORG_ADMIN_GRANT_REASON_PREFIX, isSystemPermissionSetGrant } from './system-grant';

describe('isSystemPermissionSetGrant (objectstack#41281)', () => {
  it('a row the system wrote: no granter (ADR-0118 D1)', () => {
    for (const grantedBy of [null, undefined, '', '  ']) {
      expect(isSystemPermissionSetGrant({ granted_by: grantedBy }), String(grantedBy)).toBe(true);
    }
  });

  it('a pre-18.0 row an administrator wrote by hand with no granter reads as the platform’s too (ruling 7739654351)', () => {
    // Old, no end, a human reason: indistinguishable from a system row by its columns. Knowingly out of scope.
    expect(isSystemPermissionSetGrant({ granted_by: null, reason: 'Covering east region', permission_set: 'crm_sales_mgr' })).toBe(true);
  });

  it('a row the organization-admin reconcile wrote, even with a person attributed', () => {
    expect(
      isSystemPermissionSetGrant({
        granted_by: 'usr_1',
        permission_set: 'organization_admin',
        reason: `${AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}: granted from membership grade 'admin' → organization_admin`,
      }),
    ).toBe(true);
    expect(
      isSystemPermissionSetGrant({ granted_by: 'usr_1', permission_set: 'organization_admin_no_bypass', reason: `${AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}: x` }),
    ).toBe(true);
  });

  it('the reconcile marker typed into the reason of any other set is just text', () => {
    expect(
      isSystemPermissionSetGrant({ granted_by: 'usr_1', permission_set: 'crm_sales_mgr', reason: `${AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}: looks official` }),
    ).toBe(false);
    expect(isSystemPermissionSetGrant({ granted_by: 'usr_1', reason: `${AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}: no set named` })).toBe(false);
  });

  it('a row an administrator gave by hand is not', () => {
    expect(isSystemPermissionSetGrant({ granted_by: 'usr_1' })).toBe(false);
    expect(isSystemPermissionSetGrant({ granted_by: 'usr_1', reason: 'Covering the Q4 audit' })).toBe(false);
    // The marker counts only at the start of the reason.
    expect(isSystemPermissionSetGrant({ granted_by: 'usr_1', reason: `not ${AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}` })).toBe(false);
  });

  it('no row is not a system grant', () => {
    expect(isSystemPermissionSetGrant(null)).toBe(false);
    expect(isSystemPermissionSetGrant(undefined)).toBe(false);
  });
});
