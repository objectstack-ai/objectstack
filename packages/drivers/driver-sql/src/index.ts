// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { SqlDriver } from './sql-driver.js';

export { SqlDriver };
// The absent-file open decision (#6743). Exported as a VALUE because the
// service layer's native→wasm step-down resolves the same answer for its
// fallback rung — one judgement, two call sites, no second `existsSync`.
export { resolveSqliteAbsentFileTarget } from './sql-driver.js';
// [#7929] The read half of the cross-field refusal's withhold: the full,
// operand-naming diagnostic a redacted `INVALID_FILTER` carries under a symbol
// key, for a host that maps driver errors itself and wants the same text in its
// own log. `SqlDriver` writes it to `this.logger` already — this export is what
// stops an embedder from re-deriving the seam (or, worse, putting the text back
// on the wire by spreading the error, which the symbol key exists to prevent).
export { withheldFilterDiagnosticOf } from './sql-driver.js';
// [#19912] The rule that decides which json TEXT cell a storage backfill
// rewrites. Exported because the Turso remote backfill applies the same rule to
// its own residue, and a second copy there is how the two faces would drift.
export { recoverUnencodedJsonText } from './unencoded-json-text.js';
// [cloud#3485] How a large `$and` / `$or` group is emitted so the expression
// tree it parses to stays shallow (#29888). Exported because the Turso remote
// face compiles SQL text with its own compiler, and must regroup by the same
// rule the knex path does.
export { FLAT_GROUP_MAX_MEMBERS, joinBalancedGroup } from './sql-driver-balanced-group.js';
// [#43784] The rule for a key text the database would round, and the form a
// 64-bit integer is read in. Exported because the Turso remote face compiles
// and runs its own statements, and must refuse and answer what the knex path does.
export { assertExactKeyText, assertExactKeys, primeKeyColumnTypes } from './sql-driver-federated-key-text.js';
export type { KeyCatalog, KeyColumnHost, KeyTextFilterHost } from './sql-driver-federated-key-text.js';
export { integerTextAsRead } from './exact-integer-read.js';
// [#44882] The key of a new row of an external table, for the same reason.
export { assignInsertKeys } from './sql-driver-federated-key.js';
export { databaseMakesKey, makeKeys } from './sql-driver-database-key.js';
export type { InsertKeyHost } from './sql-driver-federated-key.js';
// [#37345] Which declared fields get a column DEFAULT, and that DEFAULT's SQLite
// text. Exported because the Turso remote face writes its DDL as text, and must
// give a column the DEFAULT the knex path gives it from the same rule.
export { declaresSqliteNowColumnDefault, emitsDeclaredColumnDefault, quoteSqliteIdentifier, sqliteDeclaredColumnDefaultSql, sqliteNowBackfillSql, sqliteNowColumnDefaultSql } from './sql-driver-schema-sync.js';
// [#44246] The check of an `incrementById()` change and SQLite's sum. Exported
// because the Turso remote face writes its own statement, and must refuse the
// same change and store the same number.
export { assertIncrementChange, sqliteIncrementSumSql } from './sql-driver-increment.js';
// [ADR-0155 D2, D4] Where a fixed-read leaf compiles and the predicates of its
// fixed inner read. Exported because the Turso remote face compiles the leaf
// with its own compiler, from the same walk and the same predicates.
export { findMisplacedFixedReadLeaf, fixedInnerReadPredicates, misplacedFixedReadLeafMessage } from './fixed-read-leaf-compile.js';
export type { FixedInnerReadPredicates, MisplacedFixedReadLeaf } from './fixed-read-leaf-compile.js';
// [cloud#3652 D3] The declared-rename refusal the sync throws before any DDL,
// and its renderer, so a host reporting a refused sync (the install door, `os
// migrate apply`) reads the structured refusals rather than parsing the text;
// and the pure planner, so a subclass whose transport reads its own catalog
// (driver-turso's remote face) judges a declaration by the same rule.
export { DeclaredRenameRefusal, planDeclaredRenames, renderDeclaredRenameRefusal } from './declared-rename.js';
export type {
  DeclaredRenameCarry,
  DeclaredRenamePlan,
  DeclaredRenameRefusalEntry,
  DeclaredRenameRefusalReason,
} from './declared-rename.js';
// [#11991] The #11756 emission-scope refusal. Exported because a host that
// renders its own diagnostics (Studio, `os migrate plan`, an installer) needs
// the structured `client` / `supportedClients` and the stable `code` — the
// alternative is parsing the sentence back out of `message`, which is how a
// refusal's wording becomes an accidental contract.
export {
  DIALECT_EMISSION_UNSUPPORTED_CODE,
  DIALECT_EMISSION_UNSUPPORTED_STATUS,
  UnsupportedDialectEmissionError,
  renderDialectEmissionRefusal,
} from './dialect-emission-refusal.js';
// [latest per group] The window directive `find` compiles, so a subclass that
// answers `find` on another transport (Turso's remote face) can tell it rode in.
export { LATEST_PER_DIRECTIVE, latestPerDirectiveOf } from './sql-driver-latest-per.js';
export type { LatestPerDirective, LatestPerDirectiveOrder } from './sql-driver-latest-per.js';
// [ADR-0131 D9] The autonumber counter's refusal of an organization-less row on
// a tenant table — exported for the same reason: a caller recognises it by `code`.
export {
  ORGANIZATIONLESS_COUNTER_REFUSAL_CODE,
  ORGANIZATIONLESS_COUNTER_REFUSAL_STATUS,
  OrganizationlessCounterRefusal,
  renderOrganizationlessCounterRefusal,
} from './organizationless-counter-refusal.js';
export type {
  SqlDriverConfig,
  SqliteJournalMode,
  SqliteAbsentFileMode,
  IntrospectedSchema,
  IntrospectedTable,
  IntrospectedColumn,
  IntrospectedForeignKey,
  // The window-function door's driver-private input shape (#6212). Exported so
  // an embedder calling `findWithWindowFunctions` — the migration prescription
  // #4286 published for the retired `query.windowFunctions` — can name the type
  // it must build, instead of reaching for `as any` and losing `where`/`orderBy`
  // checking with it.
  SqlWindowFunctionSpec,
  SqlWindowFunctionQuery,
} from './sql-driver.js';

