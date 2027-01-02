// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47939] The success copy of `sys_user.set_user_manager` per the `outcome`
 * its door answers (plugin-auth `admin-set-user-manager.ts`).
 *
 * `manager_banned`: the link is written, and the person named is banned. An
 * approval step that asks the submitter's manager does not ask them while the
 * ban lasts, only an out-of-office delegate they set, so the administrator is told as they set it.
 */
export const SET_MANAGER_OUTCOME_MESSAGES = {
  manager_banned: "Manager updated, but the new manager is banned. While the ban lasts, they are not asked to approve this user's requests.",
} as const;

/** Done, but take note: a warning, not a plain success (`ActionSchema.outcomeSeverity`). */
export const SET_MANAGER_OUTCOME_SEVERITY = {
  manager_banned: 'warning',
} as const;
