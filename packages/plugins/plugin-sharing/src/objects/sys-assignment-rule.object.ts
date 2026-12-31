// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * The shape of an assignment rule's machine name: a lowercase letter, then
 * lowercase letters, digits and underscores. The `assignment_rule_name_shape`
 * rule below judges a row's `name` with it, so the refusal reads in the
 * caller's language through the bundle's `_validations` entry, as
 * `sys_queue`'s `queue_name_shape` does. `assignment-rule-hooks.ts` imports
 * the same binding to step aside for that shape, so the two cannot drift.
 */
export const ASSIGNMENT_RULE_NAME_PATTERN = '^[a-z][a-z0-9_]*$';

/**
 * sys_assignment_rule — an organization's own assignment rule (ADR-0142 D5,
 * ruling A on organization-authored routing).
 *
 * One row is one rule with one entry: when an inserted record of
 * `object_name` matches `criteria`, it goes to the queue or the user the
 * recipient columns name, and a queue target may pick one member by
 * `strategy`. The engine reads the row the way it reads a declared rule's
 * entry (`packages/objectql/src/assignment-rules.ts`).
 *
 * ## Two sources, one namespace
 *
 * A package declares assignment rules in its stack's `assignmentRules`
 * (registry items, never copied into this table); an organization authors its
 * own here, the model `sys_sharing_rule` and `sys_queue` already follow.
 * A row may not take a declared rule's name (ADR-0131 D4): the save guard
 * (`assignment-rule-hooks.ts`) refuses that write.
 *
 * ## Order
 *
 * The engine is first-match. An object's organization rules are evaluated
 * first, ascending by `sort_order` and then by `name`, and the rules packages
 * declare are the fallback. The other order would let an organization's rule
 * never win: the activation ledger that switches a declared rule off is one
 * row per deployment, with no organization column, so an organization cannot
 * switch a package rule off for itself alone.
 *
 * ## Titled by the display label
 *
 * The record's title (`nameField`) is `label`, as on `sys_queue` and
 * `sys_sharing_rule`. The API name stays the rule's identity and is the last
 * column of the list, a field on the record page, and a search target.
 *
 * ## Validated on save
 *
 * The `assignment_rule_name_shape` rule refuses a name that is not snake_case,
 * in the caller's language. The save guard refuses, naming the field: a name
 * that a package rule holds; an object that does not exist or has no
 * ownership queue column; the shape the stack schema refuses for a declared
 * entry (a strategy on a user target, `least_loaded` without `load`, …);
 * a `criteria` or `load` the engine's CEL paths cannot compile; a user target
 * who is not an active member of the rule's organization; a row with no
 * organization (the row's own, else the caller's active one, which the
 * platform's tenant column is stamped with). At insert time a target that no longer resolves leaves the
 * record ownerless and is logged once — intake is never refused.
 *
 * Field `description`s here are ADMIN-FACING help text rendered under each
 * input in Setup; implementation detail belongs in this comment.
 *
 * @namespace sys
 */
