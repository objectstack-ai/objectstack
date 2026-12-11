// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_queue_member — one member specification of an organization's queue
 * (ADR-0142 D1/D2).
 *
 * A row names a set of people the way a sharing rule's recipient does — a
 * user, a team, a position, one business unit, or a unit and every unit below
 * it — and the ownership-queue service expands the union of a queue's rows,
 * de-duplicated and ordered by user id, in the queue's organization. The
 * members of a DECLARED queue are positions only, named in its declaration; an
 * organization adds users, teams and units to a declared queue here too, under
 * the declared queue's name.
 *
 * `field` and `queue` are not member kinds: a field names people per record,
 * and a queue does not contain queues.
 *
 * @namespace sys
 */
export const SysQueueMember = ObjectSchema.create({
  name: 'sys_queue_member',
  label: 'Queue Member',
  pluralLabel: 'Queue Members',
  icon: 'users',
  color: 'orange',
  isSystem: true,
  managedBy: 'config',
  description: 'Who belongs to a queue: a user, a team, a position or a business unit.',
  displayNameField: 'queue',
  nameField: 'queue',
  highlightFields: ['queue', 'recipient_type', 'recipient_id'],

  listViews: {
    by_queue: {
      type: 'grid',
      name: 'by_queue',
      label: 'By Queue',
      data: { provider: 'object', object: 'sys_queue_member' },
      columns: ['queue', 'recipient_type', 'recipient_id', 'updated_at'],
      sort: [{ field: 'queue', order: 'asc' }],
      pagination: { pageSize: 100 },
      // [#39047] Says what a row here means on a first visit.
      emptyState: {
        title: 'No queue members yet',
        message:
          'Each row puts a user, a team, a position or a business unit into a queue; its people can then see, edit and take the records waiting there. Create a queue first.',
      },
    },
  },

  fields: {
    // `queue-ref`: the console offers the queues by label, from both of a
    // queue's sources (a package's declared queue and the organization's own
    // `sys_queue` row, ADR-0142 D7), and stores the machine name, so the
    // column stays a text name and takes every value it took before. The
    // list and the record page name the stored queue by its label. A console
    // without the widget draws the text input.
    queue: Field.text({
      label: 'Queue',
      required: true,
      maxLength: 100,
      widget: 'queue-ref',
      description: 'The name of the queue this member belongs to.',
      group: 'Queue',
    }),

    // [ADR-0150 D8 row R6] The package that holds the declared queue `queue`
    // names, beside the name (ADR-0126 §4: two facts, two columns). Backfilled
    // at boot from the queue's one package holder
    // (`stored-declaration-package-backfill.ts`); empty for an organization's
    // own queue and for a name no single package holds. Position recipients
    // stay bare (ADR-0150 D7). Nothing reads it yet and no writer stamps it.
    // Width: the package-id class (`sys_metadata.package_id`).
    queue_package: Field.text({
      label: 'Queue Package',
      required: false,
      readonly: true,
      maxLength: 255,
      description: 'The app the queue comes from. Filled in by the platform; empty for queues created here.',
      group: 'Queue',
    }),

    recipient_type: Field.select({
      options: [
        { value: 'user', label: 'User' },
        { value: 'team', label: 'Team' },
        { value: 'position', label: 'Position' },
        { value: 'business_unit', label: 'Business unit' },
        { value: 'unit_and_subordinates', label: 'Business unit and subordinates' },
      ],
      label: 'Member Type',
      required: true,
      defaultValue: 'position',
      description:
        'What kind of member this is. A team, position or business unit makes everyone in it a member. ' +
        '"Business unit and subordinates" also covers every unit below the one you pick.',
      group: 'Member',
    }),

    recipient_id: Field.text({
      label: 'Member',
      required: true,
      maxLength: 200,
      widget: 'recipient-picker',
      dependsOn: ['recipient_type'],
      description: 'The specific user, team, position or business unit.',
      group: 'Member',
    }),
  },

  indexes: [
    { fields: ['queue'] },
    { fields: ['recipient_type', 'recipient_id'] },
    { fields: ['queue', 'recipient_type', 'recipient_id'], unique: 'organization' },
  ],
});
