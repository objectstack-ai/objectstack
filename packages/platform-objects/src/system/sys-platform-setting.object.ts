// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_platform_setting — the settings cascade's GLOBAL rung (ADR-0131 D7).
 *
 * One row per `(namespace, key)` for the whole deployment: the value an
 * operator changes at runtime, in Setup, without a restart (mail transport, SMS
 * and storage providers, AI and knowledge endpoints, auth policy, the lifecycle
 * retention defaults). It used to be the `scope: 'global'` limb of `sys_setting`,
 * a tenant-scoped object, where the injected organization column only ever held
 * NULL and a walled posture hid it from every reader. ADR-0131 D7 moved it out:
 * the global rung leaves the tenant-scoped table, and a tenant-less object holds
 * only values an operator must change without a restart.
 *
 * It also holds a second kind of row that is not a rung of the cascade
 * (#40808): a value the platform records once for the whole deployment, under
 * a namespace that starts with `internal:` (today one row, `internal:auth` /
 * `api_key_policy_started_at`, the API-key policy start date). No settings
 * manifest can register that prefix, in any letter case, so the settings door
 * and Setup neither read nor write these rows.
 *
 * ## No organization column, governed by object permission
 *
 * `systemFields: { tenant: false }` — no writer attributes a row to an
 * organization. Two writers, both in `SettingsService` and under a system
 * context with a row that names no organization: `setMany` for a key whose
 * declared scope is `global`, and `recordOnce` for an `internal:` row, which it
 * inserts once and never overwrites. With no column there is no tenant wall, so who may read is
 * object permission (D7): the platform-only capability below. Every manifest
 * whose keys land here already requires the same capability to read or write
 * through the settings door, so the door and the table agree.
 *
 * ## Resolution
 *
 * `SettingsService` reads this object as the cascade's global rung and nothing
 * else does: env > global (this object) > tenant > user (`sys_setting`) >
 * manifest default. An `internal:` row is not on that path: only
 * `recordOnce` reads it back, and a plugin may serve the value as a setting's
 * declared default (the API-key policy start date is served that way). `sys_setting` no longer stores a global row, and the service
 * reads none from it — there is one source per rung.
 *
 * Encryption: as on `sys_setting`, a row with `encrypted = true` keeps the
 * `sys_secret` handle in `value_enc` and leaves `value` null. The handle's
 * ciphertext is bound to the settings producer's `(namespace, key)` (ADR-0128
 * D1), never to the holder object or an organization, so a handle moved here
 * from a `sys_setting` row opens unchanged.
 *
 * managedBy: 'engine-owned' — reads are open to the capability holder for a
 * diagnostic grid; every write flows through `SettingsService`.
 *
 * See ADR-0007 (Settings Manifest + K/V Store + Resolver) and ADR-0131 D7.
 *
 * @namespace sys
 */
export const SysPlatformSetting = ObjectSchema.create({
  name: 'sys_platform_setting',
  label: 'Platform Setting',
  pluralLabel: 'Platform Settings',
  icon: 'sliders',
  isSystem: true,
  managedBy: 'engine-owned',
  // [ADR-0131 D7] Deployment-level runtime settings: NO tenant column, and
  // reads are platform-only.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  description: 'Deployment-wide settings values: the global rung of the settings cascade.',
  displayNameField: 'key',
  nameField: 'key', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['namespace', 'key', 'updated_at'],

  fields: {
    id: Field.text({
      label: 'Setting ID',
      required: true,
      readonly: true,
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

    namespace: Field.text({
      label: 'Namespace',
      required: true,
      maxLength: 64,
      description: 'Manifest namespace (e.g. mail, storage, ai).',
    }),

    key: Field.text({
      label: 'Key',
      required: true,
      maxLength: 128,
      description: "The setting's name within its namespace.",
      // Drawn as the setting's label in the reader's language, not its key
      // (#41947): this field titles the row, so the audit log's Record column
      // reads "Fiscal year start" where the stored key is `fiscal_year_start`.
      // The face reads the row's `namespace`, so every list fetches it.
      widget: 'setting-ref',
      dependsOn: ['namespace'],
    }),

    value: Field.json({
      label: 'Value',
      description:
        "The setting's value, as JSON. Empty when “Encrypted” is on; the value is then in “Encrypted " +
        'Value”.',
    }),

    encrypted: Field.boolean({
      label: 'Encrypted',
      defaultValue: false,
      description: 'When on, the value is stored encrypted in “Encrypted Value” and “Value” stays empty.',
    }),

    locked: Field.boolean({
      label: 'Locked',
      defaultValue: false,
      description:
        'When true, tenant and user rows cannot override this value; writes against those scopes return 409.',
    }),

    locked_reason: Field.text({
      label: 'Lock Reason',
      description: 'Human-readable explanation surfaced in the UI tooltip when locked=true.',
    }),

    value_enc: Field.text({
      label: 'Encrypted Value',
      readonly: true,
      description: 'Points to the secret that holds the encrypted value. Set only when “Encrypted” is on.',
    }),

    updated_by: Field.lookup('sys_user', {
      label: 'Updated By',
      readonly: true,
      description: 'Last actor who wrote this row through the settings service.',
    }),
  },

  indexes: [
    // The row identity, and the read path: one value per key for the whole
    // deployment. Spelled `'global'` explicitly (ADR-0120 D1) — there is no
    // organization column to scope by, and both key parts are NOT NULL, so the
    // NULL-distinct hole `sys_setting`'s identity needed a runtime index for
    // does not exist here.
    { fields: ['namespace', 'key'], unique: 'global' },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    // Reads for a diagnostic grid; writes go through /api/settings/:namespace
    // so the resolver, the lock check and both audit ledgers run.
    apiMethods: ['get', 'list'],
  },
});
