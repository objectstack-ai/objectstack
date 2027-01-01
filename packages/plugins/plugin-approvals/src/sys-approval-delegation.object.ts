// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F, P } from '@objectstack/spec';

/**
 * sys_approval_delegation — self-service out-of-office (OOO) delegation (#1322 M1).
 *
 * A standing, self-declared rule: "while I (the delegator) am out between
 * `valid_from` and `valid_until`, route the approver slots that would resolve
 * to me onto my delegate instead." The approval service consults active rows
 * in `ApproverResolver.expandApprovers` when resolving an approval node's
 * INDIVIDUALLY-routed approvers (`type: user` / `field` / `manager`) — the
 * delegate becomes a real pending approver and acts under their own identity,
 * so nothing is impersonated and the audit trail stays honest.
 *
 * Modelled as its own object (not a scalar on the better-auth-locked
 * `sys_user`), mirroring the `sys_user_position` delegation precedent
 * (ADR-0091): the validity window is enforced at RESOLUTION time via the
 * shared `isGrantActive` predicate — never by a background job (ADR-0049).
 * The window is half-open `[valid_from, valid_until)`, compared as instants:
 * each bound is stored as an absolute point in time, so no time zone enters
 * the comparison. The console's date-time control reads and writes those
 * bounds on the browser's local clock (`@object-ui/core`
 * `native-date-value.ts`), which is why the two fields' help says "local time".
 *
 * `organization_id` is the organization the delegation belongs to: it
 * reroutes only the approvals opened in that organization, and an
 * organization-less row reroutes none (ADR-0131 D1;
 * `ApproverResolver.lookupActiveDelegation`).
 *
 * A delegation is managed by its delegator. Anyone else who can reach the row
 * (an organization owner or administrator) may only end it early or delete it:
 * `bindDelegationWriteGuard` (`lifecycle-hooks.ts`) enforces that, and the
 * `userActions.edit` predicate and the `end_delegation` action below show it.
 *
 * Scope note: this is the community-core OOO auto-skip only. Long-term proxy
 * "act-as" access (viewing/acting on another user's full queue under their
 * authority), delegation governance / segregation-of-duties, and org-wide
 * administration of others' delegations are enterprise concerns tracked
 * separately (objectstack-ai/cloud#855), not here.
 *
 * @namespace sys
 */
