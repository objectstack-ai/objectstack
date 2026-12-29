// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_metadata_history — Metadata Version History / Event Log
 *
 * Append-only durable log of every overlay change made through
 * `SysMetadataRepository.put` / `delete` (ADR-0008 §10 M1). Each row is a
 * single event in the environment's event log; rows are NEVER
 * mutated after insertion. The legacy `DatabaseLoader` writes the same
 * shape from its own put/restore code paths.
 *
 * ─────────────────────────────────────────────────────────────────────
 *  Key design points (ADR-0008 §0 amendment + M1):
 *
 *  • Keyed by `(type, name)` only — `environment_id` was removed in the
 *    branch/project-removal amendment, and `organization_id` with ADR-0131
 *    D6 (the overlay axis is the environment's; C7b retired the column).
 *    The original `metadata_id` column (a downgraded plain-text version of
 *    the old `sys_metadata.id` FK) was removed in the M1 follow-up — joins
 *    go through `(type, name, version)` exclusively.
 *
 *  • `event_seq` is the environment's monotonic event-log cursor.
 *    Producers compute `MAX(event_seq) + 1` in the same unit of work as the
 *    parent `sys_metadata` write, which is a transaction only where the
 *    connection gives one: remote Turso gives none (ADR-0119 D1), so two
 *    concurrent producers can derive the same number. The unique
 *    `(event_seq)` index below refuses the second; `SysMetadataRepository`
 *    then derives the number again, or undoes its parent write and says so.
 *
 *  • `version` is the per-(type,name) lineage counter. Producers compute
 *    `MAX(version) + 1 WHERE type = T AND name = N` so delete + recreate
 *    continues incrementing instead of restarting at 1.
 *
 *  • `package_id` names whose row a snapshot of a type stored per
 *    `(package, name)` was taken of (ADR-0150 D3/D4): a package, or the
 *    `sys_metadata` mark for the environment's package-less row. Such a
 *    type's `version` is numbered per name across its rows, so the unique
 *    `(type, name, version)` holds. [#40349] So does a snapshot of the two
 *    extension types stored one row per writing package (`object_extension`,
 *    `picklist_extension`), with the row's package and never the mark. NULL
 *    means "not attributed", never the environment: every other type's row,
 *    and such a type's row written before a writer recorded the column.
 *
 *  • `metadata` / `checksum` are nullable — DELETE rows have no body or
 *    hash. Readers must tolerate null on both columns.
 *
 *  • `source` records the write path that produced the row — an open
 *    label its writer stamps, not an enum of authoring surfaces
 *    ('protocol.saveMetaItem', 'migrate-stored', 'sys-metadata-repo', …)
 *    — and feeds MetadataEvent.source on history() reads.
 *
 *  Indexes are purpose-built for the two dominant read patterns:
 *    1. per-item history view      → `(type, name, version)`
 *    2. environment event replay   → `(event_seq)`
 * ─────────────────────────────────────────────────────────────────────
 */
export const SysMetadataHistoryObject = ObjectSchema.create({
  name: 'sys_metadata_history',
  label: 'Metadata History',
  pluralLabel: 'Metadata History',
  icon: 'history',
  isSystem: true,
  managedBy: 'engine-owned',
  description: 'Durable event log of metadata overlay changes (environment-wide, append-only)',

  fields: {
    /** Primary Key (UUID) */
    id: Field.text({
      label: 'ID',
      required: true,
      readonly: true,
    }),

    /** Per-org monotonic event sequence (durable cursor for replay). */
    event_seq: Field.number({
      label: 'Event Seq',
      required: true,
      readonly: true,
      description: 'Per-organization monotonic event log cursor.',
    }),

    /** Machine name (denormalized for easier querying) */
    name: Field.text({
      label: 'Name',
      required: true,
      searchable: true,
      readonly: true,
      maxLength: 255,
    }),

    /** Metadata type (denormalized for easier querying) */
    type: Field.text({
      label: 'Metadata Type',
      required: true,
      searchable: true,
      readonly: true,
      maxLength: 100,
    }),

    /** Per-(org,type,name) lineage counter at this snapshot. */
    version: Field.number({
      label: 'Version',
      required: true,
      readonly: true,
    }),

    /**
     * [ADR-0150 D3/D4] The package whose row this snapshot was taken of, for a
     * type stored per `(package, name)` (`PACKAGE_SLOTTED_STORE_TYPES`,
     * `@objectstack/metadata`): its versions are numbered per name across the
     * packages' rows, so this column, not the version, says whose version it is.
     * A package-less row's snapshot carries the `sys_metadata` mark.
     * [#40349] A snapshot of an `object_extension` or `picklist_extension` row
     * (stored one row per writing package under the target's name, versions
     * numbered across them) carries the row's package too, written by
     * `SysMetadataRepository` since that change; such a row is always bound to
     * a package, so it never carries the mark. [#42948] A snapshot of a
     * `dashboard`, `report`, `app`, `page`, `hook`, `book` or `analytics_cube`
     * row written by `SysMetadataRepository` since that change carries the
     * row's package, or the mark, as a by-package type's does
     * (`PACKAGE_ADDRESSED_HISTORY_META_TYPES`, `@objectstack/spec/api`), and
     * so does a snapshot of a row of each type that joined that list later:
     * [#43568] `doc`, and [#43742] `view`, `form`, `datasource`, `seed`,
     * `translation`, `position` and `external_catalog`.
     * NULL means "not attributed",
     * never the environment: every other type's row, and such a type's row
     * written before the column existed, or before [#32905]
     * `SysMetadataRepository` (the `/meta` doors) recorded it as
     * `DatabaseLoader` does. Such a row is read as the package its stored
     * body names (its `_packageId` stamp), if it names one, and else as
     * attributed to none (`historyRowAttribution`, `@objectstack/metadata`):
     * the version of the name's one row slot, whichever package or the
     * environment holds it, and of no slot while several hold the name.
     * Nullable: adding it rewrites no row.
     */
    package_id: Field.text({
      label: 'Package ID',
      required: false,
      readonly: true,
      maxLength: 255,
    }),

    /** Type of operation that created this history entry */
    operation_type: Field.select(['create', 'update', 'publish', 'revert', 'delete'], {
      label: 'Operation Type',
      required: true,
      readonly: true,
    }),

    /**
     * Historical metadata snapshot (JSON payload).
     * Null for `operation_type = 'delete'` — the row carries no body.
     */
    metadata: Field.textarea({
      label: 'Metadata',
      required: false,
      readonly: true,
      description: 'JSON-serialized metadata snapshot at this version (null for deletes).',
      // More than MySQL's TEXT holds (64 KB), so the column is LONGTEXT there.
      maxLength: 1_073_741_823,
    }),

    /** SHA-256 checksum of metadata content (null for deletes). */
    checksum: Field.text({
      label: 'Checksum',
      required: false,
      readonly: true,
      maxLength: 80,
    }),

    /** Checksum of the previous version (null for the first event). */
    previous_checksum: Field.text({
      label: 'Previous Checksum',
      required: false,
      readonly: true,
      maxLength: 80,
    }),

    /** Human-readable description of changes (= MetadataEvent.message). */
    change_note: Field.textarea({
      label: 'Change Note',
      required: false,
      readonly: true,
      description: 'Description of what changed in this version.',
    }),

    /**
     * The write path that produced the event (= MetadataEvent.source): an
     * open label its writer stamps, not an enum of authoring surfaces.
     * `SysMetadataRepository` stamps the caller's label or its own default
     * — 'sys-metadata-repo' (put / delete), 'sys-metadata-repo.publish'
     * (promoteDraft), 'sys-metadata-repo.revert' (restoreVersion). The
     * protocol names its method ('protocol.saveMetaItem',
     * 'protocol.publishMetaItem', 'protocol.deleteMetaItem',
     * 'protocol.rollbackMetaItem', 'protocol.revertCommit'); a stored-row
     * rewrite passes 'migrate-stored'; `@objectstack/metadata`'s
     * DatabaseLoader writes 'database-loader'. history() reads pass the
     * stored value through and answer 'sys-metadata-repo' for a row that
     * stored none.
     */
    source: Field.text({
      label: 'Source',
      required: false,
      readonly: true,
      maxLength: 64,
    }),

    /**
     * User who made this change (= MetadataEvent.actor).
     *
     * NULL when the write had no human actor — a system-initiated write
     * (boot metadata sync, a data migration, a scheduled job). #4556: this
     * column used to receive the sentinel STRING `'system'`, which is not
     * any `sys_user` id, so a lookup column declared as a foreign key held
     * a value no join could ever resolve. NULL is the standard expression
     * of "no link" and is what `deleteBehavior: 'set_null'` already means
     * here, so the declared type and the stored value now agree.
     */
    recorded_by: Field.lookup('sys_user', {
      label: 'Recorded By',
      required: false,
      readonly: true,
      description:
        'User who made this change. NULL = system-initiated (boot sync, migration, scheduled job) — never a sentinel string.',
    }),

    /** When was this version recorded */
    recorded_at: Field.datetime({
      label: 'Recorded At',
      required: true,
      readonly: true,
    }),
  },

  // [ADR-0131 D6/D7, C7b] Tenant-less, like the overlays it records: the
  // declared organization column is retired (ADR-0087 semantic entry
  // 18.sys-metadata-history-organization-column-retired), and `systemFields.tenant: false`
  // keeps the engine from injecting one back. The v18 ceremony
  // (`os migrate organization-ownership --apply`) drops the physical column.
  systemFields: { tenant: false },
  // [ADR-0131 D7, the #22107 precedent] With no organization column there is
  // no tenant wall, and a walled deployment's `organization_admin` holds a
  // `'*'` grant — so without an object-level gate the generic data door would
  // serve every organization's rows of this table (every item version body). D7 governs it by
  // object permission: `studio.access`, platform-scoped (no tenant
  // administrator holds it by role) and admitted by every door that serves
  // this table's trail (`/meta/:type/:name/history`, `/audit` and `/diff` admit
  // it beside `manage_metadata`; `/packages/:id/commits` admits it alone).
  // `requiredPermissions` is an AND-gate, so it names the one capability all
  // of those doors admit — and not `setup.access`, which organization admins
  // DO hold (plugin-security's `PLATFORM_ADMIN_ONLY_CAPABILITIES` excludes it
  // on purpose). [#23546] None of those doors admits `setup.access` either, so
  // the data door and the trail doors refuse an organization admin alike.
  // Platform code reads under the system context, which the gate does not stop.
  requiredPermissions: ['studio.access'],

  indexes: [
    // The environment's event cursor and each item's lineage are unique
    // environment-wide. Organization-layer history kept its own per-org
    // sequences, so a legacy database holds duplicates on both keys, and a
    // boot cannot build either index until the v18 ceremony has made them
    // unique (a unique index that meets duplicates is logged and skipped).
    { fields: ['event_seq'], unique: 'global' },
    { fields: ['type', 'name', 'version'], unique: 'global' },
    { fields: ['type', 'name', 'recorded_at'] },
    // ADR-0009: getByHash() lookup — execution-pinned types resolve a
    // historical body by content hash via this index.
    { fields: ['type', 'name', 'checksum'] },
    { fields: ['type', 'name'] },
    { fields: ['recorded_at'] },
    { fields: ['operation_type'] },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    apiMethods: ['get', 'list'],
  },
});
