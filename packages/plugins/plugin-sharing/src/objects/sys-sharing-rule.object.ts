// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { P } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_sharing_rule — Declarative record-sharing rule.
 *
 * Salesforce-style criteria-based sharing: "any record on object O that
 * matches criteria C is granted access level A to recipient R". Rules
 * are evaluated by `@objectstack/plugin-sharing` and materialise their
 * grants as rows in `sys_record_share` with `source='rule'` and
 * `source_id={rule.id}` so the evaluator can reconcile (delete + re-
 * insert) on rule updates without touching manual grants.
 *
 * Evaluation triggers:
 *   - `afterInsert` / `afterUpdate` on the target object (per-record,
 *     incremental — the hot path).
 *   - REST `POST /sharing/rules/:id/evaluate` (admin-initiated
 *     bulk reconcile — used after rule edits).
 *
 * Criteria are stored as JSON (a normal `FilterCondition`) so the
 * existing engine `find()` can do the matching natively. v1 supports
 * simple `{field, op, value}` style filters; CEL predicates are a
 * follow-up.
 *
 * The record's title (`nameField`) is `label`, as on `sys_queue`: the save
 * message, the record page heading and every place that names a rule read the
 * name an administrator typed. The API name stays the rule's identity: the All
 * list carries it as a column, the record page shows it as a field, and search
 * finds it in every list. Both columns are required, so no write leaves a rule
 * untitled.
 *
 * @namespace sys
 */
