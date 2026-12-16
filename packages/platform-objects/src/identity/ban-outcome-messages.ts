// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41342] The success copy of the two `sys_user` actions on
 * `admin/ban-user` (`ban_user`, and `deactivate_managed_user` on a
 * cloud-managed environment), per the `outcome` that door answers.
 *
 * `host_deferred`: the environment-user host (the cloud, on a hosted
 * environment) accepted the deactivation but delivers it to the hosting
 * organization later, because it cannot reach it now (plugin-auth
 * `environment-user-host.ts`, `userDeactivated` resolving `{ deferred: true }`).
 * The person is deactivated here: signed out and unable to sign in. Only the
 * organization's side is still owed, so the copy says both halves, and never
 * that the person was removed from the organization.
 *
 * One spelling for both actions, so one translation serves each.
 */

/** `ban_user.outcomeMessages` and `deactivate_managed_user.outcomeMessages`. */
export const BAN_USER_OUTCOME_MESSAGES = {
  host_deferred: 'Deactivated in this system. The cloud organization will be updated when it can be reached.',
} as const;

/**
 * The toast tone of the outcome above (`ActionSchema.outcomeSeverity`):
 * done-but-take-note — the deactivation landed, the organization's side is
 * still owed — so a warning, not a green success.
 */
export const BAN_USER_OUTCOME_SEVERITY = {
  host_deferred: 'warning',
} as const;
