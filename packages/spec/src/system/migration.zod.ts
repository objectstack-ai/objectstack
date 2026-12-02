// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Migration protocol — the two kinds of migration, kept apart on purpose.
 *
 * A **schema migration** (`ChangeSet` + its atomic operations) reshapes the
 * physical database to match metadata: add a field, change a type, create an
 * object, run SQL. It is derivable from the metadata and applied by
 * `os migrate plan` / `os migrate apply`.
 *
 * A **data migration** rewrites the rows themselves, and whether it is done is
 * a property of ONE DEPLOYMENT's database rather than of the installed code
 * version — so it cannot be expressed as a ChangeSet, and its completion cannot
 * be inferred from a release. `DataMigrationFlag` is the per-deployment record
 * that one ran here and its self-check passed; consumers that would act
 * irreversibly on migrated data gate on the flag instead of the version.
 */

import { z } from 'zod';
import { FieldSchema } from '../data/field.zod';
import { ObjectSchema } from '../data/object.zod';

// --- Atomic Operations ---

import { lazySchema } from '../shared/lazy-schema';
export const AddFieldOperation = z.object({
  type: z.literal('add_field'),
  objectName: z.string().describe('Target object name'),
  fieldName: z.string().describe('Name of the field to add'),
  field: FieldSchema.describe('Full field definition to add')
}).describe('Add a new field to an existing object');

export const ModifyFieldOperation = z.object({
  type: z.literal('modify_field'),
  objectName: z.string().describe('Target object name'),
  fieldName: z.string().describe('Name of the field to modify'),
  changes: z.record(z.string(), z.unknown()).describe('Partial field definition updates')
}).describe('Modify properties of an existing field');
export type ModifyFieldOperation = z.input<typeof ModifyFieldOperation>;

export const RemoveFieldOperation = z.object({
  type: z.literal('remove_field'),
  objectName: z.string().describe('Target object name'),
  fieldName: z.string().describe('Name of the field to remove')
}).describe('Remove a field from an existing object');
export type RemoveFieldOperation = z.input<typeof RemoveFieldOperation>;

export const CreateObjectOperation = z.object({
  type: z.literal('create_object'),
  object: ObjectSchema.describe('Full object definition to create')
}).describe('Create a new object');

export const RenameObjectOperation = z.object({
  type: z.literal('rename_object'),
  oldName: z.string().describe('Current object name'),
  newName: z.string().describe('New object name')
}).describe('Rename an existing object');
export type RenameObjectOperation = z.input<typeof RenameObjectOperation>;

export const DeleteObjectOperation = z.object({
  type: z.literal('delete_object'),
  objectName: z.string().describe('Name of the object to delete')
}).describe('Delete an existing object');
export type DeleteObjectOperation = z.input<typeof DeleteObjectOperation>;

export const ExecuteSqlOperation = z.object({
  type: z.literal('execute_sql'),
  sql: z.string().describe('Raw SQL statement to execute'),
  description: z.string().optional().describe('Human-readable description of the SQL')
}).describe('Execute a raw SQL statement');
export type ExecuteSqlOperation = z.input<typeof ExecuteSqlOperation>;

// Union of all possible operations
export const MigrationOperationSchema = lazySchema(() => z.discriminatedUnion('type', [
  AddFieldOperation,
  ModifyFieldOperation,
  RemoveFieldOperation,
  CreateObjectOperation,
  RenameObjectOperation,
  DeleteObjectOperation,
  ExecuteSqlOperation
]));

// --- Migration & ChangeSet ---

export const MigrationDependencySchema = lazySchema(() => z.object({
  migrationId: z.string().describe('ID of the migration this depends on'),
  package: z.string().optional().describe('Package that owns the dependency migration')
}).describe('Dependency reference to another migration that must run first'));
export type MigrationDependency = z.input<typeof MigrationDependencySchema>;

