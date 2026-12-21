// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

export { StorageServicePlugin } from './storage-service-plugin.js';
export type { StorageServicePluginOptions } from './storage-service-plugin.js';
export { SwappableStorageService } from './swappable-storage-service.js';
export { LocalStorageAdapter } from './local-storage-adapter.js';
export type { LocalStorageAdapterOptions } from './local-storage-adapter.js';
export { S3StorageAdapter } from './s3-storage-adapter.js';
export type { S3StorageAdapterOptions } from './s3-storage-adapter.js';
export { StorageMetadataStore, StorageMetadataStoreError } from './metadata-store.js';
export type {
  FileRecord,
  UploadSessionRecord,
  StorageMetadataOperation,
  StorageWriteContext,
} from './metadata-store.js';
export { registerStorageRoutes } from './storage-routes.js';
export type {
  StorageRoutesOptions,
  FileReadVerdict,
  StorageUploadSession,
} from './storage-routes.js';
// [#22283] The shape `StorageRoutesOptions.limitsSnapshot` and
// `SwappableStorageService` carry: the `storage` settings namespace's Limits
// group as last read. Types only — the reading and the resolution stay inside
// the package, so the precedence has one definition.
export type { StorageLimitsSnapshot, StorageLimitReading } from './storage-limits.js';
// The host's upload bound (`maxUploadMb` on the plugin, `mountStorageRoutes` and
// `registerStorageRoutes`): its type, so a host can type the option, and the
// refusal a malformed one boots into, so a host can recognise it by class.
export type { HostMaxUploadMb } from './storage-limits.js';
export { InvalidMaxUploadMbError } from './storage-limits.js';
// [#15169] The host door: the storage routes composed from a kernel and
// mounted on an HTTP surface the host owns — for kernels with no `http-server`
// service (cloud's per-environment tenant kernels). Published as ONE entry
// point rather than as the three gate builders it wires
// (`buildAuthSessionResolver` / `buildFileReadAuthorizer` / `findFileHolder`,
// which stay internal): the consumer gets the door, never a handle on the
// ADR-0104 D3 download gate, so the platform keeps one definition of it.
export { mountStorageRoutes } from './mount-storage-routes.js';
// The Office preview converter's host options (plugin, `registerStorageRoutes`, `mountStorageRoutes`).
export type { StoragePreviewOptions } from './preview-converter.js';
export type {
  MountStorageRoutesOptions,
  StorageRouteKernel,
  StorageRoutesMountReport,
} from './mount-storage-routes.js';
export { SystemFile, SystemUploadSession } from './objects/index.js';
export {
  installAttachmentLifecycleHooks,
  createSysFileReapGuard,
  createUploadSessionReapGuard,
} from './attachment-lifecycle.js';
export type { AttachmentLifecycleEngine, AttachmentLifecycleLogger } from './attachment-lifecycle.js';
// `findFileHolder` / `hasFieldReferenceOwner` / `FileHolder` stay INTERNAL: the
// reap guard and the inventory both reach them by relative import, and nothing
// outside this package pulls on them. Publishing an unpulled seam is surface
// this project does not owe (implementation-first) — and the narrower the
// ownership predicate's blast radius, the fewer places can drift weaker than
// the guard. Export them the day a consumer exists.
// [#15169] A consumer DID arrive — a host mounting the routes on a kernel with
// no `http-server` — and it is served by `mountStorageRoutes` above, which
// binds the predicate inside the package. The consumer needs the door, not the
// predicate, so this declaration stands: the blast radius did not widen.
export {
  inventoryStrandedFileOrphans,
  formatStrandedOrphanInventory,
} from './stranded-orphan-inventory.js';
export type {
  StrandedOrphanInventory,
  StrandedOrphanInventoryEngine,
  StrandedOrphanInventoryOptions,
  StrandedOrphanSample,
} from './stranded-orphan-inventory.js';
export {
  installFileReferenceHooks,
  FileReferenceCopyError,
  FileConstraintError,
} from './file-reference-lifecycle.js';
export type { FileConstraint, FileReferenceEngine, FileReferenceLogger } from './file-reference-lifecycle.js';
export {
  verifyFileReferences,
  formatFileReferenceReport,
  BLOCKING_ISSUE_KINDS,
} from './verify-file-references.js';
export type {
  FileReferenceIssue,
  FileReferenceIssueKind,
  FileReferenceReport,
  VerifyReferencesEngine,
  VerifyReferencesOptions,
} from './verify-file-references.js';
export { reconcilePreviewCopies, formatPreviewCopyReconciliation } from './preview-copy-reconciliation.js';
export type {
  PreviewCopyOrphan,
  PreviewCopyReconciliation,
  PreviewCopyReconciliationEngine,
  PreviewCopyReconciliationOptions,
} from './preview-copy-reconciliation.js';
export { backfillFileReferences, formatBackfillReport } from './backfill-file-references.js';
export type {
  BackfillAction,
  BackfillActionKind,
  BackfillEngine,
  BackfillLogger,
  BackfillOptions,
  BackfillReport,
} from './backfill-file-references.js';
// The one-time operator sweep that rewrites stored `sys_file` rows whose scope
// is the retired `public` to `user`. Exported, unlike the organization backfill
// beside it, because a deployment that stored such rows must run it after
// upgrading (until it does, a copy of one of those rows is refused) and a
// deployment consumes this package, not a source checkout.
export {
  planSysFilePublicScopeBackfill,
  applySysFilePublicScopeBackfill,
  runSysFilePublicScopeBackfill,
  formatSysFilePublicScopeBackfillReport,
} from './backfill-sys-file-public-scope.js';
export type {
  PlannedSysFileScopeRow,
  SysFilePublicScopeBackfillEngine,
  SysFilePublicScopeBackfillOptions,
  SysFilePublicScopeBackfillReport,
} from './backfill-sys-file-public-scope.js';
export { installAttachmentAccessHooks, installAttachmentReadVisibility } from './attachment-access-hooks.js';
export type { ICallerFileAttachmentService } from './file-attachment-service.js';
export type { AttachmentSharingLike, AttachmentSecurityLike } from './attachment-access-hooks.js';
export { runFilesToReferencesMigration } from './files-to-references-migration.js';
export type {
  FilesToReferencesEngine,
  FilesToReferencesOptions,
  FilesToReferencesResult,
} from './files-to-references-migration.js';
export {
  STANDALONE_IMAGE_SERVICE,
  STANDALONE_IMAGE_MAX_BYTES,
  sniffImageType,
} from './standalone-image-read.js';
export type {
  StandaloneImage,
  StandaloneImageRead,
  StandaloneImageReader,
  StandaloneImageRefusal,
  StandaloneImageRow,
  StandaloneImageRowRead,
  StandaloneImageType,
} from './standalone-image-read.js';
