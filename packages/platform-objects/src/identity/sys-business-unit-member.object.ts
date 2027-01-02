// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec/shared';

/**
 * sys_business_unit_member — User ↔ Business Unit Assignment
 *
 * Many-to-many between `sys_user` and `sys_business_unit`. A user can belong
 * to multiple business units (matrix orgs), and at most one per organization is
 * marked `is_primary`: the person's own department.
 *
 * The write rules (one primary per person, no placement in a unit that is
 * switched off, no end before the start) are plugin-sharing's
 * `business-unit-member-write-rules.ts`, the package that registers this object.
 *
 * Effective-dated so that historical reports & audits can reconstruct
 * who reported to which unit at any point in time.
 *
 * @namespace sys
 */
export const SysBusinessUnitMember = ObjectSchema.create({
  name: 'sys_business_unit_member',
  label: 'Business Unit Member',
  pluralLabel: 'Business Unit Members',
  icon: 'user-cog',
  color: 'blue',
  isSystem: true,
  managedBy: 'platform',
  description: 'User assignment to a business unit (matrix-org friendly, effective-dated).',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // columns `titleFormat` named. With no pointer declared, the registry's
  // designate-only pass stamped `nameField: 'id'` (the first title-eligible
  // field), so a renderer honouring ADR-0079's order (an explicit `nameField`
  // wins over `titleFormat`) drew the raw id as the record page's H1. The
  // retired `titleFormat` template beside it, the rung below the pointer where
  // the title had no value, is gone (refused at save and by `os validate`).
  // `identity-display-title.test.ts` holds the formula to the text that
  // template drew; `plugin-security/src/business-unit-member-title.test.ts`
  // pins the title a read serves.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['user_id', 'business_unit_id', 'function_in_business_unit', 'is_primary'],

  fields: {
    id: Field.text({
      label: 'Member ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column, so a renamed user or unit is named anew on
    // the next read. It names the PERSON and the UNIT, not the stored ids: the
    // user's `name`, or their `email` where the name is blank (the platform's
    // `name || email` rule for a person's handle), and the unit's `name`, each
    // read ONE hop through its lookup (ADR-0079 addendum, 2026-10-18), as
    // `sys_user_permission_set`'s title does. Both hops are read under the
    // READER's own authority: a user or unit the reader may not read, or one
    // that no longer exists, leaves the title null, never a value computed in
    // its place. Neither lookup is read bare beside its hop (refused,
    // `traversal-bare-and-traversed`). Both lookups are required, and both
    // related `name` columns are required stored text (no second hop).
    // The two names are joined by ' · ', a mark with no words in it: a formula
    // literal is no translatable leaf, so the English ' in ' it replaced reached
    // every locale's record page, lookups and recent items.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`(isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name) + ' · ' + record.business_unit_id.name`,
      description: 'Record title: the user and the business unit they are assigned to (computed on read)',
      group: 'Assignment',
    }),

    business_unit_id: Field.lookup('sys_business_unit', {
      label: 'Business Unit',
      required: true,
      group: 'Assignment',
    }),

    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      group: 'Assignment',
    }),

    function_in_business_unit: Field.select(
      [
        { value: 'member', label: 'Member' },
        { value: 'lead', label: 'Lead' },
        { value: 'deputy', label: 'Deputy' },
      ],
      {
        label: 'Function in Business Unit',
        required: false,
        defaultValue: 'member',
        description: 'What this person does in the business unit. “Lead” heads it day to day, “Deputy” is second in charge, and “Member” is everyone else.',
        group: 'Assignment',
      },
    ),

    // No `defaultValue`: whether a new membership is the primary one depends on
    // the person's other memberships, so the write rules answer it. A default of `true`
    // stored the second department of a person as a second primary one.
    is_primary: Field.boolean({
      label: 'Primary Assignment',
      required: false,
      description: 'The person\'s main business unit; a person has at most one in each organization. The first business unit a person joins there is the main one. So is the next one joined after the main one has ended. Turning it on here turns it off on their other business units in that organization.',
      group: 'Assignment',
    }),

    // A membership counts within its dates (`isUnitMembershipActive`,
    // `@objectstack/core`), for every reader: record access by unit, sharing to a
    // unit, queues and approval steps naming it, delegated administration, the
    // primary unit. Ending it by its date takes away what removing the row
    // does; what is stored per person (shares, the primary unit) follows a date
    // that passes within minutes (plugin-sharing's `passed-date-recompute.ts`).
    effective_from: Field.datetime({
      label: 'Effective From',
      required: false,
      description:
        "When this membership starts to count. Before this date it gives nothing: no record access by unit, no records shared with the unit, no place in the unit's queues or approval steps. Leave it empty if it counts already.",
      group: 'Lifecycle',
    }),

    effective_to: Field.datetime({
      label: 'Effective To',
      required: false,
      description:
        "When this membership stops counting. From then on it gives nothing: no record access by unit, no records shared with the unit, no place in the unit's queues or new approval requests. Records shared by a rule follow within a few minutes, and a request already opened stays with its approver. Hand the person's records over first: they stop being the unit's.",
      group: 'Lifecycle',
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
    { fields: ['business_unit_id', 'user_id'], unique: 'global' },
    { fields: ['user_id'] },
    { fields: ['is_primary'] },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // No `apiMethods` — default-open (#3543 audit). Memberships ride the same
    // HRIS org-tree sync as sys_business_unit (#3025/#3392) and need every
    // primitive; a whitelist naming all six is equivalent to no whitelist while
    // NOT tracking future primitives. The P1 explicit `import`/`export` entries
    // were reclaimed — both derive (import ⊆ create∨update, export ⊆ list).
  },
});
