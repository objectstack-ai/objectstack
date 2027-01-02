// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_package_record — [#48201] what this deployment decided about a package
 * while it was running, one row per package id: the install record of a package
 * installed through the install-local door, and whether somebody switched the
 * package off. Kept in the environment's own database so every replica, and a
 * replica whose disk is new, starts with the same packages.
 *
 * Why the database: both facts used to be files under `OS_HOME`
 * (`installed-packages/`, `package-state/`), on one replica's disk. A package
 * change is made on one replica in a maintenance window, and the replicas that
 * start afterwards each read their own disk; on Kubernetes, where that disk is
 * new at every start, the installed app was gone. The database is what every
 * replica already shares and what survives the container.
 *
 * Used when the default database is a database server
 * (`databaseIsShared`, `package-records.ts`), with one replica too: the window
 * the change is made in runs one replica. On a local database file the files
 * stay the store and this table stays empty.
 *
 * Why not `sys_packages`: its rows are registered by the package service as
 * packages of the environment. An install record is replayed later, by the
 * install door, as a marketplace install with its own conversion, handshake and
 * sample-data marks; a row there would register the package a second time
 * without them.
 *
 * Writers: `MarketplaceInstallLocalPlugin` (the `install_` fields) and the
 * shared package-state store (`switched`), each leaving the other's fields
 * alone, under a system context. No generic data door: the object is closed
 * below. A record is never deleted by them: a removed package keeps its row,
 * so an older file on another replica's disk cannot bring it back.
 *
 * @namespace sys
 */

/**
 * The most characters an install record may hold. A package body is refused
 * above 32 MiB (`MAX_INSTALL_BODY_BYTES`), and the record is that body written
 * with indentation beside its own few fields. Declared because MySQL's `TEXT`
 * holds 64 KB: a declared length above it makes the column `LONGTEXT`. On MySQL
 * the server's `max_allowed_packet` (64 MB unless it was changed) is the lower
 * limit: a larger install is refused by the database, and the door says so.
 */
export const PACKAGE_INSTALL_RECORD_MAX_CHARS = 128 * 1024 * 1024;

export const SysPackageRecord = ObjectSchema.create({
  name: 'sys_package_record',
  label: 'Package Record',
  pluralLabel: 'Package Records',
  icon: 'package',
  isSystem: true,
  managedBy: 'engine-owned',
  // Environment-level: an installed package is the environment's, whichever
  // organization installed it, so the row carries no organization column.
  systemFields: { tenant: false },
  // ADR-0066 secure-by-default: an install record holds the whole package body,
  // so it is not covered by the wildcard grant. Only the two writers above read
  // it, under a system context.
  access: { default: 'private' },
  description:
    'The packages installed on this deployment while it was running, and the packages somebody switched off, kept where every replica reads them when it starts.',
  displayNameField: 'package_id',
  nameField: 'package_id', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['package_id', 'install_state', 'switched'],

  fields: {
    package_id: Field.text({
      label: 'Package',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The package id the record is about.',
    }),

    install_state: Field.select(
      [
        { label: 'Installed', value: 'installed' },
        { label: 'Removed', value: 'removed' },
      ],
      {
        label: 'Install State',
        readonly: true,
        description: 'Whether the package is installed or was removed. Empty for a package that did not come from an install.',
      },
    ),

    install_record: Field.textarea({
      label: 'Install Record',
      readonly: true,
      maxLength: PACKAGE_INSTALL_RECORD_MAX_CHARS,
      description: 'The installed package and how it was installed, as JSON. Empty once the package is removed.',
    }),

    install_digest: Field.text({
      label: 'Install Record Digest',
      readonly: true,
      maxLength: 64,
      description: 'SHA-256 of the install record, so a replica reads the record again only when it changed.',
    }),

    earlier_digests: Field.text({
      label: 'Earlier Record Digests',
      readonly: true,
      maxLength: 6500,
      description: 'SHA-256 of the install records this row held before, oldest first. A file with one of them is an old copy.',
    }),

    switched: Field.select(
      [
        { label: 'On', value: 'on' },
        { label: 'Off', value: 'off' },
      ],
      {
        label: 'Switched',
        readonly: true,
        description: 'The last choice somebody made for the package. Empty when nobody switched it: it is then on.',
      },
    ),
  },

  indexes: [
    // One record per package — both writers' upsert key.
    { fields: ['package_id'], unique: 'global' },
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
