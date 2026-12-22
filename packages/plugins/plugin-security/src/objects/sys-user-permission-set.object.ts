// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F, P } from '@objectstack/spec';

/**
 * sys_user_permission_set — User ↔ PermissionSet assignment.
 *
 * Salesforce-style additive permission grant: a user may be assigned any
 * number of permission sets, optionally scoped to a specific organization.
 * [ADR-0131 D4] A grant names its set BY NAME (`permission_set`), and the set
 * itself is the security catalog's definition of that name (ADR-0131 D3) —
 * never a `sys_permission_set` row. The authorization resolver reads this
 * table when building the per-request `ExecutionContext.permissions[]`.
 *
 * The same permission set can be granted independently in each org context
 * the user belongs to, and once in each: the declared unique index is
 * (`user_id`, `permission_set`, `permission_set_package`, `organization_id`)
 * (ADR-0150 D4, #32164: a set is identified by its package and name), and a
 * grant naming no package is held to one per user, set and organization by
 * the runtime partial index `uniq_sys_user_permission_set_packageless` — for
 * every writer and write path. Every key part is a plain column (ADR-0131 D1),
 * so a platform-wide grant (organization NULL) is exempt from both, as it was
 * from the three-column key before them. [ADR-0131 D10, C7b] The legacy
 * `permission_set_id` column is retired: the v18 ceremony's verified rewrite
 * names every grant from it, then its column-drops step drops it.
 *
 * @namespace sys
 */