export const ChangeSetSchema = lazySchema(() => z.object({
  id: z.string().uuid().describe('Unique identifier for this change set'),
  name: z.string().describe('Human readable name for the migration'),
  description: z.string().optional().describe('Detailed description of what this migration does'),
  author: z.string().optional().describe('Author who created this migration'),
  createdAt: z.string().datetime().optional().describe('ISO 8601 timestamp when the migration was created'),
  
  // Dependencies ensure migrations run in order
  dependencies: z.array(MigrationDependencySchema).optional().describe('Migrations that must run before this one'),
  
  // The actual atomic operations
  operations: z.array(MigrationOperationSchema).describe('Ordered list of atomic migration operations'),
  
  // Rollback operations (AI should generate these too)
  rollback: z.array(MigrationOperationSchema).optional().describe('Operations to reverse this migration')
}).describe('A versioned set of atomic schema migration operations'));

export type ChangeSet = z.input<typeof ChangeSetSchema>;
/** Post-parse shape of {@link ChangeSet} — defaults applied, transforms run (ADR-0122). */
export type ChangeSetParsed = z.infer<typeof ChangeSetSchema>;
export type MigrationOperation = z.input<typeof MigrationOperationSchema>;
/** Post-parse shape of {@link MigrationOperation} — defaults applied, transforms run (ADR-0122). */
export type MigrationOperationParsed = z.infer<typeof MigrationOperationSchema>;

// --- Deployment-level data-migration flags (#3617) ---
//
// A ChangeSet above describes SCHEMA work (DDL). A data migration is different:
// it rewrites rows, and whether it has been completed — and shown correct — is
// a property of ONE DEPLOYMENT's database, not of the installed code version.
// ObjectStack is a development platform: third-party deployments upgrade on
// their own schedule and their data is not observable by anyone else, so no
// release-side observation window can vouch for them. The evidence has to be
// produced by each deployment itself.
//
// The flag row below is that evidence. `os migrate <migration>` runs the
// migration's backfill, runs its self-check, and only a passing self-check
// records `verified_at`. Consumers that would act irreversibly on migrated
// data (e.g. the sys_file reap for ADR-0104 D3, or a strict value-shape
// default) gate on the flag — NOT on the platform version — so upgrading the
// code never flips destructive behaviour on by itself. No flag / failed run →
// consumers stay in their safe legacy posture ("fail toward retention").

/**
 * Object (table) name under which deployment-level data-migration flags
 * persist. The object definition lives in
 * `@objectstack/platform-objects/system` (`SysMigration`).
 */
export const DATA_MIGRATION_FLAG_OBJECT = 'sys_migration';

/**
 * Well-known migration id: ADR-0104 D3 wave 2 file-as-reference — legacy
 * file-field values backfilled to `sys_file` ids and the ownership ledger
 * reconciled (`verifyFileReferences` reports zero blocking discrepancies).
 * Gates BOTH ADR-0104 follow-ups on this deployment: enabling released-file
 * collection (#3459 PR-5b) and strict media value-shape enforcement (#3438).
 */
export const FILE_REFERENCES_MIGRATION_ID = 'adr-0104-file-references';

/**
 * Well-known migration id: ADR-0104 D1 non-media value shapes — every stored
 * reference (`lookup` / `master_detail` / `user` / `tree`) and structured-JSON
 * (`location` / `address` / `composite` / `repeater` / `record` / `vector`)
 * value scanned against `valueSchemaFor(field, 'stored')` with zero
 * violations. Gates strict enforcement of those classes on this deployment
 * (#3438).
 *
 * Deliberately SEPARATE from {@link FILE_REFERENCES_MIGRATION_ID}, which
 * asserts a different fact. That flag says this deployment's file-field values
 * were migrated and their ownership reconciled; it says nothing about whether a
 * `lookup` id or a `location` payload is well formed. Gating these classes on
 * it would be borrowing evidence for a fact it does not cover — the same error
 * one layer down as an authority answering a question nobody asked (see the
 * ADR's 2026-07-27 amendment).
 *
 * Unlike the file migration this one has no backfill: a malformed `location` is
 * an application-data fix only its author can make, so the run reports and
 * prescribes, and `--apply`'s only write is the flag row itself.
 */
export const VALUE_SHAPES_MIGRATION_ID = 'adr-0104-value-shapes';

