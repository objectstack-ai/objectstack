// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PLATFORM_ADMIN_USERS_GATE } from './platform-admin-action-gate.js';
import {
  INVITATION_ROLE_OPTIONS, MEMBERSHIP_ROLE_ADMIN, MEMBERSHIP_ROLE_OWNER, mapMembershipRole,
} from '@objectstack/spec/identity';
import { INVITE_USER_OUTCOME_MESSAGES, MAIL_NOT_DELIVERED_NOTICES, INVITE_OUTCOME_SEVERITY } from './invite-outcome-messages.js';
import { BAN_USER_OUTCOME_MESSAGES, BAN_USER_OUTCOME_SEVERITY } from './ban-outcome-messages.js';
import { SET_MANAGER_OUTCOME_MESSAGES, SET_MANAGER_OUTCOME_SEVERITY } from './set-manager-outcome-messages.js';
import { MEMBERSHIP_ROLE_PARAM_HELP } from './membership-role-help.js';
import { INVITE_PLACEMENT_AI_CLAUSE, INVITE_PLACEMENT_PARAMS } from './invite-placement-params.js';
import { resumeServiceAccountAction } from './service-account-resume-action.js';
import { setServiceAccountOwnerAction } from './service-account-set-owner-action.js';

/**
 * The BCP-47 shape `sys_user.locale` accepts — a 2–3 letter language subtag
 * followed by any number of 1–8 alphanumeric subtags (`zh`, `zh-CN`,
 * `zh-Hans-CN`, `es-419`). Shape only: membership in a shipped template bundle
 * is the bundle's business, and the delivery-time ladders handle a
 * shipped-nowhere tag by falling to their floor. The primary subtag is held to
 * the 2–3 letters of the ISO 639 codes real tags start with, so a language
 * name (`Japanese`) or a stringified nothing (`null`) is refused as
 * malformed: BCP-47 reserves 4 letters and registers no 5–8 letter language.
 * The same pattern as `LOCALE_TAG_SHAPE` behind `LocaleSchema` in
 * `@objectstack/spec/system`, so a translation is stored only under a tag a
 * user can hold.
 *
 * A JS regex SOURCE string, because that is what a `format` validation rule
 * carries (`new RegExp(rule.regex)` in objectql's rule validator) — anchored at
 * both ends on purpose, since the rule compiles it unanchored.
 *
 * ## Why this is exported rather than inlined
 *
 * There are two readers of this shape and they live in different packages: the
 * WRITE side is the `locale_bcp47_shape` rule below, and the READ side is
 * `LOCALE_TAG_SHAPE` in `@objectstack/service-messaging`'s
 * `recipient-locale.ts`, which refuses anything non-tag-shaped before it
 * reaches a template lookup. The two must not drift — a write path that
 * accepts what the read path discards would store values that silently fall
 * back to the deployment default forever. service-messaging keeps its own
 * compiled copy rather than importing this one (that module is documented as
 * pure and total, and pulling the identity barrel into it for a regex would
 * make a per-recipient normalizer pay a package barrel's load), so the
 * agreement is held by a PIN instead of by a shared binding:
 * `recipient-locale-shape-parity.test.ts` in service-messaging asserts the two
 * spellings are byte-identical and names what breaks if they are not.
 */
export const SYS_USER_LOCALE_TAG_PATTERN = '^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$';

/**
 * The label of the `temporaryPassword` field on the `create_user` and
 * `set_user_password` result dialogs. It carries the copy-it-now instruction
 * because the dialog skips a field absent from the response, and the server
 * returns `temporaryPassword` only when it generated one: the instruction
 * shows exactly when there is a password to copy.
 */
/**
 * [ADR-0151 D1/D4] Who is offered the AI service account actions: a platform
 * administrator, or an owner or admin of the current organization (the
 * grades `isOrgAdminGrade` admits, read here off `current_user.positions` as
 * the `requiresMembershipReach` sugar reads them). Display only: the
 * plugin-auth doors judge the caller themselves, and a key's door also
 * admits the account's accountable owner.
 */
const SERVICE_ACCOUNT_ADMIN_VISIBLE = [
  'current_user.isPlatformAdmin == true',
  ...[MEMBERSHIP_ROLE_OWNER, MEMBERSHIP_ROLE_ADMIN].map((grade) => `'${mapMembershipRole(grade)}' in current_user.positions`),
].join(' || ');

/**
 * Who is offered `add_sso_user` / `import_sso_users`: the platform-admin
 * standing their doors' gate judges (ADR-0068 D4), on a cloud-managed
 * environment only, the one place those doors answer. The two halves of the
 * gate that hides `create_user` and the invitation mirrors there, read the
 * other way.
 */
const MANAGED_ADD_PERSON_VISIBLE =
  'current_user.isPlatformAdmin == true && has(features.cloudManaged) && features.cloudManaged == true';

/**
 * Who is offered `remove_sso_user`, and on which row: the same standing and
 * managed flag as Add / Import, then a row that is still pending
 * (`source == 'idp_pending'`), the one row its door removes. Any other row is
 * answered `409` there (a person who has signed in is deactivated instead).
 * `has()` keeps it hidden on a row the console did not project `source` for.
 */
const MANAGED_REMOVE_PENDING_PERSON_VISIBLE =
  `${MANAGED_ADD_PERSON_VISIBLE} && has(record.source) && record.source == 'idp_pending'`;

/**
 * [#41302] An AI service account's row. It is no member of the hosting
 * organization, so the managed deactivate / reactivate pair below, which
 * speak of that organization, is not offered on it; the plain Ban User stays
 * offered there. Unban User is not: `admin/unban-user` refuses every AI
 * service account, which is resumed with Resume AI Service Account
 * (`service-account-resume-action.ts`) instead.
 *
 * ADR-0151: surfaces that mean people, not principals, filter by
 * `principal_kind`. So the person-only admin actions are not offered on this
 * row either: Set Password (the account holds no password and acts only
 * through its API keys), Set Manager (its accountable owner is
 * `accountable_user_id`, set at registration and changed with Set Accountable
 * Owner, never a reporting line) and
 * Impersonate User (an account never holds a session, impersonation
 * included).
 */
const AGENT_ROW = `has(record.principal_kind) && record.principal_kind == "agent"`;

/**
 * [#41302] Who is offered the plain Ban / Unban pair: everywhere off a
 * cloud-managed environment, and on one only on an AI service account's row
 * (where Unban User adds `!(AGENT_ROW)`, so only Ban User is offered there).
 * A person's row on a managed environment is offered the managed pair
 * instead, whose words name the hosting organization: the host removes a
 * deactivated person from it and invites a reactivated one again
 * (`EnvironmentUserHost.userDeactivated` / `userReactivated`).
 */
const PLAIN_BAN_PAIR_ROW = `!(has(features.cloudManaged) && features.cloudManaged == true && !(${AGENT_ROW}))`;

/**
 * [#41302] The managed pair's row: a cloud-managed environment, a person
 * (not an AI service account) who is not pending. A pending person is taken
 * back with Remove Pending User, or invited again with Resend Invitation (a
 * deactivated one is reactivated: `MANAGED_REACTIVATE_ROW`).
 */
const MANAGED_PERSON_ROW =
  `has(features.cloudManaged) && features.cloudManaged == true && !(${AGENT_ROW})`
  + " && !(has(record.source) && record.source == 'idp_pending')";

/**
 * [#41302] Where the managed reactivation is offered: a cloud-managed
 * environment, a person (not an AI service account), pending or not. A
 * person deactivated while still pending (before the managed pair existed,
 * Ban User was offered on a pending row) is otherwise left with Remove
 * Pending User alone, which drops their positions and permission sets.
 * `admin/unban-user` tells the host either way (`userReactivated`).
 */
const MANAGED_REACTIVATE_ROW =
  `has(features.cloudManaged) && features.cloudManaged == true && !(${AGENT_ROW})`;

/**
 * [#34225] Not on a row SSO-only mode keeps off local passwords: with SSO-only
 * mode on, `admin/set-user-password` refuses an IdP-provisioned user
 * (`sys_user.source = 'idp_provisioned'`) unless the platform administrator
 * is setting their own break-glass password (plugin-auth
 * `sso-only-local-password.ts`, `judgeSsoOnlyLocalPassword`). The predicate
 * reads the same two facts the door reads: `features.ssoEnforced`, served from
 * the one SSO-only accessor the door asks, and the row's stored `source`. A
 * console holding neither (no served flag, an unprojected `source`) keeps
 * today's offer, and the door still judges.
 */
const SSO_ONLY_REFUSED_ROW =
  "has(features.ssoEnforced) && features.ssoEnforced == true && has(record.source) && record.source == 'idp_provisioned'"
  + ' && !(has(record.id) && record.id == current_user.id)';

const TEMPORARY_PASSWORD_LABEL = 'Temporary password: copy it now, it is shown only once and never stored';

/**
 * sys_user — System User Object
 *
 * Canonical user identity record for the ObjectStack platform.
 * Backed by better-auth's `user` model with ObjectStack field conventions.
 *
 * Field order drives default list/form layout: identity first, then profile,
 * then system-managed audit fields (hidden from create/edit forms).
 *
 * @namespace sys
 */
