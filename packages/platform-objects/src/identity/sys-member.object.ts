// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PLATFORM_ADMIN_USERS_GATE } from './platform-admin-action-gate.js';
import { F } from '@objectstack/spec/shared';
import {
  BUILTIN_MEMBERSHIP_ROLE_OPTIONS,
  INVITATION_ROLE_OPTIONS,
  MEMBERSHIP_ROLE_MEMBER,
} from '@objectstack/spec/identity';
import { INVITE_USER_OUTCOME_MESSAGES, MAIL_NOT_DELIVERED_NOTICES, INVITE_OUTCOME_SEVERITY } from './invite-outcome-messages.js';
import { MEMBERSHIP_ROLE_PARAM_HELP } from './membership-role-help.js';
import { INVITE_PLACEMENT_AI_CLAUSE, INVITE_PLACEMENT_PARAMS } from './invite-placement-params.js';

/**
 * sys_member — System Member Object
 *
 * Organization membership linking users to organizations with roles.
 * Backed by better-auth's organization plugin.
 *
 * @namespace sys
 */
export const SysMember = ObjectSchema.create({
  name: 'sys_member',
  label: 'Member',
  pluralLabel: 'Members',
  icon: 'user-check',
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
  description: 'Organization membership records',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // columns `titleFormat` named. With no pointer declared, the registry's
  // designate-only pass stamped `nameField: 'id'` (the first title-eligible
  // field), so a renderer honouring ADR-0079's order (an explicit `nameField`
  // wins over `titleFormat`) drew the raw id as the record page's H1. The
  // retired `titleFormat` template beside it is gone (refused at save and by
  // `os validate`); `identity-display-title.test.ts` holds the formula to the
  // text that template drew. The formula names the PERSON, read one hop
  // through `user_id` (ADR-0079 addendum 2026-10-18), never the stored id.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  // Org-independent title: organization_id is null in single-org mode, so a
  // '{user_id} in {organization_id}' format renders "… in null". User + role
  // identifies the membership in both single- and multi-org deployments.
  highlightFields: ['user_id', 'organization_id', 'role'],

  // Row-level actions: better-auth `organization/update-member-role` and
  // `organization/remove-member`. Generic CRUD is suppressed on better-auth
  // managed tables, so these are the canonical edit/delete entry points.
  //
  // The toolbar carries the TWO ways a teammate arrives, in the order an
  // admin wants them: `invite_user` sends an email invitation (the common
  // case), `add_member` attaches an ALREADY-REGISTERED user directly.
  actions: [
    {
      // THIRD mirror of `invite_user` (sys_user, sys_invitation are the other
      // two — keep all three consistent). It is here because the org record
      // page (cloud ADR-0081 D3) opens on tab-0 **Members**, and the email-invite entry
      // used to live only on tab-1 Invitations: an admin looking to "invite a
      // teammate by email" landed on Members, saw only "Add Member" (attach an
      // existing user by id), and concluded the product had no invite entry.
      //
      // ⚠️ That tab order is DECLARED, and not by anything in this directory:
      // `SysOrganizationDetailPage` (`../pages/sys-organization.page.ts`,
      // handed to the runtime by plugin-auth's `pages: [...]`) is a
      // `kind: 'full'` record page that authors its own `page:tabs` strip,
      // drawn as authored with no synthesized strip, so the strip is exactly
      // Members / Invitations / Teams, Members at index 0.
      // It is NOT a parent object's `relatedLists` or `fieldGroups` placement:
      // on a full page neither would move this page. Looking for the tab order in
      // this directory finds nothing; it lives one directory over (#16270).
      // Declaration order is render order — the related-list toolbar bridge
      // maps the child object's `list` actions in array order
      // (objectui `RelatedRecordActionsBridge.deriveActions` →
      // `RelatedList`), so this sits left of `add_member`.
      //
      // ⚠️ `email` is NOT a field of sys_member, so unlike the sys_invitation
      // copy this param MUST name its owner via `objectOverride`. Without it
      // the field-backed param is unresolvable and objectui's
      // `resolveActionParam` falls back to `type: 'text'` with the raw field
      // name as its label — a dialog that still submits, but loses the email
      // value shape and the i18n label, with nothing red anywhere (ADR-0078
      // valid-but-inert metadata). Same device as sys_user's own copy, which
      // reaches for `sys_member` for the `role` half. `role` needs no override
      // here: sys_member declares it, from the same
      // BUILTIN_MEMBERSHIP_ROLE_OPTIONS constant sys_invitation reads.
      name: 'invite_user',
      label: 'Invite User',
      // Same wording as the sys_user / sys_invitation mirrors.
      description:
        'Invite someone by email address. They join this organization with the chosen role when they accept the invitation.',
      icon: 'user-plus',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/organization/invite-member',
      // Same gate as the other two mirrors — the org CAPABILITY, not
      // multi-org (ADR-0093 D9: single-org sessions carry an active org
      // via plugin-auth's default-org bootstrap).
      // Hidden while cloud-managed, as on the other three mirrors.
      visible: 'features.cloudManaged != true',
      requiresFeature: 'organization',
      // ...and the grades that reach the endpoint (ADR-0108 D1): owner,
      // admin and delegated_admin — a plain member is not offered it.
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
        { field: 'email', objectOverride: 'sys_invitation', required: true },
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
      // Admin-only: directly attach an existing user to the active org,
      // bypassing the invite-accept flow. Better-auth:
      // `organization/add-member { userId, role, organizationId?, teamId? }`.
      // The two optional fields are NOT symmetric. `organizationId` defaults
      // to the caller's active organization when omitted; `teamId` has no such
      // fallback — omit it and the member simply joins no team. Measured on the
      // then-installed better-auth 1.7.1
      // (`dist/plugins/organization/routes/crud-members.mjs`, `addMember`):
      // `ctx.body.organizationId || session?.session.activeOrganizationId`
      // against `"teamId" in ctx.body ? ctx.body.teamId : void 0`, and no
      // `activeTeamId` read anywhere in that file. So `organizationId` is
      // carried as an optional param below and `teamId` is not a param at all
      // — this action never sends it, so it never exercises the team half.
      // Pinned against a vendor bump that ADDS the fallback by
      // plugin-auth's `organization-add-member-team-fallback.test.ts`.
      //
      // Chrome DIFFERENTIATED from the `invite_user` sibling above, which used
      // to be a byte-identical `primary` + `user-plus` pair — the visual half
      // of the discoverability defect. Both halves are honoured by the
      // related-list toolbar renderer, so neither is decoration:
      //  - `variant: 'secondary'` — objectui's `RelatedToolbarButton` maps
      //    `primary` to a FILLED button and every other variant to an
      //    `outline` one, so the invite entry reads as the primary path and
      //    this one as the secondary. (That mapping is also why `secondary`
      //    and `ghost` are indistinguishable HERE; the choice is `secondary`
      //    because it is what the button means, not what this surface draws.)
      //  - `icon: 'link-2'` — "attach an EXISTING record", the same icon
      //    the Account app's Linked Accounts entry uses for existing external
      //    identities. `user-plus` is reserved for the flows that bring a NEW
      //    person in.
      // The LABEL is deliberately left alone: "Add Member" and "Invite User"
      // already differ, and the four translation bundles' hand-written values
      // fill only gaps — a renamed source label would leave three locales
      // reading the old text under a green gate.
      name: 'add_member',
      label: 'Add Member',
      icon: 'link-2',
      variant: 'secondary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/organization/add-member',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_USERS_GATE],
      // Offered only to the one standing the door admits (ADR-0068 D4):
      // `current_user.isPlatformAdmin` is the ADR-0095 D3 PLATFORM_ADMIN
      // posture rung — what the session payload emits and what the mount's
      // platform-admin gate judges. Gated on the feature alone, the button was
      // offered to every member, owners and admins included, and the door
      // refused each with 403 `PERMISSION_DENIED`. ⛔ Never
      // `'platform_admin' in current_user.positions`: `EvalUserSchema` rules
      // that standing is read from this key, never from the array.
      // `requiresFeature` below composes onto it at parse time:
      // `(current_user.isPlatformAdmin == true) && features.organization != false`.
      visible: 'current_user.isPlatformAdmin == true',
      // Gated on the org CAPABILITY, not multi-org (ADR-0093 D9): the
      // better-auth endpoints resolve the session's active org, which
      // single-org mode now guarantees via plugin-auth's default-org
      // bootstrap. Same gate on every membership mutation below.
      requiresFeature: 'organization',
      // ⛔ No `requiresMembershipReach`, deliberately: this URL is
      // ObjectStack's mount over better-auth's server-only `addMember`, gated
      // on PLATFORM-admin standing (ADR-0068), not on a membership grade — so
      // it is no row of the reach table, and an org owner is refused it too.
      successMessage: 'Member added',
      refreshAfter: true,
      params: [
        { name: 'userId', field: 'user_id', required: true },
        { field: 'role', required: true, helpText: MEMBERSHIP_ROLE_PARAM_HELP },
        { name: 'organizationId', field: 'organization_id' },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Add an existing user straight into an organization with a role, without an invitation (params: userId, role, and optionally organizationId, which defaults to the active organization). Platform administrators only.',
      },
    },
    {
      name: 'update_member_role',
      label: 'Change Role',
      // Names the member: a list row carries `user_id` expanded to the user
      // record wherever the list shows that column (the organization page's
      // Members list); a row without it reads "this member" (the `default`
      // formatter, which also covers an empty name).
      description: "Choose the new organization role for {{ record.user_id.name | default:'this member' }}.",
      icon: 'shield',
      mode: 'edit',
      locations: ['record_row'],
      type: 'api',
      target: '/api/v1/auth/organization/update-member-role',
      recordIdParam: 'memberId',
      // Hidden while cloud-managed: the hosting organisation manages members
      // and their roles there, and the door refuses (409 RESOURCE_CONFLICT).
      visible: 'features.cloudManaged != true',
      requiresFeature: 'organization',
      requiresMembershipReach: 'update_member_role',
      successMessage: 'Member role updated',
      // [#27862] A role change that grants an org-admin permission set says
      // which one: update-member-role then answers
      // `outcome: 'permission_set_granted'` and `grantedPermissionSet` beside
      // the member row (plugin-auth `role-change-granted-set.ts`).
      outcomeMessages: {
        permission_set_granted:
          'Member role updated. The new role also granted the permission set {{ result.grantedPermissionSet.label }}.',
      },
      refreshAfter: true,
      params: [
        { field: 'role', required: true, defaultFromRow: true, helpText: MEMBERSHIP_ROLE_PARAM_HELP },
      ],
    },
    {
      name: 'remove_member',
      label: 'Remove Member',
      icon: 'user-minus',
      variant: 'danger',
      mode: 'delete',
      locations: ['record_row'],
      type: 'api',
      target: '/api/v1/auth/organization/remove-member',
      recordIdParam: 'memberIdOrEmail',
      // Hidden while cloud-managed, as `update_member_role` above.
      visible: 'features.cloudManaged != true',
      requiresFeature: 'organization',
      requiresMembershipReach: 'remove_member',
      // Names what an undo does not bring back: `membership-ended-session.ts`
      // (plugin-auth) ends these three when the membership ends.
      confirmText:
        'Remove this member from the organization? They will lose access to all org resources. '
        + 'Their API keys, calendar links and connected apps for this organization stop working for good: '
        + 'if they are added back, they must set these up again.',
      successMessage: 'Member removed',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      // [#46717] Within 300 characters, so MCP `list_actions` lists it whole.
      ai: {
        exposed: true,
        description:
          'Remove a member (the record) from the organization: they lose all access to it, and their API keys, calendar links and connected apps (AI assistants included) for it are ended for good. Adding them back does not restore those. Tell the human this, and ask them to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    // Make Owner is `update-member-role` with role=owner, and better-auth's
    // `updateMemberRole` writes the TARGET's role and nothing else: the caller
    // stays an owner, so the organization ends with two. The copy promises
    // exactly that. Stepping down is the caller's own Change Role
    // (`update_member_role`) on their own row, which the confirm names; the
    // vendor refuses it only while the caller is the last owner
    // (`YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER`). Measured on a
    // booted stack: `member-transfer-ownership-step-down.dogfood.test.ts`.
    // Kept as a separate action so the row menu can present a distinct
    // danger-variant affordance with its own confirm — granting the creator
    // role hidden in `update_member_role`'s generic role dropdown would be
    // easy to miss. The `name` stays `transfer_ownership`: it is the action's
    // id and its MEMBERSHIP_REACH row's key, which consumers name.
    {
      name: 'transfer_ownership',
      label: 'Make Owner',
      icon: 'crown',
      variant: 'danger',
      mode: 'custom',
      locations: ['record_row'],
      type: 'api',
      target: '/api/v1/auth/organization/update-member-role',
      recordIdParam: 'memberId',
      bodyExtra: { role: 'owner' },
      // The residual row predicate stays hand-written; the grade gate and
      // then the feature gate are AND-composed onto it by the lowerings.
      // Owner only: better-auth refuses to SET the creator role unless the
      // caller holds it, whatever an admin's statements say.
      // `has()` guards the SPARSE action face (#8990): this is a `record_row`
      // action, so a member list that does not project `role` would abort the
      // predicate at key resolution and drop the button silently. `has()`
      // alone — the operand is a bare equality against a literal (see
      // `materializeDeclaredFields` in `@objectstack/objectql`).
      // Hidden while cloud-managed, as `update_member_role` above (the same
      // door).
      visible: "has(record.role) && record.role != 'owner' && features.cloudManaged != true",
      requiresFeature: 'organization',
      requiresMembershipReach: 'transfer_ownership',
      confirmText: 'Make the selected member an owner of this organization? They get every owner privilege, including deleting the organization. You stay an owner too; to step down, use Change Role on your own membership.',
      successMessage: 'Member is now an owner',
      // [#27862] The same answer as `update_member_role` (the same route).
      outcomeMessages: {
        permission_set_granted:
          'Member is now an owner. The new role also granted the permission set {{ result.grantedPermissionSet.label }}.',
      },
      refreshAfter: true,
    },
  ],

  listViews: {
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Memberships',
      data: { provider: 'object', object: 'sys_member' },
      columns: ['organization_id', 'role', 'created_at'],
      filter: [{ field: 'user_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No organizations yet',
        message: 'You haven\'t joined any organizations.',
      },
    },
  },

  fields: {
    id: Field.text({
      label: 'Member ID',
      required: true,
      readonly: true,
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column, so a renamed user is named anew on the
    // next read. It names the PERSON, not the stored id: the user's `name`, or
    // their `email` where the name is blank (the platform's `name || email`
    // rule for a person's handle), read ONE hop through `user_id` (ADR-0079
    // addendum, 2026-10-18), as `sys_business_unit_member`'s title does. The
    // hop is read under the READER's own authority: a user the reader may not
    // read, or one that no longer exists, leaves the title null, never the id.
    // `user_id` is not read bare beside its hop (refused,
    // `traversal-bare-and-traversed`). The role is its option's LABEL in the
    // reader's language (`label()`), not the stored value; a stored value no
    // option declares shows as itself. `role` is nullable, so a row without
    // one is titled by its user alone, with no empty parentheses.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`(isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name) + (record.role != null ? ' (' + label(record.role) + ')' : '')`,
      description: 'Record title: the member and, when recorded, their role (computed on read)',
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
    
    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      // [#7724] A membership without its user is meaningless, so deleting the
      // user takes its memberships with it. This must be DECLARED: a `lookup`
      // defaults to `set_null`, and the engine escalates a *defaulted*
      // `set_null` on a REQUIRED foreign key to `restrict` (you cannot null a
      // NOT NULL column). That escalation vetoed every `sys_user` delete on any
      // deployment where the membership reconciler had run — i.e. all of them,
      // since `reconcile-membership.ts` binds every user to the default org at
      // sign-up, and (since #7796) invitation acceptance ADOPTS that same row.
      // So `/admin/remove-user` could never succeed, and the operator could not
      // clear the blocker by hand either: `enable.apiMethods` below is read-only.
      //
      // Audited before declaring it, because the engine's own error naming
      // `deleteBehavior:'cascade'` is a suggestion, not an audit: nothing
      // depends on the restrict. In particular it is NOT an accidental
      // last-administrator guard — that invariant is enforced by a `beforeDelete`
      // hook registered on `sys_member` itself (cloud ADR-0024 D5.2,
      // `last-admin-guard.ts`), and the engine's cascade recurses through the
      // PUBLIC `delete()` precisely so the child's own hooks and events fire.
      // The guard therefore still refuses a cascade that would take the last
      // administrator's standing away; it simply refuses it one row deeper.
      deleteBehavior: 'cascade',
    }),
    
    // [ADR-0108 / #3723] The framework's four roles — the WHOLE list. Nothing
    // widens it at boot, and an app's business roles do not belong here: this
    // column is ORGANIZATION GRADE, and every value in it is projected into
    // `current_user.positions`, so a name added here is capability granted
    // with none of ADR-0090 D12's controls. Capability = `position`
    // (ADR-0090 D3); one-step admission = an invitation carrying placement
    // (ADR-0105 D8).
    //
    // This select is ENFORCED on write: better-auth's own accept-invitation
    // membership insert is validated like any other row (system context does
    // not exempt it), so the closed list is the write-side guardrail, not a
    // limitation to work around. `delegated_admin` (ADR-0105 D8 / #3697) is in
    // the list because it is a GRADE — what you may reach — not a capability.
    role: Field.select({
      label: 'Role',
      required: false,
      description: 'Member role within the organization',
      options: [...BUILTIN_MEMBERSHIP_ROLE_OPTIONS],
      defaultValue: MEMBERSHIP_ROLE_MEMBER,
    }),
  },
  
  indexes: [
    { fields: ['organization_id', 'user_id'], unique: 'global' },
    { fields: ['user_id'] },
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