/**
 * Well-known migration id: ADR-0131 D10, the v18 organization-ownership
 * ceremony (`os migrate organization-ownership --apply`). Its row in
 * `sys_migration` is the ceremony's checkpoint and, once verified, its
 * completion marker: `verified_at` is set only by a run that finished every
 * step and whose post-check found zero discrepancies. The v18 runtime refuses
 * to start against a database still in the v17 shape while this marker is not
 * verified (D10 item 5).
 *
 * ⛔ Not a member of {@link CREATION_ATTESTED_MIGRATION_IDS}: those are
 * attested by `attestFreshDatastore` as a claim that a backfill's fact holds,
 * and a row claiming a ceremony that never ran would read as one that did.
 *
 * The one exception, and the only one (ruling record 6269955919 on the v18
 * epic, ① A): the organization-ownership boot guard itself writes this row
 * ONCE, on a datastore it observed being created from empty, as the store's
 * BIRTH MARKER ({@link OrganizationOwnershipBirthMarker}) — verified, with
 * `details.birth` naming the {@link ORGANIZATION_OWNERSHIP_SHAPE_GENERATION}
 * the store was born in. It claims no ceremony ran: it records that none was
 * owed. A database with no row — every database an earlier release created —
 * takes the ceremony before an 18.x server serves it.
 */
export const ORGANIZATION_OWNERSHIP_MIGRATION_ID = 'adr-0131-organization-ownership';

/**
 * The organization-ownership shape generation this release requires (ruling
 * record 6269955919 on the v18 epic, item 2). Every ceremony step that changes
 * the required shape bumps it, in the change that adds the step.
 *
 * Both markers carry it — the ceremony's verified checkpoint
 * (`details.checkpoint.shapeGeneration`) and the birth marker
 * (`details.birth.shapeGeneration`) — and the boot guard decides on it ALONE,
 * by one rule: a marker whose generation is below this one refuses the boot
 * and names the ceremony. It never compares version strings. A marker written
 * before generations existed reads as generation 0, so a database a shorter
 * ceremony certified is never taken for one this release's ceremony did.
 *
 * Generations:
 *  - `1` — the ceremony that upgrades 17.x and 18.0 pre-release databases: the declared
 *    webhook settlement, the two sibling moves, the declared sharing-rule
 *    copies, the `sys_secret` / `sys_flow_credential` column drops and the
 *    `organization_id` NOT NULL step.
 */
export const ORGANIZATION_OWNERSHIP_SHAPE_GENERATION = 1;

/**
 * The birth marker the organization-ownership boot guard writes into
 * `details.birth` of the {@link ORGANIZATION_OWNERSHIP_MIGRATION_ID} row on a
 * datastore created from empty (ruling record 6269955919, ① A). Only
 * `shapeGeneration` is ever decided on; the rest is provenance.
 */
export const OrganizationOwnershipBirthMarkerSchema = lazySchema(() => z.object({
  shapeGeneration: z.number().int().min(0)
    .describe('The organization-ownership shape generation the store was created in; the only field the boot guard decides on'),
  platformVersion: z.string()
    .describe('The exact platform version that created the store (provenance only, never compared)'),
  commit: z.string().optional()
    .describe('The source commit of that build, when known (provenance only)'),
  createdAt: z.string().datetime()
    .describe('When the guard observed the store created from empty'),
}).describe('Birth marker of a datastore created from empty: the ownership shape generation it was born in'));
export type OrganizationOwnershipBirthMarker = z.input<typeof OrganizationOwnershipBirthMarkerSchema>;
export type OrganizationOwnershipBirthMarkerParsed = z.infer<typeof OrganizationOwnershipBirthMarkerSchema>;

/**
 * The shape generation an {@link ORGANIZATION_OWNERSHIP_MIGRATION_ID} row's
 * `details` attests — its birth marker's, else its ceremony checkpoint's — or
 * `0` when it names none (a marker written before generations existed, or
 * details that do not parse). Pure derivation; the guard compares the answer
 * with {@link ORGANIZATION_OWNERSHIP_SHAPE_GENERATION}.
 */
export function organizationOwnershipShapeGenerationOf(details: unknown): number {
  let parsed: unknown = details;
  if (typeof details === 'string') {
    try {
      parsed = JSON.parse(details);
    } catch {
      return 0;
    }
  }
  const d = parsed as { birth?: { shapeGeneration?: unknown }; checkpoint?: { shapeGeneration?: unknown } } | null;
  const g = d?.birth?.shapeGeneration ?? d?.checkpoint?.shapeGeneration;
  return typeof g === 'number' && Number.isInteger(g) && g >= 0 ? g : 0;
}