export const SysUserPermissionSet = ObjectSchema.create({
  name: 'sys_user_permission_set',
  label: 'User Permission Set',
  pluralLabel: 'User Permission Sets',
  icon: 'user-check',
  color: 'purple',
  isSystem: true,
  // [ADR-0103, #3355] Admin/user-writable DATA on a platform-defined schema:
  // delegated direct grants (a scope's `manageAssignments`) write this under
  // the caller's context. The bucket default is full CRUD, so no `userActions` block is
  // needed — the DelegatedAdminGate is the authz.
  managedBy: 'system-data',
  description: 'Direct assignment of a permission set to a user (optionally scoped to an organization).',
  // [ADR-0079] The record title is `display_title`, a text formula naming the
  // user and the set. With no pointer declared, the registry's designate-only
  // pass stamped `nameField: 'id'` (the first title-eligible field), so a
  // renderer honouring ADR-0079's order (an explicit `nameField` wins over
  // `titleFormat`) drew the raw id as the record page's H1. The retired
  // `titleFormat` template, the rung below the pointer where the title has no
  // value (the user is not readable by this reader, or no longer exists), is
  // gone (refused at save and by `os validate`).
  // `sys-user-permission-set-person-title.test.ts` pins the title.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['user_id', 'permission_set', 'organization_id'],

  fields: {
    id: Field.text({
      label: 'Assignment ID',
      required: true,
      readonly: true,
      description: 'UUID of the assignment.',
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. It names the PERSON, not the raw user id:
    // the user's `name`, or their `email` where the name is blank (the
    // platform's own `name || email` rule for a person's handle), read ONE hop
    // through `user_id` (ADR-0079 addendum, 2026-10-18). That hop is read
    // under the READER's own authority, through every layer a direct read of
    // `sys_user` applies, so the title carries nothing that reader could not
    // read on the user itself: a user the reader may not read, or one that no
    // longer exists, leaves the title null — never a value computed in its
    // place — and a renderer falls to its derivation below it.
    // `user_id` is read only through the hop (a bare read beside a traversal
    // is refused, `traversal-bare-and-traversed`). Both columns are required
    // (the set by name, ADR-0131 D4); a legacy grant the v18 ceremony's
    // rewrite names is the only row that ever stored the set's name NULL.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`(isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name) + ' → ' + record.permission_set`,
      description: 'Record title: the user and the permission set assigned to them (computed on read)',
    }),

    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      description: 'The user who receives this permission set.',
    }),

    // [ADR-0131 D4] The permission set this grant holds, BY NAME — the grant's
    // one reference to its set. The set is the security catalog's definition
    // of that name (ADR-0131 D3), so no `sys_permission_set` row is needed to
    // grant it. A non-system write naming a set the catalog does not hold is
    // refused (400 VALIDATION_FAILED, `reference_not_found` here;
    // `grant-permission-set-name.ts`), as `sys_user_position.position` is.
    // Same width and shape as that sibling (a machine name, 100). Required on
    // every write; a grant written before this column existed carries NULL
    // until the v18 ceremony's rewrite names it, and an update that leaves the
    // column alone does not have to name it.
    permission_set: Field.text({
      label: 'Permission Set',
      required: true,
      maxLength: 100,
      // [ADR-0131 D4, #15204 B2] Picked, not typed: the form lists the sets
      // the security catalog serves and stores the chosen NAME. Falls back to
      // a text input where the widget is not registered.
      widget: 'permission-ref',
      description:
        'The permission set this assignment gives the user. Pick one of the permission sets defined in Setup; ' +
        'a name that matches no permission set is rejected.',
    }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      description: 'The organization this grant belongs to.',
    }),

    // [ADR-0150 D8 row R1] The package that holds the permission set this
    // grant names, beside its name (ADR-0126 §4: two facts, two columns). A
    // permission set is identified by (package, name); this column is backfilled
    // at boot from the set's one package holder
    // (`stored-permission-set-package-backfill.ts`) and stays empty for a set
    // the environment authored, the platform registered, two packages hold, or
    // nothing holds. Every write that names a set stamps it by the same rule
    // (`stored-permission-set-package-stamp.ts`), and the authorization
    // resolver reads the set it names; a null or stale column resolves the name
    // with no package (`storedPermissionSetScope`). Only a system writer writes
    // it alone. Width: the package-id class (`sys_audience_binding_suggestion
    // .package_id`, `sys_metadata.package_id`).
    permission_set_package: Field.text({
      label: 'Permission Set Package',
      required: false,
      readonly: true,
      maxLength: 255,
      description:
        'The app the permission set comes from. A grant names it to choose between apps that provide a set of ' +
        'the same name; otherwise the platform fills it in. Empty when the set was created here, or when more than ' +
        'one app provides a set of that name and the grant names none.',
    }),

    // Provenance, not a business link: the platform writes it, a caller does
    // not. A non-system insert is stamped with its writer by the
    // DelegatedAdminGate whatever the payload carried, and a system writer
    // (the organization-admin reconcile, the platform-admin promotion) keeps
    // the id or null it wrote (ADR-0118 D1 — never a sentinel). `readonly`
    // makes the update strip drop a non-system caller's value, and it is what
    // files a granter that no longer resolves under the integrity audit's
    // `provenance` bucket rather than as a broken business reference.
    granted_by: Field.lookup('sys_user', {
      label: 'Granted By',
      required: false,
      readonly: true,
      description: 'User who granted this permission set.',
    }),

    // Provenance, like `granted_by`: the grant is one the account was created
    // with (Create User, Add SSO users), so it has no end date by design and is
    // not an exception that is missing one. Written by the terms hook alone
    // (`grant-exception-terms.ts`), from the mark those two routes put on the
    // write; no caller's value is stored. Empty on every other grant, and on a
    // grant written before the column existed, whose origin nothing recorded.
    granted_at_account_creation: Field.boolean({
      label: 'Given at Account Creation',
      required: false,
      readonly: true,
      description:
        'Yes when the user was given this permission set as their account was created, with Create User or Add SSO users. ' +
        'Such an assignment needs no end date or reason. The platform fills this in; it is empty on any other ' +
        'assignment, and on one made before this was recorded.',
    }),

    // [ADR-0091 D1; enforced by the D2 predicate]
    valid_from: Field.datetime({
      label: 'Valid From',
      required: false,
      description:
        'The assignment takes effect at this time. Leave empty for it to take effect at once. ' +
        'It starts on time, with no scheduled job to wait for.',
    }),

    // [ADR-0091 D1; enforced by the D2 predicate] `required: false` is the column's:
    // a grant given to a person directly must state it (`grant-exception-terms.ts`,
    // which says who need not), and so must `reason` below.
    valid_until: Field.datetime({
      label: 'Valid Until',
      required: false,
      description:
        'The assignment ends at this time (UTC). Required when you give a person a permission set directly. ' +
        'It ends on time, with no scheduled job to wait for.',
    }),

    reason: Field.text({
      label: 'Reason',
      required: false,
      maxLength: 500,
      // [ADR-0091 D1; required beside `valid_until`]
      description:
        'Why this person needs this permission set. Required when you give a person a permission set directly. ' +
        'For an AI agent, name the task it was given access for.',
    }),

    // [#9730] `delegated_from` was RETIRED from this object (maintainer ruling
    // 2026-08-18, ADR-0049 enforce-or-remove). The runtime delegation gate is
    // structurally scoped to `sys_user_position` (`delegated-admin-gate.ts`
    // `isDelegationWrite`), so on THIS table the column was enforced at
    // authoring time only while staying data-door-writable — a declared-but-
    // unenforced surface on a security object, with zero producers measured
    // across packages/, apps/ and examples/. The sibling declaration on
    // `sys_user_position` is untouched and fully enforced (gate + explain
    // engine + lint). If delegation at permission-set granularity ever becomes
    // a real need, it is re-declared WITH a runtime reader in the same PR —
    // declare-and-enforce or don't declare. A write that still carries the key
    // is refused loudly by the engine's schema preflight (400 INVALID_FIELD).
    // Ledger: `ups-delegated-from-column-retired` (ADR-0087 semantic entry).

    // [#9046] ADR-0091 D5 calls these two columns the recertification
    // "substrate", and they are exactly that and nothing more. A whole-tree
    // sweep (packages/, apps/, examples/, every .ts/.tsx, tests included)
    // finds the pair in two kinds of place only: these declarations and the
    // generated i18n bundles that carry their strings. No producer, no
    // consumer - nothing stamps them, nothing reads them, and no surface
    // derives "never certified" or "certification stale". Their siblings on
    // this object are not like that in the same way: valid_from/valid_until
    // are enforced by isGrantActive at resolution time, and `reason` is
    // stamped by the platform's own writer (auto-org-admin-grant provenance).
    // (`delegated_from` used to be listed here too — it was retired from this
    // object, see the [#9730] note above.)
    //
    // The old descriptions ("When this grant was last attested in a
    // recertification review", "Reviewer who last attested this grant") stated
    // D5's intent as though it were the behavior. Access recertification is a
    // compliance control (SOX / ISO 27001 access review), so that misreading
    // is the expensive kind: an admin walking these objects - or an AI agent
    // authoring against this model - takes a populated "Last Certified At" as
    // evidence of a review the platform never performed and never checked.
    //
    // ADR-0049 enforce-or-remove, settled the way sys_capability.active was
    // (maintainer ruling, 2026-08-13): building the review workflow is a
    // designed feature with no measured pull, and dropping shipped columns
    // costs a migration over existing rows while buying nothing the prose fix
    // does not - the harm here is the promise, not the storage. So the claim
    // is withdrawn, and the descriptions state the inertness outright rather
    // than merely omitting the promise: a reader who remembers the old wording
    // has to be told it was wrong, not left to infer it. If D5 is ever
    // implemented, these two descriptions are what must change with it.
    // [ADR-0091 D5] The recertification pair.
    // [#25331] `hidden` keeps the pair off the Setup forms and detail pages until
    // something reads it; the columns and their stored values stay.
    last_certified_at: Field.datetime({
      label: 'Last Certified At',
      required: false,
      hidden: true,
      description:
        'Not in use yet: kept for a future access-review feature. Nothing fills in or checks this date, ' +
        'so an empty value does not mean the assignment went unreviewed.',
    }),

    certified_by: Field.lookup('sys_user', {
      label: 'Certified By',
      required: false,
      hidden: true,
      description:
        'Not in use yet: kept for a future access-review feature. A reviewer entered here is not verified ' +
        'and changes nothing about what the assignment grants.',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
  },

  // [ADR-0091 D1/D2] The validity window is half-open, `[valid_from,
  // valid_until)`, so a window whose end is not after its start is EMPTY: the
  // resolver drops the assignment at every evaluation and it grants nothing,
  // ever. Stored without a word, a mistyped date became a grant that silently
  // granted nothing; refusing it at the write tells the administrator.
  //
  // Declared, not a hook: the engine evaluates an object's validation rules on
  // every write path — insert (single and batch) and update (by id, and per
  // matched row of a multi-row update), for system and non-system writers
  // alike — against the stored row overlaid with the patch.
  //
  // ⛔ A declared rule is an INVARIANT by default: it would refuse ANY edit to a
  // row that already violates. The `previous` clause narrows it to the writes
  // that make the window: an insert (`previous` is null there), or an update
  // that moves a bound. An assignment stored before this rule existed with an
  // inverted window keeps taking unrelated edits; the write that repairs it is
  // the only one that has to state a valid window.
  //
  // `datetime()` compares instants, not spellings: two ISO strings for one
  // instant (`…:00Z`, `…:00.000Z`) compare equal, which a string comparison
  // would not. `cross_field` so the violation attaches to `valid_until`, where
  // a form shows it.
  validations: [
    {
      type: 'cross_field',
      name: 'validity_window_order',
      label: 'Validity window ends after it starts',
      // [ADR-0091 D1/D2] The half-open validity window.
      description:
        'A grant is active in the half-open window [valid_from, valid_until), so a window that '
        + 'ends at or before it starts grants nothing. Judged on insert, and on an update that moves a bound.',
      fields: ['valid_until', 'valid_from'],
      condition: P`(previous == null || record.valid_from != previous.valid_from || record.valid_until != previous.valid_until) && record.valid_from != null && record.valid_until != null && datetime(record.valid_until) <= datetime(record.valid_from)`,
      severity: 'error',
      message:
        'Valid Until must be later than Valid From. The grant is active from Valid From up to, but not including, '
        + 'Valid Until, so a window that ends at or before it starts grants nothing. Leave Valid From empty for a grant that starts at once.',
    },
  ],

  indexes: [
    // [ADR-0150 D4, #32164] One grant of a set to a user per organization: a
    // duplicate would keep a revoked grant in force. A set is (package, name),
    // so the key carries the package column, and one user may hold both
    // packages' sets of one name. `unique: 'global'` materializes exactly the
    // listed columns — what `'organization'` materialized here too, since the
    // organization column is listed (ADR-0131 D1) — and it is the spelling the
    // drivers' widening arms retire the old three-column key under,
    // create-before-drop. Every key part is a plain, NULL-distinct column, so
    // a grant whose package column is empty is held to one per (user_id,
    // permission_set, organization_id) by a runtime partial index beside this
    // one, `uniq_sys_user_permission_set_packageless` (metadata-protocol's
    // `user-permission-set-packageless-index.ts`; driver-mongodb's runtime-owned
    // uniques), which the declared surface cannot spell. A grant whose
    // organization is empty is exempt from both, as it was from the key before.
    { fields: ['user_id', 'permission_set', 'permission_set_package', 'organization_id'], unique: 'global' },
    { fields: ['user_id'] },
    { fields: ['organization_id'] },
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