export const SysAssignmentRule = ObjectSchema.create({
  name: 'sys_assignment_rule',
  label: 'Assignment Rule',
  pluralLabel: 'Assignment Rules',
  icon: 'route',
  color: 'orange',
  isSystem: true,
  managedBy: 'config',
  // The engine routes only a new record whose owner and queue are both still
  // empty (`packages/objectql/src/assignment-rules.ts`): a signed-in creator
  // is stamped as the owner first, so a record a user creates is never
  // routed. The page sentence and the Object help say so, because an admin
  // who tries a rule by creating a record reads "nothing happened" as broken.
  description:
    'Sends each new record that matches a condition to a queue or a person. Only records created without an owner ' +
    'are routed, for example from a public form or an integration; a record a user creates stays with that user.',
  displayNameField: 'label',
  nameField: 'label',
  // `name` last: a list card on a phone draws the first three under the label.
  highlightFields: ['object_name', 'recipient_type', 'recipient_id', 'strategy', 'active', 'name'],

  listViews: {
    by_object: {
      type: 'grid',
      name: 'by_object',
      label: 'By Object',
      data: { provider: 'object', object: 'sys_assignment_rule' },
      columns: ['object_name', 'sort_order', 'label', 'recipient_type', 'recipient_id', 'strategy', 'active', 'name'],
      // The evaluation order: one object's rules together, in the order the
      // engine tries them.
      sort: [{ field: 'object_name', order: 'asc' }, { field: 'sort_order', order: 'asc' }, { field: 'name', order: 'asc' }],
      pagination: { pageSize: 100 },
      // [#39047] Says what a rule does on a first visit.
      emptyState: {
        title: 'No assignment rules yet',
        message:
          'An assignment rule sends each new record that matches its condition to a queue or a person. Rules for one object are tried in order; the first match wins.',
      },
    },
  },

  // Non-null: a stored rule always belongs to one organization. A rule that
  // reaches every organization is a DECLARED rule, never a row here.
  //
  // The organization is the platform's tenant column, the one `sys_queue`
  // rides: it is not declared here, so registration injects it
  // (`applySystemFields`) and an insert is stamped with the caller's active
  // organization before it is stored (the driver's `injectTenantOnInsert`).
  // A system write's organization is resolved by the engine after the
  // `beforeInsert` hooks, and the save guard is one of them: it already
  // refuses a row whose own column and whose session both name no
  // organization. Declaring the column ourselves, `required`, made the record
  // validator demand it from the caller before that stamp could run, so a rule
  // created from Setup, whose form has no organization input, was refused with
  // "Organization is required". Non-null is held where it is enforced: the
  // tenant column is created NOT NULL (ADR-0131 D1), and the save guard
  // (`assignment-rule-hooks.ts`) refuses a row that would land in no
  // organization.
  //
  // A row that names its organization is stored under that name; the stamp
  // fills only an absent one. The named value is no longer checked as a
  // reference: the tenant column is `readonly`, so the engine's reference
  // check skips it, while the create-side strip leaves a `sys_` object's value
  // in place. Where the tenant wall judges the column, a value outside the
  // caller's organizations is refused; where it does not (the `single`
  // posture), a value naming no organization is stored as sent. `sys_queue`
  // behaves the same; the platform-wide fix is #39482.
  fields: {
    name: Field.text({
      label: 'Name',
      required: true,
      maxLength: 100,
      description: 'Identifies the rule. Lowercase letters, digits and underscores only, and not the name of a rule an installed app provides.',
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
      widget: 'object-ref',
      description:
        'The object whose new records this rule sends somewhere. Only objects whose records have an owner can be ' +
        'assigned. The rule routes only records created without an owner, for example from a public form or an ' +
        'integration; a record a user creates stays with that user.',
      group: 'Condition',
    }),

    criteria: Field.textarea({
      label: 'Condition',
      required: false,
      // The console builds the condition from the fields of the object in
      // `object_name` and stores the same CEL text; a console without the
      // widget draws the text box.
      widget: 'record-condition',
      description: 'Which new records this rule takes; leave it empty to take every new record that no earlier rule took. ' +
        'It can also be written as an expression over the record — for example record.priority == "high".',
      group: 'Condition',
    }),

    sort_order: Field.number({
      label: 'Order',
      required: false,
      defaultValue: 0,
      description: 'When several of your rules could take the same record, the one with the lowest order is tried first. Your rules are always tried before the rules installed apps provide.',
      group: 'Condition',
    }),

    recipient_type: Field.select({
      options: [
        { value: 'queue', label: 'Queue' },
        { value: 'user', label: 'User' },
      ],
      label: 'Assign To',
      required: true,
      defaultValue: 'queue',
      description: 'Send the record to a queue, where its members can take it, or straight to one person.',
      group: 'Assignment',
    }),

    recipient_id: Field.text({
      label: 'Queue or User',
      required: true,
      maxLength: 200,
      widget: 'recipient-picker',
      dependsOn: ['recipient_type'],
      description: 'The queue, or the person, the record goes to. A person must be an active member of this organization.',
      group: 'Assignment',
    }),

    strategy: Field.select({
      options: [
        { value: 'round_robin', label: 'Round robin' },
        { value: 'least_loaded', label: 'Least loaded' },
      ],
      label: 'Pick a Member',
      required: false,
      description:
        'For a queue: give the record straight to one member, taking turns or choosing whoever has the least open ' +
        'work. Leave it empty to leave the record in the queue until a member takes it.',
      group: 'Assignment',
    }),

    load: Field.textarea({
      label: 'Open Work',
      required: false,
      widget: 'record-condition',
      description:
        'Required for "Least loaded": which records count as a member\'s open work. It can also be written as an ' +
        'expression over the record — for example record.status != "closed".',
      group: 'Assignment',
    }),

    active: Field.boolean({
      label: 'Active',
      required: false,
      defaultValue: true,
      description: 'Turn off to stop this rule from assigning new records, without deleting it.',
      group: 'Lifecycle',
    }),
  },

  // The name's SHAPE is a declared rule, so the engine words its refusal in
  // the caller's locale; the one-namespace half (a declared rule's name) and
  // every other judgement stay in the save guard (`assignment-rule-hooks.ts`),
  // because only the runtime registry can answer them.
  validations: [
    {
      type: 'format',
      name: 'assignment_rule_name_shape',
      field: 'name',
      regex: ASSIGNMENT_RULE_NAME_PATTERN,
      severity: 'error',
      message:
        'The name must start with a lowercase letter and use only lowercase letters, digits and underscores, ' +
        'such as route_web_leads. It identifies the rule and cannot be the name of a rule an installed app provides.',
    },
  ],

  indexes: [
    { fields: ['object_name', 'active'] },
    { fields: ['name'], unique: 'organization' },
    // No `organization_id` entry: the column is the platform's, and so is its
    // index, provisioned with it on a multi-tenant deployment, as on `sys_queue`.
  ],
});