/**
 * ⚰️ RETIRED migration id: ADR-0030 notification convergence.
 *
 * The runner this id stood for — `migrateSysNotificationToEvent` in
 * `@objectstack/metadata/migrations` — is GONE, together with its barrel
 * export, its tests, the ruled `sys_migration` receipt-claim matrix this
 * docblock used to state, that matrix's pin, and this id's membership in
 * {@link CREATION_ATTESTED_MIGRATION_IDS}. Nothing in the platform runs the
 * cut-over, writes a row under this id, or reads one: pre-ADR-0030
 * `sys_notification` rows are not carried by the platform on this line.
 *
 * The constant survives as the NAME of rows already written under it — a
 * deployment attested at birth, or one that made the operator call while the
 * runner shipped, still holds `sys_migration` row `adr-0030-notification-event`
 * and an operator reading that table needs the id to still mean something.
 * ⛔ It is not a registration: writing a fresh row under it claims a fact no
 * code in this repo can produce any more.
 *
 * ⛔ Do not re-add a runner, an `os migrate` sub-command, or a boot-time
 * invoker under this id. Both were considered and refused: an operator door is
 * a permanent surface for a migration with no measured demand, and an
 * unattended boot-time data rewrite is the higher-variance shape. If a named
 * deployment turns out to hold pre-ADR-0030 notification rows it needs, the
 * migration returns as an operator-runnable sub-command shaped exactly like
 * `files-to-references` / `value-shapes`, under its own card — ⛔ never as a
 * quiet reintroduction here.
 */
export const NOTIFICATION_EVENT_MIGRATION_ID = 'adr-0030-notification-event';

/**
 * [ADR-0159 D7, #37112] The `sys_migration` row that records a deployment's
 * switch to protocol 19's `form` type: `view` holds lists only, and every
 * stored form in an old shape (a container's `form`, a `formViews` entry, a
 * `viewKind: 'form'` item) has moved to a `form` row or been removed as an
 * internal record form.
 *
 * It has two writers and no third:
 *
 *  1. `os migrate protocol --to 19 --apply`, only after the stored-form
 *     ceremony committed (`applyStoredFormsOf`,
 *     `@objectstack/metadata-protocol`) AND a re-run of its census
 *     (`listStoredFormsOf`) found the deployment can switch with nothing left
 *     to move or remove: `verified_at` is then set, and `applied_at` with it.
 *     On a datastore with no `sys_metadata` table there is no stored row to
 *     move and no ceremony to run: the command records the row on the census
 *     alone, verified, and leaves `applied_at` unset. ⛔ A run the precheck
 *     holds writes nothing, this row included: the ceremony is all or nothing
 *     with the switch (ruling record 7142585849, item 2), and a row recording
 *     a failed attempt is a write before the switch verdict.
 *  2. A boot, on a datastore it observed being CREATED FROM EMPTY (ruling
 *     record 7308112533): the store's BIRTH MARKER, verified, `applied_at`
 *     unset, with `details.birth` = `{ protocol, platformVersion, createdAt }`
 *     naming the protocol major the store was born on, the platform version
 *     that created it and when. It claims no ceremony ran: it records that
 *     none was owed, because a store with no prior data holds no stored form.
 *     Written by the form-type-switch boot guard of `os serve` and by the
 *     birth half every CLI data and schema boot composes
 *     (`@objectstack/runtime`). ⛔ Never for a store that was found rather
 *     than created: a database an earlier release created runs the command
 *     once, even when it holds no stored form.
 *
 * The served boot reads it (ruling record 7303149461): `os serve` refuses to
 * start on a datastore whose row is absent or not verified, names
 * `os migrate protocol --to 19`, and no variable, flag or config key skips the
 * check. Only `verified_at` and `blocking` are decided on
 * ({@link isDataMigrationFlagVerified}); `details` is provenance: the
 * command's row carries the census counts of the verifying run and the rows
 * the ceremony wrote, the birth marker carries `details.birth`.
 *
 * ⛔ Not a member of {@link CREATION_ATTESTED_MIGRATION_IDS}: those rows are
 * written by `attestFreshDatastore` in one uniform shape once the seed has
 * settled, and this row is judged before any plugin writes and must say which
 * of its two writers wrote it.
 */
