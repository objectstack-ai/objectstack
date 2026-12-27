// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_write_receipt — one row per save made in a short write transaction
 * (#44543, ADR-0119 D4): it says whether the save was stored.
 *
 * The answer to a COMMIT can be lost. Then nobody knows whether the document is
 * there, and a person who presses Save again can create it twice. The row is
 * written inside the transaction of the save, so it is there exactly when the
 * save is. A caller that sends its own key (`Idempotency-Key`) gets one save per
 * key; a save without one uses a random key.
 *
 * - `done`: the save is stored. `result` names its records, without any value,
 *   so a later answer cannot show what the caller may no longer read.
 * - `void`: the outcome was asked for, and the save is not stored. The next
 *   save under the key turns the row into `done`.
 *
 * Row identity: `id` = a hash of the organization, the user and the caller's
 * key. The user is `ExecutionContext.userId`, the one the write is authorized
 * as: for an API key its owner, for an agent the person it acts for, for a
 * background agent run its service account. So two keys of one person share
 * their saves, and two people never do.
 *
 * Writer and reader: the driver alone (`@objectstack/driver-turso`), by SQL in
 * the transaction. No hook, no audit entry and no sharing rule sees a row.
 * Drivers with ordinary transactions write none. The table must exist before
 * the first save, since no table is made inside a transaction of this kind:
 * without it the driver declares no short transactions.
 *
 * Lifecycle: 7 days, longer than any client sends a save again. A lost row
 * loses only that protection, never a record.
 *
 * Registered by `PlatformObjectsPlugin` (`../plugin.ts`).
 *
 * @namespace sys
 */
export const SysWriteReceipt = ObjectSchema.create({
  name: 'sys_write_receipt',
  label: 'Write Receipt',
  pluralLabel: 'Write Receipts',
  icon: 'receipt',
  isSystem: true,
  managedBy: 'engine-owned',
  // [ADR-0131 D7] Deployment-level: NO tenant column. The organization is part
  // of the hash in `id`, and the driver that writes the row knows no other form
  // of it. Who may read is object permission: the platform-only capability.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  lifecycle: {
    class: 'transient',
    retention: { maxAge: '7d' },
  },
  description:
    'Whether a save was stored, one row per save: a save that is sent again under the same key is answered from it and not stored twice. '
    + 'The user in the key is the one the write is authorized as: the owner of an API key, the person an agent acts for.',
  nameField: 'id', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['state', 'created_at'],

  fields: {
    id: Field.text({
      label: 'ID',
      readonly: true,
      description: 'With a key of the caller: a hash of the organization, the user and that key. Otherwise a random id.',
    }),

    state: Field.select(
      [
        { label: 'Stored', value: 'done' },
        { label: 'Not stored', value: 'void' },
      ],
      {
        label: 'State',
        required: true,
        readonly: true,
        description: 'Whether the save was stored.',
      },
    ),

    fingerprint: Field.text({
      label: 'Fingerprint',
      readonly: true,
      maxLength: 64,
      description: 'A hash of what was sent. The same key with other content is refused.',
    }),

    result: Field.textarea({
      label: 'Result',
      readonly: true,
      description: 'The records the save wrote, by object, id and action, as JSON. No field values.',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      readonly: true,
      description: 'When this row was written.',
    }),
  },

  indexes: [
    // The retention sweep's one access path.
    { fields: ['created_at'], unique: false },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    // Internal state — no data API at all.
    apiEnabled: false,
    apiMethods: [],
  },
});
