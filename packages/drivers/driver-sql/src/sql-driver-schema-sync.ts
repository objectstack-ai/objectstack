// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25521 cut 6] The two in-place drift reconcilers of `SqlDriver`'s schema
 * sync — `applyDriftOpInPlace`, which applies one column drift op as a dialect
 * `ALTER` on Postgres and MySQL, and `rebuildSqliteTablePatched`, the SQLite
 * table rebuild that applies a set of them — moved out of `sql-driver.ts`
 * whole. `applyMigrationEntries`, which calls both, stays in the class, as do
 * the members the two bodies call (`applyIndexDriftOp`, `buildRebuiltColumn`,
 * `syncTableIndexes` and the rest).
 *
 * [#25521 cut 8] `applyIndexDriftOp`, which applies one index drift op on
 * every dialect, and `restoreBareIndexAfterFailedTighten`, the restore it runs
 * when a NULL-safe tightening cannot be created after the old index is gone,
 * moved here beside them the same way. The class keeps both methods too, and
 * `SchemaSyncHost` grew by exactly the members these two bodies read. The
 * ADR-0120 tightening ceremony these bodies carry is anchored on this module
 * (`scripts/adr-anchors/`).
 *
 * [#25521 cut 9] The rest of that tightening's machinery joined them the same
 * way: `applyNullSafeUniquePreflight`, the plan-side duplicate pre-flight that
 * clears or blocks a unique index op, and `syncDeclaredIndexes` with
 * `createNullSafeUniqueIndex`, which materialize a table's declared indexes
 * and the expression key of an organization-scoped unique. The class keeps
 * all three methods, and `SchemaSyncHost` grew by exactly the members these
 * bodies read that it did not list yet. `formatDuplicateGroups`, the
 * module-level helper the pre-flight and the sync share for their
 * duplicate-row reports, moved here with its only two callers and stays
 * module-local; the probe itself (`probeNullSafeUniqueDuplicates`) stays in
 * the class. The other declarations these bodies read are imported from the
 * modules that declare them: `normalizeDeclaredIndex`,
 * `describeMissingIndexColumns`, `nullSafeKeyPartSql` and `DeclaredIndexInput`
 * from `schema-drift.ts`, `isUniqueViolationError` from `@objectstack/types`.
 *
 * [#25521 cut 10] The drift pipeline that drives all of the above joined them
 * the same way: `detectTableDrift` and `detectTableIndexDrift`, which diff one
 * table's columns and indexes against its physical schema,
 * `detectManagedDrift`, which runs that diff over every managed table,
 * `planMediaColumnMove`, the read-only plan of the media column move,
 * `reconcileAndWarnDrift`, the boot-time reconcile-or-warn, and
 * `applyMigrationEntries`, which applies a set of drift entries. The class
 * keeps all six methods, and `SchemaSyncHost` grew by exactly the members
 * these bodies read that it did not list yet; the fields among them
 * (`autoMigrate`, `driftWarned`, `fileColumnsMoved`, `mediaFields`,
 * `runtimeCreatedIndexes`, `schemaMode`) and the getter `isSqlite` go as
 * getters too. The other declarations these bodies read are imported from the
 * modules that declare them: the differs and their helpers from
 * `schema-drift.ts`, the media column move's statements from
 * `media-column-move.ts`, `StorageNameMapping` from `@objectstack/spec/system`
 * and the type `IntrospectedColumn` from `sql-driver.ts`. `sql-driver.ts` no
 * longer reads `isIndexDriftOp`; its last reader there was
 * `applyMigrationEntries`.
 *
 * [#25521 cut 12] The canonical-encoding convergence that schema sync runs at
 * init joined them the same way: `backfillCanonicalDatetimes`,
 * `backfillCanonicalTimes` and `backfillCanonicalJsonEncoding`, the SQLite
 * backfills that rewrite stored datetime, time and JSON cells into their
 * canonical form, with `countNonTemporalTextRows` and `convergeJsonColumn`,
 * which they call; and, of the MySQL widening of legacy zero-precision columns,
 * the two `information_schema` reads (`legacyMysqlTimestampColumns`,
 * `legacyMysqlTimeColumns`) and `runWideningAlters`, which runs the ALTERs.
 * The class keeps all eight methods, and `SchemaSyncHost` grew by exactly the
 * members these bodies read that it did not list yet; the fields among them
 * (`canonicalDatetimeFields`, `canonicalTimeFields`, `datetimeFields`,
 * `flushingDeferredDdl`, `jsonFields`, `timeFields`) go as getters too.
 * `migrateMysqlDatetimeColumns` and `migrateMysqlTimeColumns` stay whole in
 * the class: each catch around `runWideningAlters` reports through
 * `logDurabilityFailure`, which `check:durability-log-level` reads as a loud
 * report only when the helper is declared in the same file as the catch.
 *
 * The module-level declarations only these bodies read moved here with them
 * and stay module-local: `SQLITE_JSON_BACKFILL_PAGE_SIZE`, and the #9354
 * lock-wait bound, its recognizer and its refusal
 * (`DEFERRED_DDL_LOCK_WAIT_TIMEOUT_SECONDS`, `isMysqlLockWaitTimeout`,
 * `deferredDdlLockWaitError`). The ones they share with members that stay
 * (`AUDIT_TIMESTAMP_COLUMNS`, `SQLITE_NON_TEMPORAL_TEXT_REFS`,
 * `SQLITE_TIME_EXPR_REFS`, `isMultiValuedColumn`, and `LOCK_WAIT_REFUSAL`, the
 * marker the refusal sets and `isDeferredDdlLockWaitRefusal` reads in the two
 * migrate catches) stay in `sql-driver.ts`, which exports them, and are
 * imported from there; this module reads them only inside function bodies, so
 * the import cycle is evaluation-safe. Three lines of the MySQL
 * `information_schema` queries sit inside template literals and keep their
 * bytes, indentation included, because they are the statement's own text.
 * `sql-driver.ts` no longer reads `recoverUnencodedJsonText`.
 *
 * [#25521 cut 17] The movable members of the class's data-lifecycle rotation
 * sub-banner joined them the same way: `ensureRotation`, which inventories a
 * rotation-managed table's shards, adopts a legacy base table, column-syncs
 * the retained shards, drops the expired ones (on the Rotator's call only) and
 * rebuilds the read view, with
 * `rotationShardKey` and `rotationColumnList`, which it calls;
 * `warnBuiltinColumnCollisions`, the warning the create, alter and shard paths
 * share when a declared field collides with a builtin column; and
 * `registerExternalObject`, the DDL-free registration of a federated object.
 * The class keeps all five methods, and `SchemaSyncHost` grew by exactly the
 * members these bodies read that it did not list yet; the fields among them
 * go as getters too. `rotationShardKey` and `rotationColumnList` read no member
 * of the driver, so their methods call them directly. `rotateShards`,
 * `ensureShardTable`, `aliasShardBookkeeping` and the two tenant-field
 * resolvers stay in the class. The module-level declarations these bodies read
 * are imported from where they are declared: `declaredValueShapes` (which now
 * carries `export`), `NUMERIC_SCALAR_TYPES` and `isMultiValuedColumn` from
 * `sql-driver.ts`, the attribute check and its formatter from
 * `builtin-column-collision.ts`, and the field-type sets and autonumber
 * parsers from `@objectstack/spec/data` and `@objectstack/core`.
 * `sql-driver.ts` no longer reads `formatAttribute` or `UndeliveredAttribute`.
 *
 * [#25521 cut 18] The deferred-DDL previews joined them the same way:
 * `previewDeferredSchemaWork`, which renders what the deferred schema sync
 * would do into the `os migrate` plan, with `previewDatetimeConvergence` and
 * `previewTimeConvergence`, which it calls to measure the datetime and time
 * storage-convergence work. The class keeps all three methods, and
 * `SchemaSyncHost` grew by exactly the members these bodies read that it did
 * not list yet; the fields among them go as getters too. `setDeferredDdl`,
 * `getSchemaSyncStats`, `flushDeferredSchemaDdl` and the
 * `deferredSchemaObjectCount` accessor of that sub-banner stay in the class.
 * The module-level declarations these bodies read are imported
 * from where they are declared: `fieldHasColumn` and the type
 * `PendingSchemaWork` from `schema-drift.ts`, and the two `SQLITE_*`
 * reference counts from `sql-driver.ts`, as before. `sql-driver.ts` no longer
 * reads `fieldHasColumn` as a value.
 *
 * [#25521 cut 19] The declared column DEFAULT emission joined them the same
 * way: `nowColumnDefault`, the driver-native DEFAULT for a `defaultValue:
 * 'NOW()'` field on each dialect, and `applyDeclaredColumnDefault`, which
 * decides what a field's `defaultValue` becomes in DDL and calls it. The SQLite
 * rebuild above already reached both through the host; `createColumn` and
 * `createAuditTimestampColumn`, which call them too, stay in the class, and so
 * do both methods. `SchemaSyncHost` already listed every member these bodies
 * read. The module-level declarations they read are imported from where they
 * are declared: `MYSQL_DATETIME_PRECISION` and `isNowDefaultValue` (which now
 * carry `export`) from `sql-driver.ts`, which still reads both, and
 * `isRuntimeDefaultToken` from `@objectstack/spec/data`, which `sql-driver.ts`
 * no longer reads.
 *
 * [#34973] Two bodies were born here rather than moved:
 * `backfillCanonicalBooleans`, the fourth storage convergence (legacy text
 * `'true'` / `'false'` in a SQLite boolean column to `1` / `0`), and
 * `previewBooleanConvergence`, its deferred-DDL preview. Each carries its
 * contract in its own docblock, and the class methods only point there,
 * because `sql-driver.ts` sits under its facade line ceiling.
 *
 * A MOVE, not a redesign. Each function below is the body of the `SqlDriver`
 * method of the same name as it stood, re-indented one level and otherwise
 * unedited: the same dialect statements, the same rebuild procedure, the same
 * honoured-entries contract.
 *
 * ## How the moved bodies reach the class
 *
 * The shape `sql-driver-introspection.ts` (cut 1) applies, after #23050. The
 * class keeps both methods, because the published `dist/*.d.ts` lists each
 * one's name, docblock and position, and tests call both on the driver. Each
 * body is now one literal of exactly the {@link SchemaSyncHost} members that
 * method reads, plus a `.call`. The methods are no longer `async`: each
 * returns the moved function's own promise, so a caller awaits the same
 * promise the body settles, with no extra wrapper.
 *
 * The methods the bodies call go as closures that call them on the driver at
 * call time, so a subclass override or a test spy on the instance is still the
 * one the body reaches. The fields `knex`, `logger`, `managedObjectFields` and
 * `managedObjectIndexes`, the getter `dialectName` and the two dialect getters
 * go as GETTERS, so each read happens when the body makes it, as it did on the
 * class; `this.logger.warn(...)` still calls `warn` on the logger itself.
 *
 * The module-level declarations the bodies read, `isIndexDriftOp` and the
 * types `DriftOp` and `ManagedDriftEntry`, live in `schema-drift.ts`, which
 * exports them, and are imported from there; `sql-driver.ts` still reads all
 * three. `index.ts` re-exports nothing from this module, so the published
 * surface does not move.
 */

import { isUniqueViolationError } from '@objectstack/types';
import type { Knex } from 'knex';
import { StorageNameMapping } from '@objectstack/spec/system';
import { dropMysqlColumn, type ColumnDropOp } from './mysql-column-drop.js';
import { widenIntegerColumn } from './integer-column-widening.js';
import { readMysqlColumnCatalog, restatedMysqlColumnSql, type MysqlColumnCatalog } from './mysql-column-restatement.js';
import { detectTextCollationDriftEntries } from './mysql-text-collation-drift.js';
import { carriesNullSafeTenantKeyPart, ceremonyOwnedDropFinding, describeMissingIndexColumns, diffManagedIndexes, diffManagedTable, diffUnbuildableIndexes, driftKey, expectedIndexes, fieldHasColumn, COMPANY_KEY_COLUMN, hashShadowColumnFor, indexedKeyColumns, isCeremonyOwnedColumnDrop, isIndexDriftOp, isManagedIndexName, isTextFamilyColumn, isUniqueScopeDeclared, legacyUniqueReplacements, normalizeDeclaredIndex, nullSafeKeyPartSql, UNIQUE_PROBE_GROUP_LIMIT, type DeclaredIndexInput, type DriftOp, type ManagedDriftEntry, type PendingSchemaWork, type PhysicalColumn, type PhysicalIndex } from './schema-drift.js';
import type { TableReading } from './schema-reading.js';
import { notRestoredMessage, readSqliteTableIndexes, restoreUndeclaredIndexes, type IndexNotRestored } from './sqlite-rebuild-indexes.js';
import { activeConcurrentIndexDeferral, attachUniqueConstraintSql, clearConcurrentIndexDeferral, concurrentIndexSql, type ConcurrentIndexSpec, dropInvalidIndexSql, invalidIndexNames, isPostgresLockTimeout, lockWaitBoundMs, openConcurrentIndexDeferral, withAutocommitSession, withLockTimeout } from './pg-concurrent-index.js';
import { indexesBeingBuilt, readInvalidIndexes } from './pg-invalid-index.js';
import { IndexBuildClock, watchIndexBuild } from './pg-index-build-watch.js';
import { ManagedDriftFacet } from './sql-driver-managed-drift.js';
import { applyTextToVarcharPreflight, convertMysqlTextColumnToVarchar } from './mysql-text-to-varchar.js';
import { declaresPgNowTextDefault } from './pg-now-text-default.js';
import { isJsonColumnType, mediaColumnMoveDialect, mediaColumnMovePlan, type MediaColumnMovePlan, type MediaColumnMoveRefusal, type MediaColumnMoveScan } from './media-column-move.js';
import { StandardErrorCode } from '@objectstack/spec/api';
import { recoverUnencodedJsonText } from './unencoded-json-text.js';
import { SQLITE_BOOLEAN_TEXT_SPELLINGS } from './sql-driver-sqlite-serialisation.js';
import { renderExistingTableAdoptionRefusal } from './existing-table-refusal.js';
import { holdUndeclared } from './held-drift-report.js';
import { renderDeclaredRenameRefusal } from './declared-rename.js';
import { aggregandColumnClass } from '@objectstack/core';
import { FILE_REFERENCE_TYPES, isRuntimeDefaultToken, NUMERIC_VALUE_TYPES, parseAutonumberFormat, resolveAutonumberFormat, type AutonumberToken } from '@objectstack/spec/data';
import { formatAttribute, undeliveredStorageAttributes, type UndeliveredAttribute } from './builtin-column-collision.js';
import { AUDIT_TIMESTAMP_COLUMNS, declaredValueShapes, type IntrospectedColumn, isMultiValuedColumn, isNowDefaultValue, LOCK_WAIT_REFUSAL, MYSQL_DATETIME_PRECISION, NUMERIC_SCALAR_TYPES, type SqlDriver, SQLITE_NON_TEMPORAL_TEXT_REFS, SQLITE_TIME_EXPR_REFS } from './sql-driver.js';

/**
 * The `SqlDriver` members the functions below read — every one of them, and
 * no other; each function's `this` is the `Pick` of the members IT reads. Each
 * is typed AS the class member (an indexed access on the class), so a change
 * to a member's signature on the class is a change here too, and naming a
 * member the class does not have is a compile error. See the module header
 * for which members are getters.
 */
export interface SchemaSyncHost {
  aliasShardBookkeeping: SqlDriver['aliasShardBookkeeping'];
  applyDeclaredColumnDefault: SqlDriver['applyDeclaredColumnDefault'];
  applyDriftOpInPlace: SqlDriver['applyDriftOpInPlace'];
  applyIndexDriftOp: SqlDriver['applyIndexDriftOp'];
  applyMigrationEntries: SqlDriver['applyMigrationEntries'];
  applyNullSafeUniquePreflight: SqlDriver['applyNullSafeUniquePreflight'];
  assertSchemaMutable: SqlDriver['assertSchemaMutable'];
  readonly autoMigrate: SqlDriver['autoMigrate'];
  readonly autoNumberFields: SqlDriver['autoNumberFields'];
  readonly booleanFields: SqlDriver['booleanFields'];
  buildRebuiltColumn: SqlDriver['buildRebuiltColumn'];
  readonly canonicalBooleanFields: SqlDriver['canonicalBooleanFields'];
  readonly canonicalDatetimeFields: SqlDriver['canonicalDatetimeFields'];
  readonly canonicalTimeFields: SqlDriver['canonicalTimeFields'];
  readonly columnFieldByObject: SqlDriver['columnFieldByObject'];
  computeAndRecordTenantField: SqlDriver['computeAndRecordTenantField'];
  readonly concurrentIndexState: SqlDriver['concurrentIndexState'];
  convergeJsonColumn: SqlDriver['convergeJsonColumn'];
  countNonTemporalTextRows: SqlDriver['countNonTemporalTextRows'];
  createHashShadowUniqueIndex: SqlDriver['createHashShadowUniqueIndex'];
  createNullSafeUniqueIndex: SqlDriver['createNullSafeUniqueIndex'];
  readonly dateFields: SqlDriver['dateFields'];
  readonly datetimeFields: SqlDriver['datetimeFields'];
  readonly deferredDdl: SqlDriver['deferredDdl'];
  readonly deferredSchemaObjects: SqlDriver['deferredSchemaObjects'];
  detectManagedDrift: SqlDriver['detectManagedDrift'];
  detectTableDrift: SqlDriver['detectTableDrift'];
  detectTableIndexDrift: SqlDriver['detectTableIndexDrift'];
  readonly dialectName: SqlDriver['dialectName'];
  readonly driftWarned: SqlDriver['driftWarned'];
  dropIndexIfExists: SqlDriver['dropIndexIfExists'];
  dropOrphanedHashShadowColumn: SqlDriver['dropOrphanedHashShadowColumn'];
  ensureShardTable: SqlDriver['ensureShardTable'];
  explainUnkeyableTextColumn: SqlDriver['explainUnkeyableTextColumn'];
  readonly fieldColumnByObject: SqlDriver['fieldColumnByObject'];
  readonly fileColumnsMoved: SqlDriver['fileColumnsMoved'];
  readonly flushingDeferredDdl: SqlDriver['flushingDeferredDdl'];
  readonly fractionalNumericFields: SqlDriver['fractionalNumericFields'];
  getExistingIndexNames: SqlDriver['getExistingIndexNames'];
  introspectColumns: SqlDriver['introspectColumns'];
  introspectIndexes: SqlDriver['introspectIndexes'];
  isJsonField: SqlDriver['isJsonField'];
  readonly isMysql: SqlDriver['isMysql'];
  readonly isPostgres: SqlDriver['isPostgres'];
  isProductionEnv: SqlDriver['isProductionEnv'];
  readonly isSqlite: SqlDriver['isSqlite'];
  isTenantKeyCertified: SqlDriver['isTenantKeyCertified'];
  readonly jsonFields: SqlDriver['jsonFields'];
  readonly knex: SqlDriver['knex'];
  legacyMysqlTimeColumns: SqlDriver['legacyMysqlTimeColumns'];
  legacyMysqlTimestampColumns: SqlDriver['legacyMysqlTimestampColumns'];
  logDurabilityFailure: SqlDriver['logDurabilityFailure'];
  readonly logger: SqlDriver['logger'];
  readonly managedObjectFields: SqlDriver['managedObjectFields'];
  readonly managedObjectIndexes: SqlDriver['managedObjectIndexes'];
  readonly mediaFields: SqlDriver['mediaFields'];
  nowColumnDefault: SqlDriver['nowColumnDefault'];
  readonly numericFields: SqlDriver['numericFields'];
  readonly numericValueFields: SqlDriver['numericValueFields'];
  readonly mssqlGuidColumnsByObject: SqlDriver['mssqlGuidColumnsByObject'];
  readonly mssqlPagingKeyByObject: SqlDriver['mssqlPagingKeyByObject'];
  readonly objectByPhysicalTable: SqlDriver['objectByPhysicalTable'];
  readonly oracleRawUuidFieldsByObject: SqlDriver['oracleRawUuidFieldsByObject'];
  readonly physicalSchemaByObject: SqlDriver['physicalSchemaByObject'];
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
  planDeclaredRenames: SqlDriver['planDeclaredRenames'];
  previewBooleanConvergence: SqlDriver['previewBooleanConvergence'];
  previewDatetimeConvergence: SqlDriver['previewDatetimeConvergence'];
  previewTimeConvergence: SqlDriver['previewTimeConvergence'];
  probeNullSafeUniqueDuplicates: SqlDriver['probeNullSafeUniqueDuplicates'];
  rebuildSqliteTablePatched: SqlDriver['rebuildSqliteTablePatched'];
  resolveTenantField: SqlDriver['resolveTenantField'];
  restoreBareIndexAfterFailedTighten: SqlDriver['restoreBareIndexAfterFailedTighten'];
  rotationColumnList: SqlDriver['rotationColumnList'];
  rotationShardKey: SqlDriver['rotationShardKey'];
  readonly rotationStateByTable: SqlDriver['rotationStateByTable'];
  readonly runtimeCreatedIndexes: SqlDriver['runtimeCreatedIndexes'];
  readonly schemaMode: SqlDriver['schemaMode'];
  sqliteCanonicalDatetimeSql: SqlDriver['sqliteCanonicalDatetimeSql'];
  sqliteCanonicalTimeSql: SqlDriver['sqliteCanonicalTimeSql'];
  sqliteNonTemporalTextSql: SqlDriver['sqliteNonTemporalTextSql'];
  readonly supportsRotation: SqlDriver['supportsRotation'];
  syncDeclaredIndexes: SqlDriver['syncDeclaredIndexes'];
  syncTableIndexes: SqlDriver['syncTableIndexes'];
  readonly tenantFieldByTable: SqlDriver['tenantFieldByTable'];
  readonly timeFields: SqlDriver['timeFields'];
  readonly valueShapeFields: SqlDriver['valueShapeFields'];
  varcharColumnChars: SqlDriver['varcharColumnChars'];
  withPinnedSession: SqlDriver['withPinnedSession'];
}

/**
 * Render the duplicate groups a unique pre-flight probe found, for an operator
 * message: at most five groups, then a count of the rest.
 *
 * Module-local on purpose (commit 61821e54c). The two sites that report a blocked unique
 * — the drift entry and the boot-time durability log — must name the SAME rows
 * in the SAME shape, and a second hand-rolled `.slice(0, 5).join('; ')` is
 * exactly how the plain and the NULL-safe path drifted apart in the first
 * place. Not a method, and not exported: `SqlDriver`'s `.d.ts` carries its
 * protected members, so a new method there would move a published entry point
 * for a string helper.
 */
function formatDuplicateGroups(duplicates: ReadonlyArray<{ key: string; rows: number }>): string {
  const shown = duplicates
    .slice(0, 5)
    .map((g) => `(${g.key}) \u00d7 ${g.rows} rows`)
    .join('; ');
  return duplicates.length > 5 ? `${shown}; \u2026and ${duplicates.length - 5} more group(s)` : shown;
}

/** The body of `SqlDriver#applyNullSafeUniquePreflight`; the method's docblock there is its contract. */
export async function applyNullSafeUniquePreflight(this: Pick<SchemaSyncHost, 'logger' | 'probeNullSafeUniqueDuplicates'>, entries: ManagedDriftEntry[]): Promise<void> {
  for (const d of entries) {
    const op = d.op;
    if (op.type !== 'recreate_index' && op.type !== 'create_index') continue;
    if (!op.unique) continue;
    const nullSafeColumns = op.nullSafeColumns ?? [];
    const nullSafeKey = nullSafeColumns.length > 0;
    const tighten = op.type === 'recreate_index' && op.tightenNullSafeOnly === true;
    // A generic unique recreate (columns differ beyond the key-part form)
    // keeps its pre-ADR-0120 semantics untouched.
    // A company key on either side takes the probe (the note of 2026-12-27 under D4).
    const company = op.type === 'recreate_index' && op.previous !== undefined;
    if (op.type === 'recreate_index' && !tighten && !company) continue;
    // …and a PLAIN unique has no tightening shape at all, so only its CREATE
    // reaches the probe (commit 61821e54c).
    if (!nullSafeKey && op.type !== 'create_index' && !company) continue;

    let duplicates: Array<{ key: string; rows: number }>;
    try {
      duplicates = await this.probeNullSafeUniqueDuplicates(op.table, op.columns, nullSafeColumns);
    } catch (e: any) {
      // Probe failure must fail SAFE: without evidence the data is clean the
      // op may not claim eligibility for auto-apply.
      this.logger.warn(
        `[schema-drift] duplicate pre-flight for '${op.indexName}' on '${op.table}' failed — leaving the op gated`,
        e?.message ?? e,
      );
      continue;
    }

    const signature = d.expected;
    if (duplicates.length === 0) {
      if (tighten) {
        d.category = 'safe';
        d.severity = 'warning';
        const part = nullSafeColumns.includes(COMPANY_KEY_COLUMN) ? 'company' : 'organization';
        d.message =
          `${op.table}: index '${op.indexName}' tightens to ${signature} — the ${part} key part becomes ` +
          `NULL-safe (ADR-0120 D3), so rows without ${part === 'company' ? 'a company' : 'an organization'} are constrained too. The duplicate ` +
          `pre-flight probe found no conflicting rows: pure tightening, applied by "os migrate apply" ` +
          `(auto-applied at boot under dev autoMigrate: 'safe').`;
      }
      continue;
    }

    const report = formatDuplicateGroups(duplicates);
    d.category = 'destructive';
    d.severity = 'error';
    // The block, declared on the entry: `os migrate plan` / `apply` read it
    // here and never offer `--allow-destructive` for an op the apply refuses
    // on this data however it is confirmed.
    d.applyLimit = `existing rows already violate the unique key: ${report}`;
    d.uniqueConflict = {
      groups: duplicates.length,
      rows: duplicates.reduce((total, g) => total + g.rows, 0),
      atLeast: duplicates.length >= UNIQUE_PROBE_GROUP_LIMIT,
    };
    d.message = company || nullSafeColumns.includes(COMPANY_KEY_COLUMN)
      ? `${op.table}: cannot ${op.type === 'create_index' ? 'create' : 'rebuild'} '${op.indexName}' as ${signature} — existing ` +
        `rows already violate it: ${report}. The op is BLOCKED: apply re-probes and refuses` +
        `${op.type === 'create_index' ? ', so the constraint is NOT enforced' : ', and the existing index stays in place'}. ` +
        `Records without a company count as one group. Resolve the listed rows, then re-run "os migrate plan" (ADR-0120 D4).`
      : nullSafeKey
      ? `${op.table}: cannot ${tighten ? 'tighten' : 'create'} '${op.indexName}' as ${signature} — existing rows ` +
        `already violate the NULL-safe unique constraint (duplicates the old index wrongly admitted: SQL ` +
        `UNIQUE is NULL-distinct, so it never constrained rows without an organization): ` +
        `${report}. The op is BLOCKED: apply re-probes and refuses, and the existing index stays in place ` +
        `(ADR-0120 D4). Deduplicate the listed rows, then re-run "os migrate plan".`
      : // Commit 61821e54c: the plain unique has no #5030 history behind it — nothing
        // ever admitted these rows, the constraint is simply newly declared
        // over data that does not satisfy it. So the message says what IS
        // true, and above all withdraws the `safe` claim: this op is not
        // applied by `os migrate apply` and not auto-applied at boot.
        `${op.table}: cannot create '${op.indexName}' as ${signature} — existing rows already violate it: ` +
        `${report}. The op is BLOCKED: neither "os migrate apply" nor dev autoMigrate: 'safe' will create it, ` +
        `so the constraint is NOT enforced. Deduplicate the listed rows, then re-run "os migrate plan" ` +
        `(ADR-0120 D4).`;
  }
}

/** The body of `SqlDriver#applyIndexDriftOp`; the method's docblock there is its contract. */
export async function applyIndexDriftOp(this: Pick<SchemaSyncHost, 'dropIndexIfExists' | 'dropOrphanedHashShadowColumn' | 'getExistingIndexNames' | 'knex' | 'logDurabilityFailure' | 'logger' | 'probeNullSafeUniqueDuplicates' | 'restoreBareIndexAfterFailedTighten' | 'syncDeclaredIndexes'>, op: DriftOp): Promise<boolean> {
  // REPORT ONLY: there is no column to build the index over, so no DDL can
  // apply it and the remedy is a metadata edit. Answered before any read, and
  // on every dialect, so `applyMigrationEntries` reports it `skipped`. The
  // `default` arm below would say the same; this names the reason.
  if (op.type === 'unbuildable_index') return false;
  const physicalColumns = new Set(Object.keys(await this.knex(op.table).columnInfo()));
  // #31901: every op here is on a table that exists, so PostgreSQL builds
  // concurrently (`existingTable`), the same path the boot sync takes.
  const ensure = (name: string, columns: string[], unique: boolean, nullSafeColumns?: string[]) =>
    this.syncDeclaredIndexes(op.table, [{ name, fields: columns, unique, nullSafeColumns }], physicalColumns, undefined, undefined, { existingTable: true });

  switch (op.type) {
    case 'replace_unique_index': {
      // CREATE before DROP: the composite and the legacy index have different
      // names, so uniqueness is never unenforced in between. If the create
      // fails we have not dropped anything yet and the schema is untouched.
      await ensure(op.createIndexName, op.createColumns, true, op.nullSafeColumns);
      // …and only drop once the replacement is confirmed present. This is a
      // relaxation, not a removal: if `syncDeclaredIndexes` skipped the create
      // (a column it references is not materialized), dropping the legacy
      // index would leave the field with NO uniqueness at all.
      if (!(await this.getExistingIndexNames(op.table)).has(op.createIndexName)) {
        this.logger.warn(
          `[schema-drift] keeping legacy unique index(es) ${op.dropIndexNames.join(', ')} on '${op.table}' — ` +
            `the replacement '${op.createIndexName}' could not be created.`,
        );
        return false;
      }
      for (const name of op.dropIndexNames) {
        await this.dropIndexIfExists(op.table, name);
        // Only a company replacement retires an old key a hash shadow carries,
        // and that name is not coming back: collect its column, as below.
        if (op.nullSafeColumns?.includes(COMPANY_KEY_COLUMN) && physicalColumns.has(hashShadowColumnFor(name))) await this.dropOrphanedHashShadowColumn(op.table, name);
      }
      return true;
    }
    case 'create_index':
      await ensure(op.indexName, op.columns, op.unique, op.nullSafeColumns);
      // Honest applied-reporting: `syncDeclaredIndexes` degrades some
      // failures (a NULL-safe unique over data that still violates it) into
      // a loud log instead of a throw, so presence is the only proof.
      return (await this.getExistingIndexNames(op.table)).has(op.indexName);
    case 'drop_index': {
      // #13056: a TERMINAL removal — the name is retired, nothing will
      // re-declare it, and the #11627 hash shadow derived from that name is
      // dead the moment the index goes. Index FIRST, then the column it
      // keyed: MySQL refuses to drop a column a key still uses, and the
      // reverse order would take the constraint down with the column while
      // the operator was told only that an index was dropped.
      //
      // ⚠️ Deliberately HERE and not inside `dropIndexIfExists`. That helper
      // has two other callers and neither is terminal: `recreate_index`
      // drops in order to re-create under the SAME name — routing it through
      // this cleanup would destroy the survivor commit cd1348802's `reusable` branch
      // exists to re-key in place, turning every rebuild into a full
      // regeneration of a STORED generated column — and
      // `replace_unique_index` reaches a shadow on its company arm alone,
      // which collects it itself. "Which caller" is the wrong axis; "is this name coming back"
      // is the right one, and only the op knows.
      const dropped = await this.dropIndexIfExists(op.table, op.indexName);
      // Applied when EITHER half changed the table. A half-applied migration
      // leaves the index gone and the column behind, so an already-absent
      // index is exactly the state whose leftover column still needs
      // collecting — reporting that as `skipped` would claim the apply did
      // nothing to a table it had just rewritten.
      const shadowDropped = await this.dropOrphanedHashShadowColumn(op.table, op.indexName);
      return dropped || shadowDropped;
    }
    case 'recreate_index': {
      // Same name on both sides — the drop has to come first, and a UNIQUE
      // target can fail on existing duplicates. That is why this op is
      // categorised destructive when unique (see `diffManagedIndexes`).
      //
      // ADR-0120 D4: the NULL-safe tightening re-runs the duplicate
      // pre-flight HERE, immediately before the drop — the plan-time probe
      // may be stale, and at no point may a constraint be dropped without
      // its replacement being creatable. Duplicates → refuse, old index
      // untouched.
      // A company key on either side takes the same guard: its way back to a
      // wider scope can meet duplicates the company key admitted.
      const nullSafe = op.unique && ((op.nullSafeColumns?.length ?? 0) > 0 || op.previous !== undefined);
      if (nullSafe) {
        const duplicates = await this.probeNullSafeUniqueDuplicates(
          op.table,
          op.columns,
          op.nullSafeColumns ?? [],
        );
        if (duplicates.length > 0) {
          this.logDurabilityFailure(
            `[schema-drift] REFUSING to rebuild '${op.indexName}' on '${op.table}' as a ${op.nullSafeColumns?.length ? 'NULL-safe ' : ''}unique — ` +
              `${duplicates.length} duplicate group(s) violate it (e.g. ${duplicates[0].key} × ${duplicates[0].rows} rows). ` +
              `The existing index is left in place; deduplicate and re-run "os migrate plan" (ADR-0120 D4).`,
          );
          return false;
        }
      }
      await this.dropIndexIfExists(op.table, op.indexName);
      try {
        await ensure(op.indexName, op.columns, op.unique, op.nullSafeColumns);
      } catch (e) {
        if (nullSafe) await this.restoreBareIndexAfterFailedTighten(op, e);
        throw e;
      }
      const present = (await this.getExistingIndexNames(op.table)).has(op.indexName);
      if (!present && nullSafe) await this.restoreBareIndexAfterFailedTighten(op, undefined);
      // A shadow-carried index rebuilt as a PLAIN one (its new key fits the
      // dialect's key length) leaves the old hash shadow keyed by nothing: a
      // STORED generated column still recomputed on every write, over a key
      // nothing declares, which on MySQL also blocks dropping any column it
      // reads. Collected here, and only when the rebuilt index does not key it.
      const shadow = hashShadowColumnFor(op.indexName);
      if (present && physicalColumns.has(shadow) && !(await rebuiltIndexKeys(this.knex, op.table, op.indexName, shadow))) {
        await this.dropOrphanedHashShadowColumn(op.table, op.indexName);
      }
      return present;
    }
    default:
      return false;
  }
}

/**
 * Does the index `indexName` on `table` key the column `column`? Read from
 * MySQL's catalog, the only dialect a hash shadow exists on; a failed read
 * answers `true`, so a shadow is never collected on a guess.
 */
async function rebuiltIndexKeys(knex: SchemaSyncHost['knex'], table: string, indexName: string, column: string): Promise<boolean> {
  try {
    const rows = await knex
      .select('COLUMN_NAME')
      .from('information_schema.STATISTICS')
      .where({ TABLE_SCHEMA: knex.client.database(), TABLE_NAME: table, INDEX_NAME: indexName, COLUMN_NAME: column });
    return rows.length > 0;
  } catch {
    return true;
  }
}

/** The body of `SqlDriver#restoreBareIndexAfterFailedTighten`; the method's docblock there is its contract. */
export async function restoreBareIndexAfterFailedTighten(this: Pick<SchemaSyncHost, 'getExistingIndexNames' | 'knex' | 'logDurabilityFailure' | 'syncDeclaredIndexes'>, op: Extract<DriftOp, { type: 'recreate_index' }>, cause: unknown): Promise<void> {
  try {
    await this.syncDeclaredIndexes(
      op.table,
      [op.previous
        ? { name: op.indexName, fields: op.previous.columns, unique: op.unique, nullSafeColumns: op.previous.nullSafeColumns }
        : { name: op.indexName, fields: op.columns, unique: op.unique }],
      new Set(Object.keys(await this.knex(op.table).columnInfo())),
      undefined,
      undefined,
      // #31901: the table exists, so PostgreSQL rebuilds concurrently, and an
      // INVALID index the failed tighten left under this name is dropped first.
      { existingTable: true },
    );
  } catch {
    /* the error below reports the state either way */
  }
  const restored = (await this.getExistingIndexNames(op.table)).has(op.indexName);
  if (op.previous) {
    this.logDurabilityFailure(
      `[schema-drift] could not rebuild the unique '${op.indexName}' on '${op.table}' after dropping the old index` +
        `${restored ? ' — restored the previous one, so the scope metadata declares now is NOT enforced yet' : ' — AND ' +
        'the restore failed, so the constraint is currently NOT enforced'}. Re-run "os migrate plan" and apply the ` +
        `reported op (ADR-0120 D4).`,
      (cause as any)?.message ?? cause,
    );
    return;
  }
  this.logDurabilityFailure(
    `[schema-drift] could not create the NULL-safe unique '${op.indexName}' on '${op.table}' after dropping ` +
      `the old index${restored ? ' — restored the previous bare composite' : ' — AND the restore failed, so the ' +
      'constraint is currently NOT enforced'}. Rows without an organization are ${restored ? 'still ' : ''}not ` +
      `constrained, because SQL UNIQUE is NULL-distinct; re-run "os migrate plan" and apply the reported op (ADR-0120 D4).`,
    (cause as any)?.message ?? cause,
  );
}

/** The body of `SqlDriver#applyDriftOpInPlace`; the method's docblock there is its contract. */
export async function applyDriftOpInPlace(this: Pick<SchemaSyncHost, 'applyIndexDriftOp' | 'dialectName' | 'isMysql' | 'isPostgres' | 'knex' | 'logger' | 'managedObjectFields' | 'nowColumnDefault'>, op: DriftOp): Promise<boolean> {
  // Index ops need no dialect-specific ALTER — route them to the portable path.
  if (isIndexDriftOp(op)) return this.applyIndexDriftOp(op);
  const { table, column } = op;
  // [#41874] Report-only on every dialect (rulings 7854025657, 7868849106):
  // the operator runs the statement the finding shows; nothing here runs it.
  if (op.type === 'convert_text_collation') {
    this.logger.warn(`[schema-drift] ${op.type} on ${table} is report-only — not applied; the finding shows the statement to run`);
    return false;
  }
  if (op.type === 'widen_date_to_datetime' && (this.isPostgres || this.isMysql)) {
    return widenDateColumnToDatetime.call(this, table, column);
  }
  if (op.type === 'widen_integer_to_numeric' && (this.isPostgres || this.isMysql)) {
    return widenIntegerColumn(this.knex, this.isPostgres ? 'postgres' : 'mysql', table, column, PUBLISHED_COLUMN_LOCK_WAIT_MS);
  }
  if (this.isPostgres) {
    switch (op.type) {
      case 'relax_not_null':
        await this.knex.raw('ALTER TABLE ?? ALTER COLUMN ?? DROP NOT NULL', [table, column]);
        return true;
      case 'tighten_not_null':
        await this.knex.raw('ALTER TABLE ?? ALTER COLUMN ?? SET NOT NULL', [table, column]);
        return true;
      case 'widen_varchar':
      case 'narrow_varchar':
        await this.knex.raw(`ALTER TABLE ?? ALTER COLUMN ?? TYPE varchar(${op.to})`, [table, column]);
        return true;
      case 'drop_column':
        await this.knex.raw('ALTER TABLE ?? DROP COLUMN ??', [table, column]);
        return true;
      case 'drop_column_default':
        await this.knex.raw('ALTER TABLE ?? ALTER COLUMN ?? DROP DEFAULT', [table, column]);
        return true;
      case 'set_column_default': {
        // [#41904] A `NOW()` declaration on a non-temporal column: restate
        // the DEFAULT a fresh column of that type gets, from the one source
        // `createColumn` reads. Stored rows are not touched.
        const field = this.managedObjectFields.get(table)?.[column];
        if (declaresPgNowTextDefault(field)) {
          await this.knex.raw(`ALTER TABLE ?? ALTER COLUMN ?? SET DEFAULT ${this.nowColumnDefault(String(field.type)).toQuery()}`, [table, column]);
          return true;
        }
        return setDeclaredColumnDefault.call(this, table, column);
      }
    }
  }
  if (this.isMysql) {
    // MySQL MODIFY restates the FULL column definition: whatever it does not
    // repeat is gone. [#37333] So the column is read from the catalog and
    // restated whole (`mysql-column-restatement.ts`), changing only what the
    // op asks — a restatement of the data type, a char length and the
    // nullability alone dropped the DEFAULT, rounded a decimal(p,s) to
    // decimal(10,0) and cut a datetime(3) to whole seconds.
    const cat = await readMysqlColumnCatalog(this.knex, table, column);
    // MariaDB spells the catalog's DEFAULT otherwise (see
    // `MysqlColumnCatalog.mariadb`), so the restatement is declined there and
    // the op keeps the form it had before #37333.
    if (cat?.mariadb) return applyMariaDbDriftOpUnrestated.call(this, op, table, column, cat);
    const modify = async (change: Parameters<typeof restatedMysqlColumnSql>[2]): Promise<boolean> => {
      if (!cat) return false;
      await this.knex.raw(`ALTER TABLE ?? MODIFY ?? ${restatedMysqlColumnSql(this.knex, cat, change)}`, [table, column]);
      return true;
    };
    // [#37333] A TEXT column takes a DEFAULT only in the expression form, and
    // only through MODIFY: `ALTER COLUMN … SET DEFAULT` is refused on it in
    // every form, `SET DEFAULT NULL` included (ER 1101), and `DROP DEFAULT`
    // on a nullable one leaves it with no default at all (ER 1364 on an
    // omitting insert). Measured on 8.0.
    const textColumn = isTextFamilyColumn(cat?.dataType);
    switch (op.type) {
      case 'relax_not_null':
        return modify({ nullable: true });
      case 'tighten_not_null':
        return modify({ nullable: false });
      case 'widen_varchar':
      case 'narrow_varchar':
        // #35862: a TEXT source is the keyed-TEXT conversion, with its own
        // data check, restated definition and bounded lock wait.
        if (op.type === 'narrow_varchar' && textColumn) {
          return convertMysqlTextColumnToVarchar(this, table, column, op.to, DEFERRED_DDL_LOCK_WAIT_TIMEOUT_SECONDS);
        }
        return modify({ columnType: `varchar(${op.to})` });
      case 'widen_text_to_longtext':
        return modify({ columnType: 'longtext' });
      case 'drop_column':
        await dropMysqlColumn(this, op);
        return true;
      case 'drop_column_default':
        if (textColumn) return modify({ defaultSql: null });
        // `ALTER … ALTER COLUMN …` — the one form MySQL accepts without
        // restating the type. [#36596] On a NULLABLE column it is `SET
        // DEFAULT NULL`, never `DROP DEFAULT`: MySQL 8's DROP DEFAULT leaves
        // the column with no default at all, and a strict-mode insert that
        // omits it is then refused ("Field … doesn't have a default value",
        // ER 1364) where Postgres and SQLite store NULL. Measured on 8.0.46.
        // A NOT NULL column keeps DROP DEFAULT: NULL is not a default it can
        // take.
        if (cat?.nullable === true) {
          await this.knex.raw('ALTER TABLE ?? ALTER COLUMN ?? SET DEFAULT NULL', [table, column]);
        } else {
          await this.knex.raw('ALTER TABLE ?? ALTER COLUMN ?? DROP DEFAULT', [table, column]);
        }
        return true;
      case 'set_column_default': {
        if (!textColumn) return setDeclaredColumnDefault.call(this, table, column);
        const literal = declaredDefaultLiteral.call(this, table, column);
        return literal === undefined ? false : modify({ defaultSql: `(${literal})` });
      }
    }
  }
  this.logger.warn(`[schema-drift] ${op.type} on ${table}.${column} is unsupported on dialect '${this.dialectName}' — skipped`);
  return false;
}

/**
 * [#37333] The MariaDB arm of {@link applyDriftOpInPlace}: the ops as they ran
 * before the catalog restatement, which reads MySQL 8's `COLUMN_DEFAULT`
 * spelling and would write a wrong DEFAULT on MariaDB (a quoted literal
 * restated with its quotes, `DEFAULT 'NULL'` on a nullable column with
 * none). A `MODIFY` here restates the type, a char length and the
 * nullability only, so it still drops the column's DEFAULT, and a warning
 * says so. Not measured on a MariaDB server.
 */
async function applyMariaDbDriftOpUnrestated(
  this: Pick<SchemaSyncHost, 'dialectName' | 'knex' | 'logger' | 'managedObjectFields'>,
  op: DriftOp,
  table: string,
  column: string,
  cat: MysqlColumnCatalog,
): Promise<boolean> {
  const colType = /char/i.test(cat.dataType) ? cat.columnType : cat.dataType;
  const modify = async (definition: string): Promise<boolean> => {
    this.logger.warn(
      `[schema-drift] ${op.type} on ${table}.${column}: MariaDB server — the column is not restated from the catalog `
        + '(its DEFAULT spelling differs from MySQL 8), so this MODIFY drops the column DEFAULT',
    );
    await this.knex.raw(`ALTER TABLE ?? MODIFY ?? ${definition}`, [table, column]);
    return true;
  };
  switch (op.type) {
    case 'relax_not_null':
      return modify(`${colType} NULL`);
    case 'tighten_not_null':
      return modify(`${colType} NOT NULL`);
    case 'widen_varchar':
    case 'narrow_varchar':
      if (op.type === 'narrow_varchar' && isTextFamilyColumn(cat.dataType)) {
        return convertMysqlTextColumnToVarchar(this, table, column, op.to, DEFERRED_DDL_LOCK_WAIT_TIMEOUT_SECONDS);
      }
      return modify(`varchar(${op.to})`);
    case 'widen_text_to_longtext':
      return modify(`longtext ${cat.nullable ? 'NULL' : 'NOT NULL'}`);
    case 'drop_column':
      await dropMysqlColumn(this, op);
      return true;
    case 'drop_column_default':
      await this.knex.raw(
        cat.nullable ? 'ALTER TABLE ?? ALTER COLUMN ?? SET DEFAULT NULL' : 'ALTER TABLE ?? ALTER COLUMN ?? DROP DEFAULT',
        [table, column],
      );
      return true;
    case 'set_column_default':
      return setDeclaredColumnDefault.call(this, table, column);
  }
  this.logger.warn(`[schema-drift] ${op.type} on ${table}.${column} is unsupported on dialect '${this.dialectName}' — skipped`);
  return false;
}

/**
 * [#36245] The in-place arm of `set_column_default` on Postgres and MySQL:
 * `ALTER TABLE … ALTER COLUMN … SET DEFAULT <literal>`, the literal being the
 * field's declared `defaultValue` read now, from the metadata the driver was
 * given, and inlined as the client escapes it (DDL takes no bind parameters).
 * Answers `false` (skipped) when the declaration no longer carries a literal
 * the column could hold — the entry was planned against a different one —
 * rather than guess at a value.
 */
async function setDeclaredColumnDefault(
  this: Pick<SchemaSyncHost, 'knex' | 'managedObjectFields'>,
  table: string,
  column: string,
): Promise<boolean> {
  const literal = declaredDefaultLiteral.call(this, table, column);
  if (literal === undefined) return false;
  await this.knex.raw(`ALTER TABLE ?? ALTER COLUMN ?? SET DEFAULT ${literal}`, [table, column]);
  return true;
}

/**
 * The field's declared literal `defaultValue` as the client escapes it, or
 * `undefined` when the declaration carries no literal the column could hold
 * (see {@link setDeclaredColumnDefault}).
 */
function declaredDefaultLiteral(
  this: Pick<SchemaSyncHost, 'knex' | 'managedObjectFields'>,
  table: string,
  column: string,
): string | undefined {
  const field = this.managedObjectFields.get(table)?.[column];
  const dv = field?.defaultValue;
  if (typeof dv !== 'string' && typeof dv !== 'number' && typeof dv !== 'boolean') return undefined;
  // Read before the token guard, whose negative branch narrows the strings away.
  const truth = dv === 'false' ? false : !!dv;
  if (isRuntimeDefaultToken(dv)) return undefined;
  // [#41905] A boolean column takes the truth the declaration spells, as
  // `createColumn` gives it (knex's boolean DEFAULT; `sqliteDeclaredColumnDefaultSql`
  // the same rule): the string `'false'` is false. Inlined as the string, MySQL
  // refuses it on a `tinyint(1)` (measured on 8.0.46: "Invalid default value").
  if (KNEX_BOOLEAN_COLUMN_TYPES.has(String(field?.type ?? ''))) {
    return this.knex.raw('?', [truth]).toQuery();
  }
  return this.knex.raw('?', [dv]).toQuery();
}

/**
 * [#32590] The in-place arm of `widen_date_to_datetime`: give a `date` column
 * the column `createColumn` builds for a `datetime` field — `timestamptz` on
 * Postgres, `DATETIME(3)` on MySQL — keeping every stored day and restating
 * the declaration's default for the new type, as the SQLite rebuild restates a
 * rebuilt column's default.
 *
 * Every stored day becomes midnight UTC, the instant the canonical form gives a
 * bare day (ADR-0053: a zone-naive value IS UTC). On Postgres that is spelled
 * out — `col::timestamp AT TIME ZONE 'UTC'` — because the bare cast
 * `date::timestamptz` reads midnight in the SESSION's time zone, so the same
 * column would move a different number of hours on every server. MySQL's
 * `DATETIME` is zone-naive and holds the UTC wall clock this driver writes, so
 * its own `DATE` → `DATETIME` conversion (midnight) is already that instant.
 *
 * Re-read before it alters: two servers of one cluster both apply a publish
 * (the mutation replay re-runs the storage sync), and on Postgres the cast
 * above applied twice to a column already widened would shift every value by
 * the session's offset. So the Postgres arm takes the table lock first and
 * alters only a column still `date`; a column already widened answers `true`
 * (the state the op asks for holds) and anything else answers `false`
 * (skipped). MySQL's `MODIFY` to the type it already has changes nothing.
 *
 * The Postgres lock wait is bounded ({@link PUBLISHED_COLUMN_LOCK_WAIT_MS},
 * armed with `SET LOCAL`, so it ends with the transaction). This arm runs
 * inside a publish request, and a waiting ACCESS EXCLUSIVE request queues every
 * later read and write of the table behind it, so an unbounded wait behind one
 * long transaction would stall the table and the request together. A lock
 * timeout answers `false` (skipped) with one `warn` line naming the reason; the
 * publish then answers its `object-column-changes-not-applied` advisory and
 * the column stays `date` until the next publish or `os migrate apply`.
 */
async function widenDateColumnToDatetime(
  this: Pick<SchemaSyncHost, 'isPostgres' | 'knex' | 'logger' | 'managedObjectFields' | 'nowColumnDefault'>,
  table: string,
  column: string,
): Promise<boolean> {
  const dv = this.managedObjectFields.get(table)?.[column]?.defaultValue;
  // The rules `applyDeclaredColumnDefault` applies when it builds the column.
  let declaredDefault: string | null = null;
  if (dv !== undefined && dv !== null) {
    if (isNowDefaultValue(dv)) declaredDefault = this.nowColumnDefault('datetime').toQuery();
    else if (!isRuntimeDefaultToken(dv) && typeof dv !== 'object') declaredDefault = this.knex.raw('?', [dv]).toQuery();
  }
  if (this.isPostgres) {
    try {
      return await widenPostgresDateColumn(this.knex, table, column, declaredDefault);
    } catch (err) {
      if (!isPostgresLockTimeout(err)) throw err;
      this.logger.warn(
        `[schema-drift] ${table}.${column} was not widened to timestamptz: another session held a lock on '${table}' `
          + `for more than ${PUBLISHED_COLUMN_LOCK_WAIT_MS / 1000}s, so the column is still \`date\`. Publish the object `
          + 'again, or run "os migrate apply", once the table is idle.',
      );
      return false;
    }
  }
  // MySQL: `MODIFY` restates the WHOLE column, so the nullability is read and
  // repeated (a `MODIFY` without it would make the column nullable) and the
  // default is the declaration's.
  const [rows] = await this.knex.raw(
    'SELECT DATA_TYPE AS data_type, IS_NULLABLE AS is_nullable FROM information_schema.COLUMNS '
      + 'WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, column],
  );
  const row = rows?.[0];
  const dataType = String(row?.data_type ?? '').toLowerCase();
  if (dataType === 'datetime') return true;
  if (dataType !== 'date') return false;
  const nullability = row.is_nullable === 'NO' ? 'NOT NULL' : 'NULL';
  await this.knex.raw(
    `ALTER TABLE ?? MODIFY ?? DATETIME(${MYSQL_DATETIME_PRECISION}) ${nullability}`
      + (declaredDefault === null ? '' : ` DEFAULT ${declaredDefault}`),
    [table, column],
  );
  return true;
}

/**
 * The Postgres half of {@link widenDateColumnToDatetime}, in one transaction:
 * bound the lock wait, take the table lock, re-read the column, and alter it
 * only while it is still `date`. A lock timeout is thrown to the caller.
 */
async function widenPostgresDateColumn(knex: Knex, table: string, column: string, declaredDefault: string | null): Promise<boolean> {
  return knex.transaction(async (trx) => {
    await trx.raw(`select set_config('lock_timeout', ?, true)`, [`${PUBLISHED_COLUMN_LOCK_WAIT_MS}ms`]);
    await trx.raw('LOCK TABLE ?? IN ACCESS EXCLUSIVE MODE', [table]);
    const found = await trx.raw(
      'SELECT data_type, column_default FROM information_schema.columns '
        + 'WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?',
      [table, column],
    );
    const row = found?.rows?.[0];
    const dataType = String(row?.data_type ?? '').toLowerCase();
    if (dataType.startsWith('timestamp')) return true;
    if (dataType !== 'date') return false;
    if (row.column_default != null) await trx.raw('ALTER TABLE ?? ALTER COLUMN ?? DROP DEFAULT', [table, column]);
    await trx.raw(`ALTER TABLE ?? ALTER COLUMN ?? TYPE timestamptz USING (??::timestamp AT TIME ZONE 'UTC')`, [table, column, column]);
    if (declaredDefault !== null) await trx.raw(`ALTER TABLE ?? ALTER COLUMN ?? SET DEFAULT ${declaredDefault}`, [table, column]);
    return true;
  });
}

/**
 * [#32590] How long a publish's column widening waits for its table
 * lock before it gives up and reports the change not applied. Short on
 * purpose: while the widening's request waits, every later statement on
 * the table waits behind it.
 */
export const PUBLISHED_COLUMN_LOCK_WAIT_MS = 5_000;

/** The body of `SqlDriver#rebuildSqliteTablePatched`; the method's docblock there is its contract. */
export async function rebuildSqliteTablePatched(this: Pick<SchemaSyncHost, 'applyDeclaredColumnDefault' | 'buildRebuiltColumn' | 'introspectColumns' | 'knex' | 'logger' | 'managedObjectFields' | 'managedObjectIndexes' | 'nowColumnDefault' | 'resolveTenantField' | 'syncTableIndexes'>, table: string, ents: ManagedDriftEntry[]): Promise<ManagedDriftEntry[]> {
  const relax = new Set<string>();
  const tighten = new Set<string>();
  const drop = new Set<string>();
  const dropDefault = new Set<string>();
  // The entries this rebuild ACTS on, filled by the same pass that fills the
  // four sets — deliberately not a second list of op types to keep in sync
  // with the branches below. An entry is honoured if and only if one of those
  // branches took it, so the returned set cannot drift from the work done.
  const honoured: ManagedDriftEntry[] = [];
  for (const e of ents) {
    if (e.op.type === 'relax_not_null') relax.add(e.op.column);
    else if (e.op.type === 'tighten_not_null') tighten.add(e.op.column);
    else if (e.op.type === 'drop_column') drop.add(e.op.column);
    else if (e.op.type === 'drop_column_default') dropDefault.add(e.op.column);
    // [#36245] Nothing to collect: the rebuild re-emits every column's DEFAULT
    // from the declaration (below), which IS the restated default.
    else if (e.op.type === 'set_column_default') { /* honoured by the rebuild itself */ }
    // Everything else is IGNORED here and must be reported as such (#11722):
    // widen/narrow varchar (SQLite ignores declared length — nothing to do),
    // `manual_column_type_change` (no reconciler arm on ANY dialect, by
    // decision), and any column op added later, which lands in this branch by
    // default rather than being silently absorbed into `honoured`.
    else continue;
    honoured.push(e);
  }

  const physical = await this.introspectColumns(table);
  const kept = physical.filter((c) => !drop.has(c.name));
  const keptNames = kept.map((c) => c.name);
  const fields = this.managedObjectFields.get(table) ?? {};
  const tmp = `__os_mig_${table}`;
  // [#43351] The swap drops the table's indexes. The ones metadata declares
  // come back from the sync at the end; these are for the others.
  const indexesBefore = await readSqliteTableIndexes(this.knex, table);
  const declaredIndexNames = expectedIndexes({
    table,
    fields,
    tenantField: this.resolveTenantField(table),
    declaredIndexes: this.managedObjectIndexes.get(table),
    physicalColumns: new Set(keptNames),
  }).map((i) => i.name);
  let notRestored: IndexNotRestored[] = [];

  // FK enforcement must be toggled OUTSIDE the transaction (SQLite ignores
  // the PRAGMA inside one). Off during the swap so the rename doesn't trip
  // any dangling references mid-flight.
  await this.knex.raw('PRAGMA foreign_keys = OFF');
  try {
    await this.knex.transaction(async (trx) => {
      await trx.schema.dropTableIfExists(tmp);
      await trx.schema.createTable(tmp, (t) => {
        for (const c of kept) {
          const col = this.buildRebuiltColumn(t, c);
          if (!col) continue;
          const nullable = relax.has(c.name) ? true : tighten.has(c.name) ? false : c.nullable;
          if (!nullable && c.name !== 'id') col.notNullable();
          if (c.name === 'created_at' || c.name === 'updated_at') {
            // #11321: the SAME canonical default {@link createAuditTimestampColumn}
            // emits, not `knex.fn.now()`. This method is SQLite-only (see the
            // `isSqlite` branch in `applyMigrationEntries`), where
            // `knex.fn.now()` is the zone-naive `CURRENT_TIMESTAMP` — so
            // re-emitting it here would silently REVERT a table that was
            // created with the canonical default the moment any unrelated
            // drift (a relaxed NOT NULL, a dropped column) triggered a
            // rebuild. A rebuild must hand back the column `initObjects`
            // would have built.
            col.defaultTo(this.nowColumnDefault('datetime'));
          } else if (!dropDefault.has(c.name)) {
            // Re-emit the METADATA-declared default. The rebuild dropped the
            // original table, so a column whose default is not restated here
            // comes back without one — which is precisely what a
            // `drop_column_default` op wants, and precisely what a
            // `defaultValue: 'NOW()'` sibling must not suffer.
            const f = (fields as Record<string, any>)[c.name];
            if (f) this.applyDeclaredColumnDefault(col, f, f.type || 'string');
          }
        }
      });
      const colList = keptNames.map((n) => `"${n}"`).join(', ');
      await trx.raw(`INSERT INTO "${tmp}" (${colList}) SELECT ${colList} FROM "${table}"`);
      await trx.schema.dropTable(table);
      await trx.schema.renameTable(tmp, table);
      notRestored = await restoreUndeclaredIndexes(trx, indexesBefore, { dropped: drop, declared: declaredIndexNames });
    });
  } finally {
    await this.knex.raw('PRAGMA foreign_keys = ON');
  }

  for (const n of notRestored) {
    // A UNIQUE lost without its column being dropped is a guarantee the
    // operator still expects: the durability channel (AGENTS.md "Degradation
    // log levels"). ⛔ Through the property, so the logger keeps its receiver.
    const message = notRestoredMessage(table, n);
    if (n.index.unique && n.droppedColumns.length === 0 && this.logger.error) this.logger.error(message);
    else this.logger.warn(message);
  }

  // Recreate unique constraints + declared indexes from metadata. The rebuild
  // dropped the original table, so every declared index went with it — this is a fresh
  // materialization, and it must produce the SAME constraints as
  // `initObjects` would. It used to inline its own `uniq_<table>_<col>`
  // single-column DDL, which is how a tenant-scoped field could silently
  // regain a global unique index after any drift rebuild (#3696); both paths
  // now share {@link syncTableIndexes}.
  try {
    const keptSet = new Set(keptNames);
    await this.syncTableIndexes(
      table,
      fields,
      this.managedObjectIndexes.get(table),
      this.resolveTenantField(table),
      keptSet,
    );
  } catch (e: any) {
    this.logger.warn(`[schema-drift] could not fully recreate indexes for '${table}' after rebuild`, e?.message ?? e);
  }

  return honoured;
}

/** The body of `SqlDriver#syncDeclaredIndexes`; the method's docblock there is its contract. */
export async function syncDeclaredIndexes(this: Pick<SchemaSyncHost, 'concurrentIndexState' | 'createHashShadowUniqueIndex' | 'createNullSafeUniqueIndex' | 'explainUnkeyableTextColumn' | 'flushingDeferredDdl' | 'getExistingIndexNames' | 'isPostgres' | 'knex' | 'logDurabilityFailure' | 'logger' | 'probeNullSafeUniqueDuplicates' | 'resolveTenantField'>, tableName: string, indexes: DeclaredIndexInput[], physicalColumns: Set<string>, tenantField?: string | null, fields?: Record<string, any>, options: { existingTable?: boolean; kept?: TableReading } = {}): Promise<void> {
  // #31901: on PostgreSQL an index missing from a table that already existed is
  // built CONCURRENTLY, so writes are not blocked during the build. A table this
  // sync just created is empty and keeps the plain path; other dialects too.
  const concurrent = this.isPostgres && options.existingTable === true;
  const resolvedTenantField = tenantField !== undefined ? tenantField : this.resolveTenantField(tableName);

  // [#48589] The index names a batch read ahead, for as long as every index
  // this table should have is among them. One that is missing is looked for
  // again before it is built, and the later steps read what the build left.
  const keptNames = options.kept?.indexes && new Set(options.kept.indexes.map((i) => i.name));
  const nothingToBuild = keptNames !== undefined && indexes.every((idx) => {
    const norm = normalizeDeclaredIndex(tableName, idx, resolvedTenantField);
    return !norm || keptNames.has(norm.name) || norm.columns.some((c) => !physicalColumns.has(c));
  });
  if (options.kept && !nothingToBuild) delete options.kept.indexes;
  const existing = nothingToBuild ? keptNames : await this.getExistingIndexNames(tableName);

  for (const idx of indexes) {
    const norm = normalizeDeclaredIndex(tableName, idx, resolvedTenantField);
    if (!norm) continue;
    const { name, columns, unique } = norm;
    const nullSafe = new Set(norm.nullSafeColumns ?? []);

    const missing = columns.filter((f) => !physicalColumns.has(f));
    if (missing.length > 0) {
      // Durability, not function (AGENTS.md "Degradation log levels"): the
      // sync goes on and the object serves normally, while DDL the metadata
      // declares did not run. For a UNIQUE index, that means duplicate rows
      // are accepted. So this goes on the durability channel, like the
      // duplicate-row arms further down this loop. One line per skipped index
      // per sync. It states the consequence and the fix, and says whether
      // the index was UNIQUE (the prose, and `unique` in the meta).
      this.logDurabilityFailure(
        `[sql-driver] declared ${unique ? 'UNIQUE ' : ''}index '${name}' on "${tableName}" was NOT created: ` +
          `no column for ${describeMissingIndexColumns(missing, fields)}. ` +
          (unique
            ? `The uniqueness it declares is NOT enforced: duplicate rows are accepted, and the object keeps ` +
              `working as if the constraint existed. `
            : `The index does not exist, and the object keeps working as if it did. `) +
          `Fix the metadata so every column in the index's fields is a stored field of the object, or ` +
          `remove the index ("os validate" refuses a name that is not a field).`,
        { tableName, index: name, fields: columns, missing, unique },
      );
      continue;
    }

    if (existing.has(name)) continue;

    try {
      if (concurrent) {
        const outcome = await buildIndexConcurrently.call(this, {
          table: tableName,
          name,
          columns,
          unique,
          nullSafe,
        });
        if (outcome === 'built') existing.add(name);
        continue;
      }
      if (nullSafe.size > 0) {
        await this.createNullSafeUniqueIndex(tableName, name, columns, nullSafe);
      } else {
        await this.knex.schema.alterTable(tableName, (table) => {
          if (unique) {
            table.unique(columns, { indexName: name });
          } else {
            table.index(columns, name);
          }
        });
      }
      existing.add(name);
    } catch (e: any) {
      // #31901: the lock-wait refusal of an `os migrate apply` must reach the
      // operator. Its wording says "exists" nowhere, but it is rethrown before
      // any arm below can read it, so no arm can ever absorb it.
      if (e && typeof e === 'object' && (e as Record<symbol, unknown>)[LOCK_WAIT_REFUSAL]) throw e;
      const msg = String(e?.message ?? e);
      // A concurrent creator or a pre-existing equivalent index under a
      // different name can race us here — both are benign for our intent
      // (the index exists). Anything else is a real failure.
      if (/already exists|duplicate key name|exists/i.test(msg)) continue;
      // The ERROR OBJECT, not `msg` (#6543). This used to be a private
      // inline regex over the message alone, which is the only channel the
      // SQLite family reliably fills — but Postgres answers this exact
      // failure with `could not create unique index "…"` and puts the
      // verdict on `code` (SQLSTATE 23505) instead, so a message-only read
      // missed the dialect entirely and took the boot down on the very case
      // the branch below exists to absorb. The shared predicate reads
      // `code` / `errno` / `message` / `cause`; see
      // `@objectstack/types`' `unique-violation.ts` for why it is the one
      // name for this question.
      // Commit d0e3a885b: MySQL's refusal of a TEXT key part names a column in a table
      // that was just created successfully, which reads as an index quirk
      // rather than what it is — the object is now registered with its
      // declared uniqueness absent. Re-throw the SAME failure carrying the
      // field-level fix; the boot still fails loudly, it just says why. Since
      // #35862 only a UNIQUE index re-throws; a plain one is logged and the
      // sync goes on (see the `!unique` arm below).
      const unkeyable = await this.explainUnkeyableTextColumn(tableName, name, columns, e);
      if (unkeyable) {
        // #11627: a UNIQUE index MySQL cannot key directly is expressible
        // after all — over a SHA-256 shadow of the same values. Attempted
        // only AFTER the server has refused the direct index, deliberately:
        // the same reasoning `explainRowSizeOverflow` records for the row
        // budget. A pre-flight would have to reproduce MySQL's 3072-byte key
        // arithmetic and, wrong in the strict direction, would move an object
        // to a shadow key on a server that would have taken the real index —
        // a physical schema decided by our arithmetic rather than by the
        // server's. Reacting to the refusal cannot over-apply, and it is what
        // keeps Postgres and SQLite (which never refuse) byte-identical to
        // before: the dialect divergence is selected BY THE ERROR CODE, never
        // by a dialect getter.
        //
        // ⛔ UNIQUE only. A non-unique index exists for an ACCESS PATH, and an
        // index over a hash serves no lookup the planner can find on its own
        // — `WHERE col = ?` cannot use it without rewriting the read side to
        // filter on the digest too. Silently creating one would turn a loud
        // refusal into a table that syncs, costs writes, and accelerates
        // nothing. Those cases stay refused below, and stay tracked.
        if (unique) {
          try {
            // Commit df1c75c4b: the shadow must hash the DECLARED key, so the NULL-safe
            // organization key parts (ADR-0120 D3) ride along — without them
            // the generation expression hashed the RAW columns, `CONCAT`
            // returned NULL for every NULL-organization row, and the rows the
            // COALESCE bucket exists to constrain were constrained by nothing
            // (#5030's shape, reintroduced by the fallback while the boot log
            // reported the constraint as carried).
            if (await this.createHashShadowUniqueIndex(tableName, name, columns, nullSafe)) {
              existing.add(name);
              continue;
            }
          } catch (shadowErr: any) {
            const shadowMsg = String(shadowErr?.message ?? shadowErr);
            if (/already exists|duplicate key name/i.test(shadowMsg)) {
              existing.add(name);
              continue;
            }
            if (nullSafe.size > 0 && isUniqueViolationError(shadowErr)) {
              // Commit df1c75c4b: the shadow ALTER computes the generated column for the
              // EXISTING rows, so a database that accumulated duplicates under
              // the NULL-safe key while the constraint was void fails here
              // with a uniqueness violation — the same data-dependent
              // #5030-made-visible case the direct route handles below. Same
              // disposition: do not take the boot down, name what collided
              // and what fixes it, and let the ADR-0120 D4 drift pre-flight
              // keep reporting the exact rows.
              let report = '';
              try {
                const duplicates = await this.probeNullSafeUniqueDuplicates(tableName, columns, [
                  ...nullSafe,
                ]);
                if (duplicates.length > 0) {
                  report = ` Conflicting group(s): ${formatDuplicateGroups(duplicates)}.`;
                }
              } catch {
                // The probe is a diagnostic; the refusal below stands without it.
              }
              this.logDurabilityFailure(
                `[sql-driver] cannot create hash-shadow unique index '${name}' on "${tableName}" — ` +
                  `existing rows violate the NULL-safe key ${nullSafe.has(COMPANY_KEY_COLUMN) ? '(records without a company count as one group)' : `(duplicates the previous void constraint ` +
                  `admitted: SQL UNIQUE is NULL-distinct, so it never constrained rows without an organization)`}.${report} The constraint '${columns
                    .map((c) => (nullSafe.has(c) ? nullSafeKeyPartSql(c) : c))
                    .join(', ')}' is NOT enforced until the data is deduplicated: run "os migrate plan" ` +
                  `for the conflicting rows (ADR-0120 D4).`,
                shadowMsg,
              );
              continue;
            }
            if (isUniqueViolationError(shadowErr)) {
              // #15479 — the PLAIN unique on the SHADOW route: no
              // organization key part at all (`tenancy: { enabled: false }`
              // or an explicit `unique: 'global'`), reached here because
              // MySQL refused to key the column directly. The uniqueness
              // limb is supplied by the enclosing `if (unique)` a few lines
              // above, which is why this asks only the violation question --
              // the same load-bearing role the explicit `unique &&` limb
              // plays on the direct arm below, where no enclosing block
              // supplies it.
              //
              // This branch used to be part of the NULL-safe one above,
              // behind `nullSafe.size > 0`, so with no organization key part
              // NOTHING fired: the code fell through to
              // `logDurabilityFailure(unkeyable, msg)` + `throw` and the boot
              // DIED carrying `ER_BLOB_KEY_WITHOUT_LENGTH` -- a message about
              // an unkeyable TEXT column, telling the operator to declare a
              // `maxLength` the field already declares, naming NO rows and NO
              // remedy -- while the actual cause was duplicate rows. Commit 61821e54c
              // fixed exactly that on the direct arm; the two arms of one
              // `catch` then disagreed about one question.
              //
              // The message is deliberately NOT the NULL-safe one above.
              // Neither of its clauses is true here: nothing "admitted" these
              // rows (there was no previous void constraint, #5030), and
              // there is no NULL-safe key. Widening the guard while keeping
              // one message would ship a factually FALSE durability log --
              // worse than the throw it replaces, because it sends the
              // operator hunting a NULL-distinct index that never existed.
              // The sentence below is the direct arm's, verbatim; only the
              // route noun ("hash-shadow") is this arm's own, because it is
              // what honestly names which physical route was attempted, and
              // the NULL-safe branch above already spells it that way.
              let report = '';
              try {
                const duplicates = await this.probeNullSafeUniqueDuplicates(tableName, columns, []);
                if (duplicates.length > 0) {
                  report = ` Conflicting group(s): ${formatDuplicateGroups(duplicates)}.`;
                }
              } catch {
                // The probe is a diagnostic; the report below stands without it.
              }
              this.logDurabilityFailure(
                `[sql-driver] cannot create hash-shadow unique index '${name}' on "${tableName}" — existing ` +
                  `rows violate it.${report} The constraint '${columns.join(', ')}' is NOT enforced until the ` +
                  `data is deduplicated: run "os migrate plan" for the conflicting rows.`,
                shadowMsg,
              );
              continue;
            }
            // Fall through to the named refusal, which is still the honest
            // outcome — but say that the shadow route was tried and why it
            // did not land, so this does not read as never having been
            // attempted.
            this.logDurabilityFailure(
              `[sql-driver] hash-shadow UNIQUE index '${name}' on "${tableName}" could not be created; ` +
                `falling back to the refusal below.`,
              shadowMsg,
            );
          }
        }
        this.logDurabilityFailure(unkeyable, msg);
        if (!unique) {
          // #35862: a PLAIN index MySQL refuses to key stays refused (no
          // prefix, no shadow: the scope limit above) and is reported once,
          // on the line just above, on the durability channel. It is NOT
          // thrown. A throw leaves this loop, so no index after this one is
          // attempted, and it leaves `initObjects` for this object, so the
          // old-key index retirement, the drift reconcile and report, the
          // canonical datetime/time/json/boolean backfills and the MySQL
          // datetime/time widenings were all skipped on every boot, for an
          // index whose only job is an access path. The drift report still
          // carries the index as missing, so `os migrate plan` names it too.
          //
          // ⛔ UNIQUE keeps the throw below: there the refusal means a declared
          // constraint is unenforced after the shadow route also failed, and
          // this disposition does not decide that case.
          continue;
        }
        throw Object.assign(new Error(`${unkeyable} (server said: ${msg})`), {
          code: (e as { code?: string }).code,
          cause: e,
        });
      }
      if (nullSafe.size > 0 && isUniqueViolationError(e)) {
        // Existing rows violate the NULL-safe unique — the #5030 defect made
        // visible. Do not take the boot down: the declared constraint is not
        // enforced yet, say so at `error` (from the outside everything looks
        // normal), and let the D4 drift pre-flight report the exact rows.
        this.logDurabilityFailure(nullSafeUniqueViolatedLine(tableName, name, columns), msg);
        continue;
      }
      if (unique && isUniqueViolationError(e)) {
        // Commit 61821e54c — the PLAIN unique: no organization key part at all, reached
        // by `tenancy: { enabled: false }` or by an explicit
        // `unique: 'global'`. It used to fall through to `throw e`, so the
        // boot DIED carrying the database's own error, which names the index
        // and the column and NO rows and NO remedy — while the arm above,
        // one branch away, kept the boot up and told the operator exactly
        // what to do. Same defect, same disposition: the declared constraint
        // is not enforced, say so on the durability channel, name the
        // conflicting groups, and let the boot continue. The D4 pre-flight
        // reports the same rows in `os migrate plan`.
        //
        // ⚠️ The `unique` limb is load-bearing, not decoration. A NON-unique
        // index cannot raise a uniqueness violation, so a failure that reads
        // as one while creating a non-unique index is something else
        // entirely and must keep failing loudly rather than being absorbed
        // into a log line here.
        let report = '';
        try {
          const duplicates = await this.probeNullSafeUniqueDuplicates(tableName, columns, []);
          if (duplicates.length > 0) {
            report = ` Conflicting group(s): ${formatDuplicateGroups(duplicates)}.`;
          }
        } catch {
          // The probe is a diagnostic; the report below stands without it.
        }
        this.logDurabilityFailure(plainUniqueViolatedLine(tableName, name, columns, report), msg);
        continue;
      }
      throw e;
    }
  }
}

/**
 * The durability line for a NULL-safe unique index that existing rows violate.
 * One wording for the two places that find it: the DDL that failed on the
 * duplicates, and (#31901) the probe the PostgreSQL concurrent build runs
 * before its DDL.
 */
function nullSafeUniqueViolatedLine(tableName: string, name: string, columns: readonly string[]): string {
  if (columns.includes(COMPANY_KEY_COLUMN)) {
    return (
      `[sql-driver] cannot create the unique-per-company index '${name}' on "${tableName}" — existing rows violate it ` +
      `(records without a company count as one group). The constraint '${columns.join(', ')}' is NOT enforced until the ` +
      `data is deduplicated: run "os migrate plan" for the conflicting rows (ADR-0120 D4).`
    );
  }
  return (
    `[sql-driver] cannot create NULL-safe unique index '${name}' on "${tableName}" — existing rows ` +
    `violate it (duplicates the previous NULL-distinct index admitted: it never constrained rows ` +
    `without an organization). The constraint ` +
    `'${columns.join(', ')}' is NOT enforced until the data is deduplicated: run "os migrate plan" ` +
    `for the conflicting rows (ADR-0120 D4).`
  );
}

/** The plain-unique twin of {@link nullSafeUniqueViolatedLine}; `report` names the groups, or is empty. */
function plainUniqueViolatedLine(tableName: string, name: string, columns: readonly string[], report: string): string {
  return (
    `[sql-driver] cannot create unique index '${name}' on "${tableName}" — existing rows violate ` +
    `it.${report} The constraint '${columns.join(', ')}' is NOT enforced until the data is ` +
    `deduplicated: run "os migrate plan" for the conflicting rows.`
  );
}

/**
 * #31901: build one index CONCURRENTLY on a PostgreSQL table that already
 * exists. Called by {@link syncDeclaredIndexes} in place of the plain DDL; the
 * mechanism and its measurements are in `pg-concurrent-index.ts`.
 *
 * In order:
 *
 *   1. A lock wait already timed out in this driver's sync: defer without
 *      waiting again, one durability line per index. `CREATE INDEX
 *      CONCURRENTLY` waits for every older transaction in the whole database,
 *      so one long read would otherwise hold the boot for the full bound once
 *      per missing index. Under `os migrate apply` (the deferred-DDL flush)
 *      the refusal is thrown instead.
 *   2. On one autocommit session with `lock_timeout` armed (`lockWaitBoundMs`:
 *      a boot waits 30 seconds, an operator's run the driver's DDL lock-wait
 *      bound), whose work is read and logged while it lasts
 *      (`watchIndexBuild`, #46946).
 *   3. A UNIQUE index: the duplicate probe runs BEFORE the DDL. A concurrent
 *      build over duplicates fails only after the whole build and leaves an
 *      INVALID index, so on dirty data no DDL is sent at all, and the line the
 *      plain path writes after its failed DDL is written instead.
 *   4. An INVALID index under this name that the driver manages is dropped
 *      CONCURRENTLY (with a warn line), then the index is built with `IF NOT
 *      EXISTS`. A plain UNIQUE is then attached as the constraint the plain
 *      path makes.
 *   5. A lock timeout: boot logs at `error` and carries on, and the deferral
 *      in step 1 starts. `os migrate apply` refuses with the lock-wait
 *      refusal (`LOCK_WAIT_REFUSAL`, `DATABASE_ERROR` / 500). The INVALID index
 *      the timeout left is cleaned up by step 4 of the next sync.
 *
 * Any other failure is thrown to {@link syncDeclaredIndexes}'s catch, whose
 * arms already answer a unique violation (a duplicate written between the
 * probe and the build) and an "already exists" race.
 */
async function buildIndexConcurrently(
  this: Pick<SchemaSyncHost, 'concurrentIndexState' | 'flushingDeferredDdl' | 'knex' | 'logDurabilityFailure' | 'logger'>,
  spec: ConcurrentIndexSpec,
): Promise<'built' | 'not-built'> {
  const state = this.concurrentIndexState;
  const waitMs = lockWaitBoundMs(state, this.flushingDeferredDdl || state.operatorRun === true);
  const seconds = waitMs / 1000;
  const windowSeconds = state.lockWaitMs / 1000;
  const what = `${spec.unique ? 'UNIQUE ' : ''}index '${spec.name}' on "${spec.table}"`;
  const unenforced = spec.unique ? ' The uniqueness it declares is NOT enforced until then.' : '';

  // The one-wait window (`ConcurrentIndexDeferral`): for `lockWaitMs` after a
  // build timed out, every other concurrent build defers without waiting, so a
  // process waits at most once per window however many indexes are missing. The
  // window closes itself when its time has passed, and an operator's explicit
  // run closes it at entry.
  const deferredBy = activeConcurrentIndexDeferral(state);
  if (deferredBy !== null) {
    if (this.flushingDeferredDdl) throw deferredDdlLockWaitError(spec.table, seconds, undefined, 'postgres');
    this.logDurabilityFailure(
      `[sql-driver] ${what} was NOT built in this sync: the concurrent index build on ${deferredBy} ` +
        `timed out less than ${windowSeconds}s ago waiting for an older transaction, so the concurrent builds in that ` +
        `window are deferred to the next sync without waiting again.${unenforced} To build it now, end the ` +
        `long-running transaction (pg_stat_activity, the oldest xact_start) and run "os migrate apply".`,
      { tableName: spec.table, index: spec.name, unique: spec.unique, deferredBy },
    );
    return 'not-built';
  }

  const clock = (state.clock ??= new IndexBuildClock());
  state.heldOutMs = clock.heldOutMs;
  let waitedFor: string | null = null;
  try {
    return await withAutocommitSession(this.knex, (run) =>
      withLockTimeout(run, waitMs, async () => {
        const session: any = await run('select pg_backend_pid() as pid');
        const watch = watchIndexBuild(this.knex, Number(session?.rows?.[0]?.pid), what, clock, this.logger);
        let outcome: 'built' | 'not-built' = 'not-built';
        try {
          if (!spec.unique || (await holdsNoDuplicates.call(this, spec, what, run))) {
            outcome = await buildOnSession.call(this, spec, run);
          }
          return outcome;
        } finally {
          waitedFor = watch.waitsFor();
          watch.stop(outcome === 'built');
        }
      }),
    );
  } catch (e) {
    if (!isPostgresLockTimeout(e)) throw e;
    openConcurrentIndexDeferral(state, what);
    if (this.flushingDeferredDdl) throw deferredDdlLockWaitError(spec.table, seconds, e, 'postgres');
    this.logDurabilityFailure(
      `[sql-driver] ${what} was NOT built: the concurrent build timed out after ${seconds}s waiting for an older ` +
        `transaction${waitedFor ? `: ${waitedFor}` : ''}. CREATE INDEX CONCURRENTLY waits for every transaction ` +
        `older than it, on any table of the database. The boot carries on, and for the next ${windowSeconds}s every other concurrent index build is deferred ` +
        `to the next sync without waiting.${unenforced} The next sync drops the INVALID index this left and builds ` +
        `it again. To build it now, end the long-running transaction (pg_stat_activity, the oldest xact_start) and ` +
        `run "os migrate apply".`,
      String((e as any)?.message ?? e),
    );
    return 'not-built';
  }
}

/**
 * Whether the rows already satisfy the UNIQUE index `spec` declares, asked on
 * the session that will build it, so the question is bounded and followed as
 * the build is: over a large table it reads every row too. A `false` is logged.
 */
async function holdsNoDuplicates(
  this: Pick<SchemaSyncHost, 'knex' | 'logDurabilityFailure'>,
  spec: ConcurrentIndexSpec,
  what: string,
  run: (sql: string, bindings?: readonly unknown[]) => Promise<unknown>,
): Promise<boolean> {
  let duplicates: Array<{ key: string; rows: number }>;
  try {
    const onSession = { ref: (id: string) => this.knex.ref(id), raw: run } as unknown as Knex;
    duplicates = await ManagedDriftFacet.probeNullSafeUniqueDuplicates.call({ knex: onSession }, spec.table, [...spec.columns], [...spec.nullSafe]);
  } catch (e: any) {
    if (isPostgresLockTimeout(e)) throw e;
    // Fail safe, as the plan's pre-flight does: without evidence the data is
    // clean, no build is started that could end in an INVALID index.
    this.logDurabilityFailure(
      `[sql-driver] ${what} was NOT built: the duplicate probe that runs before a concurrent UNIQUE build ` +
        `failed, so the build was not started. The uniqueness it declares is NOT enforced until a later sync ` +
        `builds it; "os migrate plan" reports it meanwhile.`,
      String(e?.message ?? e),
    );
    return false;
  }
  if (duplicates.length === 0) return true;
  this.logDurabilityFailure(
    spec.nullSafe.size > 0
      ? nullSafeUniqueViolatedLine(spec.table, spec.name, spec.columns)
      : plainUniqueViolatedLine(spec.table, spec.name, spec.columns, ` Conflicting group(s): ${formatDuplicateGroups(duplicates)}.`),
    { tableName: spec.table, index: spec.name, duplicateGroups: duplicates.length },
  );
  return false;
}

/** Drop what a failed build left under the name, build the index, and attach a plain UNIQUE as the constraint. */
async function buildOnSession(
  this: Pick<SchemaSyncHost, 'knex' | 'logDurabilityFailure' | 'logger'>,
  spec: ConcurrentIndexSpec,
  run: (sql: string, bindings?: readonly unknown[]) => Promise<unknown>,
): Promise<'built' | 'not-built'> {
  if ((await invalidIndexNames(run, spec.table)).has(spec.name)) {
    if ((await indexesBeingBuilt(run, spec.table)).has(spec.name)) {
      // #47036: a second replica, or an operator. The drop below would wait for
      // that build to finish and then remove what it built.
      this.logger.warn(
        `[sql-driver] index '${spec.name}' on "${spec.table}" is being built by another session right now, so ` +
          `this sync leaves it to that build.` +
          (spec.unique ? ' The uniqueness it declares is NOT enforced until that build is done.' : '') +
          ` Should it fail, the next sync or "os migrate apply" builds the index again.`,
      );
      return 'not-built';
    }
    if (!isManagedIndexName(spec.table, { name: spec.name, columns: [...spec.columns], unique: spec.unique })) {
      // Not a name this driver gives, so not this driver's to drop. It stays
      // INVALID: `IF NOT EXISTS` would skip it, and a UNIQUE one cannot be made
      // the constraint below. The sync goes on, so this is the durability channel.
      this.logDurabilityFailure(
        `[sql-driver] index '${spec.name}' on "${spec.table}" exists but is INVALID, and its name is not one ` +
          `this driver manages, so it is left in place.` +
          (spec.unique ? ' The uniqueness it declares is NOT enforced, and the object keeps working as if it were.' : '') +
          ` Drop it ("DROP INDEX CONCURRENTLY") for the next sync to build it.`,
        { tableName: spec.table, index: spec.name, unique: spec.unique },
      );
      return 'not-built';
    }
    this.logger.warn(
      `[sql-driver] dropping INVALID index '${spec.name}' on "${spec.table}", left by a concurrent build that ` +
        `did not finish, and building it again.`,
    );
    await run(dropInvalidIndexSql(this.knex, spec.name));
  }
  await run(concurrentIndexSql(this.knex, spec));
  if (spec.unique && spec.nullSafe.size === 0) {
    const res: any = await run(
      `select 1 from pg_constraint where conname = ? and conrelid = ?::regclass`,
      [spec.name, spec.table],
    );
    if (!res?.rows?.length) await run(attachUniqueConstraintSql(this.knex, spec.table, spec.name));
  }
  return 'built';
}

/** The body of `SqlDriver#createNullSafeUniqueIndex`; the method's docblock there is its contract. */
export async function createNullSafeUniqueIndex(this: Pick<SchemaSyncHost, 'createHashShadowUniqueIndex' | 'isMysql' | 'knex' | 'logDurabilityFailure'>, tableName: string, name: string, columns: string[], nullSafe: ReadonlySet<string>): Promise<void> {
  const q = (id: string) => this.knex.ref(id).toQuery();
  const parts = columns.map((c) => {
    if (!nullSafe.has(c)) return q(c);
    const expr = nullSafeKeyPartSql(c, q(c));
    return this.isMysql ? `(${expr})` : expr;
  });
  const sql = `CREATE UNIQUE INDEX ${q(name)} ON ${q(tableName)} (${parts.join(', ')})`;
  try {
    await this.knex.raw(sql);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    // The positive limb is this site's own question — "does this server
    // reject functional key parts?" — and stays a message test, because
    // that is the only channel the answer is on. The NEGATIVE limb was a
    // seventh spelling of the unique-violation vocabulary (`/duplicate/i`)
    // and is now the shared predicate (#6543): a conflict must never be
    // read as a syntax rejection and silently degraded to the bare
    // composite, and on the `errno`-only shape mysql2 can hand back, a
    // message-only exclusion did not fire.
    const functionalUnsupported =
      this.isMysql && /syntax|functional|not supported|near '\(/i.test(msg) && !isUniqueViolationError(e);
    if (!functionalUnsupported) throw e;
    if (nullSafe.has(COMPANY_KEY_COLUMN)) {
      // MariaDB, MySQL before 8.0.13: the same folded key, in the generated
      // column the hash shadow is (ADR-0120 D1, the note of 2026-12-27). Never
      // the bare columns: they would exempt every record without a company.
      let carried = false;
      let refused: unknown = e;
      try {
        carried = await this.createHashShadowUniqueIndex(tableName, name, columns, nullSafe);
      } catch (shadowErr) {
        // Existing rows violate it: the caller's own arm reports that.
        if (isUniqueViolationError(shadowErr)) throw shadowErr;
        refused = shadowErr;
      }
      if (!carried) {
        this.logDurabilityFailure(
          `[sql-driver] the unique-per-company index '${name}' on "${tableName}" was NOT built: this server takes no ` +
            `functional key part, and the generated column that carries the key instead could not be added. The ` +
            `uniqueness it declares is NOT enforced: duplicate rows are accepted. Fix the cause the server gave, or ` +
            `upgrade to MySQL >= 8.0.13, then re-run "os migrate plan".`,
          String((refused as any)?.message ?? refused),
        );
      }
      return;
    }
    this.logDurabilityFailure(
      `[sql-driver] this MySQL/MariaDB server rejects functional key parts — created '${name}' on ` +
        `"${tableName}" over the BARE columns instead. Rows without an organization are NOT constrained ` +
        `by it (SQL UNIQUE is NULL-distinct): upgrade to MySQL >= 8.0.13 and re-run "os migrate plan" to tighten it (ADR-0120 D3).`,
      msg,
    );
    await this.knex.schema.alterTable(tableName, (table) => {
      table.unique(columns, { indexName: name });
    });
  }
}

/** The body of `SqlDriver#detectTableDrift`; the method's docblock there is its contract. */
export async function detectTableDrift(this: Pick<SchemaSyncHost, 'detectTableIndexDrift' | 'dialectName' | 'fileColumnsMoved' | 'introspectColumns' | 'resolveTenantField' | 'varcharColumnChars'>, tableName: string, fields: Record<string, any>, declaredIndexes?: any[], columns?: IntrospectedColumn[], indexes?: PhysicalIndex[]): Promise<ManagedDriftEntry[]> {
  const cols = columns ?? (await this.introspectColumns(tableName));
  const physical: PhysicalColumn[] = cols.map((c) => ({
    name: c.name,
    type: c.type,
    nullable: c.nullable,
    maxLength: c.maxLength,
    // The raw, dialect-decorated DEFAULT — the only evidence that a column was
    // created by a build which turned a `defaultValue` runtime token into a
    // literal (#4560).
    defaultValue: c.defaultValue,
  }));
  // #12732: `diffManagedTable`'s varchar-length branch asks `createColumn`'s
  // own read-only mirror (`varcharColumnChars`) whether it would even build
  // a varchar for a given field — and for the text family that answer needs
  // keyedness (commit d0e3a885b), the same input `initObjects` / `ensureShardTable`
  // already resolve via `indexedKeyColumns` before any DDL. Resolved here
  // too so the DIFFER'S expectation, not only the DDL, agrees with keyed
  // columns.
  const keyedColumns = indexedKeyColumns({
    table: tableName,
    fields,
    tenantField: this.resolveTenantField(tableName),
    declaredIndexes,
  });
  const out = diffManagedTable({
    table: tableName,
    fields,
    columns: physical,
    dialect: this.dialectName,
    keyedColumns,
    varcharColumnChars: (field, keyed) => this.varcharColumnChars(field, keyed),
    // ADR-0104: the media family's column shape is this deployment's fact,
    // not the type's — the differ must ask the arm the emitter just used.
    fileColumnsMoved: this.fileColumnsMoved,
    // ADR-0131 D10 (ruling record 6269955919, ② A): the tenant column's
    // NOT NULL is the organization-ownership ceremony's, not drift.
    ceremonyOwnedNullability: this.resolveTenantField(tableName),
  });
  // [ADR-0131 D1] A physically NOT NULL tenant column is its own proof that
  // the NULL-safe and the plain tenant key part are one constraint here.
  const tenantField = this.resolveTenantField(tableName);
  const tenantColumnNotNull = !!tenantField && cols.some((c) => c.name === tenantField && c.nullable === false);
  out.push(
    ...(await this.detectTableIndexDrift(
      tableName,
      fields,
      declaredIndexes,
      new Set(cols.map((c) => c.name)),
      tenantColumnNotNull,
      indexes,
    )),
  );
  return out;
}

/** The body of `SqlDriver#detectTableIndexDrift`; the method's docblock there is its contract. */
export async function detectTableIndexDrift(this: Pick<SchemaSyncHost, 'applyNullSafeUniquePreflight' | 'introspectIndexes' | 'isTenantKeyCertified' | 'logger' | 'resolveTenantField' | 'runtimeCreatedIndexes'>, tableName: string, fields: Record<string, any>, declaredIndexes: any[] | undefined, physicalColumns: Set<string>, tenantColumnNotNull = false, indexes?: PhysicalIndex[]): Promise<ManagedDriftEntry[]> {
  const tenantField = this.resolveTenantField(tableName);
  const expected = expectedIndexes({ table: tableName, fields, tenantField, declaredIndexes, physicalColumns });
  const runtimeCreated = this.runtimeCreatedIndexes.get(tableName);
  // #47036: on PostgreSQL an INVALID index a stopped build left is a missing
  // one, and one another session is building is nobody's to create or drop.
  const invalid = readInvalidIndexes(
    tableName, indexes ?? (await this.introspectIndexes(tableName)), new Set(expected.map((i) => i.name)),
    { created: runtimeCreated, tenantField }, this.logger,
  );
  const physical = invalid.physical;
  const tenantKeyCertified =
    tenantColumnNotNull ||
    (carriesNullSafeTenantKeyPart(physical, tenantField) && (await this.isTenantKeyCertified()));
  const entries = invalid.settle(diffManagedIndexes({
    table: tableName,
    expected,
    // `declaredIndexes` goes to BOTH: it is what the table should have, and
    // therefore also what must never be mistaken for legacy debt (#3955).
    legacy: legacyUniqueReplacements({ table: tableName, fields, tenantField, physicalColumns, declaredIndexes, physical }),
    physical,
    // Indexes the framework built through raw DDL on this boot are its own to
    // manage — never this differ's to propose dropping (#4884).
    runtimeCreated,
    // Lets the differ recognise the NULL-safe organization key part as the
    // sync's own vocabulary (ADR-0120 D3).
    tenantField,
    tenantKeyCertified,
  }));
  // ADR-0120 D4: the duplicate pre-flight probe decides each NULL-safe
  // unique op's fate — clean data upgrades the pure tightening to `safe`
  // (dev autoMigrate may apply it); duplicates block the op with a row
  // report. Data-dependent, so it runs HERE, not in the pure differ.
  await this.applyNullSafeUniquePreflight(entries);
  // The declared indexes `expectedIndexes` leaves out because a key column
  // will never materialize (a misspelt name, a virtual `formula` field).
  // `syncDeclaredIndexes` skips each one at `error` on every sync, and this
  // is its plan-side face: a report-only entry, so `os migrate plan` shows
  // the unenforced declaration instead of reporting nothing.
  entries.push(...diffUnbuildableIndexes({ table: tableName, fields, tenantField, declaredIndexes, physicalColumns }));
  return entries;
}

/** The body of `SqlDriver#detectManagedDrift`; the method's docblock there is its contract. */
export async function detectManagedDrift(this: Pick<SchemaSyncHost, 'detectTableDrift' | 'knex' | 'managedObjectFields' | 'managedObjectIndexes'>, objects?: Array<{ name: string; fields?: Record<string, any>; indexes?: any[] }>): Promise<ManagedDriftEntry[]> {
  const tables = new Map<string, { fields: Record<string, any>; indexes?: any[] }>();
  if (objects) {
    for (const o of objects) {
      tables.set(StorageNameMapping.resolveTableName(o), {
        fields: o.fields ?? {},
        indexes: o.indexes,
      });
    }
  } else {
    for (const [t, f] of this.managedObjectFields) {
      tables.set(t, { fields: f, indexes: this.managedObjectIndexes.get(t) });
    }
  }

  const out: ManagedDriftEntry[] = [];
  const present: string[] = [];
  for (const [tableName, meta] of tables) {
    if (!(await this.knex.schema.hasTable(tableName))) continue;
    const entries = await this.detectTableDrift(tableName, meta.fields, meta.indexes);
    // #35862: the TEXT → varchar(n) conversion's category is the data's to
    // decide, so its probe runs here, on the plan's own read of the data.
    await applyTextToVarcharPreflight(this.knex, entries);
    out.push(...entries);
    present.push(tableName);
  }
  // [#41874] A MySQL-family table created before the exact text collation:
  // one report-only finding per table, with the statement the operator runs.
  out.push(...(await detectTextCollationDriftEntries(this.knex, present)));
  out.sort((a, b) => (a.table === b.table ? (a.column ?? '').localeCompare(b.column ?? '') : a.table.localeCompare(b.table)));
  return out;
}

/** The body of `SqlDriver#planMediaColumnMove`; the method's docblock there is its contract. */
export async function planMediaColumnMove(this: Pick<SchemaSyncHost, 'dialectName' | 'introspectColumns' | 'knex' | 'managedObjectFields' | 'mediaFields'>): Promise<MediaColumnMoveScan> {
  const dialect = mediaColumnMoveDialect(this.dialectName);
  if (!dialect) {
    return {
      dialect: this.dialectName,
      plans: [],
      refusals: [
        {
          table: '*',
          column: '*',
          reason: 'dialect_not_supported',
          // ⛔ No tracker id in the string: this `detail` reaches an operator
          // reading a migration report, who has no tracker to resolve one
          // against (`check:doc-authoring`). The card that owns the MySQL
          // leg is #17788; the reader who can resolve that reads this line.
          detail:
            `the ADR-0104 column step has no measured statement for dialect '${this.dialectName}'. ` +
            'The MySQL leg is tracked separately and is settled against a real instance, because ' +
            'its statement ORDER is what the ADR leaves open; no other dialect has been ' +
            'rehearsed. Nothing was planned and nothing ran.',
        },
      ],
    };
  }

  const plans: MediaColumnMovePlan[] = [];
  const refusals: MediaColumnMoveRefusal[] = [];

  for (const [tableName] of this.managedObjectFields) {
    const columns = this.mediaFields[tableName];
    if (!columns || columns.length === 0) continue;
    if (!(await this.knex.schema.hasTable(tableName))) continue;

    let physical: IntrospectedColumn[];
    try {
      physical = await this.introspectColumns(tableName);
    } catch (e: any) {
      refusals.push({
        table: tableName,
        column: '*',
        reason: 'introspection_failed',
        detail:
          `could not read the physical columns of '${tableName}' (${e?.message ?? e}), so the ` +
          'shape of its media columns is unknown and no statement can be chosen for them.',
      });
      continue;
    }
    const byName = new Map(physical.map((c) => [c.name, c]));

    for (const column of columns) {
      const found = byName.get(column);
      if (!found) {
        refusals.push({
          table: tableName,
          column,
          reason: 'column_absent',
          detail:
            `'${tableName}.${column}' is declared as a media field but the datastore has no such ` +
            'column, so there is nothing here to move and nothing that could be verified moved.',
        });
        continue;
      }
      plans.push(
        mediaColumnMovePlan(
          dialect,
          isJsonColumnType(found.type) ? 'retype' : 'unquote',
          tableName,
          column,
        ),
      );
    }
  }

  plans.sort((a, b) => (a.table === b.table ? a.column.localeCompare(b.column) : a.table.localeCompare(b.table)));
  refusals.sort((a, b) => (a.table === b.table ? a.column.localeCompare(b.column) : a.table.localeCompare(b.table)));
  return { dialect, plans, refusals };
}

/** The body of `SqlDriver#reconcileAndWarnDrift`; the method's docblock there is its contract. */
export async function reconcileAndWarnDrift(this: Pick<SchemaSyncHost, 'applyMigrationEntries' | 'autoMigrate' | 'detectTableDrift' | 'driftWarned' | 'isProductionEnv' | 'isTenantKeyCertified' | 'logger' | 'schemaMode'>, tableName: string, fields: Record<string, any>, declaredIndexes?: any[], columns?: IntrospectedColumn[], indexes?: PhysicalIndex[]): Promise<void> {
  // [#45343] What no declaration explains waits while a host still registers
  // installed apps (`held-drift-report.ts`); every other entry is reported here.
  const reportNow = (entries: ManagedDriftEntry[]): Promise<void> => warnDrift.call(this, holdUndeclared(this.driftWarned, tableName, entries, {
    report: (held) => warnDrift.call(this, held),
    say: (d, text) => {
      const k = driftKey(d);
      if (this.driftWarned.has(k)) return;
      this.driftWarned.add(k);
      this.logger.warn(`[schema-drift] ${text}`);
    },
  }));

  let drift: ManagedDriftEntry[];
  try {
    drift = await this.detectTableDrift(tableName, fields, declaredIndexes, columns, indexes);
    // [#48589] `indexes` come only from a batch's read-ahead, which can be older
    // than the change that explains a finding: nothing is altered or reported
    // on it before the table is read again.
    if (drift.length > 0 && indexes !== undefined) drift = await this.detectTableDrift(tableName, fields, declaredIndexes);
  } catch (e: any) {
    this.logger.warn(`[schema-drift] could not introspect '${tableName}' for drift detection`, e?.message ?? e);
    return reportNow([]);
  }
  if (drift.length === 0) return reportNow([]);

  const autoOn = this.autoMigrate === 'safe' && this.schemaMode === 'managed';
  if (autoOn && this.isProductionEnv()) {
    this.logger.warn(
      `[schema-drift] autoMigrate='safe' is ignored under NODE_ENV=production — schema is never auto-altered in production. Run 'os migrate' deliberately.`,
    );
  } else if (autoOn) {
    const safe = drift.filter((d) => d.category === 'safe');
    if (safe.length > 0) {
      try {
        const { applied } = await this.applyMigrationEntries(safe, { allowDestructive: false });
        for (const d of applied) {
          // ⛔ Call through the PROPERTY, never an extracted `(a ?? b)(…)`
          // reference: that evaluates to the bare function and invokes it with
          // `this === undefined`, which `@objectstack/core`'s class-based
          // `ObjectLogger` throws on — its `info`/`warn` reach for `this.write`
          // (#12792). ⛔ And NOT routed through {@link logDurabilityFailure}:
          // this line reports a reconcile that SUCCEEDED, so its channel is
          // `info`, and the durability channel would escalate a functional
          // report to `error` — the over-application AGENTS.md warns trains
          // everyone to skim `error`. Keep the level, the fallback AND the
          // receiver.
          const reconciled = `[schema-drift] auto-reconciled ${d.op.type} on ${d.table}.${d.column ?? ''}`;
          if (this.logger.info) this.logger.info(reconciled);
          else this.logger.warn(reconciled);
        }
        // Re-detect so the warnings below reflect the post-reconcile state.
        drift = await this.detectTableDrift(tableName, fields, declaredIndexes);
      } catch (e: any) {
        this.logger.warn(`[schema-drift] dev auto-reconcile failed for '${tableName}' — falling back to warning`, e?.message ?? e);
      }
    }
  }

  await reportNow(drift);
}

/** The boot's line for each drift entry, once per driver. */
async function warnDrift(this: Pick<SchemaSyncHost, 'driftWarned' | 'isTenantKeyCertified' | 'logger'>, drift: readonly ManagedDriftEntry[]): Promise<void> {
  // [ADR-0131 D10 item 5] An `organization_id` drop is the ownership
  // ceremony's until the database is certified: `--allow-destructive` is
  // refused there, so the line names the ceremony instead. Asked once per
  // table, and only when such a drop is about to be warned.
  let certified: boolean | undefined;
  for (const d of drift) {
    const k = driftKey(d);
    if (this.driftWarned.has(k)) continue;
    this.driftWarned.add(k);
    if (isCeremonyOwnedColumnDrop(d) && !(certified ??= await this.isTenantKeyCertified())) {
      this.logger.warn(`[schema-drift] ${ceremonyOwnedDropFinding(d)}`);
      continue;
    }
    this.logger.warn(`[schema-drift] ${d.message}`);
  }
}

/**
 * [#32590] Is this drift entry a column change the publish of the declaration
 * applies? Every `safe` column entry — the class that cannot lose data or fail
 * on existing rows (a wider varchar, a dropped or restated column DEFAULT, a `date`
 * column widened to the declared `datetime`) — and the one `needs_confirm`
 * entry whose declaration says so in words: a NOT NULL column whose field
 * declares `storage: { notNull: false }`. That entry stays `needs_confirm` for
 * dev auto-reconcile (ADR-0113 D5, "never auto-applied"); the publish of that
 * declaration IS the deliberate relax D5 asks for. Index entries are not column
 * changes and stay with `os migrate apply`, which owns their build window.
 */
function isPublishedColumnChange(d: ManagedDriftEntry, fields: Record<string, any> | undefined): boolean {
  if (isIndexDriftOp(d.op)) return false;
  if (d.category === 'safe') return true;
  return isDeclaredRelaxPair(d, fields);
}

/**
 * [#32590 / #36596] The `needs_confirm` entries a declared `storage: { notNull:
 * false }` makes deliberate: the relax of the NOT NULL column, and the drop of
 * a stale literal DEFAULT the differ pairs with that relax (never proposed
 * without it). Applying the relax alone would keep storing the old default.
 */
function isDeclaredRelaxPair(d: ManagedDriftEntry, fields: Record<string, any> | undefined): boolean {
  return (d.op.type === 'relax_not_null' || d.op.type === 'drop_column_default') && d.category === 'needs_confirm'
    && fields?.[d.op.column]?.storage?.notNull === false;
}

/** The body of `SqlDriver#applyPublishedColumnChanges`; the method's docblock there is its contract. */
export async function applyPublishedColumnChanges(this: Pick<SchemaSyncHost, 'applyMigrationEntries' | 'deferredDdl' | 'detectManagedDrift' | 'logger'>, obj: { name: string; fields?: Record<string, any>; indexes?: any[] }): Promise<{ applied: ManagedDriftEntry[]; skipped: ManagedDriftEntry[] }> {
  // A deferred-DDL driver (`os migrate plan`) records schema work and runs
  // none; its sync above recorded this object, so there is nothing to apply.
  if (this.deferredDdl) return { applied: [], skipped: [] };
  // Through the public, overridable doors on purpose: a driver whose drift is
  // read and applied over another transport (the Turso REMOTE face) answers
  // both, and says which entries it cannot perform.
  const drift = await this.detectManagedDrift([obj]);
  const changes = drift.filter((d) => isPublishedColumnChange(d, obj.fields));
  if (changes.length === 0) return { applied: [], skipped: [] };
  const result = await this.applyMigrationEntries(changes, { allowDestructive: false });
  for (const d of result.applied) {
    // Through the PROPERTY, with the `warn` fallback, as `reconcileAndWarnDrift`
    // reports its own applied entries.
    const line = `[schema-drift] the publish of '${obj.name}' applied ${d.op.type} on ${d.table}.${d.column ?? ''}`;
    if (this.logger.info) this.logger.info(line);
    else this.logger.warn(line);
  }
  return result;
}

/**
 * [#33724] Is this drift entry a relax the install of a package applies? The
 * `needs_confirm` relax of a NOT NULL column whose field declares `storage: {
 * notNull: false }` in words — the entry {@link isPublishedColumnChange} selects
 * for a publish — and only on a column the caller names: the ones the
 * installing package's own declaration says so for.
 */
function isInstallRelaxation(d: ManagedDriftEntry, fields: Record<string, any> | undefined, columns: ReadonlySet<string>): boolean {
  return isDeclaredRelaxPair(d, fields) && columns.has(d.op.column ?? '');
}

/** The body of `SqlDriver#relaxDeclaredNotNull`; the method's docblock there is its contract. */
export async function relaxDeclaredNotNull(this: Pick<SchemaSyncHost, 'applyMigrationEntries' | 'deferredDdl' | 'detectManagedDrift' | 'logger'>, obj: { name: string; fields?: Record<string, any>; indexes?: any[] }, columns: Iterable<string>, opts: { packageId?: string } = {}): Promise<{ applied: ManagedDriftEntry[]; skipped: ManagedDriftEntry[] }> {
  // A deferred-DDL driver (`os migrate plan`) runs no schema work.
  if (this.deferredDdl) return { applied: [], skipped: [] };
  const named = new Set(columns);
  if (named.size === 0) return { applied: [], skipped: [] };
  // Through the public doors, as {@link applyPublishedColumnChanges} reads and
  // applies: a face that applies over another transport answers for itself.
  const drift = await this.detectManagedDrift([obj]);
  const changes = drift.filter((d) => isInstallRelaxation(d, obj.fields, named));
  if (changes.length === 0) return { applied: [], skipped: [] };
  const result = await this.applyMigrationEntries(changes, { allowDestructive: false });
  const by = opts.packageId ? `the install of package '${opts.packageId}'` : 'the package install';
  for (const d of result.applied) {
    const line = `[schema-drift] ${by} applied ${d.op.type} on ${d.table}.${d.column ?? ''}`;
    if (this.logger.info) this.logger.info(line);
    else this.logger.warn(line);
  }
  return result;
}

/**
 * The body of `SqlDriver#applyMigrationEntries`; the method's docblock there is
 * its contract.
 *
 * #31901: an operator's run waits for itself. It closes the concurrent index
 * builds' deferral window an earlier sync opened (`ConcurrentIndexDeferral`)
 * at entry, unconditionally, then applies the entries. Its own builds wait an
 * operator's bound, not a boot's (`lockWaitBoundMs`). A boot that calls this
 * door says so (`bootRun`, #46946) and is treated as the boot's own reconcile.
 */
export async function applyMigrationEntries(this: Pick<SchemaSyncHost, 'applyDriftOpInPlace' | 'applyIndexDriftOp' | 'assertSchemaMutable' | 'concurrentIndexState' | 'dialectName' | 'isSqlite' | 'logger' | 'rebuildSqliteTablePatched'>, entries: ManagedDriftEntry[], opts: { allowDestructive?: boolean } = {}): Promise<{ applied: ManagedDriftEntry[]; skipped: ManagedDriftEntry[] }> {
  const state = this.concurrentIndexState;
  if (state.bootRun) return applyMigrationEntriesKeepingDeferral.call(this, entries, opts);
  clearConcurrentIndexDeferral(state);
  state.operatorRun = true;
  try {
    return await applyMigrationEntriesKeepingDeferral.call(this, entries, opts);
  } finally {
    state.operatorRun = false;
  }
}

/**
 * {@link applyMigrationEntries} without its reset of the concurrent index
 * builds' deferral window (#31901): the boot's own drift reconcile
 * ({@link reconcileAndWarnDrift}) applies safe entries once per object inside
 * one sync, and a reset there would let every object wait the full bound again.
 */
export async function applyMigrationEntriesKeepingDeferral(this: Pick<SchemaSyncHost, 'applyDriftOpInPlace' | 'applyIndexDriftOp' | 'assertSchemaMutable' | 'dialectName' | 'isSqlite' | 'logger' | 'rebuildSqliteTablePatched'>, entries: ManagedDriftEntry[], opts: { allowDestructive?: boolean } = {}): Promise<{ applied: ManagedDriftEntry[]; skipped: ManagedDriftEntry[] }> {
  this.assertSchemaMutable('reconcileManagedSchema');
  const allowDestructive = opts.allowDestructive === true;

  const applied: ManagedDriftEntry[] = [];
  const skipped: ManagedDriftEntry[] = [];

  const candidates = entries.filter((d) => {
    if (d.category === 'destructive' && !allowDestructive) {
      skipped.push(d);
      return false;
    }
    return true;
  });
  if (candidates.length === 0) return { applied, skipped };

  // Index ops (#3728) are portable DDL on every dialect — no ALTER COLUMN, no
  // SQLite table rebuild — so they take their own path. Column ops run FIRST:
  // a `drop_column` takes its indexes with it, and on SQLite the rebuild
  // re-materializes the whole index set from metadata, which may already
  // satisfy the index entries below (they are idempotent, so that is fine).
  //
  // [#43404] MySQL's `drop_column` does NOT take its indexes with it (see
  // `mysql-column-drop.ts`). So on a table that loses a column there, the
  // entries that retire or rebuild an index run after the other column ops and
  // BEFORE the drops. Dropped first, the column would take an index that has
  // its own `drop_index` entry, and that entry would then find nothing and be
  // reported skipped.
  const dropsColumn = new Set(
    this.dialectName === 'mysql' ? candidates.filter((d) => d.op.type === 'drop_column').map((d) => d.table) : [],
  );
  const isDeferredDrop = (d: ManagedDriftEntry) => d.op.type === 'drop_column' && dropsColumn.has(d.table);
  const isEarlyIndexOp = (d: ManagedDriftEntry) =>
    (d.op.type === 'drop_index' || d.op.type === 'recreate_index') && dropsColumn.has(d.table);
  const columnEntries = candidates.filter((d) => !isIndexDriftOp(d.op) && !isDeferredDrop(d));
  const indexEntries = candidates.filter((d) => isIndexDriftOp(d.op));

  // One entry at a time: a refused one is logged and skipped, and never stops
  // the entries after it.
  const applyOne = async (d: ManagedDriftEntry, what: string, run: () => Promise<boolean>): Promise<boolean> => {
    let ok = false;
    try {
      ok = await run();
    } catch (e: any) {
      this.logger.warn(`[schema-drift] failed to reconcile ${what}`, e?.message ?? e);
    }
    (ok ? applied : skipped).push(d);
    return ok;
  };
  const applyIndexEntry = (d: ManagedDriftEntry) => applyOne(d, `index on '${d.table}'`, () => this.applyIndexDriftOp(d.op));

  // Group by table — SQLite reconciles a whole table in one rebuild.
  const byTable = new Map<string, ManagedDriftEntry[]>();
  for (const d of columnEntries) {
    (byTable.get(d.table) ?? byTable.set(d.table, []).get(d.table)!).push(d);
  }

  for (const [table, ents] of byTable) {
    try {
      if (this.isSqlite) {
        // `applied` means "this op happened", not "a rebuild ran" — every
        // consumer reads it that way (`reconcileAndWarnDrift` logs
        // "auto-reconciled <op> on <table>", the artifact boot gate prints
        // "↪ migrated <op>"). The rebuild honours four op types and
        // IGNORES the rest (#11722), so reporting the whole batch applied
        // turned an op that never happened into a green log line: the
        // finding is still there on the next boot, reports as drift again,
        // and is "migrated" again — a loop with no failing signal anywhere
        // in it. So only the entries the rebuild actually acted on are
        // reported applied, and the remainder is skipped and logged in the
        // SAME words the in-place arm uses for an op its dialect cannot do
        // ({@link applyDriftOpInPlace}).
        const honoured = new Set(await this.rebuildSqliteTablePatched(table, ents));
        for (const d of ents) {
          if (honoured.has(d)) {
            applied.push(d);
            continue;
          }
          this.logger.warn(
            `[schema-drift] ${d.op.type} on ${d.table}.${d.column ?? ''} is unsupported on dialect '${this.dialectName}' — skipped`,
          );
          skipped.push(d);
        }
      } else {
        for (const d of ents) await applyOne(d, `'${table}'`, () => this.applyDriftOpInPlace(d.op));
      }
    } catch (e: any) {
      this.logger.warn(`[schema-drift] failed to reconcile '${table}'`, e?.message ?? e);
      for (const d of ents) if (!applied.includes(d)) skipped.push(d);
    }
  }

  // A rebuild refused here leaves an index metadata still declares, over its
  // old columns. The drops below must not remove it on the way.
  const keepIndexes = new Map<string, string[]>();
  for (const d of indexEntries.filter(isEarlyIndexOp)) {
    if ((await applyIndexEntry(d)) || d.op.type !== 'recreate_index') continue;
    (keepIndexes.get(d.table) ?? keepIndexes.set(d.table, []).get(d.table)!).push(d.op.indexName);
  }
  for (const d of candidates.filter(isDeferredDrop)) {
    if (d.op.type !== 'drop_column') continue;
    const op: ColumnDropOp = { ...d.op, keepIndexes: keepIndexes.get(d.table) };
    await applyOne(d, `'${d.table}'`, () => this.applyDriftOpInPlace(op));
  }

  for (const d of indexEntries.filter((d) => !isEarlyIndexOp(d))) await applyIndexEntry(d);
  return { applied, skipped };
}

/**
 * How many candidate cells {@link SqlDriver.backfillCanonicalJsonEncoding}
 * reads per page. It bounds the memory one column's pass holds, never how much
 * of the column one pass converges: the pass walks every page.
 */
const SQLITE_JSON_BACKFILL_PAGE_SIZE = 500;

/**
 * [#9354] How long a widening ALTER waits for a metadata lock, in seconds.
 *
 * Named for the seam it arrived on; since commit 8bbf45947 it governs BOTH callers of
 * {@link SqlDriver.runWideningAlters} — the deferred-DDL flush and boot
 * schema-sync.
 *
 * MySQL's own default for `lock_wait_timeout` is **31,536,000 — one year**. A
 * widening `ALTER … MODIFY COLUMN` needs an exclusive metadata lock on the
 * table, so a single long-running transaction elsewhere (an open REPEATABLE
 * READ snapshot, a forgotten `BEGIN` in a psql-style shell, a stuck report
 * query) parks the ALTER in `Waiting for table metadata lock` for that long.
 * Nothing prints. `os migrate apply` looks like it hung, and no operator can
 * tell that from a crash — which is the condition this bound exists to end.
 *
 * # Why 120 seconds
 *
 * The bound is a diagnosis deadline, not a capacity knob: its job is to end the
 * silence, not to decide how patient a migration may be. So it is chosen as the
 * shortest wait that still clears the legitimate blockers, and no longer.
 *
 *   - **Above the noise.** Normal OLTP transactions on a table being migrated
 *     hold their metadata lock for milliseconds. Two minutes is three orders of
 *     magnitude above that, so an ordinary busy table never trips it — the bound
 *     does not convert a working migration into a failing one.
 *   - **Below an operator's patience.** A command that has printed nothing for
 *     two minutes is still within the window where the operator is watching it.
 *     At ten minutes they have already reached for `SHOW PROCESSLIST` or killed
 *     it, so a bound that fires later than that arrives after the diagnosis it
 *     was supposed to provide.
 *   - **Minutes-scale, per the ruling**, and deliberately at the low end of it:
 *     failing fast is cheap here. `os migrate apply` is re-runnable and the
 *     widening is idempotent (`migrateMysqlDatetimeColumns` re-reads
 *     `information_schema` and does nothing when the column is already
 *     `DATETIME(3)`), so the cost of a bound that fires too eagerly is one
 *     re-run once the blocker is gone — against an unbounded hang as the cost of
 *     one that never fires.
 *
 * # The same number on boot (commit 8bbf45947)
 *
 * Boot schema-sync arms this bound too, at the same value rather than a longer
 * one. Everything above is reasoning about how long a legitimate metadata-lock
 * holder can plausibly hold it — a property of the lock, not of who is waiting
 * on it. Boot's difference from the flush is what happens when the bound fires
 * (boot reports at `error` and carries on; the flush refuses), never how long
 * it waits.
 *
 * ⛔ Deliberately NOT configurable, and deliberately NOT retried — the 2026-08-17
 * ruling's explicit minimality. Both wait for measured demand. A knob added now
 * would have to be supported forever on the evidence of one CI stall.
 */
export const DEFERRED_DDL_LOCK_WAIT_TIMEOUT_SECONDS = 120;

/**
 * [#9354] MySQL's lock-wait timeout, as it arrives through mysql2 and knex.
 *
 * `ER_LOCK_WAIT_TIMEOUT` (**errno 1205**) is what BOTH lock waits raise — the
 * InnoDB row-lock timeout (`innodb_lock_wait_timeout`) and the metadata-lock
 * timeout (`lock_wait_timeout`) this bound arms. The ALTER path can only be
 * blocked by the second, so on this seam 1205 means the metadata lock.
 *
 * Both spellings are checked because the two layers carry different ones:
 * mysql2 sets a string `code` (`'ER_LOCK_WAIT_TIMEOUT'`) alongside the numeric
 * `errno`, and a wrapper that rebuilds the error commonly keeps one and drops
 * the other. `cause` is followed because knex re-throws the driver error with
 * the original attached — the same cause-chaining
 * {@link backendStatementFaultError} relies on, and the reason a recognizer
 * that inspected only the top-level error would go quietly blind.
 *
 * ⛔ Message text is NOT sniffed. MySQL and MariaDB word this differently and
 * both translate it, so a prose match is a recognizer that fails in another
 * locale — silently, back to the year-long hang.
 */
function isMysqlLockWaitTimeout(err: unknown, depth = 0): boolean {
  if (!err || typeof err !== 'object' || depth > 4) return false;
  const e = err as { errno?: unknown; code?: unknown; cause?: unknown };
  if (Number(e.errno) === 1205) return true;
  if (e.code === 'ER_LOCK_WAIT_TIMEOUT') return true;
  return isMysqlLockWaitTimeout(e.cause, depth + 1);
}

/**
 * [#9354] The refusal a blocked deferred-DDL widening ALTER fails with.
 *
 * # Why this is thrown at all, when every sibling here is swallowed
 *
 * {@link SqlDriver.migrateMysqlDatetimeColumns} logs and swallows its failures
 * on purpose: correctness never depends on the widening having run, and a
 * migration must not take boot down. That policy is right for boot and wrong
 * for the flush. `os migrate apply` is a command an operator RAN, whose whole
 * contract is to report what it did; a swallowed lock wait there prints
 * "Applied 0 change(s)" and reports success while the widening silently did not
 * happen. So the escape is scoped exactly to this condition on exactly that
 * path — every other failure keeps the swallow it has today.
 *
 * # `DATABASE_ERROR` / 500
 *
 * The 2026-08-17 ruling requires a code from the CLOSED standard vocabulary
 * (ADR-0112), from the `DATABASE_ERROR` family, naming the lock wait. That is
 * the catalog's own "database operation failed", and it is the same pair
 * {@link backendStatementFaultError} answers with one refusal over — so this
 * mints nothing and adds no code to the catalog. 500 rather than 4xx: nothing
 * about the operator's request is at fault. The blocker is another session.
 *
 * # The message carries the diagnosis, because it is the only thing shown
 *
 * `os migrate apply` prints `error.message` and exits 1 — `code` and `status`
 * reach programmatic consumers, but the operator reads this sentence and
 * nothing else. So it names the lock wait, the table, the bound it hit, and the
 * one thing that resolves it. The table name is the operator's own schema
 * (the line beside it already logs it), so naming it discloses nothing new —
 * and unlike the query-refusal envelope there is no caller-bound literal here
 * to leak: the statement's only bindings are the table and column.
 */
function deferredDdlLockWaitError(table: string, seconds: number, cause: unknown, dialect: 'mysql' | 'postgres' = 'mysql'): Error {
  const err = new Error(
    dialect === 'postgres'
      ? // #31901: the PostgreSQL arm, raised by a concurrent index build. Its
        // wait is wider than MySQL's: CONCURRENTLY waits for every transaction
        // older than it, on any table of the database, so the holder need not
        // touch this table at all, and the sentence says so.
        `Migration of table '${table}' timed out after ${seconds}s waiting for a PostgreSQL lock ` +
        '(lock_timeout) while building an index concurrently. CREATE INDEX CONCURRENTLY waits for every ' +
        'transaction older than it, on any table of the database, so a long-running transaction or an ' +
        'open, uncommitted session anywhere holds it. The index was not built. Identify the holder in ' +
        '`pg_stat_activity` (the oldest `xact_start`), end it, then re-run `os migrate apply`: the build is ' +
        'idempotent, and an INVALID index this attempt left behind is dropped and built again.'
      : `Migration of table '${table}' timed out after ${seconds}s waiting for a MySQL metadata ` +
        'lock (lock_wait_timeout). Another session is holding a lock on the table — a long-running ' +
        'transaction or an open, uncommitted session. No schema change was made. Identify the ' +
        "holder with `SHOW PROCESSLIST` or by querying `performance_schema.metadata_locks`, end " +
        'it, then re-run `os migrate apply` — the widening is idempotent, so re-running is safe.',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.DATABASE_ERROR;
  err.status = 500;
  Object.defineProperty(err, LOCK_WAIT_REFUSAL, { value: true, enumerable: false });
  // Non-enumerable, like every sibling refusal in this file: the carrier must be
  // readable by cause-following predicates and invisible to `JSON.stringify`.
  Object.defineProperty(err, 'cause', {
    value: cause,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  return err;
}

/** The body of `SqlDriver#backfillCanonicalDatetimes`; the method's docblock there is its contract. */
export async function backfillCanonicalDatetimes(this: Pick<SchemaSyncHost, 'canonicalDatetimeFields' | 'countNonTemporalTextRows' | 'datetimeFields' | 'isSqlite' | 'knex' | 'logger' | 'sqliteCanonicalDatetimeSql' | 'sqliteNonTemporalTextSql'>, table: string, tableExisted: boolean): Promise<void> {
  const fields = this.datetimeFields[table];
  if (!this.isSqlite || !fields || fields.size === 0) return;

  const clean = (this.canonicalDatetimeFields[table] ??= new Set<string>());
  // A table created by this very call is empty, so every datetime column in it
  // is canonical without a single row being read.
  if (!tableExisted) {
    for (const field of fields) clean.add(field);
    return;
  }

  const canonical = this.sqliteCanonicalDatetimeSql('??');
  // The expression spells `??` 4×, and the statement uses it twice (the SET
  // value and the WHERE guard) — hence the column name repeated per use.
  const exprBindings = (field: string) => [field, field, field, field];
  // #6009: the rows whose only reading is the julian-day limb.
  const guard = this.sqliteNonTemporalTextSql('??');
  const guardBindings = (field: string): string[] =>
    Array(SQLITE_NON_TEMPORAL_TEXT_REFS).fill(field);
  for (const field of fields) {
    try {
      const withheld = await this.countNonTemporalTextRows(table, field, canonical, exprBindings(field));
      const res = await this.knex.raw(
        `update ?? set ?? = ${canonical} where ?? is not null and ?? is not ${canonical} and not ${guard}`,
        [
          table, field, ...exprBindings(field),
          field, field, ...exprBindings(field), ...guardBindings(field),
        ],
      );
      const converted = (res as any)?.changes ?? 0;
      if (converted) {
        this.logger.info?.(
          `[sql-driver] canonicalised datetime storage for ${table}.${field}: every value is now one ` +
            `UTC ISO-8601 text form, so filters and sorts compare instants rather than mixed encodings`,
          { rowsConverted: converted },
        );
      }
      if (withheld > 0) {
        // #6009 — the tracker id stays in this comment, never in the string:
        // an operator reading the log has no way to resolve one.
        this.logger.warn(
          `[sql-driver] left ${withheld} row(s) of ${table}.${field} unconverted: ` +
          `their stored value is a bare number, which SQLite's date functions read as a ` +
          `JULIAN DAY, so canonicalising them would overwrite the original bytes with a ` +
          `date nobody wrote. Reads are unchanged — the column keeps its (unindexed) ` +
          `read-side repair until the values are corrected or cleared at the source`,
          { table, field, rowsWithheld: withheld },
        );
        continue;
      }
      clean.add(field);
    } catch (err) {
      // Correctness does not depend on this succeeding — only performance does.
      this.logger.warn(
        `[sql-driver] could not canonicalise datetime storage for ${table}.${field}; ` +
        `queries stay correct via the read-side repair`,
        { error: err instanceof Error ? err.message : String(err) },
      );
    }
  }
}

/** The body of `SqlDriver#countNonTemporalTextRows`; the method's docblock there is its contract. */
export async function countNonTemporalTextRows(this: Pick<SchemaSyncHost, 'knex' | 'sqliteNonTemporalTextSql'>, table: string, field: string, canonicalSql: string, exprBindings: string[]): Promise<number> {
  const guard = this.sqliteNonTemporalTextSql('??');
  const res: any = await this.knex.raw(
    `select count(*) as n from ?? where ?? is not null and ?? is not ${canonicalSql} and ${guard}`,
    [
      table, field, field, ...exprBindings,
      ...Array(SQLITE_NON_TEMPORAL_TEXT_REFS).fill(field),
    ],
  );
  return Number((Array.isArray(res) ? res[0] : res)?.n ?? 0);
}

/** The body of `SqlDriver#backfillCanonicalJsonEncoding`; the method's docblock there is its contract. */
export async function backfillCanonicalJsonEncoding(this: Pick<SchemaSyncHost, 'convergeJsonColumn' | 'isSqlite' | 'jsonFields' | 'logger'>, table: string, tableExisted: boolean): Promise<void> {
  const fields = this.jsonFields[table];
  if (!this.isSqlite || !fields || fields.length === 0) return;
  // A table created by this very call is empty, so every json column in it is
  // canonical without a single row being read.
  if (!tableExisted) return;

  for (const field of fields) {
    const tally = { converted: 0, withheld: 0 };
    try {
      await this.convergeJsonColumn(table, field, tally);
    } catch (err) {
      // Correctness does not depend on this succeeding: `formatOutput` keeps
      // its parse fallback precisely so an un-migrated row still reads back
      // as the string it is.
      this.logger.warn(
        `[sql-driver] could not canonicalise json storage for ${table}.${field}; ` +
        `reads stay correct via formatOutput's parse fallback`,
        { error: err instanceof Error ? err.message : String(err), rowsConverted: tally.converted },
      );
      continue;
    }
    if (tally.converted) {
      this.logger.info?.(
        `[sql-driver] canonicalised json storage for ${table}.${field}: plain-text cells are now ` +
          `JSON-encoded strings, the one encoding a json column holds on every dialect`,
        { rowsConverted: tally.converted },
      );
    }
    if (tally.withheld) {
      this.logger.info?.(
        `[sql-driver] left ${tally.withheld} json cell(s) of ${table}.${field} as stored: ` +
        `SQLite's json_valid() rejects them but they parse as JSON (e.g. nested past ` +
        `SQLite's JSON depth limit), so they already read back as the value they encode`,
        { rowsWithheld: tally.withheld },
      );
    }
  }
}

/** The body of `SqlDriver#convergeJsonColumn`; the method's docblock there is its contract. */
export async function convergeJsonColumn(this: Pick<SchemaSyncHost, 'knex'>, table: string, field: string, tally: { converted: number; withheld: number }): Promise<void> {
  let cursor: number | undefined;
  for (;;) {
    const page = this.knex(table)
      .select(this.knex.raw('rowid as ??', ['rid']), this.knex.raw('?? as ??', [field, 'val']))
      .whereRaw(`typeof(??) = 'text' and json_valid(??) = 0`, [field, field]);
    if (cursor !== undefined) page.andWhereRaw('rowid > ?', [cursor]);
    const rows = (await page.orderByRaw('rowid').limit(SQLITE_JSON_BACKFILL_PAGE_SIZE)) as Array<{
      rid: number;
      val: unknown;
    }>;

    const writes: Array<{ rid: number; stored: string; next: string }> = [];
    for (const row of rows) {
      const next = typeof row.val === 'string' ? recoverUnencodedJsonText(row.val) : null;
      if (next === null) tally.withheld++;
      else writes.push({ rid: row.rid, stored: row.val as string, next });
    }
    if (writes.length > 0) {
      tally.converted += await this.knex.transaction(async (trx) => {
        let changed = 0;
        for (const w of writes) {
          changed += await trx(table)
            .whereRaw(`rowid = ? and typeof(??) = 'text' and ?? = ?`, [w.rid, field, field, w.stored])
            .update({ [field]: w.next });
        }
        return changed;
      });
    }

    if (rows.length < SQLITE_JSON_BACKFILL_PAGE_SIZE) return;
    const last = rows[rows.length - 1].rid;
    // The cursor must advance, or the same page would be read forever. A
    // rowid past 2^53 comes back rounded and can stall it; the rest of the
    // column then stays legacy, which reads the same.
    if (cursor !== undefined && !(last > cursor)) return;
    cursor = last;
  }
}

/** The body of `SqlDriver#backfillCanonicalTimes`; the method's docblock there is its contract. */
export async function backfillCanonicalTimes(this: Pick<SchemaSyncHost, 'canonicalTimeFields' | 'countNonTemporalTextRows' | 'isSqlite' | 'knex' | 'logger' | 'sqliteCanonicalTimeSql' | 'sqliteNonTemporalTextSql' | 'timeFields'>, table: string, tableExisted: boolean): Promise<void> {
  const fields = this.timeFields[table];
  if (!this.isSqlite || !fields || fields.size === 0) return;

  const clean = (this.canonicalTimeFields[table] ??= new Set<string>());
  if (!tableExisted) {
    for (const field of fields) clean.add(field);
    return;
  }

  const canonical = this.sqliteCanonicalTimeSql('??');
  const exprBindings = (field: string) => Array(SQLITE_TIME_EXPR_REFS).fill(field);
  // #6009: the rows whose only reading is the julian-day limb.
  const guard = this.sqliteNonTemporalTextSql('??');
  const guardBindings = (field: string): string[] =>
    Array(SQLITE_NON_TEMPORAL_TEXT_REFS).fill(field);
  for (const field of fields) {
    try {
      const withheld = await this.countNonTemporalTextRows(table, field, canonical, exprBindings(field));
      const res = await this.knex.raw(
        `update ?? set ?? = ${canonical} where ?? is not null and ?? is not ${canonical} and not ${guard}`,
        [
          table, field, ...exprBindings(field),
          field, field, ...exprBindings(field), ...guardBindings(field),
        ],
      );
      const converted = (res as any)?.changes ?? 0;
      if (converted) {
        this.logger.info?.(
          `[sql-driver] canonicalised time-of-day storage for ${table}.${field}: every value is now one ` +
            `HH:MM:SS[.sss] text form, so filters and sorts compare times rather than mixed encodings`,
          { rowsConverted: converted },
        );
      }
      if (withheld > 0) {
        // #6009 — the tracker id stays in this comment, never in the string:
        // an operator reading the log has no way to resolve one.
        this.logger.warn(
          `[sql-driver] left ${withheld} row(s) of ${table}.${field} unconverted: ` +
          `their stored value is a bare number, which SQLite's date functions read as a ` +
          `JULIAN DAY, so canonicalising them would overwrite the original bytes with a ` +
          `time nobody wrote. Reads are unchanged — the column keeps its (unindexed) ` +
          `read-side repair until the values are corrected or cleared at the source`,
          { table, field, rowsWithheld: withheld },
        );
        continue;
      }
      clean.add(field);
    } catch (err) {
      this.logger.warn(
        `[sql-driver] could not canonicalise time storage for ${table}.${field}; ` +
        `queries stay correct via the read-side repair`,
        { error: err instanceof Error ? err.message : String(err) },
      );
    }
  }
}

/**
 * [#34973] The legacy text cells of a SQLite boolean column, as one `WHERE`
 * predicate spelling `??` twice (the column, then the column again). The
 * backfill's count, its id sample, its `UPDATE` and the deferred-DDL preview
 * all read this one predicate, so the plan cannot count rows the step will not
 * convert.
 *
 * Four spellings can be there. `'true'` / `'false'`: SQLite's NUMERIC
 * affinity, which a `boolean` column takes, folds the text `'1'` / `'0'` into
 * integers on write and keeps `'true'` / `'false'` as TEXT. [#35341]
 * `'1.0'` / `'0.0'`: on a column with TEXT affinity (a `text` field retyped to
 * `boolean`), the driver's own writes stored the REAL its JS number bound as,
 * as that text, until it bound `sqliteBooleanBinding`'s `'1'` / `'0'`. `IN`
 * compares with the BINARY collation, so `'TRUE'` or `'yes'` is not selected.
 * The four are the `legacy` rows of `SQLITE_BOOLEAN_TEXT_SPELLINGS`, the table
 * the write door binds from, so no write stores one of them any more and
 * neither door nor convergence can take a spelling the other does not.
 */
const SQLITE_LEGACY_BOOLEAN_TEXT = `typeof(??) = 'text' and ?? in (${sqlTextList((s) => s.legacy)})`;

/**
 * The spellings of {@link SQLITE_BOOLEAN_TEXT_SPELLINGS} that `pick` keeps, as a
 * SQL list of string literals (`'true', 'false', '1.0', '0.0'` for the legacy
 * ones). The table is the write door's too (`sqliteBooleanWriteReading`), so
 * the convergence and the write accept one set of spellings. Each spelling is
 * a constant of that table, never a caller's value, and holds no quote.
 */
function sqlTextList(pick: (s: (typeof SQLITE_BOOLEAN_TEXT_SPELLINGS)[number]) => boolean): string {
  return SQLITE_BOOLEAN_TEXT_SPELLINGS.filter(pick).map((s) => `'${s.text}'`).join(', ');
}

/**
 * [#34973] How many ids of the converted rows the backfill's `info` line
 * names per column: a sample an operator can look up, never the full list, so
 * one line stays one line on a large table. The same cap as the
 * `os migrate` data-repair reports (`MAX_SAMPLE_IDS`).
 */
const BOOLEAN_BACKFILL_SAMPLE_IDS = 5;

/**
 * The body of `SqlDriver#backfillCanonicalBooleans`, and its contract (#34973).
 * The class method's docblock points here.
 *
 * Converges one table's scalar `Field.boolean` / `Field.toggle` columns
 * ({@link SqlDriver.booleanFields}) on the integer form every write takes
 * since the engine stores the boolean a reading spells (#34916). Rows written
 * before that by a door that sent the text `'true'` / `'false'` (the console's
 * inline grid) still hold that TEXT. [#35341] So do the `'1.0'` / `'0.0'` the
 * driver's own writes left on a TEXT-affinity column, which the row read
 * presented as `true` both. The row read presents the others as booleans,
 * but every comparison runs in SQL against the raw cell, so `= false` misses a
 * text `'false'`, `$in`, `!=` and `$nin` answer wrongly, ORDER BY sorts the
 * text after every integer, and an aggregate group key presents a text
 * `'false'` as true. Only the stored form can be fixed: the engine presents
 * these rows as booleans and narrows a `'false'` comparand to `false`, so it
 * cannot address them. Hence raw SQL here, the fourth storage convergence
 * beside the datetime, time and JSON backfills.
 *
 * SQLite only. Postgres parses the text into its native boolean, MSSQL's
 * `bit` converts it, and MySQL's `tinyint(1)` and Oracle's `number(1)` refuse
 * it, so no other dialect can hold such a row.
 *
 * ONE `UPDATE` per column, atomic on SQLite, whose `WHERE` is
 * {@link SQLITE_LEGACY_BOOLEAN_TEXT}: it selects only the four text spellings,
 * so a converged column is a no-op and a second boot converts 0 rows. One
 * counting scan over the column's text cells comes first, and the id sample and
 * the `UPDATE` run only when it found legacy text, so a converged column costs
 * a boot that single read. No other
 * value is ever written: integers and NULL are already canonical, and other
 * text (`'yes'`, `'TRUE'`) has no boolean the driver can read without
 * guessing. Those rows are counted and warned about, the way the julian-day
 * guard withholds its rows from the temporal backfills.
 *
 * The record is an `info` line per column with the rows converted and up to
 * {@link BOOLEAN_BACKFILL_SAMPLE_IDS} of their ids. There is no down step:
 * since #34916 a text row reads as its integer, so an undo would only restore
 * the form the filters miss. `os migrate plan` previews the step as
 * `normalize_boolean_storage` ({@link previewBooleanConvergence}).
 *
 * A table created by this very call is empty, so it is clean without a row
 * being read. Failures are logged and swallowed: a migration must never take
 * boot down, the column stays as it was, and the next boot tries again.
 */
export async function backfillCanonicalBooleans(this: Pick<SchemaSyncHost, 'booleanFields' | 'canonicalBooleanFields' | 'isSqlite' | 'knex' | 'logger'>, table: string, tableExisted: boolean): Promise<void> {
  const fields = this.booleanFields[table];
  if (!this.isSqlite || !fields || fields.length === 0) return;
  // A column is recorded clean only on evidence: the table was created empty
  // here, the scan found no legacy text, or the guarded UPDATE converted it.
  // Until then its filters read each cell as the boolean it spells
  // (`sql-driver-boolean-text-cell.ts`), so nothing depends on this having run.
  const clean = (this.canonicalBooleanFields[table] ??= new Set<string>());
  if (!tableExisted) {
    for (const field of fields) clean.add(field);
    return;
  }

  for (const field of fields) {
    clean.delete(field);
    try {
      // One scan classifies every text cell: legacy (converted below),
      // canonical text, or other text (withheld and warned about). Canonical
      // text is the `'1'` / `'0'` a column with TEXT affinity (one whose type
      // changed to boolean without a rebuild) stores for the driver's own
      // `1` / `0`: it already reads as its boolean, so it is not withheld.
      const counted: any = await this.knex.raw(
        `select count(*) as text_rows, coalesce(sum(case when ${SQLITE_LEGACY_BOOLEAN_TEXT} then 1 else 0 end), 0) as legacy, ` +
          `coalesce(sum(case when ?? in (${sqlTextList((s) => !s.legacy)}) then 1 else 0 end), 0) as canonical ` +
          `from ?? where typeof(??) = 'text'`,
        [field, field, field, table, field],
      );
      const tally = Array.isArray(counted) ? counted[0] : counted;
      const legacy = Number(tally?.legacy ?? 0);
      const withheld = Number(tally?.text_rows ?? 0) - legacy - Number(tally?.canonical ?? 0);
      if (legacy > 0) {
        const sample: Array<{ id: unknown }> = await this.knex.raw(
          `select id from ?? where ${SQLITE_LEGACY_BOOLEAN_TEXT} order by id limit ?`,
          [table, field, field, BOOLEAN_BACKFILL_SAMPLE_IDS],
        );
        const res = await this.knex.raw(
          `update ?? set ?? = case when ?? in (${sqlTextList((s) => s.legacy && s.value)}) then 1 else 0 end where ${SQLITE_LEGACY_BOOLEAN_TEXT}`,
          [table, field, field, field, field],
        );
        // better-sqlite3 reports `changes`; a client whose raw path returns
        // rows instead (driver-sqlite-wasm, knex `sqlite3`) does not, and the
        // guarded UPDATE converts exactly the rows counted above.
        const changes = (res as any)?.changes;
        const converted = typeof changes === 'number' ? changes : legacy;
        if (converted) {
          this.logger.info?.(
            `[sql-driver] canonicalised boolean storage for ${table}.${field}: rows that held the ` +
              `text 'true' / 'false' (or '1.0' / '0.0') now hold 1 / 0, so boolean filters, sorts and groups answer them ` +
              `as the boolean they read as`,
            { table, field, rowsConverted: converted, sampleIds: sample.map((r) => String(r.id)) },
          );
        }
      }
      clean.add(field);
      if (withheld > 0) {
        this.logger.warn(
          `[sql-driver] left ${withheld} row(s) of ${table}.${field} unconverted: their stored ` +
            `value is text other than 'true', 'false', '1.0' or '0.0', which names no boolean the driver can ` +
            `read without guessing. Boolean filters do not match them until the values are ` +
            `corrected or cleared at the source`,
          { table, field, rowsWithheld: withheld },
        );
      }
    } catch (err) {
      this.logger.warn(
        `[sql-driver] could not canonicalise boolean storage for ${table}.${field}; rows holding ` +
          `the text 'true' / 'false' (or '1.0' / '0.0') keep that text until a later boot converts them, ` +
          `and boolean filters on the column read each cell as the boolean it spells until then`,
        { error: err instanceof Error ? err.message : String(err) },
      );
    }
  }
}

/** The body of `SqlDriver#legacyMysqlTimestampColumns`; the method's docblock there is its contract. */
export async function legacyMysqlTimestampColumns(this: Pick<SchemaSyncHost, 'isMysql' | 'knex'>, table: string, fields: Record<string, any>): Promise<Array<{ name: string; nullable: boolean }>> {
  if (!this.isMysql) return [];
  const candidates = new Set<string>(AUDIT_TIMESTAMP_COLUMNS);
  for (const [name, field] of Object.entries(fields)) {
    if ((field?.type ?? 'string') === 'datetime' && !isMultiValuedColumn('datetime', field)) candidates.add(name);
  }
  if (candidates.size === 0) return [];

  const res: any = await this.knex.raw(
    `select column_name, is_nullable from information_schema.columns
       where table_schema = database() and table_name = ? and data_type = 'timestamp'`,
    [table],
  );
  // mysql2 returns [rows, fields]; column names vary in case by server.
  const rows: any[] = Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []);
  return rows
    .map((r) => ({
      name: String(r.COLUMN_NAME ?? r.column_name ?? ''),
      nullable: String(r.IS_NULLABLE ?? r.is_nullable ?? 'YES').toUpperCase() !== 'NO',
    }))
    .filter((c) => c.name && candidates.has(c.name));
}

/** The body of `SqlDriver#runWideningAlters`; the method's docblock there is its contract. */
export async function runWideningAlters(this: Pick<SchemaSyncHost, 'flushingDeferredDdl' | 'isMysql' | 'knex' | 'withPinnedSession'>, table: string, statements: ReadonlyArray<{ sql: string; bindings: unknown[] }>): Promise<void> {
  if (!this.isMysql) {
    for (const s of statements) await this.knex.raw(s.sql, s.bindings as any);
    return;
  }
  await this.withPinnedSession(async (run) => {
    let prior: unknown;
    try {
      const res: any = await run('select @@session.lock_wait_timeout as v');
      const rows = Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []);
      prior = (rows?.[0] as any)?.v;
    } catch {
      // Unreadable prior value only costs the restore below; it must not stop
      // the bound from being armed, which is the point of the whole seam.
    }
    await run('set session lock_wait_timeout = ?', [DEFERRED_DDL_LOCK_WAIT_TIMEOUT_SECONDS]);
    try {
      for (const s of statements) {
        try {
          await run(s.sql, s.bindings);
        } catch (err) {
          // Commit 8bbf45947: the bound is armed on both callers, the ESCAPE is not.
          // Off the flush this rethrows the server's own error, which the
          // widening's catch reports and swallows — boot's policy
          // unchanged, now reached by a wait that ends.
          if (this.flushingDeferredDdl && isMysqlLockWaitTimeout(err)) {
            throw deferredDdlLockWaitError(table, DEFERRED_DDL_LOCK_WAIT_TIMEOUT_SECONDS, err);
          }
          throw err;
        }
      }
    } finally {
      if (prior !== undefined && prior !== null) {
        try {
          await run('set session lock_wait_timeout = ?', [Number(prior)]);
        } catch {
          // Best-effort: never mask the refusal being thrown past this block.
        }
      }
    }
  });
}

/** The body of `SqlDriver#legacyMysqlTimeColumns`; the method's docblock there is its contract. */
export async function legacyMysqlTimeColumns(this: Pick<SchemaSyncHost, 'isMysql' | 'knex'>, table: string, fields: Record<string, any>): Promise<Array<{ name: string; nullable: boolean }>> {
  if (!this.isMysql) return [];
  const candidates = new Set<string>();
  for (const [name, field] of Object.entries(fields)) {
    if ((field?.type ?? 'string') === 'time' && !isMultiValuedColumn('time', field)) candidates.add(name);
  }
  if (candidates.size === 0) return [];

  const res: any = await this.knex.raw(
    `select column_name, is_nullable from information_schema.columns
       where table_schema = database() and table_name = ? and data_type = 'time'
         and coalesce(datetime_precision, 0) = 0`,
    [table],
  );
  const rows: any[] = Array.isArray(res) ? res[0] : (res?.rows ?? []);
  return rows
    .map((r) => ({
      name: String(r.COLUMN_NAME ?? r.column_name ?? ''),
      nullable: String(r.IS_NULLABLE ?? r.is_nullable ?? 'YES').toUpperCase() !== 'NO',
    }))
    .filter((c) => c.name && candidates.has(c.name));
}

/** The body of `SqlDriver#rotationShardKey`; the method's docblock there is its contract. */
export function rotationShardKey(nowMs: number, unit: 'day' | 'week' | 'month'): string {
  const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
  if (unit === 'month') return ymd(nowMs).slice(0, 6);
  if (unit === 'week') {
    const dow = (new Date(nowMs).getUTCDay() + 6) % 7; // Monday = 0
    return ymd(nowMs - dow * 86_400_000);
  }
  return ymd(nowMs);
}

/** The body of `SqlDriver#ensureRotation`; the method's docblock there is its contract. */
export async function ensureRotation(this: Pick<SchemaSyncHost, 'aliasShardBookkeeping' | 'ensureShardTable' | 'knex' | 'logger' | 'rotationColumnList' | 'rotationShardKey' | 'rotationStateByTable'>, tableName: string, obj: { name: string; fields?: Record<string, any>; tenancy?: any; indexes?: any[] }, policy: { shards: number; unit: 'day' | 'week' | 'month' }, nowMs: number = Date.now(), dropExpired: boolean = false): Promise<{ object: string; current: string; shards: string[]; dropped: string[] }> {
  const current = `${tableName}__r${this.rotationShardKey(nowMs, policy.unit)}`;

  // Physical inventory: the base name (table before adoption, view after)
  // and every existing shard.
  const esc = tableName.replace(/[\\%_]/g, '\\$&');
  const raw: any = await this.knex.raw(
    `SELECT name, type FROM sqlite_master WHERE name = ? OR (name LIKE ? ESCAPE '\\')`,
    [tableName, `${esc}\\_\\_r%`],
  );
  const rows: Array<{ name: string; type: string }> = Array.isArray(raw) ? raw : raw?.rows ?? [];
  const baseType = rows.find((r) => r.name === tableName)?.type as 'table' | 'view' | undefined;
  const shardNames = new Set(
    rows.map((r) => r.name).filter((n) => n !== tableName && /__r\d{6,8}$/.test(n)),
  );

  // Adopt a legacy pre-rotation table: its whole history becomes the
  // current shard (coarse, but safe — it then ages out of the window).
  if (baseType === 'table') {
    if (!shardNames.has(current)) {
      await this.knex.schema.renameTable(tableName, current);
    } else {
      // Partial-failure recovery: both exist — merge, then drop the base.
      await this.knex.raw(`INSERT INTO "${current}" SELECT * FROM "${tableName}"`);
      await this.knex.schema.dropTable(tableName);
    }
    shardNames.add(current);
  }
  shardNames.add(current);

  // Time-based window: retain shards whose period falls inside the last
  // `shards × unit` (ends at the current period); everything older is the
  // O(1) reclaim. Count-based retention would silently stretch the window
  // when rotation cadence has gaps.
  const unitMs = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 }[policy.unit];
  const oldestRetainedKey = this.rotationShardKey(nowMs - (Math.max(1, policy.shards) - 1) * unitMs, policy.unit);
  const parsed = [...shardNames].sort((a, b) => b.localeCompare(a));
  const keyOf = (n: string) => n.slice(tableName.length + 3);
  const expired = parsed.filter((n) => keyOf(n) < oldestRetainedKey);
  // Expiry is the Rotator's alone: the lifecycle sweep's `rotateShards` passes
  // `dropExpired`. Schema sync (`initObjects`) never DROPs a shard: it runs
  // on every boot BEFORE that boot is judged — the organization-ownership
  // guard refuses only after the engine's sync — and on every one-shot CLI
  // boot, which arms no sweep. A shard a restore brought back, past the window
  // only because the dump is old, then went with the boot that refused to
  // serve it. Left to the sweep, an expired shard stays in the read view, its
  // columns synced with the rest, until the first sweep of a served boot drops
  // it — at most one sweep interval past its window, the same tolerance the
  // sweep's own schedule has.
  const retained = dropExpired ? parsed.filter((n) => keyOf(n) >= oldestRetainedKey) : parsed;
  const dropped = dropExpired ? expired : [];

  // Column-sync every retained shard (creates the current one; adds any
  // newly declared columns to older shards so the UNION stays uniform).
  for (const shard of retained) {
    await this.ensureShardTable(shard, obj, tableName);
    this.aliasShardBookkeeping(tableName, shard);
  }

  for (const d of dropped) {
    await this.knex.schema.dropTableIfExists(d);
  }

  // Rebuild the read view over the retained set, newest shard first. An
  // explicit column list (not `*`) keeps the view stable when old shards
  // carry orphaned columns.
  const cols = this.rotationColumnList(obj);
  await this.knex.raw(`DROP VIEW IF EXISTS "${tableName}"`);
  await this.knex.raw(
    `CREATE VIEW "${tableName}" AS ` + retained.map((s) => `SELECT ${cols} FROM "${s}"`).join(' UNION ALL '),
  );

  this.rotationStateByTable.set(tableName, { shards: retained, current });
  if (dropped.length > 0) {
    (this.logger as { info?: (msg: string) => void }).info?.(
      `[sql-driver] rotated ${tableName}: ${retained.length} shard(s) live, dropped ${dropped.join(', ')}`,
    );
  } else if (!dropExpired && expired.length > 0) {
    (this.logger as { info?: (msg: string) => void }).info?.(
      `[sql-driver] ${tableName}: ${expired.join(', ')} past the rotation window, kept for the lifecycle sweep ` +
        'to drop once this boot is served',
    );
  }
  return { object: tableName, current, shards: retained, dropped };
}

/** The body of `SqlDriver#warnBuiltinColumnCollisions`; the method's docblock there is its contract. */
export function warnBuiltinColumnCollisions(this: Pick<SchemaSyncHost, 'logger'>, tableName: string, fields: Record<string, any> | undefined, builtinColumns: ReadonlySet<string>, phase: 'create' | 'alter' | 'shard'): string[] {
  const where = {
    create: `while creating table "${tableName}"`,
    alter: `while syncing existing table "${tableName}"`,
    shard: `while syncing shard "${tableName}"`,
  }[phase];

  const warned: string[] = [];
  for (const [field, declaration] of Object.entries(fields ?? {})) {
    if (!builtinColumns.has(field)) continue;
    const undelivered: UndeliveredAttribute[] = undeliveredStorageAttributes(
      field,
      declaration as Record<string, unknown>,
    );
    // Declared, colliding, and yet nothing was lost — the honoured half only.
    if (undelivered.length === 0) continue;

    this.logger.warn(
      `[sql-driver] ${where}: declared field '${field}' asks for storage the platform's own ` +
        `'${field}' column does not provide — ${undelivered.map(formatAttribute).join('; ')}. ` +
        `The platform emits id/created_at/updated_at itself, so THOSE attributes are not applied; ` +
        `the rest of the declaration (label, help text, the ADR-0113 write contract, and everything ` +
        `other layers read) is honoured as written. Drop the storage attribute(s) named above, or ` +
        `rename the field if you meant a column of your own.`,
      { table: tableName, field, phase, undelivered: undelivered.map((a) => a.key) },
    );
    warned.push(field);
  }
  return warned;
}

/** The body of `SqlDriver#rotationColumnList`; the method's docblock there is its contract. */
export function rotationColumnList(obj: { fields?: Record<string, any> }): string {
  const builtin = ['id', 'created_at', 'updated_at'];
  const declared = Object.keys(obj.fields ?? {}).filter((f) => !builtin.includes(f));
  return [...builtin, ...declared].map((c) => `"${c}"`).join(', ');
}

/**
 * Forget everything an external registration recorded about where `object` is
 * stored: its remote table, schema and column map, and what was read from that
 * table's catalog (its paging key and `uniqueidentifier` columns on SQL Server,
 * its RAW(16) uuid columns on Oracle). Asked by both registrations, so neither
 * keeps a part of the binding before it: {@link registerExternalObject} (which
 * passes the table it binds to next) and `registerManagedObjectMetadata`.
 */
export function releaseExternalBinding(this: Pick<SchemaSyncHost, 'columnFieldByObject' | 'fieldColumnByObject' | 'mssqlGuidColumnsByObject' | 'mssqlPagingKeyByObject' | 'objectByPhysicalTable' | 'oracleRawUuidFieldsByObject' | 'physicalSchemaByObject' | 'physicalTableByObject'>, object: string, nextTable?: string): void {
  const table = this.physicalTableByObject[object];
  if (table !== undefined && table !== nextTable && this.objectByPhysicalTable[table] === object) {
    // Another object bound to that table takes it over, as if it had been the last one registered.
    const heir = Object.keys(this.physicalTableByObject).find((o) => o !== object && this.physicalTableByObject[o] === table);
    if (heir === undefined) delete this.objectByPhysicalTable[table];
    else this.objectByPhysicalTable[table] = heir;
  }
  delete this.physicalTableByObject[object];
  delete this.physicalSchemaByObject[object];
  delete this.fieldColumnByObject[object];
  delete this.columnFieldByObject[object];
  this.oracleRawUuidFieldsByObject.delete(object);
  this.mssqlPagingKeyByObject.delete(object);
  this.mssqlGuidColumnsByObject.delete(object);
}

/** The body of `SqlDriver#registerExternalObject`; the method's docblock there is its contract. */
export function registerExternalObject(this: Pick<SchemaSyncHost, 'autoNumberFields' | 'booleanFields' | 'columnFieldByObject' | 'computeAndRecordTenantField' | 'dateFields' | 'datetimeFields' | 'fieldColumnByObject' | 'fractionalNumericFields' | 'isJsonField' | 'isSqlite' | 'jsonFields' | 'logger' | 'mediaFields' | 'mssqlGuidColumnsByObject' | 'mssqlPagingKeyByObject' | 'numericFields' | 'numericValueFields' | 'objectByPhysicalTable' | 'oracleRawUuidFieldsByObject' | 'physicalSchemaByObject' | 'physicalTableByObject' | 'tenantFieldByTable' | 'timeFields' | 'valueShapeFields'>, schema: {
  name: string;
  fields?: Record<string, any>;
  tenancy?: any;
  external?: { remoteName?: string; remoteSchema?: string; columnMap?: Record<string, string> };
}): void {
  const key = schema.name;
  const remoteName = schema.external?.remoteName || schema.name;
  const remoteSchema = schema.external?.remoteSchema;
  // [#43047] A re-registration replaces the binding whole: what the new one does
  // not declare must not stay behind.
  releaseExternalBinding.call(this, key, remoteName);
  this.physicalTableByObject[key] = remoteName;
  this.objectByPhysicalTable[remoteName] = key;
  if (remoteSchema) {
    if (this.isSqlite) {
      this.logger.warn(
        `[sql-driver] external object "${key}" declares remoteSchema="${remoteSchema}" but SQLite has no schema namespace; ignoring (treating "${remoteName}" as a bare table).`,
      );
    } else {
      this.physicalSchemaByObject[key] = remoteSchema;
    }
  }

  // External columnMap (ADR-0015) is declared as { remoteColumn -> localField }.
  // Keep it for read-output remap, and invert to { localField -> remoteColumn }
  // for WHERE/ORDER BY/write translation. Absent => managed-identical behavior.
  const columnMap = schema.external?.columnMap;
  if (columnMap && typeof columnMap === 'object' && Object.keys(columnMap).length > 0) {
    const fieldToCol: Record<string, string> = {};
    const colToField: Record<string, string> = {};
    for (const [remoteCol, localField] of Object.entries(columnMap)) {
      if (typeof localField === 'string' && localField) {
        fieldToCol[localField] = remoteCol;
        colToField[remoteCol] = localField;
      }
    }
    this.fieldColumnByObject[key] = fieldToCol;
    this.columnFieldByObject[key] = colToField;
  }

  const jsonCols: string[] = [];
  const mediaCols: string[] = [];
  const booleanCols: string[] = [];
  const numericCols: string[] = [];
  const numericValueCols: string[] = [];
  const fractionalCols: string[] = [];
  const dateCols: string[] = [];
  const datetimeCols: string[] = [];
  const timeCols: string[] = [];
  const autoNumberCols: Array<{ name: string; format: string; tokens: AutonumberToken[]; tenantField: string | null; unique: boolean }> = [];

  const tenantField = this.computeAndRecordTenantField(key, schema);
  if (schema.fields) {
    for (const [name, field] of Object.entries<any>(schema.fields)) {
      const type = field.type || 'string';
      if (this.isJsonField(type, field)) jsonCols.push(name);
      // Unconditional, on BOTH arms — see {@link mediaFields}. The read-side
      // legacy-encoding repair runs on a deployment that has not moved too.
      if (!isMultiValuedColumn(type, field) && FILE_REFERENCE_TYPES.has(type)) mediaCols.push(name);
      // [commit d46deba19] SCALAR only — the house spelling its three neighbours in
      // this block already carry, and this line was the single omission. See
      // {@link booleanFields}: every reader of this registry presents its
      // entry as ONE JS boolean, which for a multi-valued (JSON) column
      // collapses the parsed array to `true`. [#17469] The exclusion asks
      // {@link isMultiValuedColumn}, so "excluded from the scalar registries"
      // and "stored as a JSON column" stay the SAME population.
      if ((type === 'boolean' || type === 'toggle') && !isMultiValuedColumn(type, field)) booleanCols.push(name);
      if (NUMERIC_SCALAR_TYPES.has(type) && !isMultiValuedColumn(type, field)) numericCols.push(name);
      // [#16318] The authorable half only — see {@link numericValueFields}.
      if (NUMERIC_VALUE_TYPES.has(type) && !isMultiValuedColumn(type, field)) numericValueCols.push(name);
      // [#20387, #21042] See {@link fractionalNumericFields}: the predicate's
      // `'fractional'` class, scalar only by the predicate's own reading.
      if (aggregandColumnClass({ type, multiple: field?.multiple }) === 'fractional') fractionalCols.push(name);
      if (type === 'date') dateCols.push(name);
      if (type === 'datetime') datetimeCols.push(name);
      if (type === 'time') timeCols.push(name);
      if (type === 'auto_number' || type === 'autonumber') {
        const fmt = resolveAutonumberFormat(field);
        // [#44558] The remote table's keys are not ours to read here; the field's declaration speaks for them.
        autoNumberCols.push({ name, format: fmt, tokens: parseAutonumberFormat(fmt), tenantField, unique: isUniqueScopeDeclared(field.unique) });
      }
    }
  }
  this.jsonFields[key] = jsonCols;
  // [#20444] The declared value shapes `$empty` expands — see {@link valueShapeFields}.
  this.valueShapeFields[key] = declaredValueShapes(schema.fields);
  this.mediaFields[key] = mediaCols;
  this.booleanFields[key] = booleanCols;
  this.numericFields[key] = numericCols;
  this.numericValueFields[key] = numericValueCols;
  this.fractionalNumericFields[key] = fractionalCols;
  this.autoNumberFields[key] = autoNumberCols;
  this.tenantFieldByTable[key] = tenantField;
  // [#32590] Assigned unconditionally, like the lists above: a re-registration
  // that declares no field of a kind any more must clear that kind's set, or
  // the retyped field keeps its old write coercion (`registerManagedObjectMetadata`).
  this.dateFields[key] = new Set(dateCols);
  this.datetimeFields[key] = new Set(datetimeCols);
  this.timeFields[key] = new Set(timeCols);
}

/** The body of `SqlDriver#previewDeferredSchemaWork`; the method's docblock there is its contract. */
export async function previewDeferredSchemaWork(this: Pick<SchemaSyncHost, 'deferredSchemaObjects' | 'knex' | 'planDeclaredRenames' | 'previewBooleanConvergence' | 'previewDatetimeConvergence' | 'previewTimeConvergence' | 'rotationShardKey' | 'supportsRotation'>): Promise<PendingSchemaWork[]> {
  const out: PendingSchemaWork[] = [];
  for (const [tableName, obj] of this.deferredSchemaObjects) {
    const declared = Object.entries<any>(obj.fields ?? {})
      .filter(([, field]) => fieldHasColumn(field ?? {}))
      .map(([name]) => name);
    // [#22506] A rotation-declared object (ADR-0057 P2) is not a table under
    // its base name: the rotator keeps it as the CURRENT shard
    // (`<table>__r<key>`) plus a read VIEW under the base name, so the
    // `hasTable` probe below — false for a view — listed it as `create_table`
    // on every plan, and the flush (which takes the sync's rotation branch)
    // then created nothing: a finding no apply could clear. It is answered
    // from the rotator's own facts instead — its shard key for now, and the
    // two names in `sqlite_master`: the current shard and the read view
    // present means nothing is pending. Anything else falls through to the
    // probes below (no shard yet: `create_table`, which the flush performs).
    // The deferral stores the whole definition (`{ ...obj, name }`), so its
    // `lifecycle` is here even though the map's declared value type omits it.
    const rotation = (obj as { lifecycle?: { storage?: { strategy?: string; unit?: 'day' | 'week' | 'month' } } })
      .lifecycle?.storage;
    if (rotation?.strategy === 'rotation' && rotation.unit && this.supportsRotation) {
      const current = `${tableName}__r${this.rotationShardKey(Date.now(), rotation.unit)}`;
      const raw: any = await this.knex.raw(
        'SELECT name, type FROM sqlite_master WHERE name IN (?, ?)',
        [tableName, current],
      );
      const rows: Array<{ name: string; type: string }> = Array.isArray(raw) ? raw : raw?.rows ?? [];
      const readView = rows.some((r) => r.name === tableName && r.type === 'view');
      const currentShard = rows.some((r) => r.name === current && r.type === 'table');
      if (readView && currentShard) continue;
    }
    if (!(await this.knex.schema.hasTable(tableName))) {
      // A table that does not exist yet is created empty, so nothing to converge.
      out.push({ table: tableName, kind: 'create_table', columns: declared });
      continue;
    }
    const existing = new Set(Object.keys(await this.knex(tableName).columnInfo()));
    // [#30636] The one existing shape the sync does not adopt additively — a
    // table keyed by `_id` with no `id` (`existing-table-refusal.ts`) — is
    // planned as `initObjects` treats it, with the same two probes and the
    // same row count: rebuilt while EMPTY, refused while it holds rows, never
    // `add_columns`. A rotation-declared object never reaches that branch of
    // the sync (it takes the rotator's), so it never reaches this one.
    if (existing.has('_id') && !existing.has('id') && !(rotation?.strategy === 'rotation' && this.supportsRotation)) {
      const [{ rows }] = await this.knex(tableName).count({ rows: '*' });
      const count = Number(rows);
      out.push(count > 0
        ? { table: tableName, kind: 'refuse_table', columns: ['_id'], rows: count, refusal: renderExistingTableAdoptionRefusal(tableName, '_id', count) }
        : { table: tableName, kind: 'rebuild_table', columns: declared, rows: 0 });
      continue;
    }
    // [cloud#3652 D3] A declared rename is planned as `initObjects` performs it
    // (`carryDeclaredRenames`, before the additive diff): the carried column
    // is no `add_columns` entry, and a refused declaration refuses the whole
    // table, as the sync does — with the refusal's own text.
    const renames = await this.planDeclaredRenames(tableName, obj);
    if (renames.refusals.length > 0) {
      const [{ rows }] = await this.knex(tableName).count({ rows: '*' });
      out.push({
        table: tableName,
        kind: 'refuse_table',
        columns: renames.refusals.map((r) => r.field),
        rows: Number(rows),
        refusal: renderDeclaredRenameRefusal(tableName, renames.refusals),
      });
      continue;
    }
    if (renames.carries.length > 0) {
      out.push({
        table: tableName,
        kind: 'rename_columns',
        columns: renames.carries.map((c) => c.to),
        renames: renames.carries.map(({ from, to }) => ({ from, to })),
      });
      for (const c of renames.carries) {
        existing.delete(c.from);
        existing.add(c.to);
      }
    }
    const missing = declared.filter((c) => !existing.has(c));
    if (missing.length > 0) {
      out.push({ table: tableName, kind: 'add_columns', columns: missing });
    }
    out.push(...(await this.previewDatetimeConvergence(tableName, obj.fields ?? {}, existing)));
    out.push(...(await this.previewTimeConvergence(tableName, obj.fields ?? {}, existing)));
    // [#34973] The boolean storage convergence `initObjects` runs beside the two above.
    out.push(...(await this.previewBooleanConvergence(tableName, existing)));
  }
  out.sort((a, b) => a.table.localeCompare(b.table) || a.kind.localeCompare(b.kind));
  return out;
}

/** The body of `SqlDriver#previewDatetimeConvergence`; the method's docblock there is its contract. */
export async function previewDatetimeConvergence(this: Pick<SchemaSyncHost, 'datetimeFields' | 'isMysql' | 'isSqlite' | 'knex' | 'legacyMysqlTimestampColumns' | 'sqliteCanonicalDatetimeSql' | 'sqliteNonTemporalTextSql'>, table: string, fields: Record<string, any>, existingColumns: Set<string>): Promise<PendingSchemaWork[]> {
  try {
    if (this.isSqlite) {
      const declared = [...(this.datetimeFields[table] ?? [])].filter((c) => existingColumns.has(c));
      if (declared.length === 0) return [];
      const canonical = this.sqliteCanonicalDatetimeSql('??');
      const guard = this.sqliteNonTemporalTextSql('??');
      const columns: string[] = [];
      let rows = 0;
      for (const field of declared) {
        const res: any = await this.knex.raw(
          `select count(*) as n from ?? where ?? is not null and ?? is not ${canonical} and not ${guard}`,
          [
            table, field, field, field, field, field, field,
            ...Array(SQLITE_NON_TEMPORAL_TEXT_REFS).fill(field),
          ],
        );
        const n = Number((Array.isArray(res) ? res[0] : res)?.n ?? 0);
        if (n > 0) { columns.push(field); rows += n; }
      }
      return columns.length === 0
        ? []
        : [{ table, kind: 'normalize_datetime_storage', columns, rows }];
    }

    if (this.isMysql) {
      const legacy = await this.legacyMysqlTimestampColumns(table, fields);
      if (legacy.length === 0) return [];
      const res: any = await this.knex.raw(`select count(*) as n from ??`, [table]);
      const counted = Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []);
      const rows = Number((counted[0] as any)?.n ?? (counted as any)?.n ?? 0);
      return [{ table, kind: 'widen_datetime_columns', columns: legacy.map((c) => c.name), rows }];
    }

    return [];
  } catch {
    return [];
  }
}

/** The body of `SqlDriver#previewTimeConvergence`; the method's docblock there is its contract. */
export async function previewTimeConvergence(this: Pick<SchemaSyncHost, 'isMysql' | 'isSqlite' | 'knex' | 'legacyMysqlTimeColumns' | 'sqliteCanonicalTimeSql' | 'sqliteNonTemporalTextSql' | 'timeFields'>, table: string, fields: Record<string, any>, existingColumns: Set<string>): Promise<PendingSchemaWork[]> {
  try {
    if (this.isSqlite) {
      const declared = [...(this.timeFields[table] ?? [])].filter((c) => existingColumns.has(c));
      if (declared.length === 0) return [];
      const canonical = this.sqliteCanonicalTimeSql('??');
      const guard = this.sqliteNonTemporalTextSql('??');
      const columns: string[] = [];
      let rows = 0;
      for (const field of declared) {
        const res: any = await this.knex.raw(
          `select count(*) as n from ?? where ?? is not null and ?? is not ${canonical} and not ${guard}`,
          [
            table, field, field, ...Array(SQLITE_TIME_EXPR_REFS).fill(field),
            ...Array(SQLITE_NON_TEMPORAL_TEXT_REFS).fill(field),
          ],
        );
        const n = Number((Array.isArray(res) ? res[0] : res)?.n ?? 0);
        if (n > 0) { columns.push(field); rows += n; }
      }
      return columns.length === 0
        ? []
        : [{ table, kind: 'normalize_time_storage', columns, rows }];
    }

    if (this.isMysql) {
      const legacy = await this.legacyMysqlTimeColumns(table, fields);
      if (legacy.length === 0) return [];
      const res: any = await this.knex.raw(`select count(*) as n from ??`, [table]);
      const counted = Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []);
      const rows = Number((counted[0] as any)?.n ?? (counted as any)?.n ?? 0);
      return [{ table, kind: 'widen_time_columns', columns: legacy.map((c) => c.name), rows }];
    }

    return [];
  } catch {
    return [];
  }
}

/**
 * The body of `SqlDriver#previewBooleanConvergence` (#34973): the work
 * {@link backfillCanonicalBooleans} would do for `table`, measured, not
 * performed. The boolean twin of {@link previewDatetimeConvergence}: it counts
 * the rows matching the backfill's own predicate,
 * {@link SQLITE_LEGACY_BOOLEAN_TEXT}, so the plan names exactly the rows apply
 * converts and none it withholds. SQLite only, like the backfill; failures are
 * swallowed to `[]`, like its siblings.
 */
export async function previewBooleanConvergence(this: Pick<SchemaSyncHost, 'booleanFields' | 'isSqlite' | 'knex'>, table: string, existingColumns: Set<string>): Promise<PendingSchemaWork[]> {
  if (!this.isSqlite) return [];
  try {
    const declared = (this.booleanFields[table] ?? []).filter((c) => existingColumns.has(c));
    const columns: string[] = [];
    let rows = 0;
    for (const field of declared) {
      const res: any = await this.knex.raw(
        `select count(*) as n from ?? where ${SQLITE_LEGACY_BOOLEAN_TEXT}`,
        [table, field, field],
      );
      const n = Number((Array.isArray(res) ? res[0] : res)?.n ?? 0);
      if (n > 0) { columns.push(field); rows += n; }
    }
    return columns.length === 0 ? [] : [{ table, kind: 'normalize_boolean_storage', columns, rows }];
  } catch {
    return [];
  }
}

/**
 * [#37333] The PostgreSQL `NOW()` column DEFAULT of a non-temporal (textual)
 * column: the canonical UTC instant as text, `YYYY-MM-DDTHH:MM:SS.sssZ`,
 * byte-for-byte what SQLite's `sqliteNowColumnDefaultSql` and MySQL's
 * `MYSQL_NOW_TEXT_COLUMN_DEFAULT_SQL` store. `CURRENT_TIMESTAMP` on such a
 * column is a `timestamptz` cast to text in the SERVER's zone (measured on
 * PostgreSQL 16, an `Asia/Shanghai` server: `'2026-12-17 06:42:53.747569+08'`).
 */
export const PG_NOW_TEXT_COLUMN_DEFAULT_SQL = `(to_char(timezone('utc', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`;

/** The body of `SqlDriver#nowColumnDefault`; the method's docblock there is its contract. */
export function nowColumnDefault(this: Pick<SchemaSyncHost, 'isMysql' | 'isPostgres' | 'isSqlite' | 'knex'>, type: string): Knex.Raw {
  if (!this.isSqlite) {
    // A `time` column deserves the same reasoning on the native dialects
    // (#3994): `knex.fn.now()` compiles to CURRENT_TIMESTAMP, which a TIME
    // column resolves in the SERVER's timezone on Postgres and the INSERTING
    // session's timezone on MySQL — measured as three different wall clocks
    // for one instant across the three dialects. Pin the default to the UTC
    // time-of-day, matching what the driver's own writes and the SQLite
    // branch below produce. (MySQL 8.0 additionally REJECTS a plain
    // CURRENT_TIMESTAMP default on a TIME column — only the parenthesised
    // expression form, MySQL 8.0.13+/MariaDB 10.2+, is legal there at all.)
    if (type === 'time') {
      if (this.isMysql) return this.knex.raw('(cast(utc_timestamp(3) as time(3)))');
      if (this.isPostgres) return this.knex.raw("(timezone('utc', now())::time(3))");
    }
    // `date` has the same two problems one type over (#4022): a bare
    // CURRENT_TIMESTAMP default resolves the calendar day in the SERVER's
    // timezone on Postgres (measured: a UTC-12 server records YESTERDAY),
    // and MySQL 8.0 rejects it on a DATE column outright (MariaDB is merely
    // permissive; the driver's UTC-pinned session masked the semantic half
    // there). Same fix as `time`: an expression default reading the UTC
    // clock, which is also what `formatInput`'s NOW() safety-net and the
    // SQLite branch below store.
    if (type === 'date') {
      if (this.isMysql) return this.knex.raw('(cast(utc_timestamp() as date))');
      if (this.isPostgres) return this.knex.raw("(timezone('utc', now())::date)");
    }
    // `datetime` on MySQL (#21241): the column is `DATETIME(n)` (see
    // `createColumn`), and MySQL REFUSES a `CURRENT_TIMESTAMP` default whose
    // precision differs from its column's — the whole `CREATE TABLE` fails
    // with "Invalid default value". The bare `knex.fn.now()` below is
    // precision 0, so the default carries the column's precision from the
    // one source both read. Postgres keeps the bare form: its `timestamptz`
    // takes `CURRENT_TIMESTAMP` at microsecond precision, measured accepted.
    if (type === 'datetime' && this.isMysql) return this.knex.fn.now(MYSQL_DATETIME_PRECISION);
    // [#37333] Any other type on Postgres is a non-temporal column, which
    // would take `CURRENT_TIMESTAMP` as server-zone text: it takes the
    // canonical instant, as SQLite's non-temporal arm below. (MySQL's
    // textual columns get theirs in `createColumn`.)
    if (type !== 'datetime' && this.isPostgres) return this.knex.raw(PG_NOW_TEXT_COLUMN_DEFAULT_SQL);
    return this.knex.fn.now();
  }
  return this.knex.raw(sqliteNowColumnDefaultSql(type));
}

/**
 * [#37345] The SQLite `NOW()` column DEFAULT for a column of `type`, as SQL
 * text: the SQLite branch of {@link nowColumnDefault}, which wraps it in
 * `knex.raw`, and the one the Turso REMOTE face renders through
 * {@link sqliteDeclaredColumnDefaultSql}. One string per type, so the two
 * faces of that driver cannot write different `NOW()` defaults.
 */
export function sqliteNowColumnDefaultSql(type: string): string {
  switch (type) {
    case 'date': return "(strftime('%Y-%m-%d', 'now'))";
    // The CASE trims a zero-millisecond `.000` so a defaulted row is
    // byte-canonical ({@link canonicalTimeOfDay}) — `%f` alone would store
    // `'01:55:08.000'` once in a thousand inserts, and that row would then
    // miss an equality filter against the canonical `'01:55:08'`. SQLite
    // fixes `'now'` per statement, so the three calls cannot straddle a
    // millisecond boundary.
    case 'time': return (
      "(case when strftime('%H:%M:%f', 'now') like '%.000' " +
      "then strftime('%H:%M:%S', 'now') else strftime('%H:%M:%f', 'now') end)"
    );
    // datetime (and any non-temporal field that opts into NOW()): canonical instant.
    default:     return "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))";
  }
}

/** [#37345] The field types `createColumn` builds through knex's `table.boolean`, whose DEFAULT knex spells `'1'` / `'0'`. */
const KNEX_BOOLEAN_COLUMN_TYPES: ReadonlySet<string> = new Set(['boolean', 'toggle']);

/**
 * [#37345] The column DEFAULT {@link applyDeclaredColumnDefault} gives this
 * field's column on SQLite, as the SQL text that follows `DEFAULT` — or
 * `null` when it gives none. The Turso REMOTE face, which writes its DDL as
 * text rather than through knex, renders a declared field's DEFAULT with this,
 * so a remote table and a local one carry the same `dflt_value` for the same
 * declaration and the shared drift differ reads them alike.
 *
 * Which fields get one is not decided here: {@link emitsDeclaredColumnDefault}
 * (a literal or `NOW()`, never another runtime token, never an object) and the
 * multi-value short-circuit `createColumn` takes before it reaches the
 * emitter (a JSON column, no scalar DEFAULT) — the same two questions, asked
 * in the same order. A `NOW()` default is {@link sqliteNowColumnDefaultSql},
 * the string the local face's {@link nowColumnDefault} wraps.
 *
 * The literal is the one place this mirrors knex rather than sharing a
 * function with it: the local face hands the value to `col.defaultTo`, and
 * knex's SQLite column compiler renders it — `'1'` / `'0'` on a boolean
 * column (the string `'false'` reading false), otherwise the value's
 * `toString()` single-quoted with an embedded quote doubled (so a number is
 * the quoted `'5'`). `turso-remote-default-parity.test.ts` holds the two
 * faces to one `dflt_value` for each kind of default, so a knex upgrade that
 * renders differently goes red there instead of forking the faces.
 */
export function sqliteDeclaredColumnDefaultSql(field: any): string | null {
  if (!emitsDeclaredColumnDefault(field)) return null;
  const type = String(field?.type || 'string');
  if (isMultiValuedColumn(type, field)) return null;
  const dv = field.defaultValue;
  if (isNowDefaultValue(dv)) return sqliteNowColumnDefaultSql(type);
  if (KNEX_BOOLEAN_COLUMN_TYPES.has(type)) return `'${dv === 'false' ? 0 : dv ? 1 : 0}'`;
  return `'${String(dv).replace(/'/g, "''")}'`;
}

/**
 * [#37258] Whether {@link applyDeclaredColumnDefault} gives this field's column
 * a physical DEFAULT — asked by `createColumn` on `ALTER TABLE … ADD COLUMN`
 * to a table that already holds rows, where a `storage.notNull` column is
 * accepted by the database only if the existing rows can take that DEFAULT.
 * The one statement of the rule, so the emitter and that question cannot
 * answer differently.
 */
export function emitsDeclaredColumnDefault(field: any): boolean {
  const dv = field?.defaultValue;
  if (dv === undefined || dv === null) return false;
  if (isNowDefaultValue(dv)) return true;
  return !isRuntimeDefaultToken(dv) && typeof dv !== 'object';
}

/**
 * [#37413] Whether this field's SQLite column DEFAULT is the `NOW()`
 * expression ({@link sqliteNowColumnDefaultSql}) — the DEFAULT SQLite refuses
 * on `ALTER TABLE … ADD COLUMN` to a table that holds a row (`Cannot add a
 * column with non-constant default`). Both faces of the SQLite schema sync ask
 * it: the local `createColumn` and the Turso remote face's
 * `columnDeclarationSQL`. On such an `ADD COLUMN` the column is added nullable
 * with no DEFAULT, the existing rows are filled by
 * {@link sqliteNowBackfillSql}, and the drift differ reports what is still
 * owed (`set_column_default`, and `tighten_not_null` under `storage.notNull`)
 * for the schema-drift ceremony — never a table rebuild inside the sync.
 */
export function declaresSqliteNowColumnDefault(field: any): boolean {
  if (String(field?.type || 'string') === 'formula') return false;
  return isNowDefaultValue(field?.defaultValue) && sqliteDeclaredColumnDefaultSql(field) !== null;
}

/**
 * [#37413] A SQLite identifier, double-quoted with an embedded `"` doubled —
 * the one spelling {@link sqliteNowBackfillSql} and the Turso remote face's
 * hand-written DDL both write.
 */
export function quoteSqliteIdentifier(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * [#37413] The one statement that fills the existing rows of a populated SQLite
 * table in the columns an `ADD COLUMN` just added without their `NOW()` DEFAULT
 * ({@link declaresSqliteNowColumnDefault}): each column takes the expression
 * the DEFAULT would have given ({@link sqliteNowColumnDefaultSql}). SQLite
 * fixes `'now'` once per statement, so every row takes the same instant — the
 * instant of the sync. Only a NULL is filled (`COALESCE`, and the `WHERE` names
 * the rows holding one), so a value a writer stored in the column is never
 * overwritten. Both faces send it in the same transaction as the `ADD COLUMN`.
 * `null` when no such column was added.
 */
export function sqliteNowBackfillSql(table: string, added: ReadonlyArray<readonly [string, any]>): string | null {
  const columns = added.filter(([, field]) => declaresSqliteNowColumnDefault(field));
  if (columns.length === 0) return null;
  const sets = columns.map(([name, field]) => {
    const col = quoteSqliteIdentifier(name);
    return `${col} = COALESCE(${col}, ${sqliteNowColumnDefaultSql(String(field?.type || 'string'))})`;
  });
  const holdsNull = columns.map(([name]) => `${quoteSqliteIdentifier(name)} IS NULL`);
  return `UPDATE ${quoteSqliteIdentifier(table)} SET ${sets.join(', ')} WHERE ${holdsNull.join(' OR ')}`;
}

/**
 * The body of `SqlDriver#applyDeclaredColumnDefault`; the method's docblock there is its contract.
 *
 * [#37320] `expressionForm`: the literal is emitted parenthesised, `DEFAULT
 * ('d')` — the only DEFAULT a MySQL TEXT column takes (MySQL 8.0.13+ /
 * MariaDB 10.2+). `createColumn` asks for it on exactly that column, which it
 * builds through `specificType` so knex does not strip the clause.
 */
export function applyDeclaredColumnDefault(this: Pick<SchemaSyncHost, 'knex' | 'nowColumnDefault'>, col: Knex.ColumnBuilder, field: any, type: string, expressionForm: boolean = false): void {
  if (!emitsDeclaredColumnDefault(field)) return;
  const dv = field.defaultValue;
  if (isNowDefaultValue(dv)) col.defaultTo(this.nowColumnDefault(type));
  else col.defaultTo(expressionForm ? this.knex.raw('(?)', [dv]) : (dv as any));
}