export const FORM_TYPE_SWITCH_MIGRATION_ID = 'adr-0159-form-type-switch';

/**
 * The migrations a datastore attests at CREATION rather than by scanning.
 *
 * Every fact these ids stand for — no legacy file value here, no malformed
 * stored value here — is true by construction of an empty store, and true
 * *observably*: the creator watched it come into being with no rows at all.
 * That is the same observed-transition discipline the gates run on, not
 * version-gating in disguise; a store that merely *looks* empty when found
 * earns nothing, because "found empty" is an inference and "created empty" is
 * an observation.
 *
 * Without this, every deployment born on a version that already ships the
 * migrations would start lax and stay lax until someone ran a command that is,
 * for them, a no-op — so the warn regime would never die out.
 *
 * ⚰️ The ADR-0030 cut-over ({@link NOTIFICATION_EVENT_MIGRATION_ID}) was the
 * third member and is no longer one. Its runner was retired, so there is no
 * longer a fact for a birth observation to settle here: attesting an id whose
 * migration cannot run records a claim about a migration that does not exist.
 * The id itself is kept as the name of rows already written under it, and
 * ⛔ must not be re-added to this array without the runner coming back.
 *
 * Every member of this array is attested by `attestFreshDatastore`
 * (`@objectstack/platform-objects`) in one uniform shape, so a member added
 * here is a row written on every fresh store — a deliberate act, never a
 * tidying-up.
 */
export const CREATION_ATTESTED_MIGRATION_IDS = [
  FILE_REFERENCES_MIGRATION_ID,
  VALUE_SHAPES_MIGRATION_ID,
] as const;

export const DataMigrationFlagSchema = lazySchema(() => z.object({
  id: z.string().describe('Migration id (e.g. adr-0104-file-references) — one row per data migration'),
  last_run_at: z.string().datetime().describe('When this migration last completed a gated (apply-mode) run on this deployment'),
  verified_at: z.string().datetime().nullable().optional()
    .describe('When the self-check last PASSED. Null/absent until it does — and cleared again by a later failing run, so a regression closes the gate'),
  applied_at: z.string().datetime().nullable().optional()
    .describe('When the backfill last ran in apply mode (writes enabled)'),
  blocking: z.number().int().min(0)
    .describe('Blocking discrepancies reported by the last self-check. The gate requires 0'),
  advisory: z.number().int().min(0).optional()
    .describe('Advisory findings from the last run (external URLs, stale owners, …) — cost storage or need a modelling decision, never block the gate'),
  details: z.string().optional()
    .describe('JSON-encoded counts from the last run, for diagnostics'),
  deviation_observed_at: z.string().datetime().nullable().optional()
    .describe('When this deployment last ADMITTED a value the verified contract rejects, via an OS_ALLOW_LAX_* escape hatch. Does not clear verified_at — it withdraws the irreversible half of what the certificate authorises'),
  deviation_detail: z.string().nullable().optional()
    .describe('JSON-encoded first counterexample behind deviation_observed_at (object, field, type, parse issue), for diagnostics'),
  columns_moved_at: z.string().datetime().nullable().optional()
    .describe('When this deployment last completed the COLUMN MOVE for this migration — the step that retypes the migrated columns and rewrites the values they hold into the new encoding. Separate evidence from applied_at and verified_at, which attest the backfill and its self-check only: a deployment can carry both and still store the legacy encoding. Null/absent says exactly that, and is an expected steady state rather than an error — it is what a consumer that cannot read this field must assume'),
}).describe('Deployment-level record that a data migration ran here and its self-check passed — the evidence gate consumers read instead of the platform version'));
export type DataMigrationFlag = z.input<typeof DataMigrationFlagSchema>;

/**
 * Does a flag row authorise its consumers? The ONE arbiter for both current
 * consumers (reap gating #3459, strict flip #3438) — a hand-copied predicate
 * drifting by one clause would let one consumer act on evidence the other
 * rejects. Pure derivation (Prime Directive #2): reading the row from the
 * engine lives in `@objectstack/platform-objects/system`.
 */
export function isDataMigrationFlagVerified(flag: DataMigrationFlag | null | undefined): boolean {
  if (!flag) return false;
  return flag.verified_at != null && flag.verified_at !== '' && flag.blocking === 0;
}

