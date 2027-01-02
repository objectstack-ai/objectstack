// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/plugin-audit
 *
 * Audit Plugin for ObjectStack
 * Provides the sys_audit_log system object definition: an audit trail the platform
 * writes, read-only through the data API and in Setup.
 */

export { AuditPlugin } from './audit-plugin.js';
export { createFieldPresenceProbe, installAuditWriters } from './audit-writers.js';
export { createAuthEventAuditSink } from './auth-event-audit.js';
// [#27908] The `action_invocation` row writer the action doors reach through
// the `audit` slot (ruling 6513869839 on #27681, parameter 3).
export {
  ACTION_INVOCATION_AUDIT_ACTION,
  buildActionInvocationAuditRow,
  createActionInvocationAuditWriter,
} from './action-invocation-audit.js';
export type {
  ActionInvocationAuditEvent,
  ActionInvocationAuditWriter,
  ActionInvocationAuditWriterOptions,
  ActionInvocationBranch,
  ActionInvocationBulkReading,
  ActionInvocationOutcome,
} from './action-invocation-audit.js';
// [#30955] The run-level `export` row writer the REST export door reaches
// through the `audit` slot.
export {
  buildDataExportAuditRow,
  createDataExportAuditWriter,
  DATA_EXPORT_AUDIT_ACTION,
  EXPORT_FILTER_SUMMARY_MAX_TERMS,
  summarizeExportFilter,
} from './data-export-audit.js';
export type {
  DataExportAuditEvent,
  DataExportAuditWriter,
  DataExportAuditWriterOptions,
  DataExportOutcome,
  ExportFilterSummary,
  ExportFilterTerm,
} from './data-export-audit.js';
// [#48394] The record history read the REST door reaches through the `audit` slot.
export type { RecordHistoryAnswer, RecordHistoryReader, RecordHistoryRequest } from './record-history.js';
// [#31186] The `package_uninstall` row writer the uninstall verb reaches
// through the `audit` slot; [#30964] the same writer records an unmanaged
// install's copy as `package_unmanaged_import`.
export {
  buildPackageLifecycleAuditRow,
  createPackageLifecycleAuditWriter,
  PACKAGE_UNINSTALL_AUDIT_ACTION,
  PACKAGE_UNMANAGED_IMPORT_AUDIT_ACTION,
} from './package-lifecycle-audit.js';
// [#31829] The `scim_refused` row writer plugin-auth's SCIM door reaches
// through the `audit` slot.
export {
  buildScimRefusalAuditRow,
  createScimRefusalAuditWriter,
  SCIM_REFUSED_AUDIT_ACTION,
  UNKNOWN_SCIM_CONNECTION,
} from './scim-refusal-audit.js';
export type {
  ScimPresentedCredential,
  ScimRefusalAuditEvent,
  ScimRefusalAuditWriter,
  ScimRefusalAuditWriterOptions,
} from './scim-refusal-audit.js';
export type {
  PackageLifecycleAuditAction,
  PackageLifecycleAuditEvent,
  PackageUninstallAuditEvent,
  PackageUnmanagedImportAuditEvent,
  PackageLifecycleAuditWriter,
  PackageLifecycleAuditWriterOptions,
} from './package-lifecycle-audit.js';
// The `download` row writer the storage service reaches through the `audit` slot.
export {
  buildFileDownloadAuditRow,
  createFileDownloadAuditWriter,
  FILE_DOWNLOAD_AUDIT_ACTION,
} from './file-download-audit.js';
export type {
  FileDownloadAuditEvent,
  FileDownloadAuditWriter,
  FileDownloadAuditWriterOptions,
  FileDownloadVia,
} from './file-download-audit.js';
// The `dataset_query` row writer the analytics dataset door reaches through
// the `audit` slot, opted in per dataset.
export {
  buildDatasetQueryAuditRow,
  createDatasetQueryAuditWriter,
  DATASET_QUERY_AUDIT_ACTION,
} from './dataset-query-audit.js';
export type {
  DatasetQueryAuditEvent,
  DatasetQueryAuditWriter,
  DatasetQueryAuditWriterOptions,
  DatasetQueryOutcome,
} from './dataset-query-audit.js';
export {
  createReadAuditBatcher,
  extractDetailReadId,
  installReadAuditWriter,
  READ_AUDIT_ACTION,
} from './read-audit.js';
export type {
  ReadAuditBatcher,
  ReadAuditBatcherOptions,
  ReadAuditEvent,
  ReadAuditLogger,
  ReadAuditTimers,
  ReadAuditWriterHandle,
  ReadAuditWriterOptions,
} from './read-audit.js';
export type {
  AuthAccountAuditAction,
  AuthEventAuditAction,
  AuthEventAuditLogger,
  AuthEventAuditSink,
  AuthEventAuditSinkOptions,
  AuthSessionAuditAction,
  AuthSessionAuditEvent,
} from './auth-event-audit.js';
export {
  installCommentAccessHooks,
  installCommentReadVisibility,
  parseCommentThreadId,
  planCommentParentPair,
  COMMENT_PARENT_OBJECT_COLUMN,
  COMMENT_PARENT_RECORD_COLUMN,
} from './comment-access-hooks.js';
// [ADR-0139 E7] The stored-row backfill of `sys_comment`'s writer-stamped
// parent pair, which the comment-thread read gate leafs over. The CLI command
// (`os migrate comment-parent-pair`) drives it.
export {
  backfillCommentParentPair,
  COMMENT_PARENT_PAIR_BACKFILL_PAGE_SIZE,
} from './comment-parent-pair-backfill.js';
export type {
  CommentParentPairBackfillEngine,
  CommentParentPairBackfillReport,
} from './comment-parent-pair-backfill.js';
// The platform-written participant list of a comment thread ("the threads
// involving me" as one filter) and thread root of each reply (the threads
// read's grouped count), their keeper and their stored-row backfill. The CLI
// command (`os migrate comment-participants`) drives the backfill.
export {
  COMMENT_PARTICIPANTS_COLUMN,
  COMMENT_THREAD_ROOT_COLUMN,
  installCommentParticipants,
  participantsByThread,
  reconcileCommentThreadParticipants,
  threadRootByRow,
} from './comment-participants.js';
export type {
  CommentParticipantsEngine,
  CommentParticipantsLogger,
  ThreadParticipantsReconciliation,
} from './comment-participants.js';
export {
  backfillCommentParticipants,
  COMMENT_PARTICIPANTS_BACKFILL_PAGE_SIZE,
} from './comment-participants-backfill.js';
export type {
  CommentParticipantsBackfillEngine,
  CommentParticipantsBackfillReport,
} from './comment-participants-backfill.js';
// The comment threads read (`POST /api/v1/comments/threads/query`): the
// top-level comments on the records a list filter selects, read as the
// caller. The route is mounted by the comment registrar; the function is the
// read itself, for an in-process caller with an engine and a caller context.
export { COMMENT_THREADS_QUERY_ROUTE, queryCommentThreads } from './comment-threads-query.js';
export type { CommentThreadsEngine, CommentThreadsQueryDeps } from './comment-threads-query.js';
// [#21120] The one-off rewrite of at-rest cleartext metadata-body copies this
// writer left in `sys_audit_log` / `sys_activity`, and the pure planners the
// CLI command (`os migrate audit-metadata-bodies`) drives.
export {
  migrateStoredMetadataBodyCopies,
  planAuditRowPatch,
  planActivityRowPatch,
  redactLedgerSnapshotBody,
  STORED_METADATA_BODY_AUDIT_OBJECTS,
  STORED_METADATA_BODY_REWRITTEN_OBJECTS,
} from './stored-metadata-body-migration.js';
export type {
  MigrationLogger,
  StoredMetadataBodyMigrationEngine,
  StoredMetadataBodyMigrationReport,
} from './stored-metadata-body-migration.js';
// [#24693] The one-off rewrite of the mail-log bodies this writer copied in
// clear into `sys_audit_log` / `sys_activity` before it masked them, the pure
// planners the CLI command (`os migrate audit-mail-bodies`) drives, and the
// one mask both it and the writer apply.
export { maskMailLogBodyCopy } from './mail-log-body-mask.js';
export {
  migrateMailLogBodyCopies,
  migrateArchivedMailLogBodyCopies,
  planMailLogBodyAuditRowPatch,
  planMailLogBodyActivityRowPatch,
  MAIL_LOG_BODY_COPY_OBJECTS,
  MAIL_LOG_BODY_MIGRATION_PAGE_SIZE,
} from './mail-log-body-migration.js';
export type {
  MailLogBodyArchiveDriver,
  MailLogBodyCopyObject,
  MailLogBodyMigrationEngine,
  MailLogBodyMigrationOptions,
  MailLogBodyMigrationReport,
} from './mail-log-body-migration.js';
// The key-material columns no ledger copy carries, the one helper the writer
// and the at-rest rewrite of older copies both apply, and that rewrite's pure
// planners and runners (hot tables and the archive datasource).
export {
  KEY_MATERIAL_COPY_COLUMNS,
  KEY_MATERIAL_COPY_OBJECTS,
  keyMaterialColumnsOf,
  omitKeyMaterialFromCopy,
} from './key-material-copy.js';
export {
  migrateKeyMaterialCopies,
  migrateArchivedKeyMaterialCopies,
  planKeyMaterialAuditRowPatch,
  planKeyMaterialActivityRowPatch,
  KEY_MATERIAL_COPY_TABLES,
} from './key-material-copy-migration.js';
export type {
  KeyMaterialArchiveDriver,
  KeyMaterialCopyTable,
  KeyMaterialMigrationEngine,
  KeyMaterialMigrationOptions,
  KeyMaterialMigrationReport,
} from './key-material-copy-migration.js';
// [#32442] The columns no ledger copy carries because they hold another
// record's field values, the one helper the writer and the at-rest rewrite
// apply, and that rewrite's planners and runners.
export { SIDE_COPY_COLUMNS, SIDE_COPY_OBJECTS, sideCopyColumnsOf, omitSideCopyFromCopy } from './side-copy-columns.js';
export {
  migrateSideCopies,
  migrateArchivedSideCopies,
  planSideCopyAuditRowPatch,
  planSideCopyActivityRowPatch,
  SIDE_COPY_TABLES,
} from './side-copy-migration.js';
export type {
  SideCopyArchiveDriver,
  SideCopyTable,
  SideCopyMigrationEngine,
  SideCopyMigrationOptions,
  SideCopyMigrationReport,
} from './side-copy-migration.js';
// [ADR-0139 E6] The stored-row backfill of `sys_activity`'s two writer-stamped
// read-rule columns, and the one planner it, the CRUD mirror and the
// before-insert hook stamp by. The CLI command
// (`os migrate activity-changed-fields`) drives it.
export { backfillActivityChangedFields, ACTIVITY_BACKFILL_PAGE_SIZE } from './activity-changed-fields-backfill.js';
export type {
  ActivityChangedFieldsBackfillEngine,
  ActivityChangedFieldsBackfillReport,
} from './activity-changed-fields-backfill.js';
export {
  ACTIVITY_CHANGED_FIELDS_COLUMN,
  ACTIVITY_MILESTONE_KEY_COLUMN,
  planActivityStamp,
} from './activity-changed-fields.js';
export type { ActivityStamp } from './activity-changed-fields.js';
export type {
  CommentAccessEngine,
  CommentAccessLogger,
  CommentParentPair,
  CommentReadMiddlewareCtx,
  CommentSecurityLike,
  CommentSharingLike,
  CommentThreadTarget,
} from './comment-access-hooks.js';
// [ADR-0154] The audit ledger's tamper evidence. Only what a package outside
// this one reads: the `sys_secret` reference union (`@objectstack/cli`) finds
// the sealer's secrets through the holder list, the coordinate predicate and
// the two sealing contexts, and `os audit verify` runs the live check (D9),
// writes its proof bundle, and checks one offline. The rewrites of sealed rows
// hold the audit seal lock for their whole `--apply` run (D3 as
// amended by seat ruling 6885005594). A checkpoint sink off the host (D11)
// rebuilds a stored checkpoint or amendment row into the exact body it was
// handed, so it can re-deliver what a failed call missed
// (`checkpointBodyFromRow`, `amendmentBodyFromRow`, and the two body types
// they answer). `os migrate blank-single-values` and `blank-multi-values`
// rewrite the sealed rows of an app's own object, and amend each first through
// the one writer (D7, `RedactionAmender`).
// The rest of the pure core (`./audit-seal/`) is reached by path inside this
// package.
export {
  AUDIT_PROOF_BUNDLE_FORMAT,
  AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT,
  AUDIT_ROW_VERDICTS,
  AUDIT_SEAL_LOCK_NAME,
  AUDIT_SEAL_LOCK_WAIT_MS,
  AUDIT_SEAL_SECRET_HOLDERS,
  amendmentBodyFromRow,
  AuditProofBundleError,
  checkpointBodyFromRow,
  checkpointSeedContext,
  holdAuditSealLock,
  isAuditSealSecretCoordinate,
  RedactionAmender,
  signingKeyContext,
  verifyAuditLedger,
  verifyAuditProofBundle,
} from './audit-seal/index.js';
export type {
  AmendmentSignedBody,
  AuditProofBundle,
  AuditRedactionSeal,
  AuditRowVerdict,
  AuditUncoveredRows,
  AuditUncoveredStop,
  AuditSealLockEngine,
  AuditSealLockFinish,
  AuditSealLockHold,
  AuditVerifyReport,
  CheckpointSignedBody,
  RedactionDecision,
  SealedRowReader,
} from './audit-seal/index.js';
