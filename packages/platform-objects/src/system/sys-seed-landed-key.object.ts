// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_seed_landed_key — which declared seed rows have landed in an
 * organization, one row per seed key (#31021).
 *
 * A seed is replayed long after its first load: on every single-tenant boot,
 * and per organization whenever a host replays the seed union (a package
 * upgrade that changes it). The create-only rule (`SeedSchema.mode`'s
 * `ignore` default) inserts every declared row it does not find, so a row a
 * person deleted came back at the next replay under a new id. This table is
 * what tells "never landed here" from "landed here and since removed": the
 * seed loader records the key of every keyed row it lands — inserted, updated
 * or matched — under the organization it seeds, and does not insert a
 * recorded key again once its row is gone. A key never recorded still lands,
 * so a row an upgrade adds to the seed is inserted, unless the organization
 * purged the sample data of its package (see the last kind of row below).
 *
 * Row identity: (organization_id, object_name, seed_key). `seed_key` is the
 * dataset's natural key — its `externalId` field names, each with the value
 * the loader matched the row by — JSON-encoded (`[["name","Acme"]]`), so a
 * composite key needs no separator byte and two datasets keyed on different
 * fields of one object never share a key. An `id` key is recorded under the
 * id the seed AUTHORED, not the per-organization id a replay may give the row
 * (#21665), so it reads the same in every organization.
 *
 * `record_id` (#47862) is the row the load CREATED for the key. With the audit log
 * it tells that row from one a person entered under the same key, or under the
 * same id, after the seed's own was deleted. A load that only matched a row writes none, and a load that
 * creates the row again writes the new id and its time. The sample-data purge, count and
 * listing of `@objectstack/cloud-connection` read it.
 *
 * One more kind of row (#47863): that the organization purged a package's
 * sample data. Its `object_name` is this object, for which no load records a
 * key, and its `seed_key` is `[["purged_package","<package id>"]]`. While it
 * stands, a load that honours the record inserts no row of that package, also
 * none that never landed. The purge writes it, and a deliberate re-seed that
 * put the rows back deletes it.
 *
 * Writer: `SeedLoaderService` (`@objectstack/metadata-protocol`)
 * alone, under the seed write context, on the loads that ask for this record
 * (`landedKeys`): the boot seed, the per-organization replay and the dev
 * hot-reload seeder of `@objectstack/runtime`'s AppPlugin, and the install,
 * upgrade, restart heal, reseed and per-organization replay of
 * `@objectstack/cloud-connection`'s install-local door. Internal state,
 * not a setting: ⛔ no data API, no settings key, no environment variable.
 *
 * Clearing it is never needed for a re-seed: the deliberate re-seed (the
 * `seed-replayer` service called with `{ reseed: true }`, or install-local's
 * sample-data reseed) inserts every
 * missing row whatever this table says and records them again, and a new
 * database starts with no rows. Deleting an organization deletes its rows.
 *
 * Lifecycle: **no `lifecycle` block on purpose** — durable. Reaping a row
 * would bring the seed row a person deleted back at the next replay.
 *
 * Registered by `PlatformObjectsPlugin` (`../plugin.ts`).
 *
 * @namespace sys
 */
export const SysSeedLandedKey = ObjectSchema.create({
  name: 'sys_seed_landed_key',
  label: 'Seed Landed Key',
  pluralLabel: 'Seed Landed Keys',
  icon: 'history',
  isSystem: true,
  managedBy: 'engine-owned',
  // Organization-owned: a key landed in one organization says nothing about
  // another. Who may read is object permission: the platform-only capability.
  requiredPermissions: ['manage_platform_settings'],
  description:
    'Which declared seed rows have landed in this organization, one row per seed key: a seed replay does not insert a recorded key again once its row is gone.',
  nameField: 'seed_key', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['object_name', 'seed_key', 'created_at'],

  fields: {
    id: Field.text({
      label: 'ID',
      readonly: true,
    }),

    object_name: Field.text({
      label: 'Object',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The seeded object the key belongs to.',
    }),

    seed_key: Field.textarea({
      label: 'Seed Key',
      required: true,
      readonly: true,
      description:
        'Identifies a row of the seed data: the fields it was matched by and their values, as JSON, for example `[["name","Acme"]]`.',
    }),

    record_id: Field.text({
      label: 'Record ID',
      required: false,
      readonly: true,
      maxLength: 255,
      description:
        'The record the seed data created for the key. Empty when a record with the same key was already there, and for records loaded before this was kept.',
    }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      readonly: true,
      // The organization's delete takes its record with it.
      deleteBehavior: 'cascade',
      description: 'The organization the seed row landed in. Deleting the organization deletes its rows.',
    }),

    created_at: Field.datetime({
      label: 'Landed At',
      readonly: true,
      description: 'When a load of seed data last created the record of this key in this organization, or first found it there.',
    }),
  },

  indexes: [
    // The loader's one access path: the keys of one object in one organization.
    { fields: ['organization_id', 'object_name'], unique: false },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    // Internal state — no data API at all. The seed loader reads and writes
    // it in process, under the seed write context.
    apiEnabled: false,
    apiMethods: [],
  },
});