/**
 * Has this deployment admitted a value its own verified contract rejects,
 * since that contract was last verified (#4797)?
 *
 * The counterexample arrives through an operator escape hatch —
 * `OS_ALLOW_LAX_MEDIA_VALUES` / `OS_ALLOW_LAX_VALUE_SHAPES` — which exist
 * precisely to relax a deployment that has ALREADY verified. So the window is
 * real: the value is admitted and persisted, the ledger still reads
 * `verified_at` non-null with `blocking: 0`, and the moment the switch goes
 * off (or another process runs without it) strict returns and the same data
 * starts being rejected. The certificate was true when it was written and is
 * false now, and nothing in the ledger said so.
 *
 * Recorded on its own column rather than by clearing `verified_at`, because a
 * single admitted write is not the same evidence as a failed full scan.
 * Overturning a scan of the whole store on one observation is the wrong order
 * of magnitude, and it would turn an explicitly temporary switch into a
 * one-way door: one use of the escape hatch would force a full re-migration.
 */
export function hasObservedDeviation(flag: DataMigrationFlag | null | undefined): boolean {
  if (!flag) return false;
  return flag.deviation_observed_at != null && flag.deviation_observed_at !== '';
}

/**
 * Does a flag row authorise an IRREVERSIBLE action — deleting bytes that
 * cannot be brought back (#4797)?
 *
 * A certificate is not a boolean; it is authority over a *set of behaviours*,
 * and the two halves of that set are withdrawn on different evidence. So there
 * are two arbiters, not one:
 *
 *  - {@link isDataMigrationFlagVerified} authorises the RECOVERABLE half —
 *    strict value-shape enforcement (#3438), tombstoning a released file into
 *    its grace window (#3459). Every one of those is undoable: a rejected
 *    write is retried, a tombstone is lifted on re-attach.
 *  - this one authorises the UNRECOVERABLE half — the reap guard's byte
 *    delete. It requires everything the first requires AND that no deviation
 *    has been observed since the certificate was earned.
 *
 * The asymmetry is the whole design. An admitted counterexample is enough to
 * stop deleting data forever; it is NOT enough to overturn a full-store scan,
 * so the recoverable behaviours keep running and the operator's escape hatch
 * keeps being an escape hatch rather than a one-way door. A real
 * `os migrate … --apply` re-run — a fresh scan of everything, which is
 * evidence of the same order as the certificate — clears the marker and
 * restores the irreversible half.
 *
 * A marker with no consumer would be worse than nothing: the ledger would
 * declare a fact ("this deployment deviated") that no code acts on, while the
 * bytes get deleted exactly as before. This function is that consumer.
 */
export function authorisesIrreversibleAction(flag: DataMigrationFlag | null | undefined): boolean {
  return isDataMigrationFlagVerified(flag) && !hasObservedDeviation(flag);
}

/**
 * Have this deployment's file-family COLUMNS moved to the bare-id encoding?
 *
 * The third arbiter over the same row, and the one a storage driver keys its
 * WRITE encoding on. It is deliberately stronger than
 * {@link isDataMigrationFlagVerified}: the backfill and its self-check attest
 * the VALUES, `columns_moved_at` attests the COLUMNS, and a deployment can
 * carry the first without the second — that is the ordinary state of every
 * deployment that ran `os migrate files-to-references --apply` before a column
 * step existed. So the two facts are conjoined here rather than either one
 * standing alone:
 *
 *  - `columns_moved_at` alone would be a column move with no evidence that the
 *    values inside those columns were ever converted;
 *  - `verified_at` alone is the key that must NEVER be used — every
 *    creation-attested store since 17.0 holds it AND JSON-quoted ids in a JSON
 *    column, so keying on it would read every existing deployment as moved and
 *    then write bare ids into a JSON column.
 *
 * ## Absence is the legacy encoding, and that is the whole safety property
 *
 * No row, an unreadable row, a row whose `columns_moved_at` is null or empty,
 * a row that is not verified — every one of them answers `false`, which is
 * today's JSON encoding on every deployment in the world. A consumer that
 * cannot read this fact must assume it is false; the column's own description
 * says so, and this predicate is where that sentence is executable.
 */
export function hasMovedFileColumns(flag: DataMigrationFlag | null | undefined): boolean {
  if (!isDataMigrationFlagVerified(flag)) return false;
  const moved = flag?.columns_moved_at;
  return moved != null && moved !== '';
}

