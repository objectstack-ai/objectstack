// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PLATFORM_ADMIN_USERS_GATE } from './platform-admin-action-gate.js';
import { F } from '@objectstack/spec/shared';
import {
  BUILTIN_MEMBERSHIP_ROLE_OPTIONS,
  INVITATION_ROLE_OPTIONS,
  InvitationStatus,
  MEMBERSHIP_ROLE_MEMBER,
} from '@objectstack/spec/identity';
import { INVITE_USER_OUTCOME_MESSAGES, RESEND_INVITATION_OUTCOME_MESSAGES, MAIL_NOT_DELIVERED_NOTICES, INVITE_OUTCOME_SEVERITY } from './invite-outcome-messages.js';
import { MEMBERSHIP_ROLE_PARAM_HELP } from './membership-role-help.js';
import { INVITE_PLACEMENT_AI_CLAUSE, INVITE_PLACEMENT_PARAMS } from './invite-placement-params.js';

/**
 * The display label of each invitation status. Keyed by the spec enum, so a
 * value the enum gains fails to compile here until it has a label. `rejected`
 * reads "Declined": the invitee's action is Decline Invitation.
 */
const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Declined',
  expired: 'Expired',
  canceled: 'Canceled',
};

/**
 * The badge colour each invitation status declares. A select option is
 * coloured only when its author declares a colour (objectstack#36882), so the
 * statuses that read as a state change carry one; the rest render neutral.
 */
const INVITATION_STATUS_COLORS: Partial<Record<InvitationStatus, string>> = {
  pending: 'yellow',
  rejected: 'red',
  canceled: 'red',
};

/**
 * What became of the invitation's mail, mirrored from the invitation mail's
 * `sys_email` row by plugin-auth (`invitation-delivery-outcome.ts`,
 * `INVITATION_DELIVERY_STATES`): `sending` while the row is `queued`, then
 * `sent`, `failed` (the row's error lands in `delivery_error`), or `not_sent`
 * when a log-only transport recorded the mail instead of sending it. Empty
 * when no mail was attempted (no email service on this server).
 */
const INVITATION_DELIVERY_STATE_OPTIONS = [
  { value: 'sending', label: 'Sending', color: 'blue' },
  { value: 'sent', label: 'Sent', color: 'green' },
  { value: 'failed', label: 'Failed', color: 'red' },
  { value: 'not_sent', label: 'Not sent (mail is not configured)', color: 'gray' },
];

/**
 * sys_invitation — System Invitation Object
 *
 * Organization invitation tokens for inviting users.
 * Backed by better-auth's organization plugin.
 *
 * @namespace sys
 */