// [#5222] The cross-field `{ $field }` push-down conformance corpus: one
// filter, run through the in-memory evaluator AND through a SQL driver, must
// return the same rows.
//
// Exported rather than kept module-private for two reasons. `driver-sqlite-wasm`
// inherits this driver's compiler but executes through its own sql.js dialect,
// so it runs the same corpus from its own package — and a relative import
// across the package boundary is not available to it (`rootDir`), so a shared
// corpus has to be a real export or a second copy. And a third-party driver
// author extending `SqlDriver` can check a new backend against the same table,
// which is the argument `@objectstack/spec/data` makes for exporting its own
// conformance corpora. Test-only DATA — no runtime path in this package reads it.
export {
  CROSS_FIELD_AUTHORED_CASES,
  CROSS_FIELD_CASES,
  CROSS_FIELD_OBJECT_FIELDS,
  CROSS_FIELD_OPERAND_NAMES,
  CROSS_FIELD_REFUSALS,
  CROSS_FIELD_ROWS,
  // [#14104] The `addDays` offset arm — its own fixture, cases and refusals.
  CROSS_FIELD_OFFSET_CASES,
  CROSS_FIELD_OFFSET_OBJECT_FIELDS,
  CROSS_FIELD_OFFSET_OPERAND_NAMES,
  CROSS_FIELD_OFFSET_REFUSALS,
  CROSS_FIELD_OFFSET_ROWS,
  // [#25808] The `{ $now, addDays }` anchor arm — on the offset fixture.
  CROSS_FIELD_NOW,
  CROSS_FIELD_NOW_CASES,
  CROSS_FIELD_NOW_REFUSALS,
} from './cross-field-conformance-cases.js';
export type {
  CrossFieldAuthoredCase,
  CrossFieldCase,
  CrossFieldOffsetRow,
  CrossFieldRefusalCase,
  CrossFieldRow,
} from './cross-field-conformance-cases.js';