export const SysSharingRule = ObjectSchema.create({
  name: 'sys_sharing_rule',
  label: 'Sharing Rule',
  pluralLabel: 'Sharing Rules',
  icon: 'shield-check',
  color: 'purple',
  isSystem: true,
  managedBy: 'config',
  // Sharing rules can now be authored visually via the Studio criteria
  // builder (apps/studio/src/components/SharingCriteriaBuilder.tsx).
  // We still recommend `defineSharingRule({...})` for repo-controlled
  // baselines, but admins can safely create/edit/delete from the UI.
  userActions: { create: true, edit: true, delete: true, import: false },
  description: 'Grants a group of people access to the records that match a condition.',
  displayNameField: 'label',
  nameField: 'label', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  // `name` last: a list card on a phone draws the first three under the label.
  highlightFields: ['object_name', 'recipient_type', 'recipient_id', 'access_level', 'active', 'name'],

  // An administrator works with the label, so only All carries the API name, and
  // after `active`: what the rule does stays in the first screenful at 1280 px.
  listViews: {
    active: {
      type: 'grid',
      name: 'active',
      label: 'Active',
      data: { provider: 'object', object: 'sys_sharing_rule' },
      columns: ['label', 'object_name', 'recipient_type', 'recipient_id', 'access_level', 'updated_at'],
      filter: [{ field: 'active', operator: 'equals', value: true }],
      sort: [{ field: 'object_name', order: 'asc' }, { field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    inactive: {
      type: 'grid',
      name: 'inactive',
      label: 'Inactive',
      data: { provider: 'object', object: 'sys_sharing_rule' },
      columns: ['label', 'object_name', 'recipient_type', 'recipient_id', 'updated_at'],
      filter: [{ field: 'active', operator: 'equals', value: false }],
      sort: [{ field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    by_object: {
      type: 'grid',
      name: 'by_object',
      label: 'By Object',
      data: { provider: 'object', object: 'sys_sharing_rule' },
      columns: ['object_name', 'label', 'recipient_type', 'recipient_id', 'access_level', 'active'],
      // [#24701] Ordered by the target object, not grouped on it: a group header
      // draws `object_name` as its stored API name, while the Object cell draws
      // the object's icon and label (its object-picker widget). No column stores
      // the label, so no grouping key could carry it. The sort keeps one
      // object's rules together (`sys-sharing-rule.by-object.test.ts`).
      // `recipient_id` stands beside `recipient_type` in every view: its
      // `dependsOn` brings the width that tells a rule for the business unit on
      // the record from one for a user.
      sort: [{ field: 'object_name', order: 'asc' }, { field: 'label', order: 'asc' }],
      pagination: { pageSize: 100 },
    },
    all_rules: {
      type: 'grid',
      name: 'all_rules',
      label: 'All',
      data: { provider: 'object', object: 'sys_sharing_rule' },
      columns: ['label', 'object_name', 'recipient_type', 'recipient_id', 'access_level', 'active', 'name', 'updated_at'],
      sort: [{ field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
  },

  fields: {
    id: Field.text({ label: 'Rule ID', required: true, readonly: true, group: 'System' }),

    // A stored rule always carries its organization. A rule that reaches every
    // organization is a DECLARED rule, marked by the typed `deploymentWide`
    // projection (sharing-rule-service.ts) — never by an empty column here.
    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      group: 'System',
      description: 'The organization this rule belongs to.',
    }),

    name: Field.text({
      label: 'Name',
      required: true,
      maxLength: 100,
      // Field `description`s on this object are ADMIN-FACING help text rendered
      // under each input in Setup — not notes for the next engineer. They must
      // not name tables, columns, enum values, ADRs or third-party libraries:
      // the reader is a tenant admin who sees only the labels in the dropdown
      // (objectstack#3821). Implementation detail belongs in the doc comments
      // above, where it already is.
      description: 'Identifies the rule. Lowercase letters, digits and underscores only.',
      group: 'Identity',
      // Suggested from the display label on a create form until the admin edits it (ruling A on #39156).
      suggestFrom: { field: 'label', transform: 'slugify' },
    }),

    label: Field.text({
      label: 'Display Label',
      required: true,
      maxLength: 200,
      group: 'Identity',
    }),

    description: Field.textarea({
      label: 'Description',
      required: false,
      group: 'Identity',
    }),

    object_name: Field.text({
      label: 'Object',
      required: true,
      maxLength: 100,
      // Rendered as the sharing-rule object picker: only the objects a rule
      // can take effect on (`GET /api/v1/sharing/shareable-objects`, the save
      // doors' own verdict), business objects first. It is the `object-ref`
      // picker when that door does not answer the list, and a text input when
      // the `field:shareable-object-ref` widget is unavailable.
      widget: 'shareable-object-ref',
      description: 'The object whose records this rule shares.',
      group: 'Target',
    }),

    criteria_json: Field.textarea({
      label: 'Criteria',
      // [#3896 → ADR-0113] Mandatory in substance AND now in metadata. Under
      // the old tri-binding this was un-declarable — `required: true` implied
      // a NOT NULL migration that every deployed tenant's legacy null rows
      // block. ADR-0113 split the knob: this is the WRITE contract only (an
      // insert must provide it, an update may not null it out, rows predating
      // the gate rest — an admin can still `active: false` an over-broad
      // legacy rule). Deliberately NO `storage.notNull`: those legacy nulls
      // are exactly the case the split exists for. The declaration is the
      // first line; `bindRuleCriteriaGuard` still rejects the NON-null
      // match-all shapes `required` cannot express, and `defineRule` guards
      // the API path with the shape-naming message.
      required: true,
      // Rendered as a visual criteria builder scoped to the selected object's
      // fields (dependsOn: object_name), storing the same JSON FilterCondition.
      // An "Edit as JSON" fallback keeps hand-authored / advanced filters
      // editable. Falls back to a textarea when the widget is unavailable.
      widget: 'filter-condition',
      dependsOn: ['object_name'],
      // Deliberately NOT "leave empty to share everything" (#3896): an empty
      // criteria never shared everything on purpose, it just failed open —
      // ADR-0049 forbids the shape, and a rule saved without one is rejected.
      description: 'Which records to share. Required — a rule must narrow the records it shares, so there is no "share every record" setting.',
      group: 'Target',
    }),

    recipient_type: Field.select(
      // `queue` returned with the queue entity (ADR-0142 D7): the evaluator
      // expands it to the queue's members through the ownership-queue
      // service. The seven values below are the ones the evaluator expands —
      // `field` (#15072, the record-relative recipient ruled on #14103) per
      // matched record, the other six once per rule. The list is held equal to
      // the authorable `ShareRecipientType` by `field-recipient.test.ts`, so a
      // stored row of any authorable kind is never refused at this select.
      // Each option carries its label: the bare-string shorthand would show
      // `unit_and_subordinates` as option text, while the help text below
      // already names the options by these labels.
      {
        options: [
          { value: 'user', label: 'User' },
          { value: 'team', label: 'Team' },
          { value: 'business_unit', label: 'Business unit' },
          { value: 'position', label: 'Position' },
          { value: 'unit_and_subordinates', label: 'Business unit and subordinates' },
          { value: 'queue', label: 'Queue' },
          { value: 'field', label: 'User on the record' },
        ],
        label: 'Recipient Type',
        required: true,
        defaultValue: 'business_unit',
        // Drawn as one list in two groups, whose last two choices ("Business unit
        // on the record", with or without the units below) are this column's
        // `field` and the width in `recipient_expand_as`. The console offers them
        // where the shareable-objects door says they are served. A plain select
        // when the widget is unavailable, which is why there is no `dependsOn`:
        // the select would wait for a width most rules never have.
        widget: 'recipient-kind',
        // The engine detail this used to spell out (which tree is walked, which
        // expansion is flat, the ADRs behind each) lives in the class doc above.
        // The record-unit pair's names are the console's (`setupAccess.sharingRule.record_unit`
        // and `record_unit_and_below` of `@object-ui/i18n`): change the two together.
        description: 'Who receives access. "User" gives it to one person. "Team", "Business unit", "Position" and "Queue" give it to everyone in the one you pick, and "Business unit and subordinates" also covers every unit below it. "User on the record" shares each record with the user or users held in one of its own fields — name that field as the recipient. Where they are offered, "Business unit on the record" shares each record with everyone in the business unit held in one of its own fields, and "Business unit on the record and subordinates" also covers every unit below that one.',
        group: 'Recipient',
      },
    ),

    recipient_id: Field.text({
      label: 'Recipient',
      required: true,
      maxLength: 200,
      // Rendered as a record picker whose target object follows recipient_type:
      // sys_user / sys_team / sys_business_unit / sys_position. Stores the
      // value the evaluator matches on — a record id for user/team/
      // business_unit, the position NAME for `position`, and for `field`
      // (#15072) the NAME of a user-typed field of the shared object, which the
      // picker offers from the object named in the sibling `object_name`: its
      // "holds users" predicate is a clause-for-clause copy of this plugin's
      // own `fieldHoldsUsers`. With `recipient_expand_as` set the field holds a
      // business unit instead, and the shareable-objects door names the fields
      // that may be picked. Falls back to a text input when the widget is
      // unavailable.
      //
      // `dependsOn` names EVERY sibling the widget reads — `recipient_type` and
      // `recipient_expand_as` pick the mode, and in `field` mode `object_name` decides whose columns
      // are offered, the same dependency `criteria_json` declares a few lines
      // up. Declaring only the first was masked by the form renderer handing
      // widgets the WHOLE watched record instead of a `dependsOn`-scoped slice;
      // a renderer that ever scoped it — which is what this key asks for —
      // would drop the object name and degrade `field` mode to a plain text
      // input in silence.
      //
      // `within_record_company` is the read cell's: a list that shows whom a rule
      // shares with also says that it reaches them only within the record's company.
      widget: 'recipient-picker',
      dependsOn: ['recipient_type', 'object_name', 'recipient_expand_as', 'within_record_company'],
      description: 'The specific user, team, business unit, position or queue that receives access — or, for the "User on the record" recipient type, the name of the record field that holds the user or users to share with.',
      group: 'Recipient',
    }),

    // [ADR-0117 D6] The declared rule's `sharedWith.withinRecordCompany`. Served
    // hidden: the Console shows it from the second company on, where it starts to
    // mean something (`COMPANY_CHOICES` in `@object-ui/core`), and only beside a
    // position, as `visibleWhen` says. The save doors refuse it beside any other
    // recipient, so the form clears it when the recipient type changes. `sharing-rule-service.ts` (`recipientsByCompany`) enforces it.
    within_record_company: Field.boolean({
      label: "Only within the record's company",
      required: false,
      defaultValue: false,
      hidden: true,
      visibleWhen: P`record.recipient_type == 'position'`,
      description:
        "Only for the \"Position\" recipient type. Shares each record only with the holders of the position whose post covers the record's company: a post in that company, or above it. Records without a company go to the holders at the top of the group. Changes nothing while there are fewer than two companies.",
      group: 'Recipient',
    }),

    // [ADR-0172 D1] The width of a rule that takes its business unit from a field
    // of each record (`record-unit-rule.ts`). Text and not a select: a word a
    // later release stored has to be read back as it is, so that the rule is
    // refused and not served as something else. Both doors that store a rule judge it
    // (`rule-reference-refusal.ts`).
    recipient_expand_as: Field.text({
      label: 'Business unit reach',
      required: false,
      // Off the form as a control of its own: the `recipient-kind` control of
      // `recipient_type` writes it. ⛔ Not `readonly`: the engine would drop the
      // value and store a rule that takes the unit for a user.
      hidden: true,
      maxLength: 100,
      description: 'For a rule that shares each record with the business unit one of its fields names: whether the units below it are included.',
      group: 'System',
    }),

    access_level: Field.select(
      // `full` was removed because it was declared-but-unenforced (the reason
      // `queue` was off the recipient list until ADR-0142 D7 enforced it). Labelled "Full Access (Transfer, Share,
      // Delete)", it was matched only as `access_level in ('edit','full')` by
      // the two enforcement sites, so it granted exactly what `edit` grants —
      // offering it told an admin they had granted delete rights they had not
      // (ADR-0078; #3865). Record sharing widens WHICH ROWS a principal
      // reaches, never WHICH VERBS: delete/transfer come from ownership, the
      // ADR-0057 DEPTH scopes, and admin scope. Stored `full` rows are
      // normalised to `edit` on write and by the boot backfill.
      {
        options: [
          { value: 'read', label: 'Read' },
          { value: 'edit', label: 'Read and edit' },
        ],
        label: 'Access Level',
        required: true,
        defaultValue: 'read',
        // The plain select, and under it what a rule that takes the business unit
        // from the record will give, read from the form's other choices.
        widget: 'sharing-access-level',
        description: 'What the recipients may do with the matching records — read them, or read and edit them.',
        group: 'Recipient',
      },
    ),

    active: Field.boolean({
      label: 'Active',
      required: false,
      defaultValue: true,
      description: 'Turn off to withdraw the access this rule granted, without deleting the rule.',
      group: 'Lifecycle',
    }),

    // ── Provenance (#2909 P0 — record-authoritative seed-not-clobber) ──
    // Unified A4 (#2920) tri-state, the vocabulary the retired security
    // catalog rows shared. Both columns are `readonly`:
    // the engine strips them from non-system payloads (forge/clear-proof),
    // while the seeder and the provenance stamp hook write with isSystem.
    // NOTE deliberately no provenance write gate: sharing rules are a first-class admin authoring/tuning surface —
    // admins may edit or deactivate package rules; the seeder simply stops
    // overwriting rows once `customized` is stamped (ADR-0094 addendum).
    managed_by: Field.select({
      label: 'Managed By',
      required: false,
      readonly: true,
      defaultValue: 'admin',
      description:
        'Where this rule came from: built into the platform, installed with an app, or created here in Setup.',
      options: [
        { value: 'platform', label: 'Platform' },
        { value: 'package', label: 'Package' },
        { value: 'admin', label: 'Admin' },
      ],
      group: 'System',
    }),

    // [ADR-0150 D8 row R5] The package that holds the declared rule a managed
    // row (`managed_by` package or platform) carries the name of, beside the
    // name (ADR-0126 §4: two facts, two columns). Backfilled at boot from the
    // rule's one package holder (`stored-declaration-package-backfill.ts`); an
    // organization's own rule (`managed_by` admin) is never asked and stays
    // empty, as does a name no single package holds. Nothing reads it yet and
    // no writer stamps it. Width: the package-id class (`sys_metadata.package_id`).
    //
    // [#38174, decision Q-d answered A] The kernel's package-less create close
    // (ADR-0070 D1) does not reach these rows, and they bind to no package: an
    // organization's own sharing rule (like its queues and assignment rules) is
    // a DATA row written through the data door and `POST /sharing/rules`
    // (regime C, ADR-0131 D6), never a `sys_metadata` item — the type is
    // code-only (`allowRuntimeCreate: false`). So this column stays empty for
    // them, and no `.custom` binding is asked of them.
    package_id: Field.text({
      label: 'Package',
      required: false,
      readonly: true,
      maxLength: 255,
      description: 'The app a rule that came with an app belongs to. Filled in by the platform; empty for rules created here.',
      group: 'System',
    }),

    customized: Field.boolean({
      label: 'Customized',
      required: false,
      readonly: true,
      defaultValue: false,
      description:
        'Set once you edit a rule that came with an app, so your changes are kept when the app is updated.',
      group: 'System',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      required: false,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['object_name', 'active'] },
    // [#8554] Scope spelled EXPLICITLY (ADR-0120 D1). On a DECLARED index bare
    // `unique: true` is the positional spelling of `'global'` — the listed
    // columns verbatim — so this was an installation-wide key on a tenant-scoped
    // object. Measured live before the fix: org_jia 201 / org_yi 409
    // UNIQUE_VIOLATION on the same name / org_yi unused name 201 / org_yi's own
    // GET on the colliding name 0 rows. Sharing rules are authored by admins in
    // the Studio criteria builder, so two organizations naming a rule
    // `share_west_region` are not in conflict.
    { fields: ['name'], unique: 'organization' },
    { fields: ['organization_id'] },
  ],
});