export const SysInvitation = ObjectSchema.create({
  name: 'sys_invitation',
  label: 'Invitation',
  pluralLabel: 'Invitations',
  icon: 'mail',
  color: 'blue',
  isSystem: true,
  managedBy: 'better-auth',
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema,
  // but may add overlay row-level config. Use `no-overlay` if you need to
  // forbid sys_metadata overlays entirely.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'Organization invitations for user onboarding',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // columns `titleFormat` named. With no pointer declared, the registry's
  // designate-only pass stamped `nameField: 'id'` (the first title-eligible
  // field), so a renderer honouring ADR-0079's order (an explicit `nameField`
  // wins over `titleFormat`) drew the raw id as the record page's H1. The
  // retired `titleFormat` template beside it is gone (refused at save and by
  // `os validate`); `identity-display-title.test.ts` holds the formula to the
  // text that template drew.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  // Title by invitee email rather than organization_id: the latter is null in
  // single-org mode (renders "Invitation to null"), and the recipient email is
  // the more useful identifier in both modes anyway.
  // `delivery_status` second: a phone draws a list row as a card whose
  // subtitle reads these fields, not the view's columns, so a pending
  // invitation whose mail failed reads Failed on the phone's Pending list too.
  highlightFields: ['email', 'delivery_status', 'organization_id', 'status'],

  // Custom actions — generic CRUD is suppressed (better-auth-managed).
  // Mirror the `invite_user` toolbar action from sys_user here so admins
  // landing on the Invitations page get an obvious entry point.
  actions: [
    {
      name: 'invite_user',
      label: 'Invite User',
      // Same wording as the sys_user / sys_member mirrors.
      description:
        'Invite someone by email address. They join this organization with the chosen role when they accept the invitation.',
      icon: 'user-plus',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/organization/invite-member',
      // Inviting/managing invitations is a multi-org-only flow (the
      // endpoint resolves an active org absent in single-org mode). Gate
      // the admin-side actions on the multi-org flag (mirrors
      // sys_organization.create_organization). The recipient-side
      // accept/reject actions below stay record-gated — they are
      // unreachable in single-org anyway (no invitation rows exist).
      // Hidden while cloud-managed, as on the other three mirrors.
      visible: 'features.cloudManaged != true',
      requiresFeature: 'organization',
      requiresMembershipReach: 'invite_member',
      // `{{ result.email }}`: the invitee's address from the invitation row
      // invite-member answers (see sys_user's mirror).
      successMessage: 'Invitation sent to {{ result.email }}',
      // [#27843] The copy per delivery outcome invite-member answers: `sent`,
      // or `link_only` when this deployment does not deliver mail. The
      // `successMessage` above stays the fallback for an answer without one.
      outcomeMessages: { ...INVITE_USER_OUTCOME_MESSAGES },
      outcomeSeverity: { ...INVITE_OUTCOME_SEVERITY },
      // [#39045] Warns before submit on a deployment that delivers no mail; the
      // copy and its rules sit beside the outcome copy above.
      notices: { ...MAIL_NOT_DELIVERED_NOTICES },
      refreshAfter: true,
      params: [
        { field: 'email', required: true },
        // [ADR-0105 D8] The role picker offers only what this caller may
        // grant: each option's `visibleWhen` is built from the same grant
        // table the server's invitation role cap enforces
        // (`INVITATION_ROLE_GRANTORS`), so a delegated_admin is offered
        // `member` alone. Declared on the param, not inherited from the
        // field, so the gate narrows this dialog and no other picker.
        { field: 'role', required: true, options: [...INVITATION_ROLE_OPTIONS], helpText: MEMBERSHIP_ROLE_PARAM_HELP },
        // [ADR-0105 D8] Optional placement: a unit, with or without positions,
        // narrowed by the console to what this caller may delegate (#39629).
        ...INVITE_PLACEMENT_PARAMS,
      ],
      // ADR-0011 identity-actions note, bucket E: exposed, with the
      // confirmation that bucket leaves to the author (maintainer ruling).
      ai: {
        exposed: true,
        description:
          'Invite a person by email address to join the current organization with a role (params: email, role). They join when they accept the invitation. Use when the user asks to invite someone who is not a member yet; the role options are only the roles the caller may grant.' + ' ' + INVITE_PLACEMENT_AI_CLAUSE,
        requiresConfirmation: true,
      },
    },
    {
      name: 'cancel_invitation',
      label: 'Cancel Invitation',
      icon: 'x-circle',
      variant: 'danger',
      mode: 'delete',
      locations: ['record_row'],
      type: 'api',
      target: '/api/v1/auth/organization/cancel-invitation',
      recordIdParam: 'invitationId',
      requiresFeature: 'organization',
      requiresMembershipReach: 'cancel_invitation',
      confirmText: 'Cancel this invitation? The recipient will no longer be able to accept it.',
      // The dismiss button names what dismissing keeps: beside a "Cancel
      // Invitation" confirm button, a bare "Cancel" reads as the same verb.
      cancelText: 'Keep invitation',
      successMessage: 'Invitation canceled',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Cancel a pending invitation (the record), so its recipient can no longer accept it. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'resend_invitation',
      label: 'Resend Invitation',
      // A confirmation, not a form: the question rides `description` (one
      // dialog, see `action-confirm-one-dialog.test.ts`) and both params are
      // carried over from the row. invite-member renews a pending invitation
      // with its stored role whatever role is sent, and another email would
      // invite a different person, so neither is the user's to edit here.
      // [#28540] True for both rows Resend is offered on: an unexpired
      // invitation is renewed, and an expired one is replaced by a new
      // invitation while the old row moves to `expired` (plugin-auth's
      // `invitation-expired-supersede.ts`), so one pending row remains.
      description:
        'Resend the invitation to {{ record.email }}? The expiry date starts over, and an invitation that has already expired is replaced by a new one.',
      icon: 'send',
      variant: 'secondary',
      // `record`: the record page header as well as the row menu, so an
      // invitation whose `delivery_status` reads Failed offers the resend
      // right where the failure shows, beside Copy Invite Link.
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/organization/invite-member',
      bodyExtra: { resend: true },
      // Hidden while cloud-managed, as the four invite mirrors and
      // `copy_invitation_link` are: a resend IS a call to invite-member,
      // which a managed environment refuses outright (409, resends
      // included — plugin-auth's `auth-manager-before-hook.ts`).
      visible: 'features.cloudManaged != true',
      requiresFeature: 'organization',
      // A resend IS a call to invite-member, so it is reached by the grades
      // that reach that endpoint — delegated_admin included.
      requiresMembershipReach: 'invite_member',
      successMessage: 'Invitation resent',
      // [#27843] A resend answers the same delivery `outcome` as an invite.
      outcomeMessages: { ...RESEND_INVITATION_OUTCOME_MESSAGES },
      outcomeSeverity: { ...INVITE_OUTCOME_SEVERITY },
      // [#39045] Warns before submit on a deployment that delivers no mail; the
      // copy and its rules sit beside the outcome copy above.
      notices: { ...MAIL_NOT_DELIVERED_NOTICES },
      refreshAfter: true,
      // Both seeded from the row, so every list view that offers this action
      // projects `email` and `role` (`invitation-screens-copy.test.ts`).
      params: [
        { field: 'email', required: true, defaultFromRow: true, carryOver: true },
        { field: 'role', required: true, defaultFromRow: true, carryOver: true },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Send a pending invitation (the record) again (params: its email and role, copied from the invitation; the stored role is kept). The expiry date starts over, and an invitation that has already expired is replaced by a new one. Use when the invitee lost the invitation or never received it.',
      },
    },
    {
      // [#27843, ruling E on #27797] The pending invitation's accept link, for
      // a deployment whose mail is not delivered (invite-member answers
      // `outcome: 'link_only'` there): the one way the invitee is reached.
      // It admits the sign-up only: accepting needs a verified address, so
      // without mail it brings in just an invitee whose social or SSO sign-in
      // verifies the address (the `link_only` copy says so).
      // The handler is plugin-auth's (`invitation-link-action.ts`), registered
      // under `target`; it builds the link the invitation mail carries, and
      // enforces this action's gates itself, because the link is a bearer
      // credential and `visible` is courtesy.
      name: 'copy_invitation_link',
      label: 'Copy Invite Link',
      icon: 'link',
      variant: 'secondary',
      locations: ['record'],
      type: 'script',
      target: 'copy_invitation_link',
      // The gates of `resend_invitation` (the organization capability and the
      // grades that reach invite-member), hidden while cloud-managed as the
      // invite mirrors are, and offered on a pending row only, before its
      // `expires_at`: a row can still read `pending` after it expires, and
      // its link admits no one (the handler refuses it too). `has()` opens
      // each operand for the sparse `record_row` face (#8990), as on the
      // recipient-side actions below; `expires_at` is compared by ordering,
      // so it also needs its `!= null` half (`materializeDeclaredFields`).
      visible: "features.cloudManaged != true && has(record.status) && record.status == 'pending' && has(record.expires_at) && record.expires_at != null && datetime(record.expires_at) > now()",
      requiresFeature: 'organization',
      requiresMembershipReach: 'invite_member',
      // The description also names the way in on a deployment that sends no
      // mail: the link admits the sign-up only (no mailbox proof rides it,
      // ADR-0138's 2026-11-16 amendment), so the invitee cannot verify the
      // address and cannot accept, and `admit_invitation` below is what lets
      // them in. A result dialog takes no condition, so the sentence says
      // when it applies; the invitee's no-mail page says the same thing.
      resultDialog: {
        title: 'Invite link',
        description:
          'Anyone who opens this link can use the invitation, so share it only with the person you invited. '
          + 'It stops working once the invitation is accepted, declined, canceled or expires. '
          + 'If this server sends no mail, they cannot verify their address after signing up: '
          + 'a platform administrator then opens this invitation and chooses Add to Organization Directly, '
          + 'and they sign in again.',
        format: 'text',
        fields: [{ path: 'acceptUrl', label: 'Invite link' }],
        acknowledge: 'Done',
      },
      // ADR-0011 identity-actions note, bucket H: human-only, no `ai` block.
      // It answers the accept link, a bearer credential.
    },
    {
      // ADR-0093 D1 amendment, "or a platform administrator adds it" (ruling
      // record 7520317234): the way in for an invitee who already registered
      // but cannot accept, because accepting needs a verified address and a
      // deployment without mail verifies none. plugin-auth's
      // `organization/admit-invitation` adds the account the invitation names
      // with the invitation's role, organization and team, ends the invitation
      // `accepted` and runs the follow-up an acceptance runs. It never marks
      // the address verified, which is why the confirmation asks the
      // administrator to make sure the account is the person they invited.
      name: 'admit_invitation',
      label: 'Add to Organization Directly',
      icon: 'user-check',
      // A confirmed addition, not a removal: `primary`, never `danger`.
      variant: 'primary',
      // `record`, as `copy_invitation_link`: the record page header carries
      // it as well as the row menu.
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/organization/admit-invitation',
      recordIdParam: 'invitationId',
      // The door's platform-admin gate (ADR-0068), declared where both action
      // doors read it, as on `sys_member.add_member`, whose mount gate this
      // door shares.
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Offered to the standing the door admits, on the rows
      // `copy_invitation_link` is offered on: not cloud-managed (the door
      // refuses there, as accept-invitation is refused), pending, and before
      // `expires_at` (the door refuses an expired row too). Every pending row
      // qualifies, account or not: the row cannot know whether an account
      // uses the address, so the door looks it up when clicked and, when none
      // does, names the way out the stack offers (the invitation's link, and
      // Create User where the admin plugin mounts it). The confirm text names
      // only the link, which is true on every stack. `has()` and the
      // `!= null` half as on `copy_invitation_link`.
      visible: "current_user.isPlatformAdmin == true && features.cloudManaged != true && has(record.status) && record.status == 'pending' && has(record.expires_at) && record.expires_at != null && datetime(record.expires_at) > now()",
      requiresFeature: 'organization',
      // ⛔ No `requiresMembershipReach`: the door is gated on platform-admin
      // standing, not a membership grade, as `add_member` is.
      confirmText:
        'For someone who already signed up with this address ({{ record.email }}). First make sure the person who signed up for this account is the person you invited. '
        + 'They join this organization with the invitation\'s role, and the invitation is marked accepted. '
        + 'Joining does not change their address\'s verification state; they get in after signing in again. '
        + 'If no account uses this address yet, ask the person to accept the invitation from its link instead.',
      // The door answers the admitted address as `email`.
      successMessage: '{{ result.email }} was added to the organization. They get in after signing in again.',
      refreshAfter: true,
      // ADR-0011 identity-actions note: added after the assessment, so in no
      // bucket and human-only, with no `ai` block, until a ruling assesses it.
      // It vouches for an address no mail has proven.
    },

    // ── Recipient-side actions (the invited user) ────────────────────
    //
    // These two are the counterpart to invite/cancel/resend: they are
    // visible only on invitations addressed to the current user. Used
    // by an "Inbox / Pending invitations" list opened from the user's
    // own account page. The recipient-only `visible` predicate keeps
    // them out of the admin org-management view.
    //
    // Both predicates open each operand with `has()` for the SPARSE action
    // face (#8990): they reach `record_row`, so the bound record is the row the
    // inbox view projected, and an unprojected `email` / `status` aborts the
    // whole predicate at key resolution instead of reading null — fail-closed,
    // so the Accept/Decline pair vanishes with no way to tell that from the
    // gate having said no. `has()` alone suffices because both operands are
    // compared by bare equality against a literal; `materializeDeclaredFields`
    // in `@objectstack/objectql` states the rule and when the `!= null` half
    // is additionally required.
    {
      name: 'accept_invitation',
      label: 'Accept Invitation',
      icon: 'check',
      variant: 'primary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/organization/accept-invitation',
      recordIdParam: 'invitationId',
      // Hidden while cloud-managed: accepting creates a membership, which is
      // the hosting organisation's there; the door refuses (409
      // RESOURCE_CONFLICT). Decline stays: it writes no membership.
      visible: "has(record.email) && record.email == ctx.user.email && has(record.status) && record.status == 'pending' && features.cloudManaged != true",
      successMessage: 'Invitation accepted',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Accept an invitation addressed to the current user (the record), joining its organization with the invited role. Works only on a pending invitation sent to the caller\'s own email address. '
          + 'While this deployment delivers email, the caller\'s address must also be verified: an unverified caller is refused with EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION and nothing is written, so ask the human to verify their email address first, then accept.',
      },
    },
    {
      name: 'reject_invitation',
      label: 'Decline Invitation',
      icon: 'x',
      variant: 'ghost',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/organization/reject-invitation',
      recordIdParam: 'invitationId',
      visible: "has(record.email) && record.email == ctx.user.email && has(record.status) && record.status == 'pending'",
      confirmText: 'Decline this invitation? The inviter will be notified and you will need a new invitation to join.',
      successMessage: 'Invitation declined',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Decline an invitation addressed to the current user (the record). The inviter is notified, and joining later needs a new invitation. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
  ],

  listViews: {
    pending: {
      type: 'grid',
      name: 'pending',
      label: 'Pending',
      data: { provider: 'object', object: 'sys_invitation' },
      // `delivery_status`: a pending invitation whose mail failed reads
      // Failed here, on the page Setup opens first.
      columns: ['email', 'delivery_status', 'role', 'organization_id', 'inviter_id', 'expires_at'],
      filter: [{ field: 'status', operator: 'equals', value: 'pending' }],
      sort: [{ field: 'expires_at', order: 'asc' }],
      pagination: { pageSize: 50 },
      // A view-filtered empty state names its view: "No invitations" here
      // would read as "nobody was ever invited" on the page Setup opens first.
      emptyState: {
        title: 'No pending invitations',
        message: 'An invitation stays here until it is accepted, declined or canceled, or until it expires.',
      },
    },
    accepted: {
      type: 'grid',
      name: 'accepted',
      label: 'Accepted',
      data: { provider: 'object', object: 'sys_invitation' },
      columns: ['email', 'role', 'organization_id', 'inviter_id', 'created_at'],
      filter: [{ field: 'status', operator: 'equals', value: 'accepted' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No accepted invitations',
        message: 'An invitation moves here when the person accepts it and joins the organization.',
      },
    },
    expired: {
      type: 'grid',
      name: 'expired',
      label: 'Expired / Canceled',
      data: { provider: 'object', object: 'sys_invitation' },
      columns: ['email', 'status', 'role', 'organization_id', 'expires_at'],
      filter: [{ field: 'status', operator: 'in', value: ['expired', 'rejected', 'canceled'] }],
      sort: [{ field: 'expires_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No expired or canceled invitations',
        message: 'Invitations that expired, were declined or were canceled are kept here.',
      },
    },
    all_invitations: {
      type: 'grid',
      name: 'all_invitations',
      label: 'All',
      data: { provider: 'object', object: 'sys_invitation' },
      columns: ['email', 'status', 'role', 'organization_id', 'inviter_id', 'created_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No invitations yet',
        message: 'Every invitation to join an organization is listed here, whatever its status.',
      },
    },
  },
  
  fields: {
    id: Field.text({
      label: 'Invitation ID',
      required: true,
      readonly: true,
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. `email` is required, so the expression
    // needs no null guard. The address alone, with no words around it: a
    // formula literal is no translatable leaf, so an English prefix reached
    // every locale's record page, lookups and recent items; the object's own
    // label already says the record is an invitation.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`record.email`,
      description: 'Record title: the invited email address (computed on read)',
    }),
    
    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
    
    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      // Optional: single-tenant has no sys_organization row and no auto-stamp
      // (org-scoping is multi-tenant-only). Multi-tenant: OrgScopingPlugin stamps it
      // and tenant-isolation RLS hides null-org rows (fail-closed). ADR-0057 addendum.
      required: false,
    }),
    
    email: Field.email({
      label: 'Email',
      required: true,
      description: 'Email address of the invited user',
    }),
    
    // [ADR-0108 / #3723] Same list as `sys_member.role`, from the same
    // constant — this is the value that lands there on acceptance, so the two
    // can never be allowed to drift. The vocabulary is CLOSED: an app's own
    // business roles are positions, carried by this invitation's `positions`
    // placement field (ADR-0105 D8), which is authorized against the issuer's
    // `adminScope` instead of riding in un-gated on the role name.
    role: Field.select({
      label: 'Role',
      required: false,
      description: 'Role to assign upon acceptance',
      options: [...BUILTIN_MEMBERSHIP_ROLE_OPTIONS],
      defaultValue: MEMBERSHIP_ROLE_MEMBER,
    }),
    
    // [#7726] Same list as the spec's `InvitationStatus`, from that enum — the
    // two definitions of this vocabulary had already drifted once (the object
    // shipped `canceled`, which better-auth writes on cancel-invitation, while
    // the enum stopped at four values and so rejected a canceled row). Reading
    // the options from the enum makes a repeat impossible rather than merely
    // discouraged; `sys-invitation.status-vocabulary.test.ts` pins the rest.
    // Each value carries a display label (`INVITATION_STATUS_LABELS`): the
    // bare-string shorthand labelled every option with its stored value, so
    // the list drew `pending` / `canceled` beside title-case tabs.
    status: Field.select({
      label: 'Status',
      required: true,
      defaultValue: 'pending',
      options: InvitationStatus.options.map((value) => ({
        value,
        label: INVITATION_STATUS_LABELS[value],
        ...(INVITATION_STATUS_COLORS[value] ? { color: INVITATION_STATUS_COLORS[value] } : {}),
      })),
    }),
    
    inviter_id: Field.lookup('sys_user', {
      label: 'Inviter',
      required: true,
      description: 'User who sent the invitation',
    }),
    
    expires_at: Field.datetime({
      label: 'Expires At',
      required: true,
    }),
    
    team_id: Field.lookup('sys_team', {
      label: 'Team',
      required: false,
      description: 'Optional team to assign upon acceptance',
    }),

    // ── The invitation mail's delivery (ObjectStack extension fields) ──
    // invite-member answers before the send's own result is known, so the
    // toast cannot say whether the mail went out. These two say it, on the
    // record and in the Pending list: plugin-auth mirrors them from the
    // invitation mail's `sys_email` row (`related_object: 'sys_invitation'`)
    // on every write of that row, so a queued send that fails later shows too
    // (`invitation-delivery-outcome.ts`). Written by the server only; the
    // identity write guard refuses them on a user-context write, as every
    // field outside the managed update whitelist.
    delivery_status: Field.select({
      label: 'Email Delivery',
      required: false,
      readonly: true,
      options: INVITATION_DELIVERY_STATE_OPTIONS,
      description:
        'What became of the invitation email: Sending until the mail server answers, then Sent, or Failed. '
        + 'When it failed, resend the invitation, or copy its invite link and share it another way.',
    }),

    delivery_error: Field.textarea({
      label: 'Why the Email Failed',
      required: false,
      readonly: true,
      description:
        'The mail server\'s reason the invitation email could not be sent. Empty unless Email Delivery reads Failed.',
    }),

    // ── [ADR-0105 D8] Placement intent (ObjectStack extension fields) ──
    // Carried on the invitation and applied WITH the better-auth membership
    // on acceptance, so a delegated (plant) admin's invitee arrives already
    // in the right unit and role instead of waiting on a platform admin.
    // Issuance is authorized against the issuer's `adminScope` (ADR-0090
    // D12) by the `invitation-placement` service — an invitation can never
    // place what its issuer could not have assigned directly.
    //
    // Keeps the lookup default `set_null`: only a pending, unexpired invitation
    // carries live placement, and `restrict` cannot be conditioned on status.
    // plugin-security's `business-unit-pending-invitation-delete-refusal.ts`
    // refuses the unit's delete (`409 DELETE_RESTRICTED`) while one holds it.
    business_unit_id: Field.lookup('sys_business_unit', {
      label: 'Placement Business Unit',
      required: false,
      description:
        'Business unit the invitee is placed under on acceptance. Must lie inside the issuer\'s delegated subtree. ' +
        'A business unit that a pending invitation places into cannot be deleted until the invitation is canceled or moved to another unit; accepted, declined, canceled and expired invitations do not block it.',
    }),

    positions: Field.json({
      label: 'Placement Positions',
      required: false,
      description:
        'Positions the person receives when they accept the invitation. Whoever invites can only choose positions they may assign themselves; for a delegated administrator, these are the positions whose permission sets are all listed in their “Admin Scope”.',
    }),
  },
  
  indexes: [
    { fields: ['organization_id'] },
    { fields: ['email'] },
    { fields: ['expires_at'] },
  ],
  
  enable: {
    trackHistory: true,
    searchable: false,
    apiEnabled: true,
    // #1591 — reads only: writes are refused by the identity write guard
    // (ADR-0092 D2) and owned by better-auth. HTTP answers 405 before the 403.
    apiMethods: ['get', 'list'],
  },
});
