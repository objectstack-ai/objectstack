// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41342 — the two `sys_user` actions on `admin/ban-user` (`ban_user`, and
// `deactivate_managed_user` on a cloud-managed environment) tell the
// administrator when the host accepted the deactivation but delivers it to the
// organization later: the door answers `outcome: 'host_deferred'` (plugin-auth
// `admin-ban-endpoints.ts`), and both actions carry copy and a warning tone for
// it. Read off the PARSED object, so the declaration is one the spec accepts.

import { describe, expect, it } from 'vitest';
import { SysUser } from './sys-user.object.js';
import { BAN_USER_OUTCOME_MESSAGES } from './ban-outcome-messages.js';
import { SetupAppTranslations } from '../apps/translations/index.js';

type ActionLike = {
  name: string;
  target?: string;
  successMessage?: unknown;
  outcomeMessages?: Record<string, unknown>;
  outcomeSeverity?: Record<string, string>;
};
const action = (name: string): ActionLike => {
  const found = (SysUser.actions as ActionLike[] | undefined)?.find((a) => a.name === name);
  expect(found, name).toBeDefined();
  return found!;
};

describe('#41342 — a deferred deactivation is told on both ban actions', () => {
  it.each(['ban_user', 'deactivate_managed_user'])(
    '%s: `host_deferred` has its sentence and a warning tone, beside the plain success message as the fallback',
    (name) => {
      const a = action(name);
      expect(a.target).toBe('/api/v1/auth/admin/ban-user');
      // The parse lifts a copy string into the `template` envelope.
      expect(Object.keys(a.outcomeMessages ?? {})).toEqual(['host_deferred']);
      const copy = a.outcomeMessages!.host_deferred as string | { source?: unknown };
      expect(typeof copy === 'string' ? copy : copy.source).toBe(BAN_USER_OUTCOME_MESSAGES.host_deferred);
      expect(a.outcomeSeverity).toEqual({ host_deferred: 'warning' });
      expect(a.successMessage).toBeTruthy();
    },
  );

  it('the sentence says the deactivation landed here and the organization is updated later', () => {
    expect(BAN_USER_OUTCOME_MESSAGES.host_deferred).toMatch(/^Deactivated in this system\./);
    expect(BAN_USER_OUTCOME_MESSAGES.host_deferred).toMatch(/updated when it can be reached/);
  });

  // Read off the served bundle: a leaf left at its source text, or one whose
  // translation went stale, is served in English and fails here.
  it.each(Object.keys(SetupAppTranslations).filter((locale) => locale !== 'en'))(
    '%s: both actions serve the sentence translated, in one spelling',
    (locale) => {
      const actions = SetupAppTranslations[locale]?.objects?.sys_user?._actions;
      const served = ['ban_user', 'deactivate_managed_user'].map(
        (name) => actions?.[name]?.outcomeMessages?.host_deferred,
      );
      expect(served[0]).toBeTruthy();
      expect(served[0]).not.toBe(BAN_USER_OUTCOME_MESSAGES.host_deferred);
      expect(served[1]).toBe(served[0]);
    },
  );
});
