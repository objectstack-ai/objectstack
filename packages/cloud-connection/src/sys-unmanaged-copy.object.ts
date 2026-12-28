// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_unmanaged_copy — [#40004] the install-local door's record of the
 * unmanaged copies it made, one row per base, kept in the environment's own
 * database so every replica, and the same environment after a redeploy, reads
 * the same record (`UnmanagedCopyRecord`,
 * `marketplace-install-local-unmanaged-copies.ts`).
 *
 * Why the database: the record used to be one JSON file per base under the
 * door's ledger directory. A hosted environment's ledger directory is the
 * container's temporary directory, so a redeploy dropped every record and a
 * replica that did not make the copy never had one: the marketplace listing
 * then offered Install for a package the environment holds as a copy, and that
 * install could only be refused. The database is what every replica already
 * shares and what survives the container, as `sys_cloud_binding_credential`
 * is for the binding credential. A runtime whose data engine does not hold
 * this object (no `manifest` service to register it through) keeps the file.
 *
 * What a row says, and what it does not: only that this door made the copy of
 * `source_package_id` into `base_id`. Whether the copy is still held is
 * answered against the base's own row in the package store
 * (`instance_version` / `instance_created_at`, its `version` and
 * `created_at` when the copy landed), so a later base under the same id never
 * inherits the record.
 *
 * Writers and readers: `MarketplaceInstallLocalPlugin` alone, under a system
 * context. No generic data door: the object is closed below.
 *
 * @namespace sys
 */
export const SysUnmanagedCopy = ObjectSchema.create({
  name: 'sys_unmanaged_copy',
  label: 'Unmanaged Copy',
  pluralLabel: 'Unmanaged Copies',
  icon: 'copy',
  isSystem: true,
  managedBy: 'engine-owned',
  // Environment-level: a package base is the environment's, whichever
  // organization installed it, so the row carries no organization column.
  systemFields: { tenant: false },
  // ADR-0066 secure-by-default: the record decides what the sample-data purge
  // may reach, so it is not covered by the wildcard grant. Only the install-local
  // plugin reads and writes it, under a system context.
  access: { default: 'private' },
  description:
    'The marketplace packages this environment installed as an unmanaged copy, one row per copy base, kept where every replica reads it.',
  displayNameField: 'base_id',
  nameField: 'base_id', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['base_id', 'source_package_id', 'copied_at'],

  fields: {
    base_id: Field.text({
      label: 'Base',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The package id of the copy: the environment base the copied metadata lives in.',
    }),

    source_package_id: Field.text({
      label: 'Copied From',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The manifest id of the marketplace package the copy was made from.',
    }),

    source_version: Field.text({
      label: 'Copied Version',
      readonly: true,
      maxLength: 255,
      description: 'The version of the package the copy was made from, when the copy stated one.',
    }),

    seeded: Field.boolean({
      label: 'With Sample Data',
      readonly: true,
      description: 'Whether the copy took the package\'s sample data.',
    }),

    copied_at: Field.text({
      label: 'Copied At',
      required: true,
      readonly: true,
      maxLength: 64,
      description: 'When the copy landed (ISO 8601).',
    }),

    copied_by: Field.text({
      label: 'Copied By',
      readonly: true,
      maxLength: 255,
      description: 'The user id of the installer, when the request named one.',
    }),

    instance_version: Field.text({
      label: 'Base Row Version',
      readonly: true,
      maxLength: 255,
      description: 'The version of the base\'s package-store row when the copy landed.',
    }),

    instance_created_at: Field.text({
      label: 'Base Row Created At',
      readonly: true,
      maxLength: 64,
      description:
        'When the base package was created, read from the package store at the time of the copy. A base ' +
        'created later under the same ID has a different time.',
    }),
  },

  indexes: [
    // One record per base — the write's upsert key.
    { fields: ['base_id'], unique: 'global' },
  ],

  enable: {
    // Engine-owned: no generic data door at all.
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: false,
    apiMethods: [],
  },
});
