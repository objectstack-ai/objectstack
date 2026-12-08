// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { actionFeatureGates, isActionAvailable } from './action-availability';
import { PUBLIC_AUTH_FEATURES } from './public-auth-features';

/** The nine AI-exposed platform actions a cloud-managed deployment always refuses. */
const CLOUD_MANAGED_AI_ACTIONS = [
  ['sys_user', 'invite_user'],
  ['sys_member', 'invite_user'],
  ['sys_invitation', 'invite_user'],
  ['sys_organization', 'invite_user'],
  ['sys_invitation', 'resend_invitation'],
  ['sys_invitation', 'accept_invitation'],
  ['sys_member', 'remove_member'],
  ['sys_organization', 'leave_organization'],
  ['sys_organization', 'create_organization'],
] as const;

describe('isActionAvailable — the deployment feature gate, read from the registry', () => {
  it.each(CLOUD_MANAGED_AI_ACTIONS)('%s.%s is unavailable while cloudManaged is on', (object, action) => {
    const answer = isActionAvailable({ object, action }, { cloudManaged: true });
    expect(answer).toMatchObject({ available: false, feature: 'cloudManaged', semantics: 'hide-when-on' });
    expect(answer.available === false && answer.reason).toContain("'cloudManaged'");
  });

  it.each(CLOUD_MANAGED_AI_ACTIONS)('%s.%s stays available while cloudManaged is off or unread', (object, action) => {
    expect(isActionAvailable({ object, action }, { cloudManaged: false })).toEqual({ available: true });
    expect(isActionAvailable({ object, action }, {})).toEqual({ available: true });
  });

  it('answers every action path booked under cloudManaged, and nothing booked elsewhere', () => {
    const booked = PUBLIC_AUTH_FEATURES.cloudManaged.gatedInputs.filter((p) => p.split('.').length === 3);
    for (const path of booked) {
      const [object, , action] = path.split('.');
      expect(isActionAvailable({ object, action }, { cloudManaged: true }).available, path).toBe(false);
    }
    // An action no flag books is never withheld.
    expect(isActionAvailable({ object: 'sys_invitation', action: 'reject_invitation' }, { cloudManaged: true }))
      .toEqual({ available: true });
  });

  it('ignores param and field-group paths: they are not actions', () => {
    // `phoneNumber` books only params of create_user; the action itself is booked under admin and cloudManaged.
    expect(actionFeatureGates({ object: 'sys_user', action: 'create_user' })).not.toContain('phoneNumber');
    expect(actionFeatureGates({ object: 'sys_organization', action: 'group_structure' })).toEqual([]);
  });

  it('reads each semantics the way its canonical gate does', () => {
    // opt-in: withheld unless on.
    expect(isActionAvailable({ object: 'sys_user', action: 'impersonate_user' }, { admin: false }))
      .toMatchObject({ available: false, feature: 'admin', semantics: 'opt-in' });
    expect(isActionAvailable({ object: 'sys_user', action: 'impersonate_user' }, { admin: true }).available).toBe(true);
    // default-on: withheld only when explicitly off.
    expect(isActionAvailable({ object: 'sys_organization', action: 'set_active_organization' }, { multiOrgEnabled: false }))
      .toMatchObject({ available: false, feature: 'multiOrgEnabled', semantics: 'default-on' });
    expect(isActionAvailable({ object: 'sys_organization', action: 'set_active_organization' }, { multiOrgEnabled: true }).available)
      .toBe(true);
  });

  it('names the first withholding flag in registry order when two gate one action', () => {
    expect(actionFeatureGates({ object: 'sys_member', action: 'remove_member' })).toEqual(['organization', 'cloudManaged']);
    expect(isActionAvailable({ object: 'sys_member', action: 'remove_member' }, { organization: false, cloudManaged: true }))
      .toMatchObject({ available: false, feature: 'organization' });
    expect(isActionAvailable({ object: 'sys_member', action: 'remove_member' }, { organization: true, cloudManaged: true }))
      .toMatchObject({ available: false, feature: 'cloudManaged' });
  });
});
