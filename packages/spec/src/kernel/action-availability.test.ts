// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { actionFeatureGates, resolveActionAvailability } from './action-availability';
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

describe('resolveActionAvailability — the deployment feature gate, read from the registry', () => {
  it.each(CLOUD_MANAGED_AI_ACTIONS)('%s.%s is unavailable while cloudManaged is on', (object, action) => {
    const answer = resolveActionAvailability({ object, action }, { cloudManaged: true });
    expect(answer).toMatchObject({ available: false, feature: 'cloudManaged', semantics: 'hide-when-on' });
    expect(answer.available === false && answer.reason).toContain("'cloudManaged'");
  });

  it.each(CLOUD_MANAGED_AI_ACTIONS)('%s.%s stays available while cloudManaged is off or unread', (object, action) => {
    expect(resolveActionAvailability({ object, action }, { cloudManaged: false })).toEqual({ available: true });
    expect(resolveActionAvailability({ object, action }, {})).toEqual({ available: true });
  });

  it('answers every action path booked under cloudManaged, and nothing booked elsewhere', () => {
    const booked = PUBLIC_AUTH_FEATURES.cloudManaged.gatedInputs.filter((p) => p.split('.').length === 3);
    for (const path of booked) {
      const [object, , action] = path.split('.');
      expect(resolveActionAvailability({ object, action }, { cloudManaged: true }).available, path).toBe(false);
    }
    // An action no flag books is never withheld.
    expect(resolveActionAvailability({ object: 'sys_invitation', action: 'reject_invitation' }, { cloudManaged: true }))
      .toEqual({ available: true });
  });

  it('ignores param and field-group paths: they are not actions', () => {
    // `phoneNumber` books only params of create_user; the action itself is booked under admin and cloudManaged.
    expect(actionFeatureGates({ object: 'sys_user', action: 'create_user' })).not.toContain('phoneNumber');
    expect(actionFeatureGates({ object: 'sys_organization', action: 'group_structure' })).toEqual([]);
  });

  it('reads each semantics the way its canonical gate does', () => {
    // opt-in: withheld unless on.
    expect(resolveActionAvailability({ object: 'sys_user', action: 'impersonate_user' }, { admin: false }))
      .toMatchObject({ available: false, feature: 'admin', semantics: 'opt-in' });
    expect(resolveActionAvailability({ object: 'sys_user', action: 'impersonate_user' }, { admin: true }).available).toBe(true);
    // default-on: withheld only when explicitly off.
    expect(resolveActionAvailability({ object: 'sys_organization', action: 'set_active_organization' }, { multiOrgEnabled: false }))
      .toMatchObject({ available: false, feature: 'multiOrgEnabled', semantics: 'default-on' });
    expect(resolveActionAvailability({ object: 'sys_organization', action: 'set_active_organization' }, { multiOrgEnabled: true }).available)
      .toBe(true);
  });

  it('an absent flag decides nothing, even under opt-in, whose present-but-off value withholds', () => {
    // impersonate_user is booked under `admin` (opt-in) alone.
    expect(actionFeatureGates({ object: 'sys_user', action: 'impersonate_user' })).toEqual(['admin']);
    expect(resolveActionAvailability({ object: 'sys_user', action: 'impersonate_user' }, {})).toEqual({ available: true });
    expect(resolveActionAvailability({ object: 'sys_user', action: 'impersonate_user' }, { cloudManaged: false }))
      .toEqual({ available: true });
  });

  it('says where the change is made for cloudManaged; other flags keep the generic sentence', () => {
    const managed = resolveActionAvailability({ object: 'sys_member', action: 'remove_member' }, { cloudManaged: true });
    const optIn = resolveActionAvailability({ object: 'sys_user', action: 'impersonate_user' }, { admin: false });
    if (managed.available || optIn.available) throw new Error('expected both withheld');
    // The flag is named, and the reader is sent to the hosting organisation.
    expect(managed.reason).toContain("'cloudManaged'");
    expect(managed.reason).toContain('hosting organisation');
    expect(optIn.reason).toContain("'admin'");
    expect(optIn.reason).not.toContain('hosting organisation');
  });

  it('cloudManaged closes each booked action with its own sentence, never the fallback', () => {
    const booked = PUBLIC_AUTH_FEATURES.cloudManaged.gatedInputs.filter((p) => p.split('.')[1] === 'actions');
    const reasonOf = (object: string, action: string): string => {
      const answer = resolveActionAvailability({ object, action }, { cloudManaged: true });
      if (answer.available) throw new Error(`${object}.${action} is not withheld`);
      return answer.reason;
    };
    for (const path of booked) {
      const [object, , action] = path.split('.');
      const reason = reasonOf(object, action);
      // Every refusal names the flag, and closes with the action's own sentence: a newly booked action owes one.
      expect(reason, path).toContain("'cloudManaged'");
      expect(reason, path).not.toContain("Make this change in the hosting organisation's console instead.");
    }
    // Setup → Users is where a person is added, so only the invitation and local-account actions point there.
    const pointsToSetupUsers = booked.filter((p) => {
      const [object, , action] = p.split('.');
      return reasonOf(object, action).includes('Setup → Users');
    });
    expect(pointsToSetupUsers.sort()).toEqual([
      'sys_invitation.actions.admit_invitation',
      'sys_invitation.actions.copy_invitation_link',
      'sys_invitation.actions.invite_user',
      'sys_invitation.actions.resend_invitation',
      'sys_member.actions.invite_user',
      'sys_organization.actions.invite_user',
      'sys_user.actions.create_user',
      'sys_user.actions.invite_user',
    ]);
    // Creating an organization has no alternative here: the sentence says what is not done, and offers none.
    const create = reasonOf('sys_organization', 'create_organization');
    expect(create).toContain('is not created here');
    expect(create).not.toContain('instead');
  });

  it('names the first withholding flag in registry order when two gate one action', () => {
    expect(actionFeatureGates({ object: 'sys_member', action: 'remove_member' })).toEqual(['organization', 'cloudManaged']);
    expect(resolveActionAvailability({ object: 'sys_member', action: 'remove_member' }, { organization: false, cloudManaged: true }))
      .toMatchObject({ available: false, feature: 'organization' });
    expect(resolveActionAvailability({ object: 'sys_member', action: 'remove_member' }, { organization: true, cloudManaged: true }))
      .toMatchObject({ available: false, feature: 'cloudManaged' });
  });
});
