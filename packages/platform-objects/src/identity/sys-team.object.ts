// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_team — System Team Object
 *
 * Teams within an organization for fine-grained grouping.
 * Backed by better-auth's organization plugin (teams feature).
 *
 * @namespace sys
 */
export const SysTeam = ObjectSchema.create({
  name: 'sys_team',
  label: 'Team',
  pluralLabel: 'Teams',
  icon: 'users',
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
  description: 'Teams within organizations for fine-grained grouping',
  displayNameField: 'name',
  nameField: 'name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['name', 'organization_id'],

  // Custom actions calling better-auth's team endpoints. Generic CRUD is
  // suppressed (managedBy: 'better-auth'), so these are the canonical
  // entry points for create/update/delete.
  actions: [
    {
      // Better-auth: `organization/create-team { name, organizationId? }`.
      // organizationId defaults to the caller's active org when omitted, and
      // this action omits it.
      name: 'create_team',
      label: 'Create Team',
      icon: 'plus',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/organization/create-team',
      // Teams are nested inside organizations — a multi-org-only concept.
      // Gate every team mutation on the multi-org flag so the affordances
      // disappear in single-org (mirrors sys_organization.create_organization).
      requiresFeature: 'organization',
      requiresMembershipReach: 'create_team',
      successMessage: 'Team created',
      refreshAfter: true,
      // Only the name is asked. The team is created in the organization the
      // admin is working in (better-auth's active-organization default), the
      // only one the admin can create a team in from here, so the dialog does
      // not ask for it (`sys-team-setup-list.test.ts`).
      params: [
        { field: 'name', required: true },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Create a team in the active organization (param: name). Teams group members for team-scoped access.',
      },
    },
    {
      // Better-auth: `organization/update-team { teamId, data: { name } }`.
      // teamId stays flat (top-level); the user-editable params nest under
      // `data` via bodyShape.
      name: 'update_team',
      label: 'Edit Team',
      icon: 'pencil',
      mode: 'edit',
      locations: ['record_row'],
      type: 'api',
      target: '/api/v1/auth/organization/update-team',
      recordIdParam: 'teamId',
      bodyShape: { wrap: 'data' },
      requiresFeature: 'organization',
      requiresMembershipReach: 'update_team',
      successMessage: 'Team updated',
      refreshAfter: true,
      params: [
        { field: 'name', required: true, defaultFromRow: true },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Rename this team (the record; param: name). Membership and team-scoped access are unchanged.',
      },
    },
    {
      // Better-auth: `organization/add-team-member { teamId, userId }` — the
      // team-side mirror of `sys_team_member.add_team_member`. That one sits on
      // the membership list's toolbar, where no team is in hand, so it asks for
      // one. Opened from a team, the record IS the team: its id rides as
      // `teamId` (the `sys_organization.invite_user` shape), and the dialog
      // asks only for the user.
      name: 'add_team_member',
      label: 'Add Member',
      icon: 'user-plus',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/organization/add-team-member',
      recordIdParam: 'teamId',
      // Same gates as the membership-list copy.
      requiresFeature: 'organization',
      requiresMembershipReach: 'add_team_member',
      successMessage: 'Team member added',
      refreshAfter: true,
      params: [
        // `user_id` is not a field of sys_team, so the param names its owner
        // through `objectOverride` — the sys_user lookup on the membership row.
        { name: 'userId', field: 'user_id', objectOverride: 'sys_team_member', required: true },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Add a user to this team (the record; param: userId). The user must already be a member of the team\'s organization.',
      },
    },
    {
      // Better-auth: `organization/remove-team { teamId, organizationId? }`.
      // organizationId defaults to the caller's active org when omitted.
      name: 'remove_team',
      label: 'Delete Team',
      icon: 'trash',
      variant: 'danger',
      mode: 'delete',
      locations: ['record_row'],
      type: 'api',
      target: '/api/v1/auth/organization/remove-team',
      recordIdParam: 'teamId',
      requiresFeature: 'organization',
      requiresMembershipReach: 'remove_team',
      confirmText: 'Delete this team? Members will lose any team-scoped access. This cannot be undone.',
      successMessage: 'Team deleted',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Delete a team (the record): its members lose the team-scoped access. This cannot be undone. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
  ],

  // The record page's tabs: the team's members first, since adding them is
  // what an admin opens a team for, then the invitations that would add the
  // invitee to it. Declared, the list is closed: every relationship into
  // sys_team that derives a tab is named here (`sys_session.active_team_id`
  // derives none, `relatedList: false`). The Members list names its columns:
  // who, and since when. With none, it would lead with the membership's
  // record title, two raw ids (ADR-0079); the list drops the key back to the
  // team, so the columns name the OTHER lookup.
  relatedLists: [{ list: 'sys_team_member', columns: ['user_id', 'created_at'] }, 'sys_invitation'],

  listViews: {
    // The name leads every grid: the first column is the link that opens the
    // record, so a view leading with the organization left a team with no way
    // to be opened from the list. The grouping still shows the organization.
    // [#39047] Declared FIRST on purpose: a route that names no view opens the
    // first declared list view. A team always lives in one organization, so
    // on a single-organization instance the by-organization view only showed a
    // sort chip on the organization id; it stays one click away for operators
    // who run several.
    all_teams: {
      type: 'grid',
      name: 'all_teams',
      label: 'All',
      data: { provider: 'object', object: 'sys_team' },
      columns: ['name', 'organization_id', 'created_at', 'updated_at'],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    by_org: {
      type: 'grid',
      name: 'by_org',
      label: 'By Organization',
      data: { provider: 'object', object: 'sys_team' },
      columns: ['name', 'organization_id', 'created_at', 'updated_at'],
      // The grouping already orders the rows by organization; the sort only
      // orders teams inside a group, so the sort chip names the team name and
      // not a raw organization id.
      sort: [{ field: 'name', order: 'asc' }],
      grouping: { fields: [{ field: 'organization_id', order: 'asc', collapsed: false }] },
      pagination: { pageSize: 100 },
    },
  },

  fields: {
    // ── Identity ─────────────────────────────────────────────────
    name: Field.text({
      label: 'Name',
      required: true,
      searchable: true,
      maxLength: 255,
      group: 'Identity',
    }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      // Optional: single-tenant deployments have no organization row (org-scoping
      // is multi-tenant-only, nothing auto-stamps one) — requiring it would make
      // the object uncreatable single-tenant. In multi-tenant, OrgScopingPlugin
      // auto-stamps this from the active tenant and tenant-isolation RLS hides any
      // null-org row (fail-closed). ADR-0057 addendum.
      required: false,
      description: 'Parent organization for this team. Null in single-tenant; auto-stamped in multi-tenant.',
      group: 'Identity',
    }),

    // ── System ───────────────────────────────────────────────────
    // better-auth's own durable seat counter (`team.memberCount`, added in
    // 1.7.0-rc.1). It is NOT a derived convenience column: the organization
    // plugin reserves a seat by guard-incrementing this row BEFORE inserting
    // the membership row (`reserveTeamSeat` → `incrementOne`), so it is the
    // aggregate capacity boundary `maximumMembersPerTeam` is enforced against.
    // better-auth maintains it end to end (create = 0, add = +1, remove = −1,
    // plus a `syncTeamMemberCount` reconcile) and strips it from every API
    // response — nothing on the ObjectStack side may write it. Provisioned
    // here (and mapped in `AUTH_TEAM_SCHEMA`) because better-auth writes the
    // column on every team insert; without it, `organization/create` 500s the
    // moment teams are enabled. See #3624.
    member_count: Field.number({
      label: 'Member Count',
      required: false,
      defaultValue: 0,
      readonly: true,
      group: 'System',
      description: 'Seat counter maintained by better-auth; do not write directly.',
    }),

    id: Field.text({
      label: 'Team ID',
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
    { fields: ['organization_id'] },
    { fields: ['name', 'organization_id'], unique: 'global' },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // Setup's identity records are not discussion surfaces (objectui#12614 item 1):
    // no Discussion feed, and a comment create on one answers 403 FEEDS_DISABLED.
    feeds: false,
    // Generic writes are refused by the plugin-auth identity write guard
    // (ADR-0092 D2) and better-auth owns create/update/delete via the
    // team actions above — so the generic data API exposes reads only.
    // The HTTP layer now answers 405 (api-exposure) before the engine's
    // 403 backstop. See #1591.
    apiMethods: ['get', 'list'],
  },
});