// --- Migration journal (ADR-0119 D2, #4617) ---
//
// The flag above and the journal below answer DIFFERENT questions, and
// conflating them is the mistake this comment exists to prevent:
//
//   `sys_migration`         — "has migration X completed here, and was it
//                             shown correct?" One row per named migration,
//                             the durable verdict a consumer gates on.
//   `sys_migration_journal` — "what happened during run R, and where did it
//                             stop?" Many rows per RUN, the crash-recovery
//                             trace nobody reads unless a run died.
//
// A flag row is written once, at the end, by a run that finished. A journal
// exists precisely because a run may NOT finish: it is the only thing that can
// tell a restarted process whether chunk 7 committed. ADR-0034 transactions
// cannot answer that alone — a migration too big for one transaction commits
// in pieces, and a process killed between pieces leaves no in-memory state to
// consult. So the unit of atomicity is the chunk, and durability ACROSS chunks
// is this journal.

/**
 * Object (table) name under which migration-run journal events persist. The
 * object definition lives in `@objectstack/platform-objects/system`
 * (`SysMigrationJournal`); the runner that writes it is
 * `@objectstack/core`'s `runMigrationJournal`.
 */
export const MIGRATION_JOURNAL_OBJECT = 'sys_migration_journal';

/**
 * The event kinds a run emits, in the order a healthy run emits them.
 *
 * The pairing of `chunk_started` and `chunk_done` carries the whole recovery
 * design, so it is worth stating exactly: `chunk_started(i)` is written
 * AUTONOMOUSLY (its own write, outside the chunk's transaction) BEFORE the
 * chunk runs, while `chunk_done(i)` is written INSIDE the chunk's transaction.
 * That asymmetry is deliberate — it makes `done ⇔ committed` a fact rather
 * than a race, and it gives `started ∧ ¬done` exactly one meaning: **the
 * outcome is unknown**, which is the state a crash leaves behind and the only
 * state recovery has to reason about.
 */
export const MIGRATION_JOURNAL_KINDS = [
  'run_started',
  'chunk_started',
  'chunk_done',
  'compensated',
  'run_done',
  'run_failed',
] as const;

export type MigrationJournalKind = (typeof MIGRATION_JOURNAL_KINDS)[number];

export const MigrationJournalEventSchema = lazySchema(() => z.object({
  run_id: z.string().describe('Identifies one run. Rows are keyed (run_id, seq)'),
  seq: z.number().int().min(0)
    .describe('Monotonic per-run sequence. Ordering authority — wall-clock timestamps can tie or skew'),
  kind: z.enum(MIGRATION_JOURNAL_KINDS).describe('Event kind'),
  migration_id: z.string().optional()
    .describe('The named migration this run belongs to, when it has one — joins to sys_migration.id'),
  plan_hash: z.string().optional()
    .describe('On run_started: hash of the plan shape. A resume whose plan hash differs REFUSES rather than resuming a changed plan against an old journal'),
  chunk_index: z.number().int().min(0).optional()
    .describe('On chunk_started / chunk_done / compensated: the run-global chunk index'),
  attempt: z.number().int().min(1).optional()
    .describe('Which attempt produced this event. attempt > 1 means a prior outcome was unknown and the callback was asked to recheck by natural key'),
  detail: z.string().optional()
    .describe('JSON-encoded payload — the chunk plan on run_started, the error on run_failed / a failed compensation'),
  created_at: z.string().datetime().optional().describe('Wall-clock stamp, for humans. Never the ordering authority — that is seq'),
}).describe('One event in a migration run journal — the durable trace that lets a killed run be resumed forward or compensated back, with rows proving which'));
export type MigrationJournalEvent = z.input<typeof MigrationJournalEventSchema>;

/**
 * What a crashed run should do when it is rediscovered.
 *
 * `resume` suits an idempotent forward migration (a backfill that can recheck
 * by natural key and continue); `compensate` suits work whose partial state is
 * worse than no state. Per-plan because only the plan's author knows which of
 * those two its steps are — there is no safe global default, and guessing
 * would either strand data or undo work that was fine.
 */
export type MigrationOnCrashPolicy = 'resume' | 'compensate';
