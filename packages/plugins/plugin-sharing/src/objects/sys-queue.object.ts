// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * The shape of a queue's machine name: a lowercase letter, then lowercase
 * letters, digits and underscores. The `queue_name_shape` rule judges a
 * `sys_queue` row's `name` with it, and `queue-hooks.ts` judges a
 * `sys_queue_member` row's `queue` with the same binding, so the two cannot
 * drift.
 */
export const QUEUE_NAME_PATTERN = '^[a-z][a-z0-9_]*$';

/**
 * sys_queue — an organization's own ownership queue (ADR-0142 D1).
 *
 * A queue is a named set of people that records of any `ownership: 'user'`
 * object can sit in: a record SITS IN queue Q while its `owner_id` is empty and
 * its `queue` column names Q, and Q's members read, edit and claim it.
 *
 * Two sources, one namespace (ADR-0131 D6, regime C): a package declares
 * queues in its stack's `queues` (registry items, never copied into this
 * table); an organization authors its own here, with its members in
 * `sys_queue_member`. Every reference — the `queue` column, an assignment
 * rule's target, an approver, a sharing recipient — names a queue by `name`,
 * resolved registry-first. A row may not take a declared queue's name: the
 * ownership-queue service refuses that write.
 *
 * ⛔ Not the job queue. `sys_job_queue` and the `queue` kernel service are a
 * queue of WORK; this is a queue of PEOPLE.
 *
 * ## The display name first, the API name second
 *
 * A create form lists the fields in their declared order, so `label` (the
 * name people read) is declared first and `name` second, labelled as the API
 * name it is — the shape the platform's other name/label pairs take (the
 * Console's object and field designers say "API Name"). The machine-name RULE
 * is unchanged (ADR-0142 D1): its shape is the declared `queue_name_shape`
 * rule below, so the refusal reads in the caller's language through the
 * bundle's `_validations` entry, as `sys_work_calendar`'s `code` does; the
 * one-namespace half (a declared queue's name) stays in `queue-hooks.ts`,
 * because only the runtime registry can answer it.
 *
 * ## Titled by the display name
 *
 * The record's title (`nameField`) is `label`: the save message ("Queue
 * "After sales" created"), the record page heading and every place that names
 * a queue record read the name people gave it, never the API name. The API
 * name stays the identity every reference uses, and the record page shows it
 * in its highlights strip under the heading.
 *
 * @namespace sys
 */
export const SysQueue = ObjectSchema.create({
  name: 'sys_queue',
  label: 'Work Queue',
  pluralLabel: 'Work Queues',
  icon: 'inbox',
  color: 'orange',
  isSystem: true,
  managedBy: 'config',
  description: 'A named group of people that unassigned records can wait in until one of them takes the record.',
  displayNameField: 'label',
  nameField: 'label',
  highlightFields: ['name', 'label'],

  listViews: {
    all_queues: {
      type: 'grid',
      name: 'all_queues',
      label: 'All',
      data: { provider: 'object', object: 'sys_queue' },
      columns: ['label', 'name', 'updated_at'],
      sort: [{ field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
      // [#39047] Says what a queue is for on a first visit.
      emptyState: {
        title: 'No queues yet',
        message:
          'A queue is a group of people who share incoming work: a record waits in the queue until one of them takes it. Create a queue, then add its members.',
      },
    },
  },

  actions: [
    // The members of every queue, by queue name (#47925). A queue a package
    // declares has no row here and so no record page (ADR-0131 D6): this is
    // where an organization's members of such a queue are reached, and on a
    // phone those of any queue, whose standard record page lists no members.
    {
      name: 'open_all_members',
      label: 'All Members',
      icon: 'users',
      locations: ['list'],
      type: 'url',
      target: '/apps/setup/sys_queue_member',
      requiredPermissions: ['manage_platform_settings'],
    },
  ],

  fields: {
    label: Field.text({
      label: 'Display Label',
      required: true,
      maxLength: 200,
      group: 'Identity',
    }),

    name: Field.text({
      label: 'API Name',
      required: true,
      maxLength: 100,
      description:
        'Identifies the queue everywhere it is used — on records, in assignment rules, approvals and sharing ' +
        'rules. Lowercase letters, digits and underscores only.',
      group: 'Identity',
      // Suggested from the display name on a create form until the admin edits it (ruling A on #39156).
      suggestFrom: { field: 'label', transform: 'slugify' },
    }),

    description: Field.textarea({
      label: 'Description',
      required: false,
      group: 'Identity',
    }),
  },

  validations: [
    {
      type: 'format',
      name: 'queue_name_shape',
      field: 'name',
      regex: QUEUE_NAME_PATTERN,
      severity: 'error',
      message:
        'The API name must start with a lowercase letter and use only lowercase letters, digits and underscores, ' +
        'such as after_sales. Records, assignment rules, approvals and sharing rules refer to the queue by it.',
    },
  ],

  indexes: [
    { fields: ['name'], unique: 'organization' },
  ],
});