export const SysApprovalDelegation = ObjectSchema.create({
  name: 'sys_approval_delegation',
  label: 'Approval Delegation',
  pluralLabel: 'Approval Delegations',
  icon: 'user-clock',
  color: 'orange',
  isSystem: true,
  // [ADR-0103, #3355] Admin/user-writable DATA on a platform-defined schema: a
  // user authors their own out-of-office delegation. The bucket default is full
  // CRUD, matching the full-CRUD apiMethods below — RLS/permission sets are the
  // authz. One affordance is narrower than the bucket: Edit is drawn on the
  // caller's own delegation only, because on anyone else's the write guard
  // takes nothing but an earlier end, which `end_delegation` below offers.
  // Presentation only, evaluated per record; the guard is the enforcement.
  managedBy: 'system-data',
  userActions: {
    edit: { visibleWhen: P`has(record.delegator_id) && record.delegator_id == current_user.id` },
  },
  // The sentence Setup shows under the "Approval Delegations" title. It says
  // "assigned to them personally" because only individually-routed approvers
  // (`user` / `field` / `manager`) are rerouted; team, department, position and
  // membership-level approvers are not (`ApproverResolver.expandApprovers`).
  // Its second sentence tells the administrator reading Setup where each
  // person sets their own (ruling 7406107455, letter A): the Account app's
  // Out of Office entry, which `ApprovalsServicePlugin` contributes into the
  // Inbox group and which opens the `mine` view below. An administrator
  // cannot declare one for someone else (ruling 5173240116; the write guard
  // in `lifecycle-hooks.ts`), so Setup points away from itself.
  description:
    'While someone is away, approvals assigned to them personally go to their delegate. '
    + 'Each person sets up their own under Account → Inbox → Out of Office.',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // same two columns `titleFormat` named. With no pointer declared, the
  // registry's designate-only pass stamped `nameField: 'id'` (the first
  // title-eligible field), so a renderer honouring ADR-0079's order (an
  // explicit `nameField` wins over `titleFormat`) drew the raw id as the record
  // page's H1. The retired `titleFormat` template beside it is gone (refused at
  // save and by `os validate`). The formula now names the two people, not
  // their ids (#40933); `sys-approval-delegation-display-title.test.ts` pins it.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['delegator_id', 'delegate_id', 'valid_from', 'valid_until'],

  actions: [
    // The one change someone other than the delegator may make to a delegation,
    // offered in place of Edit (hidden there, above): a new, earlier end. The
    // request carries `valid_until` alone, and the write guard refuses an end
    // that is not earlier. Not offered once the delegation has ended.
    {
      name: 'end_delegation',
      label: 'End Delegation',
      icon: 'calendar-x',
      variant: 'secondary',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'PATCH',
      target: '/api/v1/data/sys_approval_delegation/{id}',
      visible: 'has(record.delegator_id) && record.delegator_id != current_user.id && (!has(record.valid_until) || record.valid_until == null || datetime(record.valid_until) > now())',
      params: [
        {
          field: 'valid_until',
          required: true,
          helpText: 'The new end must be earlier than the current one. To remove a delegation that has not started yet, delete it.',
        },
      ],
      successMessage: 'The delegation now ends at the time you set.',
      refreshAfter: true,
    },
  ],

  listViews: {
    active: {
      type: 'grid',
      name: 'active',
      label: 'Active',
      data: { provider: 'object', object: 'sys_approval_delegation' },
      columns: ['delegator_id', 'delegate_id', 'valid_from', 'valid_until', 'reason'],
      sort: [{ field: 'valid_until', order: 'asc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No delegations',
        message:
          'Each person sets up their own before they go away; ' +
          'an administrator cannot do it for them. Come here to see whose approvals go to whom.',
      },
    },
    // The member's own rows: what the Account app's Out of Office entry opens
    // (`nav_account_approval_delegations`, contributed by
    // `ApprovalsServicePlugin`; ruling 7406107455, letter A). Presentation
    // scope only: which rows a member may read is decided by
    // `member_default`'s `sys_approval_delegation_self` row policy
    // (plugin-security), so a member sees only their own rows on every view.
    // Here the filter keeps an organization owner or administrator, whom
    // `sys_approval_delegation_org_admin` widens to every row, on their own
    // rows too when they open the personal entry.
    //
    // ⛔ Declared AFTER `active`: an entry that names no view opens the
    // object's first declared list view, and Setup's administrator grid must
    // not land on the caller's own rows. Setup's entry names `active` anyway
    // (`approvals-plugin.ts`); both are pinned in
    // `account-delegation-entry-39417.test.ts`.
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Delegations',
      data: { provider: 'object', object: 'sys_approval_delegation' },
      columns: ['delegate_id', 'valid_from', 'valid_until', 'reason'],
      filter: [{ field: 'delegator_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'valid_until', order: 'asc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No delegations',
        message: 'Declare an out-of-office delegation so approvals route to a backup while you are away.',
      },
    },
  },

  fields: {
    id: Field.text({ label: 'Delegation ID', required: true, readonly: true, group: 'System' }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. It names the two people, each read ONE hop
    // through their `sys_user` lookup (ADR-0079 addendum, 2026-10-18): the
    // user's `name`, or their `email` where the name is blank — the same words
    // every other user-titled identity row uses. Both hops are read as the
    // READER: a user the reader may not read leaves the title null, never an id.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`(isBlank(trim(record.delegator_id.name)) ? record.delegator_id.email : record.delegator_id.name) + ' → ' + (isBlank(trim(record.delegate_id.name)) ? record.delegate_id.email : record.delegate_id.name)`,
      description: 'Record title: the delegator and the delegate, by name (computed on read)',
      group: 'Delegation',
    }),

    // A delegation names its own author as delegator: on every non-system
    // write `bindDelegationWriteGuard` (lifecycle-hooks.ts) admits exactly one
    // value here, the acting user, and refuses any other with 403 (its
    // docstring holds why there is no admin exemption). So the picker offers
    // that one value, instead of every user with all but one refused:
    // `lookupFilters` is the picker's candidate query, and the engine resolves
    // `{current_user_id}` against the caller on every read. Presentation only
    // — the guard stays the enforcement, and what a write may store is
    // unchanged. Since that one value is always the acting user, the field
    // also defaults to it: `defaultValue: 'current_user'` is the spec's
    // runtime token for a `sys_user` lookup (`DEFAULT_VALUE_TOKENS`), so a new
    // delegation opens with the Delegator already filled instead of at an
    // empty picker. Pinned in `sys-approval-delegation-delegator-picker.test.ts`.
    //
    // And since nobody can ever choose a value here, the field is locked BY
    // HAND (`uiReadonly`, the two-tier field-lock model): no console surface
    // draws an editable picker for it — no clear button, no browse button —
    // and a console create leaves it out, so the server fills it with the
    // acting user (the default above, and the write guard's stamp of an
    // omitted delegator). Deliberately NOT `readonly`: the server lock strips
    // the field from every non-system write, which would turn the guard's
    // FORBIDDEN on a foreign delegator into a silent drop. REST, import and
    // system writes keep the field, judged by the guard as before. Pinned in
    // `translations/delegation-window-wording.test.ts`.
    delegator_id: Field.lookup('sys_user', {
      label: 'Delegator',
      required: true,
      defaultValue: 'current_user',
      uiReadonly: true,
      lookupFilters: [{ field: 'id', operator: 'eq', value: '{current_user_id}' }],
      group: 'Delegation',
      description:
        'The user going out of office. You can delegate only your own approvals, so this is always you: '
        + 'it is set to you when the delegation is saved and cannot be changed. '
        + 'Their individually-routed approver slots are rerouted while active.',
    }),

    delegate_id: Field.lookup('sys_user', {
      label: 'Delegate',
      required: true,
      group: 'Delegation',
      description: 'The backup who receives the delegator\'s approvals while this rule is active. Acts under their own identity.',
    }),

    // [ADR-0091 D2] `isGrantActive` is the shared validity predicate. Both
    // bounds say the same thing about time zones, and the true thing: the form
    // takes them in the person's local time and stores an instant (see the
    // object's docstring above).
    valid_from: Field.datetime({
      label: 'Valid From',
      required: false,
      group: 'Delegation',
      description:
        'The rule starts applying at this time, entered in your local time and saved as an exact moment. '
        + 'Leave empty to start right away. Checked each time an approval is routed, so the rule starts on time '
        + 'without any scheduled job.',
    }),

    valid_until: Field.datetime({
      label: 'Valid Until',
      required: false,
      group: 'Delegation',
      description:
        'The rule stops applying at this time, entered in your local time and saved as an exact moment. '
        + 'Leave empty for no end date.',
    }),

    reason: Field.text({
      label: 'Reason',
      required: false,
      maxLength: 500,
      group: 'Delegation',
      description: 'Why the delegation exists (e.g. "Annual leave 5/26–5/30"). Recorded on the substitution audit row.',
    }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      group: 'System',
      description: 'The organization this delegation belongs to. It reroutes only the approvals opened in this organization.',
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

  // Two shapes the resolver can store but never applies: a window that ends at
  // or before it starts (`isGrantActive` drops it at every routing), and a
  // delegate who is the delegator (rerouting a slot onto the same person moves
  // nothing). Both used to land 201 and then do nothing, so the delegator
  // believed their approvals were covered. Refused at the write instead.
  //
  // Declared, not a hook: the engine evaluates an object's validation rules on
  // every write path — insert (single and batch) and update (by id, and per
  // matched row of a multi-row update), for system and non-system writers
  // alike — against the stored row overlaid with the patch, AFTER the
  // `beforeInsert` hooks, so a delegator the write guard stamps
  // (`bindDelegationWriteGuard`) is judged too.
  //
  // ⛔ A declared rule is an INVARIANT by default: it would refuse ANY edit to a
  // row that already violates. The `previous` clause narrows each rule to the
  // writes that make the shape — an insert (`previous` is null there), or an
  // update that moves one of the two columns it compares. A row stored before
  // these rules existed stays inert and keeps taking unrelated edits; the write
  // that repairs it is the only one that has to state a valid value.
  //
  // `datetime()` compares instants, not spellings. `cross_field` so each
  // violation attaches to the first field it lists, where a form shows it.
  // Same rule shape as `sys_user_permission_set.validity_window_order`.
  validations: [
    {
      type: 'cross_field',
      name: 'validity_window_order',
      label: 'Delegation window ends after it starts',
      // [ADR-0091 D1/D2] The validity window `isGrantActive` judges.
      description:
        'A delegation applies from valid_from up to, but not including, valid_until, so a window that '
        + 'ends at or before it starts never reroutes an approval. Judged on insert, and on an update that moves a bound.',
      fields: ['valid_until', 'valid_from'],
      condition: P`(previous == null || record.valid_from != previous.valid_from || record.valid_until != previous.valid_until) && record.valid_from != null && record.valid_until != null && datetime(record.valid_until) <= datetime(record.valid_from)`,
      severity: 'error',
      message:
        'Valid Until must be later than Valid From. The delegation applies from Valid From up to, but not including, '
        + 'Valid Until, so a window that ends at or before it starts never reroutes an approval. Leave either one empty for an open-ended window.',
    },
    {
      type: 'cross_field',
      name: 'delegate_not_delegator',
      label: 'Delegate is someone other than the delegator',
      description:
        'A delegation hands the delegator\'s approvals to another user, so a delegate who is the delegator '
        + 'never reroutes an approval. Judged on insert, and on an update that changes either user.',
      fields: ['delegate_id', 'delegator_id'],
      condition: P`(previous == null || record.delegate_id != previous.delegate_id || record.delegator_id != previous.delegator_id) && record.delegate_id != null && record.delegate_id == record.delegator_id`,
      severity: 'error',
      message:
        'Delegate must be someone other than the Delegator. A delegation hands your approvals to another user while '
        + 'you are away, so naming yourself as the delegate never reroutes an approval.',
    },
  ],

  indexes: [
    // Resolution-time lookup: "active delegations for this delegator".
    { fields: ['delegator_id', 'organization_id'] },
    { fields: ['delegate_id'] },
    { fields: ['valid_until'] },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // `bulk` = the batch shape of the verbs above; the gate is `bulk ∧ child`
    // (#3391 P1), so omitting it 405s /batch and the *Many routes (#3026).
    apiMethods: ['get', 'list', 'create', 'update', 'delete', 'bulk'],
  },
});
