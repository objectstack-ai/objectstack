// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_migration — Deployment-level data-migration flags (#3617)
 *
 * One row per DATA migration (row rewrites — distinct from the DDL ChangeSet
 * surface `os migrate plan/apply` covers), recording whether THIS deployment
 * has run it and whether its self-check passed. ObjectStack is a development
 * platform: every deployment upgrades on its own schedule and its data is
 * observable only by itself, so "the migration is done" can never be inferred
 * from the installed version — it is evidence each deployment produces by
 * running `os migrate <migration>` against its own database.
 *
 * Consumers gate on the row rather than the version, and WHICH predicate they
 * gate on depends on what they are about to do (#4797):
 *
 *  - recoverable behaviour — the strict media value-shape default (#3438),
 *    tombstoning a released file into its grace window (#3459 PR-5b) — reads
 *    `isDataMigrationFlagVerified` (verified_at set AND blocking = 0);
 *  - irreversible behaviour — the reap guard's byte delete — reads
 *    `authorisesIrreversibleAction`, which additionally requires that no
 *    deviation has been observed since the certificate was earned.
 *
 * No row / failed self-check → consumers stay in their safe legacy posture:
 * files are retained forever, lax values keep warning. Fail toward retention,
 * per deployment.
 *
 * Writes flow through `recordDataMigrationRun` (system context, from the
 * migration commands) — the API surface is read-only diagnostics. Two other
 * writers exist, both narrow: the engine's admit path, which sets
 * `deviation_observed_at` and nothing else (#4797), and the #8686 seed-tenancy
 * repair, which records its own applied runs from a boot hook against the
 * `@objectstack/spec/system` row contract rather than through the helper above
 * (#9451 — `metadata-protocol` must not take a dependency on this package).
 * That row gates nothing: it is a receipt an operator reads, so it carries
 * `verified_at: null` and `blocking: 0` by construction.
 *
 * Registered by `PlatformObjectsPlugin` (`./plugin.ts`) — the ledger is
 * platform infrastructure, present on every kernel that composes the platform
 * objects, not owned by any one consuming service (#4243; it was originally
 * registered by its first consumer, `@objectstack/service-storage`, until the
 * storage-independent consumers of #4215/#4235 arrived). The row contract
 * lives in `@objectstack/spec/system` (`DataMigrationFlagSchema`) so any
 * package can read flags without depending on this one.
 *
 * @namespace sys
 */
export const SysMigration = ObjectSchema.create({
  name: 'sys_migration',
  label: 'Data Migration',
  pluralLabel: 'Data Migrations',
  icon: 'database',
  isSystem: true,
  managedBy: 'engine-owned',
  // [ADR-0131 D7] Deployment-level state: NO tenant column. Every writer
  // (`migration-flag.ts`, the engine's lax-deviation and boot-admission
  // revocation writes, the seed-tenancy, membership and flow-credential
  // receipts) writes under a system context, and the row contract
  // (`DataMigrationFlagSchema`) has no organization field to carry. Who may
  // read is object permission (D7): the platform-only capability below.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  description: 'Deployment-level data-migration flags: which gated data migrations ran here and whether their self-check passed.',
  nameField: 'id', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['id', 'blocking', 'verified_at', 'last_run_at'],

  fields: {
    // ⛔ No `maxLength` here. `id` is a builtin column the platform emits
    // itself (`table.string('id').primary()` — varchar(255)), so the DDL
    // discards a declared width; and `validateRecord` skips `id` by name on
    // both the insert and the update path, so it never binds at write time
    // either. The `maxLength: 128` this field used to carry was inert in
    // every seam and disagreed with the column it described — the one honest
    // line in the #12015 corpus (#12131). The 44 sibling system objects
    // declare no width on `id`; this one now matches them.
    id: Field.text({
      label: 'Migration ID',
      required: true,
      readonly: true,
      description: 'Well-known migration id (e.g. adr-0104-file-references). One row per migration.',
    }),

    last_run_at: Field.datetime({
      label: 'Last Run At',
      required: true,
      readonly: true,
      description: 'When this migration last completed a gated (apply-mode) run on this deployment.',
    }),

    verified_at: Field.datetime({
      label: 'Verified At',
      readonly: true,
      description:
        'When the self-check last PASSED. Null until it does, and cleared again by a later failing ' +
        'run — a regression closes the gate. Consumers require this to be set AND blocking = 0.',
    }),

    applied_at: Field.datetime({
      label: 'Applied At',
      readonly: true,
      description: 'When the backfill last ran in apply mode (writes enabled).',
    }),

    blocking: Field.number({
      label: 'Blocking Discrepancies',
      required: true,
      readonly: true,
      description: 'Blocking discrepancies reported by the last self-check. The gate requires 0.',
    }),

    advisory: Field.number({
      label: 'Advisory Findings',
      readonly: true,
      description:
        'Advisory findings from the last run (external URLs, stale owners, …) — cost storage or ' +
        'need a modelling decision, never block the gate.',
    }),

    details: Field.text({
      label: 'Details (JSON)',
      readonly: true,
      description: 'JSON-encoded counts from the last run, for diagnostics.',
    }),

    deviation_observed_at: Field.datetime({
      label: 'Deviation Observed At',
      readonly: true,
      description:
        'When this deployment first let in, since the last run that writes changes, a value that its own ' +
        'verified rules reject, because an override (`OS_ALLOW_LAX_*`) was on. From then on, file contents ' +
        'are no longer deleted for good; checks and deletion marks continue, and “Verified At” is kept. ' +
        'Cleared by the next run that writes changes.',
    }),

    deviation_detail: Field.text({
      label: 'Deviation Detail (JSON)',
      readonly: true,
      description:
        'The first value behind “Deviation Observed At”, as JSON: its object, field and type, and what was ' +
        'wrong with it. Use it to find the value that stopped the final deletion.',
    }),

    columns_moved_at: Field.datetime({
      label: 'Columns Moved At',
      readonly: true,
      description:
        'When this deployment last finished moving the columns of this migration: giving them their new ' +
        'type and rewriting their values in the new format. “Applied At” and “Verified At” do not cover ' +
        'this step; both can be set while the values are still in the old format. Empty means exactly that. ' +
        'It is a normal state, not an error.',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      readonly: true,
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      readonly: true,
    }),
  },

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    // Diagnostic read surface only — writes go through recordDataMigrationRun
    // (system context) so the gate cannot be flipped by hand from the API.
    apiMethods: ['get', 'list'],
  },
});