export const SysUser = ObjectSchema.create({
  name: 'sys_user',
  label: 'User',
  pluralLabel: 'Users',
  icon: 'user',
  color: 'blue',
  isSystem: true,
  managedBy: 'better-auth',
  // ADR-0092 D4 — the ONE generic affordance opened on an identity table:
  // standard row editing. Safe because the plugin-auth identity write guard
  // (ADR-0092 D2) enforces the profile whitelist server-side — a user-context
  // update may only touch SYS_USER_PROFILE_EDIT_FIELDS ({name, image, locale}
  // since the 2026-09-03 ruling; see the `locale` field below);
  // everything else is stripped/rejected regardless of what a form submits.
  // The permission layer still decides WHO may edit (platform admins only by
  // default; member/org-admin sets keep allowEdit: false). create / import /
  // delete stay bucket-default (off).
  userActions: { edit: true },
  // ADR-0010 §3.7 — identity table is managed by better-auth; schema must not drift.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'User accounts for authentication',
  displayNameField: 'name',
  nameField: 'name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['name', 'email', 'email_verified'],

  // A user page that derives its lists (Setup's own `sys_user_detail` page is
  // authored and lists no teams) names its Teams list's columns: which team,
  // and since when, not the membership's record title (two raw ids,
  // ADR-0079). Written as the 19.1 conversion writes it (#41415): the lists
  // this package draws before Teams are named bare ahead of it, in the order
  // they register, and `'*'` after it draws every other list where it was, so
  // no tab of this package moves. A list another package's child brings
  // stands at `'*'`; a list placement another package writes on this object
  // with no anchor stands right before `'*'`.
  relatedLists: [
    'sys_user.accountable_user_id',
    'sys_user.manager_id',
    'sys_session.user_id',
    'sys_session.impersonated_by',
    'sys_account',
    'sys_member',
    'sys_invitation',
    { list: 'sys_team_member', columns: ['team_id', 'created_at'] },
    '*',
  ],

  // Custom actions — generic CRUD is suppressed because user accounts are
  // managed by better-auth, but we still need first-class affordances for
  // common operations. Each action delegates to a Console-side named script
  // registered on the ActionRunner (see objectui `AppContent.tsx`). Adding
  // new affordances (reset password, revoke session, …) is now a pure
  // schema + script-registration change — no per-view code.
  actions: [
    {
      name: 'invite_user',
      label: 'Invite User',
      // The parameter dialog's subtitle. Same wording on all three mirrors
      // (sys_member, sys_invitation) so one translation serves each.
      description:
        'Invite someone by email address. They join this organization with the chosen role when they accept the invitation.',
      icon: 'user-plus',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/organization/invite-member',
      // Gated on the org CAPABILITY, not multi-org (cloud ADR-0081 D1): the
      // better-auth organization plugin is always mounted, and single-org
      // mode now bootstraps a Default Organization (plugin-auth) so the
      // endpoint's active-org resolution works there too. This is THE
      // "add a teammate" affordance — the Users list is always reachable —
      // and every add flows through better-auth invitations, never bespoke
      // sys_user CRUD.
      // Hidden while the environment is cloud-managed (`features.cloudManaged`,
      // hide-when-on): its people arrive from the organisation's identity
      // provider, never by invitation (ruling 6341690661 on #25083, Q3 A).
      // Written here rather than as `requiresFeature`, which names one flag
      // and already carries `organization`.
      visible: 'features.cloudManaged != true',
      requiresFeature: 'organization',
      requiresMembershipReach: 'invite_member',
      // `{{ result.email }}`: invite-member answers the bare invitation row,
      // whose top-level `email` is the invitee's address as stored (lowercased).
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
        { field: 'role', objectOverride: 'sys_member', required: true, options: [...INVITATION_ROLE_OPTIONS], helpText: MEMBERSHIP_ROLE_PARAM_HELP },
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

    // ── Platform admin operations ───────────────────────────────────────
    //
    // `create_user` and `impersonate_user`, the actions here that carry
    // `requiresFeature: 'admin'` (#2874), are gated on the better-auth `admin`
    // plugin: when `features.admin` is off the UI hides them instead of
    // rendering buttons that 404. SCIM deployments keep them: SCIM forces the
    // admin plugin (and `features.admin`) on (ADR-0134).
    //
    // Ban / Unban / Unlock / Set Password carry NO `requiresFeature: 'admin'`,
    // deliberately. Their doors, plugin-auth's `admin/ban-user` /
    // `admin/unban-user` / `admin/unlock-user` / `admin/set-user-password`,
    // are ObjectStack mounts registered whether or not the vendor plugin is
    // on. Without it the ban is written through the data engine and the
    // session refusal answers `403 BANNED_USER` (`admin-ban-endpoints.ts`,
    // `user-session-admission.ts`); the lockout is plugin-auth's own
    // (ADR-0069 D2, stamped by its sign-in path), and the unlock clears it
    // through the data engine; the password is hashed and written through
    // better-auth's core `internalAdapter`, which every kernel carries. So
    // `features.admin == true` would hide a working Deactivate / Reactivate /
    // Unlock / Set Password on every kernel that runs without the plugin,
    // managed environments included (Set Password keeps its own
    // hide-when-cloud-managed rule). Pinned in
    // `action-state-visibility.test.ts` (the offer) and plugin-auth's
    // `pending-sso-users.test.ts` (the declared targets, driven live).
    //
    // UI surfaces them under the row menu AND the
    // record-detail header (`record_page`, overflowing into the ⋯
    // "More" menu) so platform admins can manage an account from either
    // the Users list or an open user record — without dropping to SQL or
    // a custom Setup wizard.
    //
    // Every action in this block, and `set_user_manager` below, is OFFERED
    // only to the one standing its door admits (ADR-0068 D4): each endpoint
    // runs the platform-admin gate first and answers every other caller —
    // org owners and admins included — 403 `PERMISSION_DENIED`. So each one
    // authors `visible: 'current_user.isPlatformAdmin == true'`, the ADR-0095
    // D3 PLATFORM_ADMIN posture rung that the session payload emits and the
    // gate judges; `requiresFeature` composes onto it at parse time, e.g.
    // `(current_user.isPlatformAdmin == true) && features.admin == true`.
    // ⛔ Never `'platform_admin' in current_user.positions`: `EvalUserSchema`
    // rules that standing is read from this key, never from the array. The
    // repo-wide pin is `platform-admin-affordance-standing.test.ts`.
    //
    // Ban / Unban / Unlock also read the ROW's state after the standing, in
    // the form of `sys_oauth_application`'s Disable / Enable pair, so a pair
    // that undoes each other is never offered together. Display only: no door
    // reads `visible` (the routes still answer whatever they are sent). On a
    // list row the console projects every `record.<field>` an object action's
    // predicate reads (objectui `listViewPredicates`), so the default Users
    // view carries `banned` without showing it; the record header reads the
    // whole row. `banned` stays true past `ban_expires` until the user's next
    // sign-in clears it (better-auth's admin plugin where it is mounted,
    // plugin-auth's `user-session-admission.ts` where it is not), so Unban is
    // offered while the row says banned. Pinned in
    // `action-state-visibility.test.ts`.
    {
      name: 'ban_user',
      label: 'Ban User',
      icon: 'ban',
      variant: 'danger',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/ban-user',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Platform-admin standing (ADR-0068 D4), then a user not banned yet —
      // see the block header above. A null `banned` reads as not banned.
      // [#41302] On a cloud-managed environment a person's row is offered
      // `deactivate_managed_user` below instead (`PLAIN_BAN_PAIR_ROW`).
      visible: `current_user.isPlatformAdmin == true && has(record.banned) && record.banned != true && ${PLAIN_BAN_PAIR_ROW}`,
      recordIdParam: 'userId',
      successMessage: 'User banned',
      // [#41342] A host that takes the deactivation but delivers it later
      // answers `outcome: 'host_deferred'`: the administrator is told so.
      outcomeMessages: { ...BAN_USER_OUTCOME_MESSAGES },
      outcomeSeverity: { ...BAN_USER_OUTCOME_SEVERITY },
      refreshAfter: true,
      // The confirm question rides `description`, not `confirmText`: this action
      // collects params, and the console action runner chains confirmation THEN
      // param collection (both awaited), so pairing the two keys opens two
      // dialogs for one decision — and the first already reads as "it ran".
      // Maintainer ruling on #7278 (2026-08-10), swept across the remaining
      // in-repo sites by #7309. The param dialog renders this under its title,
      // and nothing is POSTed until that one dialog's own Confirm.
      // NB: the top-level `description` (#7367), never `ai.description` — that
      // one is the LLM-facing tool contract and is shown to no user.
      // [#42234] Ban User is also offered on an AI service account's row, where
      // Unban User is not (that row is resumed with Resume AI Service Account),
      // so this question describes the ban alone and never names the unban.
      description: 'Ban this user? They will be signed out and unable to sign in, and their API keys, OAuth access tokens and token refreshes are refused while the ban lasts. The ban also suspends the AI service accounts they are accountable for, disables the OAuth applications they registered and revokes the SCIM credentials they minted; none of these comes back when the ban ends.',
      params: [
        { name: 'banReason', label: 'Ban Reason', type: 'text', required: false },
      ],
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      // [#46717] What the end of the ban does not bring back stands within the
      // first 300 characters: MCP `list_actions` stops a platform text there.
      ai: {
        exposed: true,
        description:
          'Ban a user (the record; optionally banReason): they are signed out and cannot sign in. It also suspends the AI service accounts they are accountable for, disables the OAuth applications they registered and revokes the SCIM credentials they minted, and none of these comes back when the ban ends. Their API keys, OAuth access tokens and token refreshes are refused while the ban lasts. Platform administrators only. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'unban_user',
      label: 'Unban User',
      icon: 'check-circle-2',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/unban-user',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Platform-admin standing (ADR-0068 D4), then a banned user — see the
      // block header above.
      // [#41302] On a cloud-managed environment a person's row is offered
      // `reactivate_managed_user` below instead (`PLAIN_BAN_PAIR_ROW`).
      // Never on an AI service account's row, whose stop its door refuses to
      // lift: that row is offered `resume_service_account` instead.
      visible: `current_user.isPlatformAdmin == true && has(record.banned) && record.banned == true && ${PLAIN_BAN_PAIR_ROW} && !(${AGENT_ROW})`,
      recordIdParam: 'userId',
      successMessage: 'User unbanned',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Lift the ban on a banned user (the record), so they can sign in again. It resumes no AI service account, enables no OAuth application and restores no SCIM credential the ban ended. On the record of an AI service account it is refused and changes nothing: tell the person that an AI service account is resumed only by an administrator of its organization or a platform administrator, with the Resume AI Service Account action on the account\'s record in the Console, and only while its accountable owner is an active member of its organization. Platform administrators only. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    // [#41302] The managed pair: the same two doors as Ban / Unban, offered
    // on a person's row on a cloud-managed environment, in words that name
    // what the host does there. Deactivating also removes the person from
    // the hosting organization (`userDeactivated`, asked before the ban; an
    // organization owner or admin is refused there and changed in the cloud
    // console), and reactivating sends them a new invitation
    // (`userReactivated`): the Users list then shows the host's roster state
    // 「已移出组织 · 已停用」 on the row (`admin/roster-states`). No `ai`
    // block: the agent keeps calling Ban / Unban, whose doors these are.
    {
      name: 'deactivate_managed_user',
      label: 'Deactivate User',
      icon: 'ban',
      variant: 'danger',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/ban-user',
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: `current_user.isPlatformAdmin == true && has(record.banned) && record.banned != true && ${MANAGED_PERSON_ROW}`,
      recordIdParam: 'userId',
      successMessage: 'User deactivated',
      // [#41342] The same door as Ban User, and the same deferred outcome.
      outcomeMessages: { ...BAN_USER_OUTCOME_MESSAGES },
      outcomeSeverity: { ...BAN_USER_OUTCOME_SEVERITY },
      refreshAfter: true,
      // The confirm question rides `description`, as on Ban User: this action
      // collects params (ruling on #7278).
      description: 'Deactivate this user? They are signed out and removed from the hosting organization, which frees their seat; reactivating sends a new invitation. The AI service accounts, OAuth apps and SCIM credentials they own are turned off too and are not restored.',
      params: [
        { name: 'banReason', label: 'Reason', type: 'text', required: false },
      ],
    },
    {
      name: 'reactivate_managed_user',
      label: 'Reactivate (Resend Invitation)',
      icon: 'check-circle-2',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/unban-user',
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: `current_user.isPlatformAdmin == true && has(record.banned) && record.banned == true && ${MANAGED_REACTIVATE_ROW}`,
      recordIdParam: 'userId',
      confirmText: 'Reactivate this user and send them a new invitation to the hosting organization? They can sign in again once they accept it.',
      successMessage: 'User reactivated',
      refreshAfter: true,
    },
    {
      // ADR-0069 D2 — clear a brute-force lockout early (locked_until auto-
      // expires, but an admin can release a user immediately). Hits the
      // plugin-auth custom route, which is admin-guarded server-side and
      // works without the better-auth admin plugin (block header above).
      name: 'unlock_user',
      label: 'Unlock Account',
      icon: 'lock-open',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/unlock-user',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Platform-admin standing (ADR-0068 D4), then an account that can hold
      // a lock. `unlockUser` clears TWO stages: this row's `locked_until`
      // (the password check) and `sys_two_factor.locked_until` (the second
      // factor), which this row does not carry. So the button is offered when
      // `locked_until` is set, or when the user has two-factor enabled and may
      // be locked at the second factor; gating on `locked_until` alone would
      // take away the only early release of a second-factor lock. The stamp is
      // not compared with now() on purpose: an expired lock leaves
      // `failed_login_count` at the threshold, so one more failure re-locks,
      // and Unlock is what resets that counter.
      visible: 'current_user.isPlatformAdmin == true && ((has(record.locked_until) && record.locked_until != null) || (has(record.two_factor_enabled) && record.two_factor_enabled == true))',
      recordIdParam: 'userId',
      successMessage: 'Account unlocked',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Release a user (the record) from a sign-in lockout before it expires, at the password and the second-factor stage, and reset the failed-attempt count. Platform administrators only. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      // #2766 V1 — a platform admin can add a login-capable teammate without
      // the email-dependent invite flow. Hits the plugin-auth wrapper route
      // (NOT better-auth's stock /admin/create-user): the wrapper runs the
      // ADR-0068 admin gate, drives the better-auth pipeline (scrypt hash +
      // credential sys_account), stamps must_change_password, and — when the
      // password is left empty — returns a generated temporary password ONCE
      // in the response for the result dialog. It is never persisted or logged.
      name: 'create_user',
      label: 'Create User',
      icon: 'user-plus',
      variant: 'secondary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/admin/create-user',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the block header above —
      // and hidden while cloud-managed (`features.cloudManaged`, hide-when-on):
      // a managed environment's users come from the identity provider.
      visible: 'current_user.isPlatformAdmin == true && features.cloudManaged != true',
      requiresFeature: 'admin',
      successMessage: 'User created',
      refreshAfter: true,
      // One rule for the admin: the password field's own label, "leave empty
      // to generate". `generatePassword` is therefore a constant the dialog
      // never offers, not a param: the endpoint lets a non-empty explicit
      // password win over it and generates only when the password is empty,
      // which is exactly what the label says. A ticked box beside a typed
      // password was a control the server ignored. It is not a hidden param
      // either — `visible: false` drops the value from the submission too, and
      // the endpoint answers an empty password without `generatePassword: true`
      // with a 400 (its contract for other callers, unchanged).
      bodyExtra: { generatePassword: true },
      params: [
        // The endpoint requires email OR phone (phone-only users get a
        // placeholder address; requires auth.plugins.phoneNumber). With phone
        // sign-in off (the default) it requires the email. A param's
        // `required` is a static boolean, so the one Email field is declared
        // twice, and the console collects and submits only the param whose
        // gate says yes (#28280):
        // - FIRST, optional, shown when phone sign-in is on. It must stay
        //   first: the feature-gate guard resolves the booked path
        //   `sys_user.actions.create_user.params.email` to the first param on
        //   the field and wants the canonical opt-in gate on it.
        // - SECOND, required, shown when the served config says phone sign-in
        //   is off. `has()` keeps it hidden while the console holds no flag
        //   (config not fetched, or the fetch failed): a bare
        //   `features.phoneNumber != true` faults on the absent key, and a
        //   faulting gate shows its param, so both inputs would render.
        { field: 'email', required: false, requiresFeature: 'phoneNumber' },
        { field: 'email', required: true, visible: 'has(features.phoneNumber) && features.phoneNumber != true' },
        {
          name: 'phoneNumber',
          label: 'Phone Number',
          type: 'text',
          required: false,
          helpText: 'Sign-in phone number (E.164, e.g. +8613800000000). Required when no email is given.',
          // Only offer phone when the opt-in phoneNumber auth plugin is loaded —
          // otherwise the create-user endpoint rejects a phone with
          // "Phone numbers require the phoneNumber auth plugin". `features.phoneNumber`
          // is served in /api/v1/auth/config (getPublicConfig).
          requiresFeature: 'phoneNumber',
        },
        { field: 'name', required: false },
        { name: 'password', label: 'Password (leave empty to generate)', type: 'password', required: false },
        {
          name: 'mustChangePassword',
          label: 'Require Password Change On First Login',
          type: 'boolean',
          required: false,
          defaultValue: true,
        },
        // [#25338] Optional: grant one permission set in the same step, so a
        // new user does not sign in to a screen of refusals. INLINE, not
        // field-backed: the grant object lives in plugin-security, whose
        // metadata the console need not have loaded on this list, and an
        // unresolvable field-backed param makes the dialog refuse the whole
        // action. The value is a permission set's NAME, a `text` value like
        // the grant column it lands in, and `widget: 'permission-ref'` draws
        // the grant column's own picker (ADR-0131 D4): a searchable list of
        // the security catalog's sets, each shown by its label, that submits
        // the chosen set's name. So the administrator picks what Setup shows
        // and never types a machine name.
        // The route writes the grant under the administrator's OWN context in
        // the same transaction as the account: the delegated-administration
        // gate and the catalog name check judge it as they judge Setup's
        // grant form, and a refusal creates no user.
        {
          name: 'permissionSet',
          type: 'text',
          widget: 'permission-ref',
          label: 'Permission Set',
          required: false,
          helpText: 'Optional. Grants this permission set to the new user, so they can open their apps on first sign-in.',
        },
        // [#39801] Optional: the position the new user holds from the start.
        // Approvals and sharing route by position, so a user created without
        // one is skipped by every approval step that names it. Same inline
        // shape and picker as `add_sso_user`'s `positions`; the route writes
        // the holder row under the administrator's own context, in the same
        // unit of work as the account and the permission set.
        {
          name: 'position',
          type: 'text',
          widget: 'position-ref',
          label: 'Position',
          required: false,
          helpText: 'Optional. The position this user holds from the start. Approval steps and sharing rules that name a position reach only its holders.',
        },
      ],
      resultDialog: {
        title: 'User Created',
        // No dialog-level description: it shows on both outcomes, and a typed
        // password returns no `temporaryPassword`, so any copy-it-now sentence
        // there talks about a password that is not on screen. The instruction
        // rides the `temporaryPassword` field's own label instead, which the
        // dialog draws only when the server minted one. Same shape and button
        // as `set_user_password` below.
        acknowledge: 'Done',
        fields: [
          // The dialog skips fields whose path is absent from the response, so
          // conditional keys are safe to declare: phoneNumber only exists for
          // phone-based users, temporaryPassword only when the server minted one.
          { path: 'user.email', label: 'Email', format: 'text' },
          { path: 'user.phoneNumber', label: 'Phone Number', format: 'text' },
          // The set's label (falling back to its name), not the machine name (#39801).
          { path: 'permissionSetLabel', label: 'Permission Set', format: 'text' },
          { path: 'positionLabel', label: 'Position', format: 'text' },
          { path: 'temporaryPassword', label: TEMPORARY_PASSWORD_LABEL, format: 'secret' },
        ],
      },
    },
    // ── Adding people on a cloud-managed environment (cloud#4465 child 1b) ─
    //
    // On a cloud-managed environment the password and invitation doors above
    // answer 409 and their actions are hidden (`features.cloudManaged`). These
    // two are their managed counterparts: each adds a PENDING person ahead of
    // their first sign-in (`sys_user.source = 'idp_pending'`, no password),
    // who then signs in through the hosting organisation's identity provider.
    // The doors are plugin-auth's `admin/add-sso-user` / `admin/import-sso-users`:
    // platform-admin gated (ADR-0068), mounted with or without the better-auth
    // admin plugin (so no `requiresFeature: 'admin'`), and answering
    // `409 RESOURCE_CONFLICT` off a managed environment. So each is offered
    // exactly where its door answers: the platform-admin standing AND the
    // managed flag on. `has()` keeps both hidden while the console holds no
    // served flag, rather than faulting (see `create_user`'s email params).
    // No `ai` block: human-only and unassessed (ADR-0011 identity-actions note).
    {
      name: 'add_sso_user',
      label: 'Add User',
      description:
        "Add someone by email address before their first sign-in. They sign in through your organization's identity provider; no password is set here.",
      icon: 'user-plus',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/admin/add-sso-user',
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: MANAGED_ADD_PERSON_VISIBLE,
      // The door's body is a closed key set: email, name, positions,
      // permissionSets, manager. `positions` / `permissionSets` take a list or
      // one `;`-separated string, so each picker's single name lands as a list
      // of one; more are granted on the record afterwards.
      params: [
        { field: 'email', required: true },
        { field: 'name', required: false },
        {
          name: 'positions',
          type: 'text',
          widget: 'position-ref',
          label: 'Position',
          required: false,
          helpText: 'Optional. The position this person holds from the moment they are added.',
        },
        {
          name: 'permissionSets',
          type: 'text',
          widget: 'permission-ref',
          label: 'Permission Set',
          required: false,
          helpText: 'Optional. Grants this permission set to the person, so they can open their apps on first sign-in.',
        },
        {
          name: 'manager',
          type: 'email',
          label: 'Manager Email',
          required: false,
          helpText: "Optional. The email address of this person's manager, a user of this system.",
        },
      ],
      refreshAfter: true,
      resultDialog: {
        title: 'User Added',
        acknowledge: 'Done',
        // Each field is skipped when its path is absent from the answer:
        // `pendingAgain` only on a re-add of a person still pending (the door
        // answers it only then, so no `false` row is drawn on a fresh add),
        // `notApplied` only on such a re-add that sent grants or a manager,
        // `managerError` only when no manager was linked, `host.reason` only
        // when the hosting organisation was not told.
        fields: [
          { path: 'email', label: 'Email', format: 'text' },
          { path: 'pendingAgain', label: 'Already pending', format: 'json' },
          { path: 'notApplied', label: 'Already pending, so not applied (set these on the record)', format: 'json' },
          { path: 'managerError', label: 'Manager', format: 'text' },
          { path: 'host.reason', label: 'Invitation not sent', format: 'text' },
        ],
      },
    },
    {
      name: 'import_sso_users',
      label: 'Import Users',
      description:
        "Add many people at once from CSV text. Each row is added on its own, so a bad row fails alone. They sign in through your organization's identity provider; no password is set here.",
      icon: 'upload',
      variant: 'secondary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/admin/import-sso-users',
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: MANAGED_ADD_PERSON_VISIBLE,
      // The door takes `{ csv }` or `{ rows }`; the dialog sends the text.
      params: [
        {
          name: 'csv',
          type: 'textarea',
          label: 'CSV',
          required: true,
          helpText:
            'A header row, then one person per line, at most 500. Columns: email, name, positions and permission_sets '
            + "(machine names separated by ;) and manager_id (the manager's email address).",
        },
      ],
      refreshAfter: true,
      resultDialog: {
        title: 'Import Finished',
        acknowledge: 'Done',
        // `rows` is the door's per-row report (plugin-auth
        // `ImportSsoUserRowResult`), drawn as a table: one row per CSV line, a
        // cell per answer member. A member a row does not carry draws an empty
        // cell: `alreadyPending` and `host` only on a row that was added,
        // `error` only on one that was not, `notApplied` only on a re-add that
        // sent columns, `managerError` only when no manager was linked.
        // "Already pending" says nothing about telling anyone: a deactivated
        // pending person is re-added without a word to the host, so whether
        // the host was told is the `host.*` columns' answer alone.
        fields: [
          { path: 'summary.added', label: 'Added', format: 'text' },
          { path: 'summary.alreadyPending', label: 'Already pending', format: 'text' },
          { path: 'summary.failed', label: 'Not added', format: 'text' },
          {
            path: 'rows',
            label: 'Result per row',
            format: 'table',
            columns: [
              { path: 'row', label: 'Row', format: 'json' },
              { path: 'email', label: 'Email' },
              { path: 'ok', label: 'Succeeded', format: 'json' },
              { path: 'alreadyPending', label: 'Already pending', format: 'json' },
              { path: 'host.notified', label: 'Hosting organization told', format: 'json' },
              { path: 'host.reason', label: 'Why not told' },
              { path: 'error.message', label: 'Not added because' },
              { path: 'notApplied', label: 'Not applied (set these on the record)', format: 'code-list' },
              { path: 'managerError', label: 'Manager' },
            ],
          },
        ],
      },
    },
    // The undo of the two above: take a pending person back out, which also
    // cancels their invitation. The door is plugin-auth's
    // `admin/remove-sso-user` (`{ userId }`), platform-admin gated, answering
    // only on a managed environment and only for a row that is still pending;
    // it asks the hosting organisation first and removes no one when that
    // organisation cannot be reached or refuses. No params, so the question
    // rides `confirmText`. No `ai` block, as for its siblings.
    {
      name: 'remove_sso_user',
      label: 'Remove Pending User',
      icon: 'user-minus',
      variant: 'danger',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/remove-sso-user',
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: MANAGED_REMOVE_PENDING_PERSON_VISIBLE,
      recordIdParam: 'userId',
      confirmText:
        'Remove this person, who has not signed in yet, and cancel their invitation? '
        + 'If they have signed in meanwhile, or the hosting organization cannot be reached, no one is removed.',
      successMessage: 'Pending user removed',
      refreshAfter: true,
    },
    // [#41302] Send a pending person their invitation again: the re-add of
    // `admin/add-sso-user`, which for a person still pending changes nothing
    // and tells the host again (`userAdded`), so the host issues a new
    // invitation. The remedy for the host's 「邀请已失效」 roster state, and
    // offered on every pending row, since a live invitation can be lost in a
    // mailbox too. The row's email rides `recordIdParam`, the door's one
    // required key; a deactivated pending person is told `deactivated` there
    // and is not offered it.
    {
      name: 'resend_sso_invitation',
      label: 'Resend Invitation',
      icon: 'mail',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/add-sso-user',
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: `${MANAGED_REMOVE_PENDING_PERSON_VISIBLE} && !(has(record.banned) && record.banned == true)`,
      recordIdParam: 'email',
      recordIdField: 'email',
      refreshAfter: true,
      // The door answers whether the host took it (`host`); a host that could
      // not be reached is said, never hidden behind a success toast.
      resultDialog: {
        title: 'Invitation Sent Again',
        acknowledge: 'Done',
        fields: [
          { path: 'email', label: 'Email', format: 'text' },
          { path: 'host.reason', label: 'Invitation not sent', format: 'text' },
        ],
      },
    },
    {
      name: 'set_user_password',
      label: 'Set Password',
      icon: 'key-round',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      // #2766 V1 — same path as better-auth's stock route, but served by the
      // plugin-auth wrapper registered ahead of the catch-all: it accepts the
      // ADR-0068 platform-admin signals (the stock handler only honors the
      // legacy role scalar), can mint a temporary password, and stamps
      // must_change_password.
      target: '/api/v1/auth/admin/set-user-password',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the block header above —
      // and hidden while cloud-managed (`features.cloudManaged`, hide-when-on):
      // the door refuses every target there (plugin-auth `cloud-managed.ts`);
      // and not on a row SSO-only mode refuses (`SSO_ONLY_REFUSED_ROW`, #34225);
      // and not on an AI service account's row (`AGENT_ROW`, ADR-0151).
      visible: `current_user.isPlatformAdmin == true && features.cloudManaged != true && !(${SSO_ONLY_REFUSED_ROW}) && !(${AGENT_ROW})`,
      recordIdParam: 'userId',
      successMessage: 'Password updated',
      refreshAfter: false,
      // Same one rule as `create_user` above: the new-password field's label
      // ("leave empty to generate") is the whole instruction, and
      // `generatePassword` rides as a constant so an empty field generates.
      bodyExtra: { generatePassword: true },
      params: [
        { name: 'newPassword', label: 'New Password (leave empty to generate)', type: 'password', required: false },
        {
          name: 'mustChangePassword',
          label: 'Require Password Change On Next Login',
          type: 'boolean',
          required: false,
          defaultValue: true,
        },
        {
          // [#23287 — ruling C′ item 2] The forced reset's explicit revocation
          // switch. ON by default: the act records no reason, and the default
          // is the one for a suspected compromise, where a surviving session
          // or API key is exactly what the reset must not leave behind. Turn it
          // off for a routine reset.
          name: 'revokeSessionsAndKeys',
          label: 'Sign Out Everywhere and Revoke API Keys',
          type: 'boolean',
          required: false,
          defaultValue: true,
          helpText:
            'Ends every session of this user and revokes every API key they own. Leave on when the account may be '
            + 'compromised; turn off for a routine reset. Revoked keys stay revoked after the password change.',
        },
      ],
      resultDialog: {
        title: 'Password Updated',
        // No description, for the reason given on `create_user` above.
        acknowledge: 'Done',
        fields: [
          { path: 'temporaryPassword', label: TEMPORARY_PASSWORD_LABEL, format: 'secret' },
        ],
      },
    },
    {
      // Declared before `impersonate_user` (#39801): the record header draws
      // actions in declaration order, and Set Manager belongs among the ones
      // shown rather than under the overflow menu, since approvals that route
      // to the manager need it set.
      // #16678 Phase 2 — set (or re-point) a user's manager. The ruling
      // (decision batch #127 item 1, maintainer 2026-09-13) is verbatim:
      // 「同意 经理 = 管理员在用户上显式设置的 manager_id;部门负责人 = 单元
      // 上的 manager_user_id,两者独立。」 — so this writes `sys_user.manager_id`
      // ONLY, and derives nothing from (and nothing for)
      // `sys_business_unit.manager_user_id`, the Business Unit Head.
      //
      // ⛔ NOT a picker that writes `manager_id` through the generic data API.
      // `sys_user` is `managedBy: 'better-auth'` and the ADR-0092 D2
      // managed-update whitelist is `{name, image, locale}`, so the identity
      // write guard refuses that write — correctly — and the refusal would
      // read as a Console bug. The endpoint below reaches the column by SYSTEM
      // CONTEXT instead, which is why the field keeps `readonly: true` and no
      // Tier-1 list moves (`plugin-auth/src/admin-set-user-manager.ts`).
      //
      // Every refusal — self-assignment, cycle, depth, cross-organization and
      // directory-owned identity — is enforced AT THE WRITE and surfaces from
      // there. ⛔ No second copy of any of them is declared here: the
      // endpoint's `applyUserManagerLink` is the ONE derivation (the bulk
      // importer already routes onto it rather than re-deriving), and a
      // client-side duplicate is the drift, not the safety net.
      //
      // ⛔ No `requiresFeature: 'admin'`, deliberately — the ONE key where
      // this action departs from its `unlock_user` / `set_user_password`
      // precedent, and the reason is the gate's own: the block header above
      // gates those on `admin` because they hit endpoints "only wired when
      // `auth.plugins.admin` is enabled", i.e. to avoid rendering a button
      // that 404s. This route is not one of them — it is an ObjectStack mount
      // registered unconditionally beside `unlock-user` (`auth-plugin.ts`)
      // and authorized by the ADR-0068 platform-admin gate
      // (`judgePlatformAdmin`), never by the better-auth admin plugin. So
      // `features.admin == true` would hide a working affordance on every host
      // that has not opted into that plugin — precisely the population #16678
      // measured as having no write surface for this column at all.
      name: 'set_user_manager',
      label: 'Set Manager',
      icon: 'network',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/set-user-manager',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      recordIdParam: 'userId',
      successMessage: 'Manager updated',
      // [#47939] A banned manager is set, and the answer says so.
      outcomeMessages: { ...SET_MANAGER_OUTCOME_MESSAGES },
      outcomeSeverity: { ...SET_MANAGER_OUTCOME_SEVERITY },
      refreshAfter: true,
      // Offered on every person's row, `idp_provisioned` ones included, and the
      // endpoint refuses the one case it must. Its refusal 5 answers 403 /
      // `idp_provisioned` only for an identity a SCIM directory HOLDS (a
      // `sys_scim_subject` row, maintainer ruling record 6895645364, option
      // A); a person who only signs in through SSO carries the same `source`
      // with no directory behind them, and their manager is set here. No
      // column on this row says "held by SCIM", so ⛔ a `record.source` term
      // would hide the button from every SSO-only person — the defect this
      // predicate used to carry — and a SCIM-held row is answered by the
      // server's refusal, which names the directory to go to.
      //
      // The platform-admin standing the door's gate judges (ADR-0068 D4, the
      // admin block header above): without it the button was offered to every
      // caller who could open a user row, and the door refused each one 403
      // `PERMISSION_DENIED`.
      //
      // The one row term is the row's KIND, not a copy of a server refusal:
      // an AI service account reports to no manager (ADR-0151; its owner is
      // `accountable_user_id`), so the person-only action is not offered on
      // its row (`AGENT_ROW`). `has()` keeps the sparse face offered.
      visible: `current_user.isPlatformAdmin == true && !(${AGENT_ROW})`,
      // The action collects a param, so its explanatory line rides
      // `description` and ⛔ never `confirmText` — pairing the two shows two
      // dialogs for one decision (#7278/#7309).
      description: "Set this user's manager. The reporting chain decides who approves this user's requests and lets managers see the records of the people who report to them.",
      params: [
        {
          // FIELD-BACKED on `manager_id` and seeded from the row
          // (`defaultFromRow`), so the dialog opens on the CURRENT manager and
          // an admin sees what a re-point would replace. Both doors that draw
          // this dialog pass the row: the record header stamps its record and a
          // list row is projected with every field a `defaultFromRow` param
          // seeds from. The field's `readonly: true` (ADR-0092 D4) is not
          // inherited: the console's param resolver carries the field's type,
          // target and label onto the param and never its `readonly`, so the
          // picker stays editable while the edit form keeps the column locked.
          // `name` is the request-body key, the camelCase spelling the endpoint
          // reads first (`readId(body, 'managerId', 'manager_id')`).
          name: 'managerId',
          field: 'manager_id',
          defaultFromRow: true,
          label: 'Manager',
          // Required, because the endpoint refuses an ABSENT or empty key by
          // design — "managerId is required — send null to clear the link,
          // never omit the key" — so a dialog that could submit nothing would
          // turn a normal click into a 400 about a key the user never saw.
          // Required means a value is collected before anything is POSTed;
          // clearing is `remove_user_manager` below.
          required: true,
          helpText: 'The user this person reports to. The server refuses a manager outside their organization, a self-assignment, and a link that would close or over-deepen the reporting chain.',
          // The picker never offers the user being edited (maintainer ruling
          // 7722908200, P1b on the same seam): the endpoint refuses a
          // self-assignment, so the dialog opened on this row puts the row's
          // own id in place of the `$record` value and leaves that one user out.
          lookupFilters: [
            { field: 'id', operator: 'ne', value: { $record: 'id' } },
          ],
        },
      ],
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Set the manager a user (the record) reports to (param: managerId, a user in the same organization). The reporting chain drives approval routing and the own_and_reports record scope. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    // #9968 — `set_user_role` (target: /api/v1/auth/admin/set-role) retired
    // from here. Its only effect was `internalAdapter.updateUser(userId, {
    // role })` — a gated, UI-driven writer for the legacy `sys_user.role`
    // scalar ADR-0068 D2 stopped synthesizing. Platform-admin membership is
    // granted through `sys_user_permission_set` / `admin_full_access`; a
    // working "Set Platform Role" button was a supported, one-user-at-a-time
    // resurrection channel for the dual identity representation the
    // 2026-08-18 ruling permanently vetoed (Option 3). Removal, not a
    // narrowed re-implementation — the vendor route itself stays mounted
    // and vendor-gated, unchanged; only this action/button is gone.
    {
      name: 'impersonate_user',
      label: 'Impersonate User',
      icon: 'user-cog',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/impersonate-user',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the block header above —
      // and not on an AI service account's row (`AGENT_ROW`): it never holds
      // a session, and `session.create.before` refuses the impersonation one
      // too (plugin-auth `service-account-identity.ts`, ADR-0151 D2).
      visible: `current_user.isPlatformAdmin == true && !(${AGENT_ROW})`,
      requiresFeature: 'admin',
      recordIdParam: 'userId',
      successMessage: 'Now impersonating user',
      refreshAfter: true,
      confirmText: 'Start an impersonation session for this user? Use only for legitimate support cases — actions will be logged.',
    },
    {
      // The clear half of the same endpoint: `managerId: null` unsets the
      // link ("send null to clear the link, never omit the key"), which the
      // required picker above cannot send. The null rides `bodyExtra`, the
      // action's static request body, merged last at both doors
      // (`buildApiActionRequest`), so the action collects nothing and asks a
      // confirm question instead. Same door, same gate, same refusals as
      // `set_user_manager` — the SCIM-held one included, which the endpoint
      // applies to the clear as well — and ⛔ no client-side copy of any of
      // them (maintainer ruling record 6895645364, option A).
      //
      // `visible` is `set_user_manager`'s standing term, then the row's state,
      // in the form of Ban / Unban above: it is offered only while the row
      // HAS a manager, so it never reports success for removing nothing. The
      // `has()` guard because a CEL read of an absent key faults; a list row
      // carries `manager_id` because the console projects every column an
      // action predicate reads.
      //
      // No `ai` block: this action postdates the ADR-0011 identity-actions
      // assessment, and an unassessed action stays human-only.
      name: 'remove_user_manager',
      label: 'Remove Manager',
      icon: 'user-minus',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/admin/set-user-manager',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: 'current_user.isPlatformAdmin == true && has(record.manager_id) && record.manager_id != null',
      recordIdParam: 'userId',
      bodyExtra: { managerId: null },
      confirmText: "Remove this user's manager? They will report to no one until a manager is set again; approval routing and the records their managers can see follow the change.",
      successMessage: 'Manager removed',
      refreshAfter: true,
    },
    {
      // ADR-0095 D3 — who holds platform-admin standing. Standing is derived
      // per user, never stored on this object, so the Users list carries no
      // column for it: a list column would have to evaluate the predicate for
      // every row of every page. This one entry asks the population question
      // instead. The plugin-auth route enumerates the candidates with the
      // last-admin guard's own enumerator and confirms each through
      // `hasPlatformAdminStanding`, and it answers only a caller who holds
      // that standing (an organization owner or admin is refused 403), so the
      // `visible` term below, the same as every action in the platform-admin
      // block above, is display only.
      // No `ai` block: this action postdates the ADR-0011 identity-actions
      // assessment, and an unassessed action stays human-only.
      name: 'list_platform_admins',
      label: 'Platform Administrators',
      icon: 'shield-check',
      variant: 'secondary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/admin/list-platform-admins',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      // A read: the Users list behind the dialog is not reloaded.
      refreshAfter: false,
      resultDialog: {
        title: 'Platform Administrators',
        description:
          'Everyone who holds platform-admin standing now: an in-window admin_full_access grant owned by the '
          + 'Default Organization, or a verified address on the deployment\'s owner list.',
        acknowledge: 'Close',
        fields: [
          { path: 'entries', label: 'Platform administrators', format: 'code-list' },
        ],
      },
    },

    // ── AI service accounts (ADR-0151) ───────────────────────────────
    //
    // An AI service account is a `sys_user` row of kind `agent`: a registered
    // principal of its own that acts only through its own API keys, under the
    // agent ceiling, and never signs in. These actions are its registration
    // and its key mint (plugin-auth `service-account-doors.ts`), the resume of
    // a suspended account and the change of its accountable owner
    // (`service-account-lifecycle.ts`). Each door reads the caller from the
    // session and judges them itself; `visible` is display only. No `ai`
    // block: an account, its keys, its stop and who answers for it are a
    // person's decision, so every one of them stays human-only.
    {
      name: 'register_service_account',
      label: 'Register AI Service Account',
      icon: 'bot',
      variant: 'secondary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/service-account/register',
      // Offered in a cloud-managed environment too: an account is no person
      // the identity provider brings, and a licence plugin observes or
      // refuses the registration on its own `sys_user` write (ADR-0151 D7).
      visible: SERVICE_ACCOUNT_ADMIN_VISIBLE,
      description:
        'Register an AI service account in this organization: an identity of its own for an agent that runs '
        + 'without a person, acting only through API keys created for it. It can do nothing until it is granted '
        + 'permission sets, and it never holds administrator access.',
      successMessage: 'AI service account registered',
      refreshAfter: true,
      params: [
        {
          name: 'name',
          label: 'Name',
          type: 'text',
          required: true,
          helpText: 'What the agent is and what it is for. This name is how the account is recognised in the user list and the audit trail.',
        },
        {
          name: 'ownerId',
          label: 'Accountable Owner',
          type: 'lookup',
          reference: 'sys_user',
          required: false,
          helpText: 'The person accountable for this account, a member of this organization. Leave empty to be the owner yourself.',
        },
      ],
    },
    {
      name: 'create_service_account_key',
      label: 'Create API Key',
      icon: 'key-round',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/service-account/create-key',
      // An AI service account's row only. Its owner is admitted by the door
      // too; this term offers it to administrators and to the owner.
      visible: `has(record.principal_kind) && record.principal_kind == "agent" && ((${SERVICE_ACCOUNT_ADMIN_VISIBLE}) || (has(record.accountable_user_id) && record.accountable_user_id == current_user.id))`,
      recordIdParam: 'userId',
      description:
        'Create an API key for this AI service account. The key acts as the account, with the account\'s own '
        + 'grants, in the account\'s organization.',
      refreshAfter: false,
      params: [
        { name: 'name', label: 'Key Name', type: 'text', required: true },
        {
          name: 'expires_at',
          label: 'Expires At',
          type: 'datetime',
          required: false,
          helpText: 'Leave empty for the default lifetime set under Setup → Login & Security → Sign-in Methods → API keys (Default key lifetime, 90 days unless changed). A date later than the Maximum key lifetime there is refused.',
        },
      ],
      resultDialog: {
        title: 'API key created',
        description: 'Copy the key now — it is shown only once and cannot be recovered. If it leaks, revoke it and create a new one.',
        acknowledge: 'I have saved the key',
        fields: [
          { path: 'key', label: 'API Key', format: 'secret' },
          { path: 'expires_at', label: 'Expires At', format: 'datetime' },
        ],
      },
    },
    resumeServiceAccountAction(AGENT_ROW, SERVICE_ACCOUNT_ADMIN_VISIBLE),
    setServiceAccountOwnerAction(AGENT_ROW, SERVICE_ACCOUNT_ADMIN_VISIBLE),

    // ── Self-service actions (the row owner only) ─────────────────────
    //
    // These four actions are the "account settings" surfaces the standalone
    // Account SPA used to own (`/account/profile`, `/account/security`).
    // They are visible only when the current row is the signed-in user —
    // i.e. opened from the user's own detail page or a "My Account" view —
    // via the `visible` CEL predicate. Admin equivalents (set_user_password
    // for any account) are above and stay separate.
    //
    // Each predicate opens with `has()` per operand for the SPARSE action face
    // (#8990): the action binding is whatever record the client already
    // fetched, so a column the caller did not project is ABSENT, and CEL
    // aborts the whole expression at key resolution (`No such key: source`)
    // rather than reading null. The fault is fail-closed, so the button just
    // stops being offered — indistinguishable from the gate saying no.
    // `has()` alone is the guard here and the `!= null` half is deliberately
    // NOT added: every operand below is compared by bare equality against a
    // literal, and CEL compares heterogeneously, so a projected-null column
    // answers false instead of faulting (measured). The canonical rule lives
    // on `materializeDeclaredFields` in `@objectstack/objectql`; the second
    // half is required only before traversal, a method call, ordering or
    // arithmetic.
    {
      name: 'update_my_profile',
      label: 'Update Profile',
      icon: 'user-pen',
      variant: 'primary',
      mode: 'edit',
      locations: ['record_page'],
      type: 'api',
      target: '/api/v1/auth/update-user',
      visible: 'has(record.id) && record.id == ctx.user.id',
      successMessage: 'Profile updated',
      refreshAfter: true,
      params: [
        { field: 'name', required: false, defaultFromRow: true },
        { field: 'image', required: false, defaultFromRow: true },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Update the caller\'s own display name and profile image (the record must be the caller\'s own user). Use when the user asks to change how their name or picture appears.',
      },
    },
    {
      name: 'change_my_password',
      label: 'Change Password',
      icon: 'key',
      variant: 'secondary',
      locations: ['record_page', 'record_section'],
      type: 'api',
      target: '/api/v1/auth/change-password',
      // Managed (IdP-provisioned) users hold no local credential — hide the
      // password form so they can't self-mint a password that bypasses
      // enforced SSO. The break-glass owner (env-native, or flipped back when
      // their break-glass password is set) keeps it. ADR-0135 D4/D5.2.
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.source) && record.source != "idp_provisioned"',
      successMessage: 'Password changed',
      refreshAfter: false,
      params: [
        { name: 'currentPassword', label: 'Current Password', type: 'password', required: true },
        { name: 'newPassword', label: 'New Password', type: 'password', required: true },
        { name: 'revokeOtherSessions', label: 'Sign out other devices', type: 'boolean', required: false, defaultValue: true },
      ],
    },
    {
      name: 'change_my_email',
      label: 'Change Email',
      icon: 'mail',
      variant: 'secondary',
      locations: ['record_page', 'record_section'],
      type: 'api',
      target: '/api/v1/auth/change-email',
      // A managed user's email is owned by the IdP — a local change would
      // desync. Hide for IdP-provisioned; env-native users keep it.
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.source) && record.source != "idp_provisioned"',
      successMessage: 'Verification email sent — check the new address to confirm.',
      refreshAfter: false,
      params: [
        { name: 'newEmail', label: 'New Email', type: 'email', required: true },
      ],
    },
    {
      name: 'resend_verification_email',
      label: 'Resend Verification Email',
      icon: 'mail-check',
      variant: 'secondary',
      locations: ['record_page', 'record_section'],
      type: 'api',
      target: '/api/v1/auth/send-verification-email',
      // Only render for the row owner AND when their email is still
      // unverified — there's nothing to resend once verified.
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.email_verified) && record.email_verified == false',
      successMessage: 'Verification email sent — check your inbox.',
      refreshAfter: false,
      params: [],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Send the caller another email-address verification message, for their own account whose email address is not verified yet.',
      },
    },
    {
      name: 'delete_my_account',
      label: 'Delete My Account',
      icon: 'user-x',
      variant: 'danger',
      mode: 'delete',
      locations: ['record_page', 'record_section'], component: 'action:menu',
      type: 'api',
      target: '/api/v1/auth/delete-user',
      // Self-delete needs a local password; managed users are deprovisioned
      // via the IdP (org-removal / SCIM), not local self-service. Hide for them.
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.source) && record.source != "idp_provisioned"',
      // Confirm question on `description` — one dialog, not two (#7278/#7309).
      description: 'Permanently delete your account? This cannot be undone — all your sessions will be terminated and all data you own will be removed per the configured retention policy.',
      successMessage: 'Account deleted',
      refreshAfter: false,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
    },
    // ── Two-factor authentication ─────────────────────────────────
    // These three are the ONLY 2FA surface a user can actually reach: the
    // `sys_two_factor` variants that carry the same declarations are mounted
    // in no app (`setup-nav.contributions.ts` has no `sys_two_factor` entry),
    // so this record page — Setup → Users & Organization → Users, Security
    // tab, via `record:quick_actions { location: 'record_section' }` in
    // `pages/sys-user.page.ts` — is where these run in production.
    //
    // Both `enable` and `generate-backup-codes` return values that CANNOT be
    // retrieved afterwards: better-auth mints backup codes and stores only
    // `symmetricEncrypt(JSON.stringify(codes))` (its `twoFactor()` default is
    // `storeBackupCodes: 'encrypted'`, which we do not override), and it
    // publishes no re-reveal route — `auth-route-ledger.ts` lists
    // `generate-backup-codes` and nothing that reads them back. So the
    // response is the user's ONE sight of these values, and a `successMessage`
    // toast discards them: the old codes are already dead by then, which turns
    // the reachable path into a lockout. `resultDialog` is what makes the
    // one-shot reveal an actual reveal — the runtime suppresses the toast and
    // opens an acknowledge-only dialog instead. Same shape as the
    // `sys_two_factor` declarations; deliberately not a fourth spelling.
    {
      name: 'enable_two_factor',
      label: 'Enable Two-Factor Auth',
      icon: 'shield-plus',
      variant: 'primary',
      locations: ['record_section'],
      type: 'api',
      target: '/api/v1/auth/two-factor/enable',
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled != true',
      requiresFeature: 'twoFactor',
      refreshAfter: true,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
      // No `successMessage`: `resultDialog` suppresses it, so one declared
      // here would be unreachable text that still ships to every translator.
      resultDialog: {
        title: 'Two-factor authentication enabled',
        description: 'Scan the QR code with your authenticator app, then save the backup codes somewhere safe. The backup codes are shown only once.',
        acknowledge: 'I have saved my backup codes',
        fields: [
          { path: 'totpURI', label: 'Authenticator URI', format: 'qrcode' },
          { path: 'backupCodes', label: 'Backup Codes', format: 'code-list' },
        ],
      },
      // ADR-0011 identity-actions note, bucket H: human-only, no `ai` block.
      // It takes the user's password and answers a new sign-in factor.
    },
    {
      name: 'disable_two_factor',
      label: 'Disable Two-Factor Auth',
      icon: 'shield-off',
      variant: 'danger',
      locations: ['record_section'],
      type: 'api',
      target: '/api/v1/auth/two-factor/disable',
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled == true',
      requiresFeature: 'twoFactor',
      // Confirm question on `description` — one dialog, not two (#7278/#7309).
      description: 'Turn off two-factor authentication? Your account will be less secure.',
      successMessage: 'Two-factor authentication disabled.',
      refreshAfter: true,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
    },
    {
      name: 'generate_backup_codes',
      label: 'Regenerate Backup Codes',
      icon: 'list-restart',
      variant: 'secondary',
      locations: ['record_section'],
      type: 'api',
      target: '/api/v1/auth/two-factor/generate-backup-codes',
      visible: 'has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled == true',
      requiresFeature: 'twoFactor',
      // Confirm question on `description` — one dialog, not two (#7278/#7309).
      // The confirm dialog and the reveal dialog are NOT that pair: they are
      // two different moments (decide, then save), which is exactly the shape
      // `sys_two_factor.regenerate_backup_codes` already carries.
      description: 'Generate a new set of backup codes? Any previously generated codes will stop working.',
      refreshAfter: false,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
      // No `successMessage` — see the note above `enable_two_factor`. The toast
      // this replaces ("New backup codes generated — save them somewhere safe")
      // told the user to save codes it never showed them.
      resultDialog: {
        title: 'New backup codes generated',
        description: 'Previous backup codes are now invalid. Save these new codes somewhere safe — they are shown only once.',
        acknowledge: 'I have saved the new codes',
        fields: [
          { path: 'backupCodes', label: 'Backup Codes', format: 'code-list' },
        ],
      },
    },
  ],

  listViews: {
    // [#21972] Declared FIRST on purpose: a route that names no view opens the
    // first declared list view — Setup's Users entry, which names this view
    // explicitly (#21960), and the bare-object doors (the record page's
    // object breadcrumb, the object switcher), which name none. So the
    // caller-scoped `me` is never first.
    all_users: {
      type: 'grid',
      name: 'all_users',
      label: 'All Users',
      data: { provider: 'object', object: 'sys_user' },
      // No `two_factor_enabled` column here or in `me` (#25287): a list column
      // has no feature gate, and on a deployment with 2FA off (the default)
      // it read a dead "No" on every row. The state is shown on the user's
      // own record page, in the Security tab, behind the `twoFactor` gate.
      // `banned` sits beside the email so a banned user is spotted from the
      // list, without opening each record (#27863). No `role` column
      // (#28105): better-auth's legacy scalar is not the platform role.
      // ObjectStack never writes it, and with the admin plugin on it reads
      // `user` for every user, a platform admin included. Platform-admin
      // standing is ADR-0068 D2's (owner e-mail or `admin_full_access`).
      // `principal_kind` (Person / AI Service Account, ADR-0151 D1) is how the
      // list tells an AI service account from a person: its `source` stays
      // `env_native` ("Local Account"), and its email cell draws empty, as
      // every placeholder address does.
      columns: ['name', 'email', 'phone_number', 'email_verified', 'banned', 'source', 'principal_kind', 'created_at'],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    // The caller's own row, as a tab of this object's view switcher.
    // Filtered to a single row via the `{current_user_id}` template
    // variable — presentation scope only; which other users' rows a caller
    // may read is RLS's decision (`member_default` admits the caller's own
    // row and their organization's users). No navigation entry names this
    // view: the Account App's profile entry is the `account:profile_card`
    // component (`account.app.ts`), which reads the signed-in user from the
    // session, not from this list.
    me: {
      type: 'grid',
      name: 'me',
      label: 'My Profile',
      data: { provider: 'object', object: 'sys_user' },
      columns: ['name', 'email', 'phone_number', 'email_verified', 'updated_at'],
      filter: [{ field: 'id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 1 },
    },
    unverified: {
      type: 'grid',
      name: 'unverified',
      label: 'Unverified',
      data: { provider: 'object', object: 'sys_user' },
      columns: ['name', 'email', 'created_at'],
      filter: [{ field: 'email_verified', operator: 'equals', value: false }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    // No "2FA Enabled" view (#25287): a list view has no feature gate, so on
    // a deployment with 2FA off it was a tab that could only ever be empty.
    // Retired rather than gated — gating it would need a new authorable key.
    banned: {
      type: 'grid',
      name: 'banned',
      label: 'Banned',
      data: { provider: 'object', object: 'sys_user' },
      columns: ['name', 'email', 'banned', 'ban_cause', 'ban_reason', 'ban_expires'],
      filter: [{ field: 'banned', operator: 'equals', value: true }],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
  },

  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: plugin-security's
  // shipped permission sets carry TWO policies for it (`sys_user_self` and
  // `sys_user_org_members` in `default-permission-sets.ts`), and the key holds one, so
  // the two predicates are joined with `||` here: a principal reads its own row plus its
  // organization's members. Layer 0 is inert on this table (no organization column), so
  // Layer 1 silence means this scope, not no filter. `select`, the operation both arms
  // share in the organization-admin and viewer sets: the peer arm must never reach a
  // write, because OR-combined under `all` it would let a member edit any colleague's
  // profile. The baseline set's self-service write scope (`sys_user_self` under `all`)
  // stays the set's own policy. The rows are the union of the two arms whenever
  // `current_user.org_user_ids` is resolved, which every user-context producer does
  // (ruling A′ on #24449: the request's core resolver, and the seeding of a `runAs:
  // 'user'` flow run and hook; `[userId]` with no organization); unresolved, which only
  // a grants-resolver failure leaves (or a flow run suspended before its run setup
  // seeded the list), the whole predicate fails closed, own row included. The security
  // plugin's row-policy collection applies it when no set the caller holds carries a row
  // policy for the object and operation; the shipped sets still carry both literals, so
  // their holders read as before. An `extend` contribution cannot set or loosen it
  // (refused at registration).
  defaultRowScope: {
    name: 'sys_user_self_or_org_members',
    operation: 'select',
    using: 'id == current_user.id || id in current_user.org_user_ids',
  },

  fields: {
    // ── Identity (primary business fields) ───────────────────────
    name: Field.text({
      label: 'Name',
      required: true,
      searchable: true,
      maxLength: 255,
      group: 'Identity',
    }),

    // ADR-0092 D4 — with the generic edit affordance open, every non-profile
    // field is readonly so the standard edit form renders it non-editable.
    // This is UX only; the server boundary is the plugin-auth identity write
    // guard (ADR-0092 D2), which strips/rejects these regardless.
    email: Field.email({
      label: 'Email',
      required: true,
      readonly: true, // login identity — change flows through better-auth change-email verification
      searchable: true,
      group: 'Identity',
    }),

    email_verified: Field.boolean({
      label: 'Email Verified',
      defaultValue: false,
      readonly: true,
      group: 'Identity',
    }),

    two_factor_enabled: Field.boolean({
      label: 'Two-Factor Enabled',
      defaultValue: false,
      readonly: true,
      group: 'Identity',
      description: 'Whether this user has set up two-factor authentication. Maintained by the system.',
    }),

    // ── Admin (managed by better-auth `admin` plugin when enabled) ───
    role: Field.text({
      label: 'Platform Role',
      required: false,
      readonly: true, // ADR-0092 — never the edit form; no writer since #9968 (platform admin: `sys_user_permission_set` / `admin_full_access`)
      maxLength: 64,
      group: 'Admin',
      // ADR-0068 D2 stopped writing this scalar; the reference stays here, not in the copy.
      description:
        'The role text of an earlier version. ObjectStack no longer writes it. To make a user a platform ' +
        'administrator, add their verified email to `OS_PLATFORM_OWNER_EMAIL`. In single-tenant mode, ' +
        'assigning them the permission set “Administrator — Full Access” without a scope does it too.',
    }),

    banned: Field.boolean({
      label: 'Banned',
      defaultValue: false,
      readonly: true, // ADR-0092 — toggled via Ban/Unban actions (session side effects)
      group: 'Account',
      description: 'When on, the user cannot sign in. Use the Ban User / Unban User actions to change it.',
    }),

    ban_reason: Field.text({
      label: 'Ban Reason',
      required: false,
      readonly: true, // ADR-0092 — written by the Ban User action
      maxLength: 500, // the longest reason plugin-auth's service-account suspend door admits
      group: 'Admin',
    }),

    // #42235 — why the platform placed the ban, as a closed code labelled in
    // every locale (the `sys_api_key.revoked_reason` precedent, ADR-0090),
    // beside `ban_reason`, which holds only the words a person typed. Written
    // by plugin-auth's ban writers through the data engine (better-auth is
    // oblivious to this column — like `ai_access`): the AI service account
    // family's suspensions (`service-account-lifecycle.ts`,
    // `service-account-owner-leaves.ts`) and the directory's (SCIM)
    // deactivation (`user-ban-write.ts`). An administrator's ban carries none.
    // The cause decides who may lift an AI service account's stop and which
    // ban the directory lifts, so it is never generically editable.
    ban_cause: Field.select({
      label: 'Ban Cause',
      required: false,
      readonly: true, // ADR-0092 — written only by the platform's ban writers
      group: 'Admin',
      options: [
        { label: 'AI service account suspended', value: 'service_account_suspended' },
        { label: 'Accountable owner left the organization', value: 'owner_left' },
        { label: 'Accountable owner deactivated by the directory', value: 'owner_deactivated' },
        { label: 'Accountable owner banned by an administrator', value: 'owner_banned' },
        { label: 'Deactivated by the directory', value: 'scim_deactivated' },
        { label: 'Disabled by the directory sync', value: 'directory_sync_disabled' },
      ],
      description:
        'Why the platform disabled this user, when it did. AI service account suspended: the account was suspended, and the ban reason holds the words it was suspended with, if any. Accountable owner left the organization, deactivated by the directory, or banned by an administrator: the account was suspended because of its accountable owner. Deactivated by the directory: the organization\'s directory (SCIM) deactivated or deleted the user. Disabled by the directory sync: the sync of a connected organization directory found that the person has left or is disabled there, or did not find them for a day. Empty for a ban an administrator placed, whose reason is the ban reason.',
    }),

    ban_expires: Field.datetime({
      label: 'Ban Expires',
      required: false,
      readonly: true, // ADR-0092 — written by the Ban User action
      group: 'Admin',
      description: 'When set, the ban auto-clears at this time.',
    }),

    // ADR-0166 D8 rule 10 — what the directory sync has to know of a person's
    // earlier bans, which the ban columns above lose: a sign-in clears a ban
    // that ran out and leaves the row as an unban does. Written by plugin-auth
    // in the ban write itself (`directory-ban-history.ts`), so a ban or an
    // unban and its record land together or not at all.
    ban_ended_at: Field.datetime({
      label: 'Last Ban Ended',
      required: false,
      readonly: true,
      hidden: true,
      group: 'Admin',
      description: 'When the last ban on this user ended, or when the current one runs out. Bans placed by the directory sync are not counted.',
    }),

    ban_lifted_at: Field.datetime({
      label: 'Ban Lifted By Hand',
      required: false,
      readonly: true,
      hidden: true,
      group: 'Admin',
      description: 'When someone lifted the last ban by hand. Empty when that ban ran out by itself, and cleared by the next ban that the directory sync did not place.',
    }),

    directory_disable_lifted_at: Field.datetime({
      label: 'Directory Disable Lifted',
      required: false,
      readonly: true,
      hidden: true,
      group: 'Admin',
      description: 'When someone lifted by hand a ban the directory sync had placed. Cleared by the next ban that is not the sync\'s.',
    }),

    // ── Anti-brute-force (ADR-0069 D2) — owned by objectql, better-auth is
    //    oblivious. The auth manager's sign-in hooks maintain these: failures
    //    increment the counter; crossing `lockout_threshold` stamps
    //    `locked_until`; a successful sign-in resets both. Admins can clear
    //    them early via the Unlock action.
    failed_login_count: Field.number({
      label: 'Failed Login Count',
      required: false,
      defaultValue: 0,
      readonly: true,
      group: 'Admin',
      description: 'Consecutive failed sign-in attempts; reset to 0 on success. Maintained by the auth manager.',
    }),

    locked_until: Field.datetime({
      label: 'Locked Until',
      required: false,
      readonly: true,
      group: 'Admin',
      description: 'When set and in the future, sign-in is rejected (brute-force lockout). Auto-clears past this time; an admin can clear it early via Unlock.',
    }),

    // ADR-0069 D1 — last password change; drives password-expiry enforcement.
    // Stamped on sign-up / change-password / reset-password. Null = never
    // expires (until the user next changes their password).
    password_changed_at: Field.datetime({
      label: 'Password Changed At',
      required: false,
      readonly: true,
      group: 'Admin',
      description:
        'When the password was last changed. The setting “Password expiry (days)” counts from this time. ' +
        'Maintained by the system.',
    }),

    // #2766 V1.5 — phone-number sign-in identifier (better-auth phoneNumber
    // plugin, mapped via buildPhoneNumberPluginSchema). Unique when present;
    // null for email-only accounts. Written through better-auth, not CRUD.
    //
    // Declared in the `Admin` group, with `phone_number_verified` below, on
    // purpose: a sign-in identifier is account-administration data, not
    // directory data. The group is the declaration the shipped permission sets
    // read (`identityAdminFieldSecurity` in plugin-security's
    // `default-permission-sets.ts`): the non-admin sets (`member_default`,
    // `viewer_readonly`, `external_default`) mark every group field
    // `readable: false` and the admin sets keep it, so an org member reading
    // the user directory is served a colleague's name and email but not their
    // sign-in phone number. Field-level read security is row-blind (ADR-0066,
    // 2026-10-26 note), so the member's OWN row on the generic data API is
    // withheld it too; the holder's own number is read through auth context
    // (better-auth's session user, which returns both phone fields), as every
    // other group field is. Moving either field out of the group serves it to
    // every org peer again.
    phone_number: Field.text({
      label: 'Phone Number',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 32,
      group: 'Admin',
      description:
        'Phone number the user can sign in with when phone sign-in is turned on. Include the country code, for example +14155550123. Two users cannot have the same number.',
    }),

    phone_number_verified: Field.boolean({
      label: 'Phone Verified',
      defaultValue: false,
      readonly: true,
      group: 'Admin', // withheld from org peers with `phone_number` (see the note above it)
      description:
        'Whether the phone number has been verified (OTP verification requires ' +
        'SMS infrastructure; false until that ships). System-managed.',
    }),

    // #2766 V1 — admin-issued "must change password on next sign-in" flag.
    // Set by the /admin/create-user and /admin/set-user-password routes when
    // a temporary password is issued; enforced through the ADR-0069 authGate
    // (surfaces as PASSWORD_RESET_REQUIRED, its own code since #23287 ruling
    // C′ item 2, scope `credential`); cleared by stampPasswordChangedAt once
    // the user completes a password change.
    must_change_password: Field.boolean({
      label: 'Must Change Password',
      defaultValue: false,
      readonly: true,
      group: 'Admin',
      description:
        'When on, the user must change their password before they can continue. ' +
        'Turned on when an administrator creates or imports the account, or resets its password; system-managed.',
    }),

    // The development seed's stamp (`plugin-auth` `dev-seed-credential.ts`):
    // written on an account `os dev`'s admin seed or a stack's `demoStaff`
    // creates, as a one-way digest of the password hash the seed stored. A
    // production-mode server refuses that account's sign-in and every new
    // session while its stored hash still has this digest; `os user
    // set-password` sets a new password and clears it. A digest of a salted
    // hash, so `internal`: never served on the generic data path, matched by
    // the server alone. Owned by objectql (better-auth is oblivious to this
    // column — like `ai_access`).
    dev_seed_credential: Field.text({
      label: 'Development Seed Credential',
      required: false,
      maxLength: 64, // a SHA-256 digest in base64url is 43 characters; keyed by the index below
      readonly: true,
      internal: true,
      group: 'System',
      description:
        'Set on an account the development seed created. While its password is still the seed password, a ' +
        'production server refuses its sign-in and every new session; os user set-password sets a new password ' +
        'and clears it. System-managed; never returned on reads.',
    }),

    // ADR-0069 D3 — when enforced MFA first applied to this user; starts the
    // grace clock. Stamped lazily at session validation; system-managed.
    mfa_required_at: Field.datetime({
      label: 'MFA Required At',
      required: false,
      readonly: true,
      group: 'Admin',
      description:
        'When the setting “Require multi-factor authentication” first applied to this user. The grace ' +
        'period counts from this time. Maintained by the system.',
    }),

    // ADR-0069 D7 — login audit. Stamped on every successful `/sign-in/email`
    // by the auth manager's after-hook (independent of lockout config). Backs
    // the admin "last seen" surface + anomaly review; system-managed, read-only.
    last_login_at: Field.datetime({
      label: 'Last Login At',
      required: false,
      readonly: true,
      group: 'Admin',
      description: 'Timestamp of the last successful sign-in. Stamped by the auth manager; system-managed.',
    }),

    last_login_ip: Field.text({
      label: 'Last Login IP',
      required: false,
      readonly: true,
      maxLength: 45, // IPv6 max textual length
      group: 'Admin',
      description: 'Client IP of the last successful sign-in (from the trusted proxy forwarded header). System-managed.',
    }),

    ai_access: Field.boolean({
      label: 'AI Access',
      defaultValue: false,
      readonly: true, // ADR-0092 — a licensed-seat grant; flows through the AiSeatPlugin enforcement path
      group: 'Admin',
      // The framework synthesizes the `ai_seat` capability from this flag
      // (plugin-hono-server resolveCtx); the seat cap is enforced by
      // @objectstack/security-enterprise AiSeatPlugin. Owned by objectql
      // (better-auth is oblivious to this column).
      description:
        'Whether this user holds an AI seat. A seat grants the capability that opens the AI assistants in ' +
        'the app, for building and for asking questions. How many users can hold one is limited by the ' +
        'seats your license includes.',
    }),

    // ── Principal kind (ADR-0151 D1) ─────────────────────────────
    // `agent` marks an AI service account: a registered principal of its own
    // that never signs in and acts only through its own API keys. The kind is
    // written in the insert that creates the row and never changes, for any
    // caller (`service-account-identity.ts` in plugin-auth holds both rules,
    // and refuses every session and sign-in credential for an `agent` row).
    // An absent value reads as `human`, so every existing row keeps its
    // meaning. Owned by objectql (better-auth is oblivious to this column —
    // like `ai_access`).
    principal_kind: Field.select({
      label: 'Principal Kind',
      required: false,
      readonly: true, // ADR-0092 — born with the row, immutable (ADR-0151 D1)
      group: 'System',
      defaultValue: 'human',
      options: [
        { label: 'Person', value: 'human' },
        { label: 'AI Service Account', value: 'agent' },
      ],
      description:
        'Whether this user is a person or an AI service account. An AI service account never signs in and ' +
        'acts only through its own API keys. Set when the user is created; it never changes.',
    }),

    // The person accountable for an AI service account (ADR-0151 D1): required
    // on an `agent` row, absent on a `human` row, always a person. Their grants
    // never flow to the account and never bound it — accountability, not
    // authority.
    accountable_user_id: Field.lookup('sys_user', {
      label: 'Accountable Owner',
      required: false,
      readonly: true, // ADR-0092 — set at registration; changed only by an administrator's change-owner act
      group: 'System',
      description:
        'For an AI service account, the person accountable for it. Empty for a person. The owner\'s own ' +
        'permissions never pass to the account.',
    }),

    // ── Profile ──────────────────────────────────────────────────
    image: Field.url({
      label: 'Profile Image',
      required: false,
      group: 'Profile',
    }),

    // #13881 — the user's own notification language, a first-class column
    // (maintainer ruling 2026-09-01: 「`sys_user` 加 `locale` 一等列」; the
    // preference-bag shape was rejected, so nothing falls back to
    // sys_user_preference). BCP-47 tag (`zh-CN`, `ja-JP`). Read PER RECIPIENT
    // by the messaging channels after fan-out (`service-messaging/src/
    // recipient-locale.ts` — the one read point), with the deployment default
    // (`II18nService.getDefaultLocale()`) underneath: absent / empty /
    // malformed always falls back, never dead-letters a delivery.
    //
    // Owned by objectql, exactly like `ai_access`: better-auth is oblivious
    // to this column, and it is DELIBERATELY not a better-auth
    // `additionalFields` entry — better-auth SELECTs explicit columns, so
    // declaring it there would make getSession query a column an env that has
    // not yet run schema-sync does not have (the `ai_access` note in
    // auth-manager.ts). Registered as an extension field in plugin-auth's
    // MANAGED_EXTENSION_FIELDS, whose ADR-0105 D7 guard proves the name does
    // not collide with better-auth's own user schema at the pinned version.
    //
    // WRITABLE, and `readonly` is deliberately absent (maintainer ruling
    // 2026-09-03, option B — quoted verbatim and untranslated on the ruling
    // card): 「同意」to widening the ADR-0092 D2 self-service whitelist from
    // {name, image} to {name, image, locale}. The column landed `readonly`
    // three weeks earlier because the whitelist did NOT carry it and a
    // readonly-but-not-whitelisted column would have advertised a write the
    // runtime strips; the ruling moved the whitelist, so the `readonly` that
    // mirrored it goes with it. Option A (system-context writes only) was
    // considered and rejected: it would make every application build its own
    // stamping route for a first-class user attribute.
    //
    // ⚠️ `readonly` here is a UI/strip affordance, never the boundary — the
    // boundary is plugin-auth's identity write guard (ADR-0092 D2), whose
    // whitelist is `SYS_USER_PROFILE_EDIT_FIELDS`. Removing `readonly`
    // without that entry would change nothing; adding that entry without
    // removing `readonly` would strip the value before the guard ever saw it
    // (`stripReadonlyFields` runs on the update path). The two move together
    // or not at all, and `sys-user-locale-write-contract.test.ts` in
    // plugin-auth is what says so out loud.
    //
    // A malformed tag is REFUSED, not stored and not silently dropped: the
    // `locale_bcp47_shape` rule in `validations` below is evaluated
    // server-side on insert, by-id update and bulk update, so the only value
    // that can reach the column is one the delivery-time reader
    // (`service-messaging/src/recipient-locale.ts`) recognises. An unset or
    // cleared column keeps falling back to the deployment default.
    locale: Field.text({
      label: 'Locale',
      required: false,
      maxLength: 35,
      group: 'Profile',
      // [#40303] The console's pick-or-type language input (the one the
      // notification template's locale already uses): it suggests the
      // deployment's languages and still takes any tag up to the bound
      // above, so an admin editing a user picks a language instead of typing
      // a tag. The field stays `text`; the `locale_bcp47_shape` rule below
      // still judges what is saved, and an unregistered widget degrades to
      // the text box.
      widget: 'locale-tag',
      description:
        'The language this user sees the interface in and receives notifications in, as a language tag ' +
        'such as zh-CN or ja-JP. When unset, the deployment\'s default language applies.',
    }),

    // ── Organization ─────────────────────────────────────────────
    manager_id: Field.lookup('sys_user', {
      label: 'Manager',
      required: false,
      readonly: true, // ADR-0092 — drives own_and_reports RLS scope; org-structure maintenance is its own surface
      group: 'Organization',
      // ADR-0057: the hierarchy resolver of @objectstack/plugin-sharing walks this chain.
      description: "This user's direct manager. Forms the reporting chain that approval routing and managers' record access follow.",
    }),

    primary_business_unit_id: Field.lookup('sys_business_unit', {
      label: 'Primary Business Unit',
      required: false,
      readonly: true, // ADR-0092 — denormalised projection maintained by plugin-sharing; never hand-edited
      group: 'Organization',
      // ADR-0057 addendum D12 — the projection's design reference.
      description:
        "The user's primary business unit, copied from the business unit membership marked “Primary " +
        'Assignment”, so that people can be filtered by business unit. Do not edit it here; set it in the ' +
        'membership.',
    }),

    // ── System (auto-managed, hidden from create/edit forms) ─────
    // Identity provenance (ADR-0135 D4). `idp_provisioned` users were
    // JIT-created on first federated login (a `sys_account` exists for an
    // external/OIDC provider — e.g. the cloud-as-IdP `objectstack-cloud`
    // provider, or a customer's own IdP) or provisioned by a SCIM directory;
    // `env_native` users registered locally (email/password), hold a local
    // password, or are app end-users. Stamped automatically — by the
    // AuthManager `account.create.after` hook, by the SCIM identity reconcile
    // callback (`plugin-auth` `scim-identity-source.ts`, with a once-at-boot
    // backfill for SCIM users provisioned earlier) — never edited by hand.
    // Drives the managed-vs-native user-mgmt UI gating (the password /
    // identity-edit actions hide for managed users, who hold no local
    // credential) and is the marker SCIM lifecycle keys off. Owned by objectql
    // (better-auth is oblivious to this column — like `ai_access`).
    // The option labels are the administrator's words (#27855): `env_native`
    // reads "Local Account", an identity held by this environment's own
    // sign-in, beside the federated "IdP-Provisioned". The stored values stay.
    source: Field.select({
      label: 'Identity Source',
      required: false,
      readonly: true,
      group: 'System',
      defaultValue: 'env_native',
      options: [
        { label: 'IdP-Provisioned', value: 'idp_provisioned' },
        { label: 'Local Account', value: 'env_native' },
        // [#33181] A person added on a managed environment who has not signed
        // in yet: no password, no session, until their first sign-in through
        // the hosting organisation's identity provider moves the row to
        // `idp_provisioned` (`plugin-auth` `pending-sso-marker.ts`).
        { label: 'Pending SSO Sign-In', value: 'idp_pending' },
      ],
      description: 'How this identity was created: IdP-Provisioned (federated SSO just in time, or a SCIM directory), Local Account (local sign-up, a local password, or an app end user), or Pending SSO Sign-In (added on a managed environment, waiting for the first sign-in through the hosting organisation\'s identity provider). System-managed; do not edit.',
    }),

    id: Field.text({
      label: 'User ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['email'], unique: 'global' },
    { fields: ['created_at'], unique: false },
    // #2766 V1.5 — phone sign-in identifier; unique when present (null for
    // email-only accounts), also the upsert match key for identity import.
    { fields: ['phone_number'], unique: 'global' },
    // The development seed's stamp, matched by the password verifier on a
    // server that is not in development mode (`plugin-auth`
    // `dev-seed-credential.ts`). Null on every account the seed never created.
    { fields: ['dev_seed_credential'], unique: false },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // Setup's identity records are not discussion surfaces (objectui#12614 item 1):
    // no Discussion feed, and a comment create on one answers 403 FEEDS_DISABLED.
    feeds: false,
    // #1591 — create/delete are refused by the identity write guard
    // (ADR-0092 D2) and owned by better-auth (Invite / Create User / admin
    // actions), so they are not exposed. `update` stays: it is the ONE
    // generic write opened on an identity table (ADR-0092 D4), server-side
    // clamped to the profile-field whitelist ({name, image, locale}) by the guard —
    // `userActions.edit: true` above declares the affordance. `bulk` grants the
    // updateMany surface (bulk ∧ update after #3391); paired with the sole
    // `update` write, only bulk-update is admitted (createMany/deleteMany still
    // 405). `bulk` is a primitive — a permanent, legitimate declaration.
    apiMethods: ['get', 'list', 'update', 'bulk'],
    // [ruling 6844187236, B] A member's agent finds a colleague by name or
    // email with the MCP record tools (list, describe, query, get one,
    // aggregate), to fill a person field (an owner, an approver, an employee).
    // It reads exactly what that member's console person picker reads, because
    // the same gates decide both: the rows are the member's own and their
    // organization's (`sys_user_self`, `sys_user_org_members` in
    // plugin-security's `member_default`), and the `Admin` field group is
    // withheld from every non-admin set (`identityAdminFieldSecurity`, #21237).
    // Read only: no MCP write tool opens a `sys_*` object, so the profile
    // edit above stays a console and data-API affordance; an account change an
    // agent may make goes through an action that declares its own `ai.exposed`.
    aiReadable: true,
  },

  // Email uniqueness is enforced by the unique index above (and better-auth's
  // managed user table). A declarative `unique` validation rule is intentionally
  // not used — uniqueness needs a DB lookup, not a synchronous validation, so it
  // is not one of the declarable validation-rule types.
  //
  // What IS declarable — and is the whole reason this array exists — is the
  // shape of a column a user may now set for themselves.
  validations: [
    {
      // The loud half of the 2026-09-03 ruling that made `locale` writable:
      // "a malformed value is refused loudly … and never dead-letters a
      // notification". Enforcement, not decoration — objectql's rule validator
      // runs `validations` on insert, by-id update AND bulk update, so there is
      // no write shape that reaches the column without passing here.
      //
      // Why a `format` rule and not a field-level flag: field-level `readonly`
      // is a strip, `maxLength` bounds length only, and the field schema's
      // `format` key is authoring metadata no write path reads. The object's
      // `validations` array is the platform's one server-enforced channel for
      // "this column's values must look like X" (ADR-0049 declared = enforced).
      //
      // An absent, null or empty value is NOT a violation (`checkFormat`
      // returns early) — clearing the column is how a user goes back to the
      // deployment default, which the ruling preserves as the fallback for an
      // unset column.
      type: 'format',
      name: 'locale_bcp47_shape',
      field: 'locale',
      regex: SYS_USER_LOCALE_TAG_PATTERN,
      severity: 'error',
      message: 'Locale must be a BCP-47 language tag, such as zh-CN or ja-JP.',
    },
  ],
});