// Managed-schema drift / reconcile (#2186), incl. the index dimension (#3728)
export {
  applyIndexKeyParts,
  classifyIndexKeyPart,
  diffManagedTable,
  // [#23925] The finding without its `--allow-destructive` remedy, for `os
  // migrate plan` on a database whose driver declares it cannot apply the entry.
  driftFindingWithoutRemedy,
  driftKey,
  fieldHasColumn,
  BUILTIN_COLUMNS,
  buildIndexName,
  diffManagedIndexes,
  expectedIndexes,
  implicitReferenceIndexes,
  isIndexDriftOp,
  isInPlaceSchemaWork,
  isRefusedSchemaWork,
  isManagedIndexName,
  isRuntimeManagedIndex,
  isSyncReproducibleIndex,
  legacyUniqueIndexNames,
  legacyUniqueReplacements,
  manualJsonConversionSql,
  normalizeDeclaredIndex,
  parseIndexDdl,
  uniqueIndexesFromFields,
  INDEX_DRIFT_OPS,
  // Unique-scope vocabulary + NULL-safe organization key part (ADR-0120 D1/D3)
  GLOBAL_TENANT,
  isUniqueScopeDeclared,
  isOrganizationScopedUnique,
  organizationKeyPartSql,
  // …and the folded company key part (the note of 2026-12-27 under D1)
  COMPANY_KEY_COLUMN,
  NO_COMPANY,
  isCompanyScopedUnique,
  nullSafeKeyLiteral,
  nullSafeKeyPartSql,
} from './schema-drift.js';
export type {
  DeclaredIndexInput,
  ManagedDriftEntry,
  DriftOp,
  DriftCategory,
  SqlDialectName,
  IndexKeyPart,
  ParsedIndexDdl,
  PhysicalColumn,
  PhysicalIndex,
  ExpectedIndex,
  LegacyUniqueReplacement,
  PendingSchemaWork,
  PendingSchemaWorkKind,
  FieldDef as DriftFieldDef,
} from './schema-drift.js';

// [#15989] The ADR-0104 file-family COLUMN step. Published for the same reason
// `manualJsonConversionSql` is reachable from `os migrate multi-value-columns`:
// the statements belong to the package that owns the dialects and MEASURED
// them, and a second copy in the CLI could only ever go stale — which here
// means a second copy of the clause the ruling's own text got wrong. The
// command `await import()`s these at the point of use (⛔ never a static value
// import of a driver package from a CLI command module — see
// `schema-migrate.lazy-driver-import.test.ts`).
export {
  MEDIA_COLUMN_MOVE_DIALECTS,
  MEDIA_COLUMN_MOVE_ROLLBACK_NOTES,
  MEDIA_ID_MOVE_WIDTH,
  isJsonColumnType,
  mediaColumnMoveDialect,
  mediaColumnMovePlan,
} from './media-column-move.js';
export type {
  MediaColumnMoveDialect,
  MediaColumnMoveKind,
  MediaColumnMovePlan,
  MediaColumnMoveRefusal,
  MediaColumnMoveScan,
} from './media-column-move.js';

// [#41874] The text-collation drift read, for the one table outside every
// driver's object set (`sys_packages`), which the CLI's migrate stack reads on
// the primary. One read of the gate, never a second copy in the CLI.
export { detectTextCollationDriftEntries } from './mysql-text-collation-drift.js';

// [#43090] The UNIQUE indexes no metadata declares, for `os migrate plan`'s own
// section: named, never drift, with the statement a person may run.
export { readUndeclaredUniqueIndexes } from './undeclared-unique-indexes.js';
export type { UndeclaredUniqueIndex } from './undeclared-unique-indexes.js';

export default {
  id: 'com.objectstack.driver.sql',
  version: '1.0.0',

  onEnable: async (context: any) => {
    const { logger, config, drivers } = context;
    logger.info('[SQL Driver] Initializing...');

    if (drivers) {
      const driver = new SqlDriver(config);
      drivers.register(driver);
      logger.info(`[SQL Driver] Registered driver: ${driver.name}`);
    } else {
      logger.warn('[SQL Driver] No driver registry found in context.');
    }
  },
};
