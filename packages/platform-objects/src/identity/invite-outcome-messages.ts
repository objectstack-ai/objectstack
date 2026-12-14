// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27843, ruling E on #27797] The success copy of the invite actions, per the
 * delivery `outcome` invite-member answers beside the invitation row (plugin-auth
 * `invitation-delivery-outcome.ts`): `sent` when the deployment delivers mail,
 * `link_only` when it does not (the `log` transport, or no email service), and
 * only the invitation's accept link can reach the invitee.
 *
 * One spelling for the four `invite_user` mirrors (sys_user, sys_member,
 * sys_invitation, sys_organization), so one translation serves each, and one
 * for `sys_invitation.resend_invitation`. ⛔ A `link_only` message never says
 * the invitation was sent: nothing left the server.
 *
 * ⛔ Nor does it hand the admin Copy Invite Link as the way in. Accepting,
 * declining and listing an invitation need a verified email address, and
 * without mail a password account cannot verify one: the copied link admits
 * the sign-up and nothing more. So the `link_only` copy states that rule, the
 * one exception (an invitee whose social or SSO sign-in verifies the address),
 * and the operator path for everyone else, a platform administrator creating
 * the account, as `content/docs/deployment/self-hosting.mdx` documents it.
 *
 * `{{ result.email }}` is an `outcomeMessages` `template` hole over `result`,
 * the payload invite-member answers (#27948): the invitee's address on the row.
 *
 * ⛔ The `sent` copy never says the mail was sent either. `sent` describes the
 * transport, not the one send: the answer leaves before a queued send is
 * delivered, and an inline send that fails is swallowed by the vendor's
 * callback, so the toast cannot know. What the send did is the invitation's
 * own `delivery_status` (Sending, Sent, Failed with its reason), which
 * plugin-auth mirrors from the invitation mail's `sys_email` row
 * (`invitation-delivery-outcome.ts`); the copy points there.
 */

/** `invite_user.outcomeMessages`, on all four mirrors. */
export const INVITE_USER_OUTCOME_MESSAGES = {
  sent: 'Invitation created for {{ result.email }}. The email is being sent; its delivery status shows on the invitation.',
  link_only:
    'Invitation created for {{ result.email }}. Mail is not configured on this server, so no email went out. '
    + 'Accepting needs a verified email address: without mail, only an invitee whose social or SSO sign-in '
    + 'verifies the address can accept. For anyone else, a platform administrator creates the account.',
} as const;

/** `sys_invitation.resend_invitation.outcomeMessages`. */
export const RESEND_INVITATION_OUTCOME_MESSAGES = {
  sent: 'Invitation renewed for {{ result.email }}. The email is being sent; its delivery status shows on the invitation.',
  link_only:
    'Invitation renewed for {{ result.email }}. Mail is not configured on this server, so no email went out. '
    + 'Accepting needs a verified email address: without mail, only an invitee whose social or SSO sign-in '
    + 'verifies the address can accept. For anyone else, a platform administrator creates the account.',
} as const;

/**
 * [#40960, ruling B, record 7636978050] The toast tone of the outcomes above
 * (`ActionSchema.outcomeSeverity`), on the four `invite_user` mirrors and on
 * `sys_invitation.resend_invitation`: `link_only` is done-but-take-note — the
 * invitation exists, yet no email went out — so it is a warning, not a green
 * success. `sent` is left out and stays success.
 */
export const INVITE_OUTCOME_SEVERITY = {
  link_only: 'warning',
} as const;

/**
 * [#39045, ruling A] The notice the invite dialogs draw BEFORE submit
 * (`ActionSchema.notices`), on a deployment that delivers no mail: the four
 * `invite_user` mirrors and `sys_invitation.resend_invitation`, one spelling
 * so one translation serves each. The `link_only` copy above says what
 * happened after the fact; this says it before the click, under the same
 * rules: it never says an email will be sent, and it never hands the admin
 * Copy Invite Link as the way in.
 *
 * `features.emailDelivery` is the flag the auth config serves, true only when
 * the wired email service reports itself configured (`isEmailDeliveryLive`).
 * The `has()` conjunct keeps the notice out of a dialog whose host has not
 * received the flag: the notice is drawn only on a deployment that said it
 * delivers no mail.
 */
export const MAIL_NOT_DELIVERED_NOTICES = {
  mail_not_delivered: {
    severity: 'warning',
    title: 'Mail is not configured on this server',
    body:
      'No email will go out, so the invitee will not be told about this invitation. '
      + 'Accepting needs a verified email address: without mail, only an invitee whose social or SSO sign-in '
      + 'verifies the address can accept. For anyone else, a platform administrator creates the account.',
    visible: 'has(features.emailDelivery) && features.emailDelivery != true',
  },
} as const;
