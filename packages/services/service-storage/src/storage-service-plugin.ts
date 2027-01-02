// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { StoragePreviewOptions } from './preview-converter.js';
import { STANDALONE_IMAGE_SERVICE, createStandaloneImageReader } from './standalone-image-read.js';
import type { Plugin, PluginContext } from '@objectstack/core';
import {
  // [ruling record 6227928430, letter A] The ONE request-to-ExecutionContext
  // composition: the session read under the in-process rule, the tenancy
  // posture's classification, `resolveAuthzContext` with the auth service's
  // per-user posture source (ADR-0069 · #23287) and its API-key lifecycle
  // policy (#23367), and the assembly. The download door states its
  // differences as the function's named parameters and keeps only its own
  // facts (see `buildFileReadAuthorizer`).
  resolveRequestExecutionContext,
  resolveLocalizationContext,
  type RequestAuthService,
  type TenancyServiceResolver,
  isAuthzStoreUnavailableError,
  // ADR-0069 — a gate the deployment declared active whose session read fails
  // is the authorization-store outage REST answers it with (#13906).
  AuthzStoreUnavailableError,
  // [#16013] The download door's tenancy-posture read, in ONE call: the
  // posture IN FORCE (ADR-0093 D4/D5 - a deployment REQUESTING `isolated`
  // without the `@objectstack/organizations` runtime is `single` in force), taken
  // through the one shared classification #13906 decision 1 option A requires
  // - the registry's "never registered" brand stays quiet, and the loud outage
  // is what every other rejection becomes.
  classifyAdmissionTenancyPosture,
  type TenancyPostureSource,
  // [#23287, ruling C′ item 3] The shared key-admission seam and the auth
  // service's per-user posture computation it asks, so the family's door
  // judges a key-admitted request by the KEY's answer.
  resolveApiKeyAdmission,
  userAuthGateSourceOf,
  // [#31898] The one helper a door's facts meet the client-address trust rule through.
  credentialUseClientFor,
  // [#23367] The API-key lifecycle policy source, and its branded refusal.
  apiKeyLifecyclePolicySourceOf,
  isApiKeyLifecycleRefusalError,
  // [#25693] The organization wall's one verdict, asked for an unclaimed
  // file's download (`isWithinCallerOrganization`).
  computeTenantLayer0Verdict,
  // [#30892] An upload link acts as the user who minted it, resolved again
  // when it is used: their grants (the `runAs: 'user'` automation
  // precedent) and their organization claim vetted under the posture in force.
  resolveUserAuthzGrants,
  vetOrganizationClaim,
  // [#46397] The objects read through the record they name (ADR-0139 D7).
  PRIMARY_RECORD_READ_OBJECTS,
} from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type {
  IApprovalService,
  IHttpServer,
  IDataEngine,
  II18nService,
  ISecurityService,
  IFileDownloadControlService,
  ISharingService,
  IStorageService,
  IFileAccessDelegate,
  AuthSessionApi,
} from '@objectstack/spec/contracts';
import { FILE_DOWNLOAD_CONTROL_SERVICE } from '@objectstack/spec/contracts';
import {
  OBSERVABILITY_METRICS_SERVICE,
  NoopMetricsRegistry,
  type MetricsRegistry,
} from '@objectstack/observability';
import { composedClusterDriver } from '@objectstack/service-cluster';
import { LocalStorageAdapter } from './local-storage-adapter.js';
import { multiReplicaLocalStorageRefusal } from './multi-replica-local-root.js';
import { resolveLocalSigningKey, type LocalSigningKey } from './local-signing-key.js';
import type { LocalStorageAdapterOptions } from './local-storage-adapter.js';
import { S3StorageAdapter } from './s3-storage-adapter.js';
import type { S3StorageAdapterOptions } from './s3-storage-adapter.js';
import { StorageMetadataStore, releasingRecordOf } from './metadata-store.js';
import type { FileRecord } from './metadata-store.js';
import type { TenancyPosture } from '@objectstack/spec/security';
import { registerStorageFamily, DEFAULT_DOWNLOAD_TTL } from './storage-routes.js';
import type { WatermarkedCopySource } from './watermarked-copy.js';
import { isDownload, type DownloadVia, type FileDownloadAuditSurface, type ServedFileRecorder } from './file-download-record.js';
import type {
  FileReadVerdict,
  StorageGatedSessionReader,
  StorageUploadAttacher,
  StorageUploadSession,
  UploadLinkWorkspaceLocale,
  StorageRoutesOptions,
} from './storage-routes.js';
import type { RecordFileAccessDeps, UploadLinkDoor } from './record-file-access.js';
import { createUploadKeyCaller, type StorageUploadKeyCaller } from './upload-key-caller.js';
import { isUploaderOnlyFile } from './pre-record-upload.js';
import { installAttachmentLifecycleHooks, createSysFileReapGuard, createUploadSessionReapGuard, findFileHolder, findHeldFiles } from './attachment-lifecycle.js';
import { installFileReferenceHooks, type FileReferenceEngine } from './file-reference-lifecycle.js';
import { installSysFileStorageOwnedColumnsGuard } from './sys-file-storage-owned-columns.js';
import type { FileReferenceReadAuthorizer } from './referenceable-file.js';
import {
  installAttachmentAccessHooks,
  installAttachmentFileReferenceGate,
  installAttachmentReadVisibility,
  mayEditAttachmentParent,
} from './attachment-access-hooks.js';
import { contributeAttachmentDeleteFloorAlternate } from './attachment-delete-floor-alternate.js';
import { contributeAttachmentMemberGrant } from './attachment-member-grant.js';
import {
  ATTACHMENT_REMOVE_ROUTE,
  ATTACHMENT_RENAME_ROUTE,
  attachmentRemovalCallerResolver,
  registerAttachmentRemovalRoutes,
} from './attachment-removal-routes.js';
import { ATTACHMENT_RESTORE_ROUTE, ATTACHMENT_VERSIONS_ROUTE } from './attachment-version-routes.js';
import type { ICallerAttachmentVersionService } from './attachment-version-history.js';
import { installAttachmentFilesOptInGate } from './attachment-files-opt-in.js';
import { createAttachmentDoorMember } from './attachment-door-member.js';
import {
  FileAttachmentService,
  type FileAttachmentEngine,
  type ICallerFileAttachmentService,
} from './file-attachment-service.js';
import { FieldFileService } from './field-file-service.js';
import { SystemAttachmentVersion, SystemFile, SystemUploadSession } from './objects/index.js';
import { findAttachmentParentsOfFiles } from './attachment-held-file.js';
// ADR-0052 §3 ownership: `sys_attachment` (a file↔record link) belongs with the
// storage domain, not the audit/compliance ledger. Definition stays in
// platform-objects; storage now contributes (registers) it instead of audit.
import { SysAttachment } from '@objectstack/platform-objects/audit';
// Deployment-level data-migration flag READER (#3617). The `sys_migration`
// ledger itself is platform infrastructure — registered by
// `PlatformObjectsPlugin` (#4243), not by this service — this service only
// consumes the ADR-0104 file-as-reference flag, which gates its released-file
// collection (#3459 PR-5b).
import { mayActIrreversibly } from '@objectstack/platform-objects/system';
import { FILE_REFERENCES_MIGRATION_ID, hasPlatformObjectPrefix } from '@objectstack/spec/system';
import { inProcessSessionReadInput } from '@objectstack/types';
import { SwappableStorageService } from './swappable-storage-service.js';
import { S3SettingsIncompleteError, storageTestCopy } from './storage-test-copy.js';
import {
  resolveStorageTarget,
  needsStorageSwap,
  movesStorageLocation,
  type StorageTarget,
} from './storage-target.js';
import {
  readStorageLimits,
  sameStorageLimits,
  describeStorageLimits,
  parseHostMaxUploadMb,
  resolveStorageLimits,
  uploadBoundBootLine,
  type HostMaxUploadMb,
  type StorageLimitsSnapshot,
} from './storage-limits.js';

/**
 * Configuration options for the StorageServicePlugin.
 */
export interface StorageServicePluginOptions {
  /** Storage adapter type (default: 'local') */
  adapter?: 'local' | 's3';
  /** Options for the local storage adapter */
  local?: LocalStorageAdapterOptions;
  /**
   * S3 configuration (used when adapter is 's3').
   *
   * `keyPrefix` is REQUIRED and carries the same meaning it has on
   * {@link S3StorageAdapterOptions}: the key namespace this deployment is
   * confined to, or `null` for bucket-root keys. It is declared HERE, by the
   * host that constructs the plugin, and deliberately has **no** counterpart in
   * the `storage` settings namespace — a prefix an admin inside the deployment
   * could set or clear is not an isolation boundary, it is a preference. See
   * `buildAdapterFromValues`, which carries this decision onto every adapter a
   * settings re-read rebuilds.
   */
  s3?: { bucket: string; region: string; endpoint?: string; keyPrefix: string | null };
  /**
   * Whether to register REST routes with the HTTP server.
   * @default true
   */
  registerRoutes?: boolean;
  /**
   * Base path for storage REST routes.
   * @default '/api/v1/storage'
   */
  basePath?: string;
  /**
   * Default presigned URL TTL in seconds.
   *
   * [#22283] A value SAVED in the `storage` settings (`presigned_ttl`, an admin
   * save or an env override) wins over this one; the namespace's manifest
   * default does not. Same precedence as the adapter keys.
   * @default 3600
   */
  presignedTtl?: number;
  /**
   * Default chunked upload session TTL in seconds.
   *
   * [#22283] A value SAVED in the `storage` settings (`session_ttl`) wins over
   * this one; the namespace's manifest default does not.
   * @default 86400
   */
  sessionTtl?: number;
  /**
   * Upload size bound in MB (counted as MiB), or `'unlimited'` to accept
   * uploads of any size.
   *
   * Same precedence as the TTLs: a value SAVED in the `storage` settings
   * (`max_upload_mb`) wins over this one, and this one wins over the
   * namespace's manifest default. Left out, the namespace default applies, or
   * — with no settings bound (`bindToSettings: false`, no settings service, a
   * settings read that failed) — the built-in 100 MB. The bound is never unset
   * by omission: no limit takes `'unlimited'`, and boot says so at `warn`.
   * Anything but a positive number or `'unlimited'` refuses construction.
   * @default 100 (via the storage settings, else built in)
   */
  maxUploadMb?: HostMaxUploadMb;
  /**
   * Bind to the `storage` settings namespace and rebuild the inner
   * adapter on every `settings:changed` event. Disable to keep the
   * adapter constructor-driven (useful in tests). Default: true.
   */
  bindToSettings?: boolean;
  /**
   * The Office preview converter, host configuration only (each key wins over
   * its `OS_STORAGE_PREVIEW_*` environment variable). Unset: Office files stay
   * download-only and the preview doors answer `PREVIEW_NOT_CONFIGURED`.
   * Never a `storage` settings key.
   */
  preview?: StoragePreviewOptions;
  /**
   * Optional explicit metrics backend. Wins over the service-registry
   * lookup. Mostly an escape hatch for tests; production hosts should
   * register `ObservabilityServicePlugin` (from `@objectstack/runtime`)
   * once and let every service pick the host's backend up automatically.
   */
  metrics?: MetricsRegistry;
}

/**
 * StorageServicePlugin — Production IStorageService implementation.
 *
 * Registers a file storage service with the kernel during the init phase.
 * Supports local filesystem (development/testing/single-server) and
 * S3-compatible storage (production). Automatically mounts
 * `/api/v1/storage/*` REST routes via the `kernel:ready` hook when an
 * HTTP server is available.
 *
 * @example
 * ```ts
 * import { ObjectKernel } from '@objectstack/core';
 * import { StorageServicePlugin } from '@objectstack/service-storage';
 *
 * const kernel = new ObjectKernel();
 * kernel.use(new StorageServicePlugin({
 *   adapter: 'local',
 *   local: { rootDir: './uploads' },
 * }));
 * await kernel.bootstrap();
 *
 * const storage = kernel.getService('storage');
 * await storage.upload('file.txt', Buffer.from('hello'));
 * ```
 */
export class StorageServicePlugin implements Plugin {
  name = 'com.objectstack.service.storage';
  /**
   * Services init() registers on every path (ADR-0116, #4131) — lets the
   * kernel name this plugin when a consumer requires one before it inits.
   *
   * `storage` is the canonical slot (maintainer ruling 2026-08-18, #9683);
   * `file-storage` is its deprecated v17 alias, registered as the SAME
   * instance so existing callers of either spelling resolve identically —
   * the `http.server` / `http-server` pattern. The alias registration is
   * dropped through the standard retirement flow at the next major.
   *
   * [#23306] `file-attachments` (`FILE_ATTACHMENT_SERVICE`) is the server-side
   * attach verb (`file-attachment-service.ts`): a slot of its own, because the
   * `storage` slot's contract is the adapters' blob store.
   *
   * [#25779] `field-files` (`FIELD_FILE_SERVICE`) is the server-side verb for a
   * file FIELD's file (`field-file-service.ts`), which the seed loader stores
   * the files a package ships through.
   */
  providesServices = ['storage', 'file-storage', 'file-attachments', 'field-files'];
  /**
   * `com.objectstack.engine.objectql` — init() registers sys_file /
   * sys_upload_session / sys_attachment through the `manifest` service
   * ObjectQLPlugin provides — order-if-present so the registration is
   * deterministic (ADR-0116, #4471). Soft, not hard: without an engine the
   * plugin degrades on purpose (storage service still up).
   *
   * `com.objectstack.service.settings` — order-if-present (ADR-0116, #10250).
   *
   * `start()` registers a `kernel:ready` hook that reads the `storage`
   * namespace (backend selection + credentials). `SettingsServicePlugin` binds
   * its data engine from ITS `kernel:ready` hook, registered in ITS `start()`,
   * so the plugin that starts first registers the earlier hook and the earlier
   * hook runs first. Start order is the topological order over these
   * declarations (`resolvePluginOrder`, used for BOTH phases in
   * `ObjectKernel.bootstrap`), so declaring the edge is what puts the bind
   * ahead of the read.
   *
   * Without it the ordering was incidental: the always-on slate happens to put
   * `settings` ahead of `storage`, but an app declaring `requires: ['storage']`
   * gets storage FIRST (declared tokens are prepended, the slate only
   * appended), and cloud's objectos-runtime mounts from its own wiring. In that
   * window `getNamespace('storage')` reads the in-memory fallback and answers
   * with the manifest DEFAULTS — so the deployment keeps its constructor-built
   * local adapter while the operator's saved S3 credentials sit unread in
   * `sys_setting`.
   *
   * SOFT, not hard, exactly like the objectql edge above: without a settings
   * service this plugin degrades on purpose (`bindToSettings` is optional and
   * the constructor-built adapter stands). ADR-0049 — declared is enforced:
   * `serve-settings-ordering.pin.test.ts` boots a kernel with the readers
   * registered BEFORE settings and proves the order moves.
   */
  optionalDependencies = [
    'com.objectstack.engine.objectql',
    'com.objectstack.service.settings',
  ];
  version = '1.0.0';
  type = 'standard' as const;

  private readonly options: StorageServicePluginOptions;
  private storage: SwappableStorageService | null = null;
  /**
   * [#23306] The data engine the attach verb writes through — set at
   * `kernel:bootstrapped`, after every plugin's `kernel:ready` handler has
   * installed its gates on the `sys_attachment` insert, and never before: until
   * then the verb refuses (`503`) rather than write a row a gate has not yet
   * judged. Stays `null` on a kernel with no hook-capable engine, where those
   * gates cannot exist.
   */
  private attachmentEngine: FileAttachmentEngine | null = null;
  private metrics: MetricsRegistry = new NoopMetricsRegistry();
  /** See {@link localSigningKey}. */
  private resolvedSigningKey?: LocalSigningKey;
  /**
   * What the CURRENTLY installed adapter points at (#4096). Set beside every
   * adapter this plugin builds, so a settings re-read can tell "nothing
   * changed" and "the store moved" apart instead of warning on both.
   */
  private target?: StorageTarget;
  /**
   * Verdict for the swap in flight, set by the caller that resolved both
   * configurations. Absent means a caller we know nothing about, and the
   * migration warning must not be silenced by ignorance — see
   * {@link movesStorageLocation}.
   */
  private pendingSwapMovesStore?: boolean;

  constructor(options: StorageServicePluginOptions = {}) {
    // Judged here, before any door exists: a malformed bound refuses the boot.
    const maxUploadMb = parseHostMaxUploadMb(options.maxUploadMb, 'StorageServicePlugin');
    this.options = { adapter: 'local', ...options, maxUploadMb };
  }

  /**
   * The key every local adapter this plugin builds signs its links with —
   * resolved once, so an adapter rebuilt on a settings change still accepts
   * the links signed before it.
   */
  private localSigningKey(): LocalSigningKey {
    this.resolvedSigningKey ??= resolveLocalSigningKey(this.options.local?.signingSecret);
    return this.resolvedSigningKey;
  }

  /** Build a concrete adapter from a values map (settings-derived). */
  private async buildAdapterFromValues(values: Record<string, any>): Promise<IStorageService> {
    const adapter = String(values.adapter ?? 'local');
    if (adapter === 's3') {
      const bucket = values.s3_bucket as string | undefined;
      const region = values.s3_region as string | undefined;
      if (!bucket || !region) {
        throw new S3SettingsIncompleteError();
      }
      const opts: S3StorageAdapterOptions = {
        bucket,
        region,
        // The key namespace comes from the HOST's constructor options and from
        // nowhere else. Reading it out of `values` here would put the isolation
        // boundary inside the thing it is meant to contain: the `storage`
        // namespace is writable from inside the deployment, so an admin (or
        // anything authoring on their behalf) could widen their own adapter
        // back to the bucket root, and the store would answer every request
        // because what it sees is a well-formed key. Carrying the constructor's
        // decision instead is what keeps a settings re-read from silently
        // dropping the prefix — the whole point of applying it at the adapter.
        // A host that declared no S3 options at all has expressed no namespace,
        // and settings-configured S3 stays bucket-root as it has always been.
        keyPrefix: this.options.s3?.keyPrefix ?? null,
        endpoint: (values.s3_endpoint as string | undefined) || undefined,
        accessKeyId: (values.s3_access_key_id as string | undefined) || undefined,
        secretAccessKey: (values.s3_secret_access_key as string | undefined) || undefined,
        forcePathStyle: !!values.s3_force_path_style,
        metrics: this.metrics,
      };
      return new S3StorageAdapter(opts);
    }
    const rootDir = (values.local_root as string | undefined) || './storage';
    return new LocalStorageAdapter({
      basePath: this.options.basePath ?? '/api/v1/storage',
      ...(this.options.local ?? {}),
      // settings value wins over any constructor-provided local.rootDir
      rootDir,
      signingSecret: this.localSigningKey().secret,
      metrics: this.metrics,
    } as LocalStorageAdapterOptions);
  }

  async init(ctx: PluginContext): Promise<void> {
    this.metrics = resolveMetrics(ctx, this.options.metrics);
    const adapter = this.options.adapter;
    let initial: IStorageService;
    if (adapter === 's3') {
      // Dynamically import the S3 adapter (to avoid top-level import of optional peer dep)
      const { S3StorageAdapter: S3Ctor } = await import('./s3-storage-adapter.js');
      const s3Opts = this.options.s3;
      if (!s3Opts) {
        throw new Error('StorageServicePlugin: s3 options are required when adapter is "s3"');
      }
      initial = new S3Ctor({ ...s3Opts, metrics: this.metrics });
    } else {
      const rootDir = this.options.local?.rootDir ?? './storage';
      const basePath = this.options.basePath ?? '/api/v1/storage';
      initial = new LocalStorageAdapter({
        rootDir,
        basePath,
        ...this.options.local,
        signingSecret: this.localSigningKey().secret,
        metrics: this.metrics,
      });
    }
    // #4096 — record what this adapter points at, so a settings re-read can
    // recognise an identical configuration instead of swapping and warning.
    // `options.s3` carries only bucket/region/endpoint: constructor-configured
    // S3 leaves credentials to the AWS SDK's own resolution chain, so there are
    // none to fingerprint here.
    this.target = resolveStorageTarget({
      kind: adapter,
      rootDir: this.options.local?.rootDir,
      basePath: this.options.basePath,
      bucket: this.options.s3?.bucket,
      region: this.options.s3?.region,
      endpoint: this.options.s3?.endpoint,
      keyPrefix: this.options.s3?.keyPrefix ?? null,
    });

    this.storage = new SwappableStorageService(initial, (prev, next) => {
      const prevName = (prev as any)?.constructor?.name ?? 'unknown';
      const nextName = (next as any)?.constructor?.name ?? 'unknown';
      // #4096 — the hazard this warns about is a MOVED backing store, not the
      // act of swapping: a credential rotation replaces the adapter while every
      // existing object stays exactly where it was. `undefined` means a caller
      // that resolved no target, and an unknown swap still warns.
      if (this.pendingSwapMovesStore === false) {
        ctx.logger.info(
          `StorageServicePlugin: storage adapter replaced (${prevName} → ${nextName}) — `
          + 'same backing store, existing files unaffected.',
        );
        return;
      }
      ctx.logger.warn(
        `StorageServicePlugin: storage adapter swapped (${prevName} → ${nextName}). ` +
        'Existing files were NOT migrated and may be unreachable through the new adapter.',
      );
    });

    ctx.registerService('storage', this.storage);
    // Deprecated v17 alias — same instance under the old spelling (#9683).
    ctx.registerService('file-storage', this.storage);
    // [#23306] The server-side attach verb, under `FILE_ATTACHMENT_SERVICE`.
    // Registered on every path (ADR-0116); everything it writes through is read
    // per call, so it serves once `kernel:bootstrapped` arms the engine
    // (`start()`).
    const storage = this.storage;
    ctx.registerService(
      'file-attachments',
      new FileAttachmentService({
        getEngine: () => this.attachmentEngine,
        getStorage: () => storage,
        getLimitsSnapshot: () => storage.getLimitsSnapshot(),
        hostMaxUploadMb: this.options.maxUploadMb,
        logger: ctx.logger,
        // The attach rule's verdict for the caller-scoped verbs, resolved per
        // call, the same two services the `sys_attachment` insert gate asks.
        getSharing: () => {
          try {
            return ctx.getService<ISharingService>('sharing');
          } catch {
            return null;
          }
        },
        getSecurity: () => {
          try {
            return ctx.getService<ISecurityService>('security');
          } catch {
            return null;
          }
        },
        // [#32734] Whether a pending approval locks the record a field upload
        // link would write, asked when the link is minted. No approvals
        // plugin: no record is locked.
        getApprovals: () => {
          try {
            return ctx.getService<IApprovalService>('approvals');
          } catch {
            return null;
          }
        },
        // [#30892] The record-file verbs (read a record's file, mint and spend
        // an upload link), bound over the download door's own verdict.
        recordFiles: bindRecordFileAccess(
          toGateRegistry(ctx),
          () => this.attachmentEngine,
          this.options.basePath ?? DEFAULT_STORAGE_BASE_PATH,
        ),
        // [#36506] The attachment's own doors for a kernel with
        // no `http.server` (a hosted tenant kernel): the runtime dispatcher's
        // `/attachments` domain forwards the request to this service's
        // `handleAttachmentDoor`, which runs `mountAttachmentRemovalDoor` — the
        // mount the `http.server` branch at `kernel:ready` runs — over this
        // kernel, on a private table that never listens, built on the first
        // request. The data engine is read then, the one that mount reads.
        attachmentDoors: createAttachmentDoorMember((http) => {
          let doorEngine: IDataEngine | null = null;
          try {
            doorEngine = ctx.getService<IDataEngine>('objectql') ?? null;
          } catch {
            doorEngine = null;
          }
          mountAttachmentRemovalDoor(http, toGateRegistry(ctx), doorEngine, ctx.logger);
        }),
      }),
    );
    // [#25779] The server-side field-file verb, under `FIELD_FILE_SERVICE`.
    // Its engine is read per call, so it serves from the moment the data
    // engine is registered — a seed loaded in a plugin's `start()` included.
    ctx.registerService(
      'field-files',
      new FieldFileService({
        getEngine: () => {
          try {
            // The kernel's data engine is ObjectQL, which also carries the
            // hook and lookup surface the lifecycle's release reads.
            const engine: (IDataEngine & FileReferenceEngine) | undefined = ctx.getService<IDataEngine & FileReferenceEngine>('objectql');
            return engine ?? null;
          } catch {
            return null;
          }
        },
        getStorage: () => storage,
        getLimitsSnapshot: () => storage.getLimitsSnapshot(),
        hostMaxUploadMb: this.options.maxUploadMb,
        logger: ctx.logger,
      }),
    );
    // The server-side read of one standalone image, for the branding logo
    // door (`standalone-image-read.ts`): no route, no ACL change.
    ctx.registerService(
      STANDALONE_IMAGE_SERVICE,
      createStandaloneImageReader(() => {
        try {
          return ctx.getService<IDataEngine>('objectql') ?? null;
        } catch {
          return null;
        }
      }, () => storage),
    );
    ctx.logger.info(
      `StorageServicePlugin: registered ${adapter} storage adapter (swappable, metrics=${this.metrics.constructor?.name ?? 'unknown'})`,
    );

    // Register system objects via manifest service (if available)
    try {
      ctx.getService<{ register(m: any): void }>('manifest').register({
        id: 'com.objectstack.service.storage',
        name: 'Storage Service',
        version: '1.0.0',
        type: 'plugin',
        scope: 'system',
        objects: [SystemFile, SystemUploadSession, SysAttachment, SystemAttachmentVersion],
      });
    } catch {
      // manifest service may not be available in all environments
    }

    // ADR-0029 D8 — contribute this service's object translations (sys_file /
    // sys_upload_session) to the i18n service on kernel:ready (the i18n plugin
    // may register after this one).
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:ready', async () => {
        try {
          const i18n = ctx.getService<any>('i18n');
          if (i18n && typeof i18n.loadTranslations === 'function') {
            const { StorageTranslations } = await import('./translations/index.js');
            for (const [locale, data] of Object.entries(StorageTranslations)) {
              i18n.loadTranslations(locale, data as Record<string, unknown>);
            }
          }
        } catch { /* i18n optional */ }
      });
    }
  }

  async start(ctx: PluginContext): Promise<void> {
    // [#23306] The engine the `kernel:ready` hook below installs this plugin's
    // `sys_attachment` gates on. The attach verb is armed with it only at
    // `kernel:bootstrapped`, once EVERY plugin's `kernel:ready` handler has run —
    // other plugins install their gates on the same insert from theirs (the
    // `enable.files` gate among them), so a verb armed any earlier could write
    // a row one of them never judged.
    let gatedEngine: FileAttachmentEngine | null = null;
    ctx.hook('kernel:bootstrapped', async () => {
      this.attachmentEngine = gatedEngine;
    });
    ctx.hook('kernel:ready', async () => {
      let engine: IDataEngine | null = null;
      try {
        engine = ctx.getService<IDataEngine>('objectql');
      } catch {
        // data engine not wired — routes fall back to the in-memory store,
        // attachment lifecycle is inert (nothing persists sys_attachment).
      }

      // ── sys_file orphan lifecycle (#2755) ─────────────────────────
      // Tombstone hooks on sys_attachment + the reap guard that reclaims
      // storage bytes (and re-verifies references) inside the platform
      // lifecycle sweep. Both degrade silently on bare kernels.
      if (engine && typeof (engine as any).registerHook === 'function') {
        installAttachmentLifecycleHooks(engine as any, ctx.logger);
        // The create-side guard of sys_file's storage-owned columns: the engine
        // strips them off a non-system UPDATE (they are `readonly`) but leaves a
        // `sys_` INSERT to the object's own guard.
        installSysFileStorageOwnedColumnsGuard(engine as any, ctx.logger);
        // [#25692] The download door's verdict on one file for one caller,
        // bound once from the live registry and handed to BOTH write doors
        // that name a `sys_file` id — a file-class field and a
        // `sys_attachment` row — so a reference and the door cannot diverge.
        const authorizeFileReference = buildFileReferenceReadAuthorizer(toGateRegistry(ctx), engine);
        // The per-object attachment opt-in (`enable.files`) on every write that
        // makes a row target an object, enforced by this service itself so it
        // holds wherever the object does (maintainer ruling on #32754, route
        // A). Installed first, so an object that has not opted in answers with
        // its own refusal before any question about the caller.
        const filesOptInInstalled = installAttachmentFilesOptInGate(engine as any);
        // Parent-derived access on the join rows (#2755, ADR-0049) — the
        // sharing service resolves lazily so plugin order doesn't matter.
        installAttachmentAccessHooks(
          engine as any,
          () => {
            try {
              return ctx.getService<any>('sharing');
            } catch {
              return null;
            }
          },
          ctx.logger,
          // [#21755] The deployment's i18n lookup for the not-visible refusal's
          // sentence — resolved per refusal (ADR-0029 D8: i18n may register
          // after this plugin), the override address plugin-security's own
          // not-visible refusal renders through.
          () => {
            const i18n = ctx.getService<II18nService>('i18n');
            const t = i18n?.t;
            if (typeof t !== 'function') return undefined;
            return (key: string, loc: string, params?: Record<string, unknown>) => t.call(i18n, key, loc, params);
          },
          // [ADR-0055] The security service, for its master-detail write check:
          // a `controlled_by_parent` parent is judged through its master, as its
          // own update is. Resolved per check (the security plugin may start
          // after this one); a kernel without it composes no master check.
          () => {
            try {
              return ctx.getService<ISecurityService>('security');
            } catch {
              return null;
            }
          },
        );
        // The file a `sys_attachment` row names must be one its caller may
        // open — installed after the gates above, so they answer first.
        installAttachmentFileReferenceGate(engine as any, authorizeFileReference);
        // [#21729] The gate's parent-editor DELETE limb, made reachable: the
        // alternate match that stops the platform's `created_by` delete floor
        // answering for `sys_attachment` before the gate above runs. Contributed
        // HERE and nowhere else — beside the gate that judges it, so a
        // composition without this gate never carries the relief and the floor
        // stays the last word there (maintainer ruling; the reasoning is in
        // `attachment-delete-floor-alternate.ts`). Delete limb only.
        contributeAttachmentDeleteFloorAlternate(() => ctx.getService<unknown>('security'), ctx.logger);
        // [#23306] The engine the attach verb writes through, once armed at
        // `kernel:bootstrapped` (see the top of `start()`).
        gatedEngine = engine as FileAttachmentEngine;
        // Parent-derived READ visibility (#2970 item 1) — list/find/count of
        // sys_attachment only returns rows whose parent record the caller can
        // read. Middleware (not a hook) so list `total` is filtered too.
        // [ADR-0139 D4, D5] The gate writes a `ReadableIds` leaf per parent
        // object only when the security service answers `canReadObject`;
        // resolved on every read (the security plugin may start after this
        // one), and without it every read takes the bounded probe.
        const readVisibilityInstalled = typeof (engine as any).registerMiddleware === 'function';
        if (readVisibilityInstalled) {
          installAttachmentReadVisibility(engine as any, ctx.logger, () => {
            try {
              return ctx.getService<ISecurityService>('security');
            } catch {
              return undefined;
            }
          });
        }
        // Every member's object grant on sys_attachment (read and create),
        // handed to the member baseline HERE, after the last of the row gates
        // it relies on, and only when all four are in place: the opt-in gate
        // and the write rule above, the read-visibility gate just installed,
        // and the download door's parent-record check, which binds wherever an
        // auth service and a queryable engine exist (`buildFileReadAuthorizer`,
        // the same binding `composeStorageRoutes` makes). Each flag is the
        // installation's own answer, and every gate is this service's, so no
        // other plugin's order is involved. On a kernel lacking any of them the
        // object grant would judge the rows alone, so nothing is contributed
        // and members stay refused (maintainer ruling; the reasoning is in
        // `attachment-member-grant.ts`).
        contributeAttachmentMemberGrant(
          {
            writeRule: true,
            readVisibility: readVisibilityInstalled,
            downloadCheck: buildFileReadAuthorizer(toGateRegistry(ctx), engine) !== undefined,
            filesOptIn: filesOptInInstalled,
          },
          () => ctx.getService<unknown>('security'),
          ctx.logger,
        );
        // Field-reference ownership (ADR-0104 D3 wave 2) — keeps
        // sys_file.ref_object/ref_id/ref_field in step with what records hold,
        // and copies bytes rather than sharing a row when a second field slot
        // writes an already-owned id. On a deployment whose file-as-reference
        // migration is verified (#3617), releasing ownership also tombstones
        // the file into the declared grace window (#3459 PR-5b); the reap
        // guard below re-verifies the ownership columns — and re-reads the
        // deployment flag, fresh — before any byte is deleted.
        //
        // [#25692] A write claims or copies only a file its caller may read:
        // the hooks ask the download door's own judgement, bound here from the
        // live registry, so the reference rule and the door cannot diverge.
        installFileReferenceHooks(
          engine as any,
          () => this.storage,
          ctx.logger,
          authorizeFileReference,
          // [#41444] The i18n service, for the field label the anonymous-write
          // refusal names in the caller's language and its `t`, the
          // deployment's override of the refusal's sentence — resolved per
          // refusal, as the not-visible refusal's translator above (ADR-0029
          // D8: i18n may register after this plugin); none ⇒ the declared
          // label in the catalog's sentence.
          () => {
            try {
              const i18n = ctx.getService<II18nService>('i18n');
              return i18n && typeof i18n.getLocales === 'function' && typeof i18n.getTranslations === 'function'
                ? i18n
                : undefined;
            } catch {
              return undefined;
            }
          },
        );
        // "Is anything still holding this tombstone?" for RECORD FILE-FIELD
        // HYDRATION (commit c3c72a4bc). The download path got this question in #10246;
        // the record read kept the older `status === 'committed'` rule, so one
        // `sys_file` row answered 200 at `/files/:id` and a bare id inside a
        // record payload — which UI and export render as "no attachment".
        //
        // Handed over rather than re-derived, exactly like `resolveFileHolder`
        // below, and BATCHED: hydration runs over many rows per read, so the
        // engine passes the whole tombstoned set and `findHeldFiles` answers it
        // in at most one extra query. Duck-typed so an older engine without the
        // seam simply keeps tombstones un-hydrated.
        if (typeof (engine as any).registerHeldFileResolver === 'function') {
          (engine as any).registerHeldFileResolver(
            (rows: Array<Record<string, unknown>>) => findHeldFiles(engine as any, rows),
          );
        }
        // "May this caller read the files these records own?" for RECORD
        // FILE-FIELD HYDRATION (#22637, maintainer ruling B on #22624): when a
        // caller's own `sys_file` read is refused, a file field's metadata
        // follows the parent-derived verdict the download door applies to its
        // bytes. Handed over rather than re-derived — the door's own
        // field-owned arm, `readableFieldOwners`, the one function both ask —
        // so a delegate-governed object gets its delegate's verdict on both
        // surfaces. The registry is the live one, so a delegate service that
        // registers after this hook is still found at read time. Duck-typed
        // so an older engine without the seam simply keeps the refused marker.
        if (typeof (engine as any).registerFieldOwnedFileReadAuthorizer === 'function') {
          const gateRegistry = toGateRegistry(ctx);
          const dataEngine = engine;
          (engine as any).registerFieldOwnedFileReadAuthorizer(
            (ownerObject: string, ownerIds: string[], context: unknown) =>
              readableFieldOwners(gateRegistry, dataEngine, ownerObject, ownerIds, context),
          );
        }
        try {
          const lifecycle = ctx.getService<any>('lifecycle');
          if (lifecycle && typeof lifecycle.registerReapGuard === 'function') {
            lifecycle.registerReapGuard(
              'sys_file',
              createSysFileReapGuard(engine as any, () => this.storage, ctx.logger, () =>
                // Fresh read each sweep — deliberately NOT the engine's
                // memoized one: this sits at the moment of irreversibility,
                // so a regressed gate must close without a restart.
                //
                // [#4797] And the STRONGER of the two predicates, because what
                // a `true` here authorises is a byte delete.
                // `isDataMigrationVerified` answers "was this deployment
                // certified" — the right question for the recoverable
                // consumers (strict enforcement, tombstoning), and the wrong
                // one here: an `OS_ALLOW_LAX_*` escape hatch can admit a value
                // the certificate forbids without disturbing `verified_at`, and
                // this gate would go on deleting released field files on a
                // certificate the deployment's own data has contradicted.
                mayActIrreversibly(engine as any, FILE_REFERENCES_MIGRATION_ID),
              ),
            );
            // Abort the backend multipart upload before an abandoned/terminal
            // sys_upload_session row is reaped, so its parts don't leak (#2970).
            lifecycle.registerReapGuard(
              'sys_upload_session',
              createUploadSessionReapGuard(() => this.storage, ctx.logger),
            );
            ctx.logger.info('StorageServicePlugin: sys_file + sys_upload_session reap guards registered with the lifecycle service');
          }
        } catch {
          // lifecycle service absent (bare kernel) — the sys_file lifecycle
          // declaration stays safe: rows only gain reap triggers via the
          // hooks above, and nothing sweeps without the LifecycleService.
        }

        // Fresh-datastore attestation (#3438, ADR-0104) moved to
        // `PlatformObjectsPlugin` with the `sys_migration` registration it
        // belongs to (#4243) — the ledger and its bookkeeping are platform
        // infrastructure, present with or without this service.
      } else if (engine) {
        // An engine the attachment gates cannot be installed on: members get
        // no attachment grant, and the warning says which gates are missing.
        contributeAttachmentMemberGrant(
          {
            writeRule: false,
            readVisibility: false,
            downloadCheck: buildFileReadAuthorizer(toGateRegistry(ctx), engine) !== undefined,
            // The installer's own answer here too: it needs the hook seam this engine lacks.
            filesOptIn: installAttachmentFilesOptInGate(engine as any),
          },
          () => ctx.getService<unknown>('security'),
          ctx.logger,
        );
      }

      // ── HTTP routes (existing behaviour) ───────────────────────────
      if (this.options.registerRoutes !== false) {
        let httpServer: IHttpServer | null = null;
        try {
          httpServer = ctx.getService<IHttpServer>('http-server');
        } catch {
          // not available
        }

        if (httpServer && this.storage) {
          // [#15169] ONE composition, shared with the host door
          // (`mountStorageRoutes`): the gates are bound in
          // `composeStorageRoutes`, from the kernel, and nowhere else — so the
          // plugin's own mount and a host's cannot drift apart.
          composeStorageRoutes(httpServer, toGateRegistry(ctx), {
            storage: this.storage,
            engine,
            basePath: this.options.basePath ?? '/api/v1/storage',
            presignedTtl: this.options.presignedTtl,
            sessionTtl: this.options.sessionTtl,
            maxUploadMb: this.options.maxUploadMb,
            preview: this.options.preview,
            logger: ctx.logger,
          });

          ctx.logger.info(
            'StorageServicePlugin: REST routes registered at ' +
              (this.options.basePath ?? '/api/v1/storage'),
          );
        } else if (!httpServer) {
          ctx.logger.warn(
            'StorageServicePlugin: no HTTP server available — REST routes not registered. ' +
              'File storage is still accessible programmatically via kernel.getService("storage").',
          );
        }

        // The uploader's removal door (maintainer ruling 6879388034): a member
        // removes an attachment they uploaded, with no delete bit on the
        // member grant. Beside the storage family, not in it — its route is
        // fixed and its ledger its own (`attachment-removal-routes.ts`).
        // [#36506] With no `http.server` the same doors are served by the
        // `file-attachments` service's `handleAttachmentDoor`, reached through
        // the runtime dispatcher's `/attachments` domain.
        if (httpServer) mountAttachmentRemovalDoor(httpServer, toGateRegistry(ctx), engine, ctx.logger);
      }

      // ── Bind to the `storage` settings namespace ──────────────────
      // Allows the admin UI to swap adapters / credentials without
      // restart. Env-locked fields still win at the resolver layer.
      if (this.options.bindToSettings === false) return;
      // [#12981] The settings service being ABSENT and the settings binding
      // FAILING are two different outcomes, and one `try` used to spell them
      // identically -- `catch { }` with a comment that named only the first.
      // Resolving the service on its own line leaves the catch below covering
      // exactly the second.
      let settings: StorageSettingsSlot | undefined;
      try {
        settings = ctx.getService<StorageSettingsSlot>('settings');
      } catch {
        // A DECLARED absence, and silence is correct here: a bare kernel
        // registers no `settings` service, so nothing ever claimed the admin
        // UI could swap adapters at runtime, and the manifest fallback handler
        // stays. Reporting it would put a line on every bare-kernel boot --
        // the "warn nobody reads" that makes the real one below unreadable.
        return;
      }
      if (!settings || typeof settings.createClient !== 'function') return;
      try {

        const applySettings = async () => {
          if (!this.storage) return;
          try {
            const payload = await settings.getNamespace('storage');
            const values: Record<string, any> = {};
            const sources: Record<string, string> = {};
            for (const [k, v] of Object.entries(payload.values as Record<string, any>)) {
              values[k] = v?.value;
              if (v?.source) sources[k] = String(v.source);
            }

            // [#22283] The Limits group — `presigned_ttl`, `session_ttl`,
            // `max_upload_mb` — read on EVERY pass, ahead of the adapter gate
            // below: that gate returns early on an unauthored adapter, and a
            // save that touched only a limit must still reach the doors. Held
            // on the swappable service the doors are composed over, where they
            // resolve it per request against their own options (saved value >
            // host option > manifest default, `storage-limits.ts`).
            const limits = readStorageLimits(values, sources, (m) => ctx.logger.warn(m));
            const previousLimits = this.storage.getLimitsSnapshot();
            this.storage.setLimitsSnapshot(limits);
            if (!sameStorageLimits(previousLimits, limits)) {
              ctx.logger.info(`StorageServicePlugin: storage limits read — ${describeStorageLimits(limits)}`);
            }
            // [#5536] Only an AUTHORED value (an admin-saved row or an env
            // override) may override the constructor-built adapter. The old
            // gate asked "is any value non-empty?", but the manifest defaults
            // (`adapter: 'local'`, `local_root: …`) are non-empty on every
            // boot, so it answered "configured" for a settings page nobody
            // ever opened. Same criterion, same reason as EmailServicePlugin:
            // the manifest default (`source: 'default'`) is not a decision
            // anyone made, and treating it as one would let a settings page
            // nobody opened silently move the backing store the deployment
            // declared. The keys consulted are exactly the inputs
            // `resolveStorageTarget` below reads — an authored save that
            // touched only, say, the upload limit must not open the door for
            // the schema-default adapter to shadow the constructor's. A
            // missing `source` (a non-conforming snapshot) reads as
            // 'default': the conservative side is the one that does NOT move
            // the backing store on unattributable authorship.
            const adapterKeys = [
              'adapter', 'local_root', 's3_bucket', 's3_region', 's3_endpoint',
              's3_force_path_style', 's3_access_key_id', 's3_secret_access_key',
            ];
            const authored = adapterKeys.some((k) => (sources[k] ?? 'default') !== 'default');
            if (!authored) return;

            // #4096 — before the [#5536] gate above, this ran on every boot
            // once an admin save had persisted the namespace's form values,
            // so it used to rebuild and swap unconditionally, warning about
            // stranded files on a swap from an adapter to an
            // identically-configured one. Compare the resolved CONFIGURATIONS
            // instead: skip entirely when nothing changed, and only call it a
            // migration hazard when the backing store moved.
            const nextTarget = resolveStorageTarget({
              kind: values.adapter,
              rootDir: values.local_root,
              basePath: this.options.basePath,
              bucket: values.s3_bucket,
              region: values.s3_region,
              endpoint: values.s3_endpoint,
              forcePathStyle: !!values.s3_force_path_style,
              accessKeyId: values.s3_access_key_id,
              secretAccessKey: values.s3_secret_access_key,
              // Not read from `values` — see `buildAdapterFromValues`. The
              // namespace is the host's, so the target a settings re-read
              // resolves must carry the host's, or `needsStorageSwap` would
              // compare a prefixed adapter against an unprefixed target and
              // swap on every save.
              keyPrefix: this.options.s3?.keyPrefix ?? null,
            });
            if (!needsStorageSwap(this.target, nextTarget)) return;
            // cloud#3814: several replicas declared over the redis cluster
            // driver may not move onto an unshared local root, nor onto a local
            // adapter whose links the other replicas refuse — the boot refuses
            // both (the `kernel:ready` hook below), and a settings change must
            // not reach them either. The current adapter keeps serving; the
            // change is not applied.
            const refusal = multiReplicaLocalStorageRefusal({
              kind: nextTarget.kind,
              env: process.env,
              clusterDriver: composedClusterDriver(ctx),
              signingKeyShared: this.localSigningKey().shared,
            });
            if (refusal) {
              ctx.logger.error(
                `${refusal} The storage settings change was NOT applied: the current `
                + 'adapter keeps serving.',
              );
              return;
            }

            const next = await this.buildAdapterFromValues(values);
            this.pendingSwapMovesStore = movesStorageLocation(this.target, nextTarget);
            try {
              this.storage.swap(next);
            } finally {
              // Only the swap this block resolved may claim the verdict; a
              // later `swap()` from anywhere else must fall back to warning.
              this.pendingSwapMovesStore = undefined;
            }
            this.target = nextTarget;
          } catch (err: any) {
            ctx.logger.warn(
              'StorageServicePlugin: failed to apply storage settings: ' + (err?.message ?? err),
            );
          }
        };
        await applySettings();
        if (typeof settings.subscribe === 'function') {
          settings.subscribe('storage', () => {
            void applySettings();
          });
          ctx.logger.info('StorageServicePlugin: bound to settings:changed for namespace=storage');
        }

        // Register the live `storage/test` probe handler.
        if (typeof settings.registerAction === 'function' && this.storage) {
          const proxy = this.storage;
          settings.registerAction('storage', 'test', async ({ values, payload, locale }: any) => {
            // [#30335] The answer is the toast the administrator reads: written
            // in the caller's display language, which the settings action
            // route hands over as `locale` (English when none is given).
            const copy = storageTestCopy(typeof locale === 'string' ? locale : undefined);
            // Merge the (possibly unsaved) form state posted as
            // `payload.values` over the persisted snapshot so an operator
            // can validate edits before hitting "Save". Matches the
            // pattern used by ai/test and mail/test.
            const overrides = extractOverrides(payload);
            const merged: Record<string, unknown> = { ...(values ?? {}), ...overrides };
            const probeKey = `__objectstack_probe__/${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            const probeBytes = Buffer.from(`probe@${new Date().toISOString()}`, 'utf-8');
            // [#13726] Resolve the store the probe writes to BEFORE entering
            // the region whose failure path has to clean up after it. This
            // declaration used to sit inside that `try`, which left `target`
            // out of scope at the `catch` -- so the cleanup deleted from
            // `proxy`, the PERSISTED adapter, even when the probe had written
            // to the temporary one. On exactly the case the temporary adapter
            // exists for -- an operator validating unsaved credentials -- the
            // object leaked in the store that held it while a delete went to a
            // store that never did, and since deleting an absent key is a no-op
            // on both shipped adapters, nothing looked wrong.
            //
            // Resolving it here makes "the cleanup names the store the upload
            // named" true by CONSTRUCTION rather than by two expressions that
            // happen to agree and can drift apart in a later edit. It also
            // settles the question the scoped-in version raised -- whether the
            // catch could see a half-built adapter, or the very adapter whose
            // construction threw. It cannot: a construction failure returns
            // right below, BEFORE the probe writes anything, so there is
            // deliberately no cleanup on that path -- there is nothing to clean
            // up, and a delete against an adapter that failed to build is a
            // call we have no reason to make. Past this point `target` is
            // either `proxy` or a fully constructed temporary adapter, and
            // either way it is the one every verb below uses.
            let target: IStorageService = proxy;
            if (merged && Object.keys(merged).length > 0) {
              try {
                target = await this.buildAdapterFromValues(merged);
              } catch (err: any) {
                const message = err instanceof S3SettingsIncompleteError
                  ? copy.s3SettingsIncomplete
                  : copy.failed(err?.message ?? String(err));
                return { ok: false, severity: 'error', message };
              }
            }

            // Best-effort removal of the probe object from the store it was
            // written to -- `target`, never `proxy` (see above).
            //
            // [#12981] The cleanup's OWN failure used to be swallowed by
            // `catch { /* ignore */ }`. The `return` beside each call site
            // reports the PROBE's failure, which is a different failure: the
            // operator is told the round-trip did not work and is told nothing
            // at all about the probe object that is still sitting in the
            // bucket. One stray key accrues per failed test, with the only
            // record of its name -- `probeKey` is minted per call from a
            // timestamp and a random suffix -- lost when this frame returns.
            //
            // `warn`, not `error`: nothing the system claims to a caller as
            // persisted was lost. This is housekeeping that did not happen,
            // and the AGENTS.md rule is explicit that escalating a
            // non-durability degradation is how `error` stops being read.
            const removeProbeObject = async (): Promise<void> => {
              try {
                await target.delete(probeKey);
              } catch (cleanupErr: any) {
                ctx.logger.warn(
                  `StorageServicePlugin: the storage/test probe object '${probeKey}' was NOT removed — `
                    + `the cleanup delete was refused (${cleanupErr?.message ?? cleanupErr}). The probe `
                    + 'result returned below is unaffected and still reports the original failure. '
                    + 'This object is inert probe content that no record references and nothing '
                    + 'retries or later collects; delete it by hand if stray keys under '
                    + '`__objectstack_probe__/` matter in this bucket.',
                );
              }
            };

            try {
              await target.upload(probeKey, probeBytes, { contentType: 'text/plain' });
              const got = await target.download(probeKey);
              if (!got || !Buffer.isBuffer(got) || got.toString('utf-8') !== probeBytes.toString('utf-8')) {
                // [#13726] The upload SUCCEEDED -- reaching this comparison at
                // all is the proof -- so the object is in `target` right now,
                // and this `return` used to walk straight past the delete on
                // the next line: a GUARANTEED leak, not a best-effort one, on
                // the one path that by construction only fires when the adapter
                // is misbehaving. Cleaned up HERE rather than in a `finally`,
                // deliberately: the success path below keeps its single
                // unguarded delete, whose failure IS a probe failure the
                // operator must be told about, and no path deletes twice.
                await removeProbeObject();
                return { ok: false, severity: 'error', message: copy.downloadMismatch };
              }
              await target.delete(probeKey);
              const adapter = String(merged.adapter ?? this.options.adapter ?? 'local');
              return {
                ok: true,
                severity: 'info',
                message: copy.succeeded(adapter),
              };
            } catch (err: any) {
              await removeProbeObject();
              return { ok: false, severity: 'error', message: copy.failed(err?.message ?? String(err)) };
            }
          });
          ctx.logger.info('StorageServicePlugin: registered settings action storage/test');
        }
      } catch (err: any) {
        // [#12981] Reached only when the settings service IS present and the
        // binding above failed part-way -- `subscribe` or `registerAction`
        // threw, or `applySettings`'s first call did. The plugin then finishes
        // `start()` and the kernel reports a healthy boot, while the storage
        // settings screen is wired to nothing: an operator's adapter or
        // credential change is accepted by the form and never reaches this
        // service, and the `storage/test` button answers "no action".
        //
        // `warn` and not `error`, by the AGENTS.md question: this is a
        // FUNCTIONAL degradation, not a durability one. Nothing claimed to be
        // persisted was dropped -- the adapter this plugin constructed keeps
        // serving every upload and download, and the next person to use the
        // missing capability finds out. Escalating it would train readers to
        // skim `error`, which is what made the founding incident's `warn`
        // unreadable.
        ctx.logger.warn(
          'StorageServicePlugin: the `storage` settings namespace binding FAILED — '
            + (err?.message ?? String(err))
            + '. The settings service IS present, so this is not a bare kernel: adapter and '
            + 'credential changes made in the admin UI will be saved but NOT applied to this '
            + 'service, and the live `storage/test` probe may be unregistered. Storage itself is '
            + 'unaffected — the adapter built from this plugin\'s own options keeps serving. Fix: '
            + 'restart after repairing the settings service, or pass `bindToSettings: false` to '
            + 'make the static configuration deliberate.',
        );
      }
    });

    // ── The upload bound in force, named once at boot ─────────────────
    // Registered after the settings hook above, so it runs after
    // `applySettings` has settled (or never ran): the bound it names is the
    // one the next upload meets, with the layer it came from. `warn` when there
    // is no bound — only an explicit host `maxUploadMb: 'unlimited'` gets there.
    ctx.hook('kernel:ready', async () => {
      if (!this.storage) return;
      const line = uploadBoundBootLine(
        'StorageServicePlugin',
        resolveStorageLimits(this.storage.getLimitsSnapshot(), { maxUploadMb: this.options.maxUploadMb }),
      );
      if (line.level === 'warn') ctx.logger.warn(line.message);
      else ctx.logger.info(line.message);
    });

    // ── cloud#3814: no local root or signing key of one replica's own ──
    // Registered after the hook above, so it runs after `applySettings` has
    // settled: the adapter in use is decided there, not in `init()` — a
    // deployment whose `storage` settings (or `OS_STORAGE_ADAPTER=s3`) select
    // S3 is constructed local and swapped at that hook. `this.target` is the
    // adapter that will serve. Thrown from `kernel:ready`, the refusal fails
    // the boot before any socket opens. A single node, any other cluster
    // driver, the S3 adapter, and a declared shared root with a shared signing
    // key boot as before.
    ctx.hook('kernel:ready', async () => {
      const refusal = multiReplicaLocalStorageRefusal({
        kind: this.target?.kind ?? 'local',
        env: process.env,
        clusterDriver: composedClusterDriver(ctx),
        signingKeyShared: this.localSigningKey().shared,
      });
      if (refusal) throw new Error(refusal);
    });
  }
}

/**
 * [#12981] The slice of the `settings` service `start()` uses.
 *
 * Named rather than erased to `any` because splitting the lookup from the
 * declaration is exactly `check:slot-lookup`'s FOURTH erasure shape (#4251):
 * `let x: any; try { x = ctx.getService('…'); }` erases the contract in a
 * position none of the rule's other selectors reach. Everything past
 * `createClient` is feature-detected at its call site, so it is declared
 * OPTIONAL here rather than assumed — the declaration says what the code
 * actually requires, which is the property that makes it worth writing.
 */
interface StorageSettingsSlot {
  createClient(namespace: string): unknown;
  getNamespace(namespace: string): Promise<{ values: Record<string, unknown> }>;
  subscribe?(namespace: string, listener: () => void): void;
  registerAction?(
    namespace: string,
    id: string,
    handler: (input: any) => Promise<unknown>,
  ): void;
}

/**
 * Look up the host's MetricsRegistry from the service registry, with
 * the canonical fallback chain (explicit override → registered service
 * → noop). Local helper to avoid making `service-storage` depend on
 * `@objectstack/runtime`.
 */
function resolveMetrics(
  ctx: PluginContext,
  override: MetricsRegistry | undefined,
): MetricsRegistry {
  if (override) return override;
  try {
    const m = ctx.getService<MetricsRegistry | undefined>(OBSERVABILITY_METRICS_SERVICE);
    if (m) return m;
  } catch {
    // Service not registered — silent fall-through.
  }
  return new NoopMetricsRegistry();
}

/**
 * [#31898] The transport's own peer address (`IHttpRequest.remoteAddress`),
 * when the request carries one: the fact every key-admitting storage door hands
 * the key-admission seam for the `credential_use` row.
 */
function peerAddressOf(req: { remoteAddress?: unknown }): string | undefined {
  const address = req?.remoteAddress;
  return typeof address === 'string' && address ? address : undefined;
}

/** Normalize adapter request headers to a Web `Headers` (better-auth needs it). */
function toWebHeaders(req: { headers?: unknown }): any | null {
  const rawHeaders: any = req?.headers;
  if (rawHeaders && typeof rawHeaders.get === 'function') return rawHeaders;
  if (rawHeaders && typeof rawHeaders === 'object') {
    const headers = new (globalThis as any).Headers();
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, String(x)));
      else if (v != null) headers.set(k, String(v));
    }
    return headers;
  }
  return null;
}

/** What the auth service's in-process session read answers, as `AuthSessionApi` declares it. */
type SessionRead = Awaited<ReturnType<NonNullable<AuthSessionApi['getSession']>>>;

/**
 * A `getSession(headers)` bound to the kernel's `auth` service, or null.
 *
 * [#24222] It answers as `AuthSessionApi` declares the read, not `any`, so each
 * of its two readers (the upload session resolver and the family's gate
 * reader) reads only fields the contract declares. The download door reads the
 * session through the one composition instead (`buildFileReadAuthorizer`).
 */
function buildGetSession(registry: StorageGateRegistry): ((headers: any) => Promise<SessionRead | null>) | null {
  let authService: any;
  try {
    authService = registry.getService<any>('auth');
  } catch {
    return null;
  }
  if (!authService) return null;
  return async (headers: any) => {
    let api: any = authService.api;
    if (!api && typeof authService.getApi === 'function') api = await authService.getApi();
    if (!api?.getSession) return undefined;
    return api.getSession(inProcessSessionReadInput(headers));
  };
}

/** The default wire prefix of the storage door. */
const DEFAULT_STORAGE_BASE_PATH = '/api/v1/storage';

/**
 * [#15169] The slice of a kernel the storage door is composed FROM — the
 * registry accessors its gates read, and nothing else.
 *
 * Structurally satisfied by every shape a caller holds today: an
 * `ObjectKernel` (`getService` + `getServiceAsync`), a `LiteKernel`
 * (`getService` only), and a `PluginContext` (`getService`, with the async
 * registry one hop away through `getKernel()`). {@link toGateRegistry}
 * normalises whichever arrives into the {@link StorageGateRegistry} the gate
 * builders take, so the tenancy-posture read (#15352) runs identically for a
 * host that hands over a kernel and for the plugin's own `kernel:ready` mount.
 */
export interface StorageRouteKernel {
  /** Sync registry lookup; throws when the slot is absent. */
  getService<T>(name: string): T;
  /**
   * Async registry lookup carrying the branded "never registered" rejection
   * (`ObjectKernel`). Absent on hosts without one — a `LiteKernel` — and the
   * posture read stays quiet there (family-wide behaviour, #15997).
   */
  getServiceAsync?<T>(name: string, scopeId?: string): Promise<T>;
  /** A `PluginContext` reaches the async registry through its kernel. */
  getKernel?(): { getServiceAsync?<T>(name: string, scopeId?: string): Promise<T> } | undefined;
}

/**
 * What the gate builders READ — package-internal. A sync registry, plus the
 * async one when the host has it. Never a `PluginContext` any more: the
 * builders used to take one and read `getKernel?.()` themselves, which meant a
 * host holding a bare kernel (no context at all) could not build the gates
 * without impersonating a context. See {@link toGateRegistry}.
 */
export interface StorageGateRegistry {
  getService<T>(name: string): T;
  getServiceAsync?<T>(name: string, scopeId?: string): Promise<T>;
}

/**
 * Normalise whatever registry-shaped thing the caller holds into the slice the
 * gate builders read. The async accessor is taken from the value itself when
 * it has one (a kernel), else from `getKernel()` (a plugin context on a real
 * kernel), else left absent (a `LiteKernel`, or a test context with neither) —
 * the exact three-way reading `resolveAdmissionTenancyPosture` used to perform
 * inline, now performed once so both mount paths share it.
 */
export function toGateRegistry(kernel: StorageRouteKernel): StorageGateRegistry {
  const registry: StorageGateRegistry = {
    getService: <T>(name: string): T => kernel.getService<T>(name),
  };
  const asyncSource = typeof kernel.getServiceAsync === 'function' ? kernel : kernel.getKernel?.();
  const getServiceAsync = asyncSource?.getServiceAsync;
  if (asyncSource && typeof getServiceAsync === 'function') {
    registry.getServiceAsync = <T>(name: string, scopeId?: string): Promise<T> =>
      getServiceAsync.call(asyncSource, name, scopeId) as Promise<T>;
  }
  return registry;
}

/** The inputs {@link composeStorageRoutes} binds the door over. Package-internal. */
export interface StorageRoutesComposition {
  /**
   * The `storage` service the routes serve bytes through. When it is the
   * plugin's {@link SwappableStorageService} it also carries the `storage`
   * namespace's Limits group (#22283), which the composition binds for the
   * upload doors — so a host's mount honours a save exactly as the plugin's
   * own mount does.
   */
  storage: IStorageService;
  /** The data engine `sys_file` / `sys_upload_session` live in; `null` ⇒ in-memory metadata (bare kernel). */
  engine: IDataEngine | null;
  basePath?: string;
  presignedTtl?: number;
  sessionTtl?: number;
  /** The host's upload bound — validated by the routes' registration. */
  maxUploadMb?: HostMaxUploadMb;
  downloadTtl?: number;
  /** The host's Office preview converter options (`StorageRoutesOptions.preview`). */
  preview?: StoragePreviewOptions;
  logger?: { info(msg: string): void; warn(msg: string): void };
}

/**
 * What a mount bound — booleans, never the gate functions themselves. A host
 * reads it to say at boot what its storage door enforces (Route & surface
 * ownership §3: absence must be loud), and a test pins it without being handed
 * anything it could call around the door.
 */
export interface StorageRoutesMountReport {
  /** The wire prefix the routes were registered under. */
  basePath: string;
  /** Upload routes require a session (the kernel's `auth` service was present). */
  sessionResolver: boolean;
  /**
   * Parent-governed downloads consult the ADR-0104 D3 authorization gate (the
   * kernel had BOTH an `auth` service and a data engine). `false` ⇒ downloads
   * of gated files stay OPEN — the declared bare-kernel behaviour.
   */
  downloadAuthorizer: boolean;
  /** Tombstoned rows are re-judged through the reap guard's `findFileHolder` (#10246). */
  tombstoneHolderResolver: boolean;
  /** Where `sys_file` metadata lives for this mount. */
  metadataStore: 'engine' | 'memory';
}

/**
 * [#15169] Compose the storage door: bind the three gates FROM the registry and
 * register the routes over them. Package-internal; the two callers are the
 * plugin's own `kernel:ready` mount and the public host door
 * `mountStorageRoutes` (`mount-storage-routes.ts`).
 *
 * This is the ONE place `resolveSession` / `authorizeFileRead` /
 * `resolveFileHolder` are wired, and the reason the three builders are not
 * on the package's public surface: a host that needs storage routes on a
 * kernel without an `http-server` service (cloud's per-environment tenant
 * kernels) gets the composition, not its parts. It cannot substitute the
 * download gate — `buildFileReadAuthorizer` IS the ADR-0104 D3 download
 * authorization — because nothing on the public option types names it; it
 * cannot omit it either, because it is bound here from the kernel the host
 * hands over. A consumer re-implementing the authorizer in its own code is
 * how a security decision acquires a second, divergent definition, and it
 * was refused (#15169 option C).
 *
 * The three builders stay MODULE-private, not merely absent from `index.ts`:
 * the package's `exports` map publishes `"."` alone, so no deep import reaches
 * this file, and this file hands no caller a gate — only this composition,
 * which binds them and returns booleans.
 *
 * `resolveFileHolder` is bound to the reap guard's own `findFileHolder`
 * (#10246): one definition of "still held", asked by the sweep before it
 * reaps and by the download path before it refuses, so the two cannot answer
 * differently. No engine (bare kernel) leaves it undefined and tombstones stay
 * refused — the same reason the predicate itself stays unexported (see
 * `index.ts`).
 */
export function composeStorageRoutes(
  http: IHttpServer,
  registry: StorageGateRegistry,
  composition: StorageRoutesComposition,
): StorageRoutesMountReport {
  const basePath = composition.basePath ?? DEFAULT_STORAGE_BASE_PATH;
  const engine = composition.engine;
  const store = new StorageMetadataStore(engine);
  const resolveSession = buildAuthSessionResolver(registry);
  const readGatedSessionUser = buildAuthGateSessionReader(registry, engine);
  // Who each request was, as the download gate resolved it: the ledger's
  // `download` row names the same caller, without resolving them twice.
  const callers = new WeakMap<object, DownloadCaller>();
  const authorizeFileRead = buildFileReadAuthorizer(registry, engine, (req, caller) => callers.set(req, caller));
  const attachUpload = buildUploadAttacher(registry, engine);
  const resolveFileHolder =
    engine && typeof (engine as any).find === 'function'
      ? (file: FileRecord) => findFileHolder(engine as any, file.id, file as any)
      : undefined;

  // [#22283] The saved Limits group travels on the `storage` service itself —
  // the same object an adapter save swaps — so both mounts read it from the
  // one place it is written. Duck-typed like the routes' `verifyToken`: a host
  // whose `storage` is a bare adapter (no plugin, no settings) has no Limits
  // group, and its doors keep their options, else the built-in defaults — the
  // upload bound included.
  const limitsCarrier = composition.storage as { getLimitsSnapshot?: () => StorageLimitsSnapshot | undefined };
  const limitsSnapshot = typeof limitsCarrier.getLimitsSnapshot === 'function'
    ? () => limitsCarrier.getLimitsSnapshot!()
    : undefined;

  registerStorageFamily(
    http,
    composition.storage,
    store,
    {
      basePath,
      presignedTtl: composition.presignedTtl,
      sessionTtl: composition.sessionTtl,
      maxUploadMb: composition.maxUploadMb,
      limitsSnapshot,
      downloadTtl: composition.downloadTtl,
      preview: composition.preview,
      resolveSession,
      authorizeFileRead,
      resolveFileHolder,
      logger: composition.logger,
    },
    // ADR-0069 — bound here with the other gates, so both mounts carry it.
    readGatedSessionUser,
    // The commit door's `attachTo` arm — bound here with the other gates.
    attachUpload,
    // [#30892] The upload-link doors, served by the `file-attachments`
    // service when the kernel has the storage plugin's.
    resolveUploadLinkDoor(registry),
    // [#32712] The workspace default those doors' page falls back to.
    buildUploadLinkWorkspaceLocale(registry, engine),
    buildServedFileRecorder(registry, engine, (req) => callers.get(req), resolveSession),
    // [#46319] The watermarked copy's door.
    buildWatermarkedCopySource(registry, (req) => callers.get(req), composition.logger),
    // Who an API key uploads as, where the session names nobody.
    buildUploadKeyCaller(registry, engine),
  );

  return {
    basePath,
    sessionResolver: resolveSession !== undefined,
    downloadAuthorizer: authorizeFileRead !== undefined,
    tombstoneHolderResolver: resolveFileHolder !== undefined,
    metadataStore: engine ? 'engine' : 'memory',
  };
}

/**
 * [#30892] The upload-link doors' verbs, read per request from the kernel's
 * `file-attachments` service (the plugin's `FileAttachmentService`), so a
 * host's mount and the plugin's serve the same links. `undefined` from the
 * reader when the kernel has no such service: the doors then answer the
 * unusable-link refusal, as for any link this kernel never issued.
 */
function resolveUploadLinkDoor(registry: StorageGateRegistry): () => UploadLinkDoor | undefined {
  return () => {
    let service: Partial<UploadLinkDoor> | undefined;
    try {
      service = registry.getService<Partial<UploadLinkDoor>>('file-attachments') ?? undefined;
    } catch {
      return undefined;
    }
    return service &&
      typeof service.inspectUploadLink === 'function' &&
      typeof service.consumeUploadLink === 'function' &&
      typeof service.consumeUploadLinkFiles === 'function'
      ? (service as UploadLinkDoor)
      : undefined;
  };
}

/**
 * [#30892] What the record-file verbs on `FileAttachmentService` are bound
 * over, from the kernel — each answer the existing door's own:
 *
 *  - `judgeFileRead`: the download door's verdict ({@link judgeFileAccess}),
 *    under the door's wiring fact as the file-reference rule reads it (a
 *    kernel with no `auth` service binds no download gate, so every file is
 *    served there).
 *  - `isServable`: the download doors' servability — committed, or a
 *    tombstone the reap guard's `findFileHolder` still finds held.
 *  - `resolveUserContext`: the minting user, resolved now. Their grants are
 *    read fresh (`bypassGrantsCache`, the `runAs: 'user'` precedent: a link is
 *    not request-shaped), in the organization the link was minted in while a
 *    current membership backs it — under every posture since ADR-0093 D8.1
 *    was amended (`vetOrganizationClaim`, the session arm of
 *    `resolveAuthzContext`). A
 *    claim that is no longer backed answers `null`: the user cannot act there
 *    now, so nothing lands. A posture read that fails throws the branded
 *    outage, never a verdict.
 *  - `getDownloadTtl`: the record-governed download lifetime the routes use.
 *  - [#32712] `getI18n`: the i18n service, read per call, for the labels the
 *    upload-link page names the record and field by; none ⇒ declared labels.
 */
function bindRecordFileAccess(
  registry: StorageGateRegistry,
  getEngine: () => IDataEngine | null,
  basePath: string,
): Pick<
  RecordFileAccessDeps,
  'judgeFileRead' | 'recordDownload' | 'isServable' | 'resolveUserContext' | 'getDownloadTtl' | 'getBasePath' | 'getI18n'
> {
  return {
    judgeFileRead: async (file, context) => {
      const engine = getEngine();
      if (!engine) return 'deny';
      if (!resolveGateAuthService(registry)) return 'allow';
      return judgeFileAccess(registry, engine, file, context);
    },
    recordDownload: (file, context) =>
      recordFileDownload(registry, getEngine(), file, context, { via: 'record_file_read' }),
    isServable: async (file) => {
      if (file.status === 'committed') return true;
      const engine = getEngine();
      if (file.status !== 'deleted' || !engine || typeof (engine as any).find !== 'function') return false;
      try {
        return (await findFileHolder(engine as any, file.id, file as any)) !== null;
      } catch {
        return false;
      }
    },
    resolveUserContext: async (userId, organizationId) => {
      const engine = getEngine();
      if (!engine) return null;
      const posture = await resolveAdmissionTenancyPosture(registry);
      const grants = await resolveUserAuthzGrants(engine, userId, {
        ...(organizationId ? { tenantId: organizationId } : {}),
        bypassGrantsCache: true,
      });
      const tenantId = vetOrganizationClaim(organizationId ?? undefined, grants.accessible_org_ids, posture);
      if (organizationId && tenantId === undefined) return null;
      return {
        userId,
        ...(tenantId ? { tenantId } : {}),
        isSystem: false,
        positions: grants.positions,
        permissions: grants.permissions,
        // [ADR-0150 D3] Which package's set each of those names is.
        ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
        systemPermissions: grants.systemPermissions,
        org_user_ids: grants.org_user_ids,
        accessible_org_ids: grants.accessible_org_ids,
        ...(grants.tabPermissions ? { tabPermissions: grants.tabPermissions } : {}),
        ...(grants.posture ? { posture: grants.posture } : {}),
        ...(grants.audience ? { audience: grants.audience } : {}),
        ...(grants.email ? { email: grants.email } : {}),
        // [ADR-0151 D3] An AI service account reads as the agent it is.
        ...(grants.principalKind ? { principalKind: grants.principalKind } : {}),
      };
    },
    getDownloadTtl: () => DEFAULT_DOWNLOAD_TTL,
    getBasePath: () => basePath,
    // [#32712] The upload-link page's object and field labels, in its language.
    getI18n: () => {
      try {
        const i18n = registry.getService<II18nService>('i18n');
        return i18n && typeof i18n.getLocales === 'function' && typeof i18n.getTranslations === 'function' ? i18n : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Bridge the kernel's `auth` service (better-auth) into the storage routes'
 * upload gate (#2755). Returns `undefined` when no auth service is present —
 * the routes then stay open (bare kernels/tests, logged once there).
 *
 * [#12745] It now also reports the session's ACTIVE ORGANIZATION, which the
 * upload routes thread into `createFile` so the new `sys_file` row is stamped.
 * The read is the platform's existing spelling for that fact —
 * `session.session.activeOrganizationId`, the same one `HttpDispatcher`,
 * `dispatcher-plugin` and `ExecutionContext.tenantId` resolve from. [#24222]
 * The flattened shape (a top-level `activeOrganizationId`) is no longer read:
 * `AuthSessionApi` declares no such field and no in-process producer answers
 * one (better-auth's read is `{ user, session }`).
 *
 * ⛔ No membership fallback. A session with no active organization is a
 * declared state (ADR-0123 D1), never a gap to fill from the user's `sys_member`
 * rows; `marketplace-install-local-plugin`'s `resolveActiveOrgId` keeps the same
 * rule for the rows a seed lands in. Here the answer becomes a WALL: a
 * file stamped from a guessed membership is a file its uploader can no longer
 * see from the organization they were actually acting in. No active
 * organization therefore means no stamp — the pre-#12745 behaviour, reported
 * by the backfill rather than invented here.
 */
function buildAuthSessionResolver(
  registry: StorageGateRegistry,
): ((req: { headers?: unknown }) => Promise<StorageUploadSession | null>) | undefined {
  const getSession = buildGetSession(registry);
  if (!getSession) return undefined;
  return async (req) => {
    try {
      const headers = toWebHeaders(req);
      if (!headers) return null;
      const session = await getSession(headers);
      const userId = session?.user?.id;
      if (!userId) return null;
      // [#24222] Where the contract declares it. No top-level
      // `activeOrganizationId` operand: no in-process producer answers one.
      const activeOrganizationId = session?.session?.activeOrganizationId;
      const organizationId =
        typeof activeOrganizationId === 'string' && activeOrganizationId.length > 0
          ? activeOrganizationId
          : undefined;
      return { userId: String(userId), organizationId };
    } catch {
      return null;
    }
  };
}

/**
 * [#32712] The workspace's default locale for an upload-link caller: the
 * `localization` settings for the caller's organization and user, through the
 * platform's one resolver (`resolveLocalizationContext`, the reference
 * localization every authenticated door's execution context carries). The
 * settings service is looked up per request, so a kernel that registers it
 * later is still read. `undefined` for none: no settings service and no
 * engine leaves the resolver's built-in `en-US`, which the page reads as
 * English anyway.
 */
function buildUploadLinkWorkspaceLocale(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
): UploadLinkWorkspaceLocale {
  return async (caller: StorageUploadSession) => {
    let settings: unknown;
    try {
      settings = registry.getService<unknown>('settings');
    } catch {
      settings = undefined;
    }
    const { locale } = await resolveLocalizationContext({
      ql: engine,
      settings,
      organizationId: caller.organizationId,
      userId: caller.userId,
    });
    return locale;
  };
}

/**
 * The kernel's `auth` service, or `undefined` when none is registered (a
 * kernel composed without `plugin-auth`), as the slice the one composition
 * reads (`RequestAuthService`: the session API, the gate probe, the per-user
 * posture computation and the API-key lifecycle policy). Looked up once per
 * binding by each of its two readers, both bound by `composeStorageRoutes`
 * from the same registry: the family door's gate reader and the download
 * authorizer.
 */
function resolveGateAuthService(registry: StorageGateRegistry): RequestAuthService | undefined {
  try {
    return registry.getService<RequestAuthService>('auth') ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * ADR-0069 — read a request's session user for the authentication-policy gate
 * the storage family's door asks (`registerStorageFamily`). `undefined` when
 * the kernel has no `auth` service, so the gate is not bound at all.
 *
 * Shaped like the two seams that already gate on it. Only when a gate feature
 * is active (`isAuthGateActive()`, a cheap synchronous check) is the session
 * read, so a deployment with no password-expiry or MFA policy pays nothing; a
 * probe that throws never declared a gate and reads as inactive. When the
 * gate IS active and the session read fails, that is the authorization-store
 * outage REST answers `503` (#13906 decision 2 option B) — never the silent
 * "no session" a failed read would otherwise look like.
 *
 * This is a second session read beside {@link buildAuthSessionResolver}'s,
 * accepted so that the posture travels without moving any exported
 * declaration (`StorageUploadSession` stays as it is).
 *
 * [#23287 — ruling C′ item 3] A request carrying an API key is judged by the
 * KEY's answer, from the shared key-admission seam (`resolveApiKeyAdmission`)
 * with the auth service's per-user posture computation: a key whose owner
 * holds an `account`-scope posture answers that posture, and the door refuses
 * it with the session's `403`. Asked with the door's tenancy posture, so a key
 * the posture refuses is refused before its owner is asked, as on every other
 * face.
 *
 * [#24366] The family gate and the route judge the same credential: the gate
 * judges every credential a route of this family can serve, so a session the
 * policy holds is refused on every route whatever else the request carries.
 * One door fronts every route, so the seam's answer about a key never stands
 * in for the session's own posture.
 */
function buildAuthGateSessionReader(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
): StorageGatedSessionReader | undefined {
  const authService = resolveGateAuthService(registry);
  if (!authService) return undefined;
  const getSession = buildGetSession(registry);
  if (!getSession) return undefined;
  const auth = authService;
  return async (req) => {
    let active = false;
    try {
      active = typeof auth.isAuthGateActive === 'function' && auth.isAuthGateActive() === true;
    } catch {
      active = false;
    }
    if (!active) return undefined;
    const headers = toWebHeaders(req);
    if (!headers) return undefined;
    // [#23287] The key arm. A rejection of the tenancy read or of the posture
    // computation is the branded outage, which the door relays as its `503`.
    if (engine && typeof (engine as any).find === 'function') {
      const admission = await resolveApiKeyAdmission(
        engine,
        headers,
        Date.now(),
        await resolveAdmissionTenancyPosture(registry),
        userAuthGateSourceOf(auth),
        // [#23367] The API-key lifecycle policy, from the same service. A key
        // its own lifecycle refuses (`lifecycle`) carries no posture. The
        // parent-governed download, whose composition reads keys, refuses it
        // with its own code, and so do the upload routes when the session
        // names nobody; the unclaimed-file download answers by the session
        // alone; the raw-transfer routes answer by their capability token.
        apiKeyLifecyclePolicySourceOf(auth),
        // [#31898] Where the request came from, for the `credential_use` row
        // this admission's use stamp writes; the auth service applies the
        // trust rule to the transport's peer and the headers.
        credentialUseClientFor(auth, { headers, remoteAddress: peerAddressOf(req) }),
      );
      if (admission.outcome === 'held') return { authGate: admission.gate };
      // [#24366] Every other answer falls through to the session's own gate.
    }
    let session: SessionRead | null;
    try {
      session = await getSession(headers);
    } catch (err) {
      throw new AuthzStoreUnavailableError('auth_gate', err);
    }
    return session?.user;
  };
}

/**
 * [#15352] How THIS door reaches the `tenancy` service for its admission
 * decision — the parent-governed download gate's, read fresh on every
 * download. [ruling record 6227928430] The download door hands this resolver
 * to the one composition (`resolveRequestExecutionContext`), which classifies
 * the read; the family's gate reader classifies it through
 * {@link resolveAdmissionTenancyPosture} below.
 *
 * ## What was open
 *
 * `resolveAuthzContext` gates BOTH posture-conditional API-key refusals on a
 * posture its CALLER supplies:
 *
 *  - `organization_required` — `core/security/api-key.ts`,
 *    `if (!tenantId && tenancyPosture)`;
 *  - `organization_membership_ended` — `core/security/resolve-authz-context.ts`,
 *    `if (keyPrincipal?.tenantId && input.tenancyPosture)`.
 *
 * {@link buildFileReadAuthorizer} supplied none, so neither ran here. Its
 * headers are the REAL request headers (`toWebHeaders`), so `x-api-key` is
 * accepted, and an API key's `tenantId` is `sys_api_key.active_organization_id`
 * copied verbatim — the caller's own stored claim, never vetted against current
 * membership. Under a wall-enforcing posture a key stamped with an organization
 * its owner had LEFT therefore resolved a `userId` at this door and went on to
 * be judged by the ownership and record-reachability checks below — checks
 * evaluated for a principal the wall should have refused at the door.
 *
 * ## The classification — #13906 decision 1 option A, no longer written here
 *
 * [#16013] `classifyAdmissionTenancyPosture` (`@objectstack/core`) owns it for
 * every admission seam: never registered ⇒ branded ⇒ a quiet `undefined`;
 * every other rejection ⇒ `AuthzStoreUnavailableError`, because the posture is
 * an authorization INPUT, so admission was never DECIDED and must not be
 * answered. ⛔ A `try { … } catch { undefined }` at any seam would re-introduce
 * precisely the permissive-on-failure defect #13906 exists to repair — a
 * FAILURE reading as "this check does not apply".
 *
 * ⚠️ The quiet arm's MEANING is this door's own: a kernel assembled without
 * `plugin-auth` registers no `tenancy` service and enforces no organization
 * wall, so there is nothing for a key to be walled out of; that composition is
 * SUPPORTED and its behaviour here is exactly what it was.
 *
 * The throw is raised inside the authorizer's own `try`, so it takes the
 * relay that block has run since commit 6a180e42d for the identical fault one seam over
 * (`isAuthzStoreUnavailableError(err)` re-raises instead of returning
 * `'deny'`). Deliberately NOT a second net.
 *
 * ⚠️ Read as a 503 ON THE WIRE since #15999, and it was NOT one before. Until
 * that card, `registerStorageRoutes`' `authorizeDownload` wrapped this
 * authorizer in `catch { verdict = 'deny' }`, so the re-raise was absorbed one
 * frame up and a failed posture read rendered as the download gate's own 403
 * refusal — fail-CLOSED, never an admission, but wearing the costume of a
 * capability denial, which is the confusion commit 6a180e42d was made to prevent. That
 * flattening was PRE-EXISTING (it had swallowed the branded permission-store
 * outage at this door since commit 6a180e42d landed, out of the same `catch`) and was
 * repaired by #15999's ruling item 3: the `catch` now RELAYS the declared
 * `503` / `SERVICE_UNAVAILABLE` envelope. The pin below still asserts the
 * outage CLASS — never 200, never a minted capability — and its 403 arm retired
 * with that repair.
 *
 * ## Why `getServiceAsync`, and why its ABSENCE stays quiet ON THIS DOOR
 *
 * Since #15169 the accessor arrives already normalised: {@link toGateRegistry}
 * takes `getServiceAsync` off a kernel directly, or off `getKernel()` for a
 * plugin context, or leaves it absent — so this function reads one slice
 * whichever mount path built it (the plugin's own, or a host's
 * `mountStorageRoutes`). The three-way reading below is unchanged in effect.
 *
 * ⚠️ The brand exists only on the ASYNC resolution path: `PluginContext.getService`
 * — the accessor every other lookup in this file uses — throws two UNBRANDED
 * plain `Error`s (`… not found` and `… is async - use await`), so a synchronous
 * read cannot tell the two facts apart and would have to guess.
 *
 * ⚠️ And the accessor's PRESENCE is part of the wiring fact here for a reason
 * that is this door's own, not a sibling's: {@link buildFileReadAuthorizer}
 * already returns `undefined` — no gate at all, downloads ungated — when the
 * `auth` service or the data engine is absent. Degrading through an
 * incompletely composed host is this gate's DECLARED contract, so turning "this
 * host shape has no async registry" into a raised `TypeError` would take the
 * download surface offline on precisely the hosts whose gate is optional by
 * design. A `KernelBase`-shaped host (`LiteKernel`) exposes `getKernel()` and
 * has no `getServiceAsync` at all; it instantiates no service factories either
 * (`registerServiceFactory` throws "not supported"), so absence is the only
 * fault its registry could report. It keeps the quiet answer, unchanged
 * (family-wide behaviour, #15997).
 *
 * ## ⚠️ Read PER DOWNLOAD — deliberately not hoisted
 *
 * {@link buildFileReadAuthorizer} runs ONCE, inside `start()`'s `kernel:ready`
 * hook, and returns a closure that runs per request; the posture read lives in
 * the closure. Resolved at build time and held, it would be frozen inside the
 * boot window — `TenancyService.posture` is a LIVE getter that probes
 * `org-scoping` on each read and reports a wall it cannot yet enforce as
 * `single` (ADR-0093 D4/D5) — and a frozen "no wall" would never self-correct
 * for the life of the process. The read costs two registry lookups and no I/O,
 * so there is nothing to buy by caching it.
 *
 * ⛔ And this door's degrade-to-ungated reason is precisely why the RESOLUTION
 * stayed here when the classification was folded (#16013), and again when the
 * composition was (ruling record 6227928430): a shared owner of the resolution
 * would have had to erase that reason or carry a flag for it. The shared
 * helpers receive the already-decided way to reach the service and nothing
 * else.
 *
 * @returns `undefined` for a host shape with no async registry (no posture is
 *   read), else the read.
 */
function tenancyServiceResolver(registry: StorageGateRegistry): TenancyServiceResolver | undefined {
  if (typeof registry.getServiceAsync !== 'function') return undefined;
  return () => registry.getServiceAsync!<TenancyPostureSource>('tenancy');
}

/**
 * The family gate reader's posture read (its API-key arm, in
 * {@link buildAuthGateSessionReader}): the shared classification over
 * {@link tenancyServiceResolver}'s way to the service, or no posture on a host
 * shape that has none.
 */
async function resolveAdmissionTenancyPosture(
  registry: StorageGateRegistry,
): Promise<TenancyPosture | undefined> {
  const tenancy = tenancyServiceResolver(registry);
  return tenancy ? classifyAdmissionTenancyPosture(tenancy) : undefined;
}

/**
 * Mount the attachment's own doors (`attachment-removal-routes.ts`) — the
 * uploader's removal door, the rename door and the version doors — on the kernel's HTTP server,
 * over this kernel: the data engine the row is read as the caller and written
 * through, and the caller resolution every own-row door shares, reading this
 * registry's `auth` service and `tenancy` posture per request, as the storage
 * family's own doors do. No engine leaves the doors up and answering `503`; no
 * `auth` service leaves them refusing every request as anonymous (`401`). An
 * HTTP server that registers no routes for one of their methods mounts none of
 * them, and says so: a member then cannot remove an attachment they uploaded,
 * and nobody can rename one or see its versions from the Attachments panel.
 */
function mountAttachmentRemovalDoor(
  http: IHttpServer,
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
  logger: { info(msg: string): void; warn(msg: string): void },
): void {
  const missingVerbs = (['delete', 'patch', 'get', 'post'] as const).filter(
    (verb) => typeof (http as Partial<IHttpServer>)[verb] !== 'function',
  );
  if (missingVerbs.length > 0) {
    logger.warn(
      `StorageServicePlugin: the HTTP server registers no ${missingVerbs.map((v) => v.toUpperCase()).join(' or ')} routes, ` +
        `so neither the attachment removal door (DELETE ${ATTACHMENT_REMOVE_ROUTE}), the rename door ` +
        `(PATCH ${ATTACHMENT_RENAME_ROUTE}) nor the version doors are mounted: a member cannot remove an attachment ` +
        `they uploaded, and nobody can rename one or see its versions from the Attachments panel.`,
    );
    return;
  }
  const getEngine = (): IDataEngine | undefined => engine ?? undefined;
  registerAttachmentRemovalRoutes(http, {
    getEngine,
    resolveCaller: attachmentRemovalCallerResolver({
      getEngine,
      getAuth: () => resolveGateAuthService(registry),
      tenancy: tenancyServiceResolver(registry),
    }),
    getVersions: () => {
      try {
        return registry.getService<ICallerAttachmentVersionService>('file-attachments') ?? undefined;
      } catch {
        return undefined;
      }
    },
  });
  logger.info(
    `StorageServicePlugin: attachment removal door mounted at DELETE ${ATTACHMENT_REMOVE_ROUTE}, ` +
      `rename door at PATCH ${ATTACHMENT_RENAME_ROUTE}, version doors at GET ${ATTACHMENT_VERSIONS_ROUTE} ` +
      `and POST ${ATTACHMENT_RESTORE_ROUTE}`,
  );
}

/**
 * Authorize a parent-governed download (#2970 item 2; extended for field-owned
 * files by ADR-0104 D3 wave 2). Builds the FULL caller ExecutionContext through
 * the one request-to-ExecutionContext composition,
 * `resolveRequestExecutionContext` (ruling record 6227928430, letter A: the
 * same one the runtime dispatcher, REST and settings call — a bare `{ userId }`
 * would lack the resolved permissions the parent RLS needs), then allows when
 * the caller is the file's owner or can READ the file's parent record. Returns
 * `undefined` (routes stay open) when the auth service or engine is absent.
 *
 * "Parent" resolves differently for the two surfaces, and that asymmetry is the
 * point of the ownership model: an attachment may hang off MANY records, so its
 * readable-by set is the union over its join rows; a field-owned file belongs
 * to exactly ONE record, so its readable-by set is that record's and nothing
 * more. A shared model would have had to union field references too, silently
 * widening access whenever one file id was copied into a more public record.
 *
 * [#25693] A file with no parent at all — neither an attachments scope nor a
 * field owner — is judged here too, after the same owner shortcut: it is
 * served only within its organization ({@link isWithinCallerOrganization}).
 */
function buildFileReadAuthorizer(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
  onCaller?: (req: object, caller: DownloadCaller) => void,
): ((file: FileRecord, req: { headers?: unknown; remoteAddress?: unknown }) => Promise<FileReadVerdict>) | undefined {
  // The door's wiring fact: no `auth` service or no data engine binds no gate
  // at all, and parent-governed downloads stay open (the declared bare-kernel
  // behaviour). The service is looked up once, here, as the family's gate
  // reader looks it up, and every request is resolved against it.
  const authService = resolveGateAuthService(registry);
  if (!authService || !engine || typeof (engine as any).find !== 'function') return undefined;

  return async (file, req) => {
    try {
      const headers = toWebHeaders(req);
      if (!headers) return 'unauthenticated';
      // [ruling record 6227928430, letter A item 3] This door's differences,
      // each a named parameter of the one composition:
      //
      //  - `anonymous: 'fail-closed'`: a request that resolves no principal
      //    yields no context, and the door answers `'unauthenticated'` (401).
      //  - `authGate: 'resolved'` (ADR-0069 · #23287 · #23455): this door is
      //    not a second ADR-0069 gate. Every route that reaches it is mounted
      //    behind the family's door (`mountFamilyRoute` in
      //    `storage-routes.ts`), whose gate reader
      //    (`buildAuthGateSessionReader`) has already refused a held session
      //    or a held owner's key on this request with the posture's `403`,
      //    whatever else the request carries (#24366), and both are bound by
      //    `composeStorageRoutes` from the same `auth` service. The context
      //    the door hands on stays truthful (a held principal carries the
      //    `authGate` decided off the read that admitted it) without a second
      //    read: `'reread-when-active'` would read the
      //    session a third time on this request and add an outage arm no
      //    caller of this door ever had.
      //  - `credentials: 'api-key-and-session'`: the headers are the real
      //    request's, so an `x-api-key` is honoured.
      //  - `sessionApi: 'optional'`: an auth service exposing no session read
      //    still admits an API key.
      //  - `session: 'request'`: the auth service's read of this request.
      //  - [#15352] `tenancy`: the posture is an authorization INPUT; without
      //    it both posture-conditional API-key refusals were unreachable here.
      //    This door's own way to the service ({@link tenancyServiceResolver}),
      //    read per download; an outage it raises is propagated INSIDE this
      //    `try`, so it takes the relay (commit 6a180e42d) in the `catch` below
      //    rather than a new net.
      //  - `localization: 'withhold'`, `requestLocale: undefined`: the verdict
      //    is a read of a record, and this door has never resolved a locale or
      //    a time zone for it.
      //  - `accessToken: 'carry'`: the context reaches the owner-record read
      //    and a file-access delegate as the caller's, and it has always
      //    carried the session bearer there (a hook reads it as
      //    `session.accessToken`).
      //  - `oauth`: none; this door accepts no OAuth access token.
      //  - `onAdmission`: which credential admitted the caller, for the
      //    ledger's `download` row alone. No verdict reads it.
      let credential: 'api_key' | 'session' | undefined;
      const context = await resolveRequestExecutionContext({
        headers,
        ql: engine,
        authService,
        tenancy: tenancyServiceResolver(registry),
        anonymous: 'fail-closed',
        authGate: 'resolved',
        credentials: 'api-key-and-session',
        sessionApi: 'optional',
        session: 'request',
        localization: 'withhold',
        requestLocale: undefined,
        accessToken: 'carry',
        oauth: undefined,
        onAdmission: (admission) => {
          credential = admission.credential;
        },
        // [#31898] The transport's own peer address, for the `credential_use` row
        // an admitted API key writes; the auth service applies the trust rule.
        transport: { remoteAddress: peerAddressOf(req) },
      });
      if (!context?.userId) return 'unauthenticated';
      onCaller?.(req, { context, byKey: credential === 'api_key' });

      return await judgeFileAccess(registry, engine, file, context);
    } catch (err) {
      // [commit 6a180e42d] A permission-store outage is not a read verdict. Re-raised so
      // the file-read door answers the 503 it is instead of a silent 'deny'
      // indistinguishable from a genuine refusal.
      if (isAuthzStoreUnavailableError(err)) throw err;
      // [#23367] A key its own lifecycle refused (revoked, expired, inactive)
      // is not a read verdict either: re-raised by brand for the download
      // door, which relays it as its declared 403 and ledger code beside the
      // store outage. Never a 'deny', which would answer it as a refusal on
      // the record.
      if (isApiKeyLifecycleRefusalError(err)) throw err;
      return 'deny'; // fail closed
    }
  };
}

/**
 * Who an API key uploads as ({@link createUploadKeyCaller}), over this kernel.
 * `undefined` under the download authorizer's wiring fact, no `auth` service or
 * no queryable data engine: there is then no key to read.
 */
function buildUploadKeyCaller(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
): StorageUploadKeyCaller | undefined {
  const authService = resolveGateAuthService(registry);
  if (!authService || !engine || typeof (engine as any).find !== 'function') return undefined;
  return createUploadKeyCaller({
    engine,
    authService,
    tenancy: tenancyServiceResolver(registry),
    headersOf: toWebHeaders,
    peerAddressOf,
  });
}

/**
 * The commit door's `attachTo` arm (`POST …/upload/complete`): attach the
 * caller's own pending upload to a record and commit it, AS THE CALLER — the
 * record attachments surface's attach verb, which the browser panel calls
 * instead of a `sys_attachment` create through the generic data door.
 *
 * The caller is the request's FULL execution context, resolved through the one
 * request-to-context composition with the download authorizer's parameters
 * (the attach is a write judged by the caller's grants, RLS and sharing, so a
 * bare `{ userId }` would not do), and the verb is the file-attachments
 * service's caller-scoped `attachUploadAs`, looked up per request: it asks
 * every check, and its `sys_attachment` insert vouches for that one file id
 * and for nothing else. An upload that is the next version of an attachment
 * (`newVersionOf`) goes to `uploadNewVersionAs` the same way. A request that
 * resolves no user is refused
 * `AUTH_REQUIRED` / `401`; a kernel whose file-attachments service is not
 * registered, `SERVICE_UNAVAILABLE` / `503`. Everything else is the verb's own
 * answer, thrown with its declared `code` and `status` for the door to relay.
 *
 * `undefined` — the door then refuses `attachTo` with `501` — when the kernel
 * has no `auth` service or no data engine: there is no caller to attach as.
 */
function buildUploadAttacher(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
): StorageUploadAttacher | undefined {
  const authService = resolveGateAuthService(registry);
  if (!authService || !engine) return undefined;
  // Declared refusals (`refusal: true`): their text is written for the caller.
  const refusal = (status: number, code: string, message: string) =>
    Object.assign(new Error(message), { status, code, refusal: true });
  return async (req, upload) => {
    const headers = toWebHeaders(req);
    // The download authorizer's parameters (see `buildFileReadAuthorizer`):
    // the family's door has already asked the ADR-0069 gate on this request.
    const context = headers
      ? await resolveRequestExecutionContext({
          headers,
          ql: engine,
          authService,
          tenancy: tenancyServiceResolver(registry),
          anonymous: 'fail-closed',
          authGate: 'resolved',
          credentials: 'api-key-and-session',
          sessionApi: 'optional',
          session: 'request',
          localization: 'withhold',
          requestLocale: undefined,
          accessToken: 'carry',
          oauth: undefined,
          onAdmission: undefined,
          // [#31898] The transport's own peer address, for the `credential_use` row
          // an admitted API key writes; the auth service applies the trust rule.
          transport: { remoteAddress: peerAddressOf(req) },
        })
      : undefined;
    if (!context?.userId) throw refusal(401, 'AUTH_REQUIRED', 'Authentication required to attach a file');
    let service: Partial<ICallerFileAttachmentService> | undefined;
    try {
      service = registry.getService<Partial<ICallerFileAttachmentService>>('file-attachments');
    } catch {
      service = undefined;
    }
    const unavailable = () =>
      refusal(
        503,
        'SERVICE_UNAVAILABLE',
        'The file-attachments service is not registered in this kernel, so an upload cannot be attached.',
      );
    if ('attachmentId' in upload) {
      if (!service || typeof service.uploadNewVersionAs !== 'function') throw unavailable();
      return service.uploadNewVersionAs(upload, context);
    }
    if (!service || typeof service.attachUploadAs !== 'function') throw unavailable();
    return service.attachUploadAs(upload, context);
  };
}

/**
 * The download door's verdict on ONE file for a caller it has already
 * resolved — every arm after the door's own `'unauthenticated'` answer. Read
 * by two doors, so that one file has one access rule (ADR-0104 D3):
 *
 *  - {@link buildFileReadAuthorizer}, for a download, under the context it
 *    resolved from the request;
 *  - [#25692] {@link buildFileReferenceReadAuthorizer}, for a record write
 *    about to claim or copy the file, under the write's own caller context. A
 *    write may take a file only as its caller may read it, so holding a file's
 *    id is never holding its bytes.
 *
 * `context` carries a `userId`: both callers answer a caller without one
 * before asking. Throws what its reads throw (an authorization-store outage
 * from the posture read, a failed row read); each caller decides what a throw
 * means at its own door.
 */
async function judgeFileRead(
  registry: StorageGateRegistry,
  engine: IDataEngine,
  file: FileRecord,
  context: ExecutionContext,
): Promise<'allow' | 'deny'> {
  // Uploader / owner may always download.
  if (file.owner_id && String(file.owner_id) === String(context.userId)) return 'allow';

  // [#32686] A file uploaded through a link that names no record (or the row
  // such a link reserved), while no record holds it: its uploader's alone,
  // answered by the arm above. Every other file is judged below as before.
  if (isUploaderOnlyFile(file as unknown as Record<string, unknown>)) return 'deny';

  // Field-owned (ADR-0104 D3 wave 2): exactly ONE record's field holds
  // this file, so access is that record's READ access — never a union.
  // The verdict is `readableFieldOwners`, asked for this one owner: the
  // same function record file-field hydration asks (#22637), so the bytes
  // and the metadata of a field-owned file have one authority.
  if (file.ref_object && file.ref_id != null && file.ref_id !== '') {
    const ownerId = String(file.ref_id);
    const readable = await readableFieldOwners(registry, engine, String(file.ref_object), [ownerId], context);
    return readable.has(ownerId) ? 'allow' : 'deny';
  }

  // [#26046] Released: a record let this file go, and no record has claimed
  // it since. It is still the file that record held, so it keeps that
  // record's read rule, asked exactly as the arm above asks it. A record that
  // no longer exists is read by nobody, so only the uploader reads the file.
  const releasing = releasingRecordOf(file);
  if (releasing) {
    const readable = await readableFieldOwners(registry, engine, releasing.object, [releasing.id], context);
    return readable.has(releasing.id) ? 'allow' : 'deny';
  }

  // [#25693] Unclaimed (neither an attachments scope nor a field owner):
  // no parent record to derive access from, so the file is read as every
  // other organization-scoped row is — within the caller's organization,
  // by the organization wall's own verdict ({@link isWithinCallerOrganization}).
  if (file.scope !== 'attachments') {
    return (await isWithinCallerOrganization(engine, file.id, context, tenancyServiceResolver(registry)))
      ? 'allow'
      : 'deny';
  }

  // Otherwise: readable via any parent record this file is attached to, as an
  // attachment's current file or as one of its versions.
  for (const [parentObject, ids] of await attachmentParentsOf(engine, file)) {
    if ((await recordsReadOf(engine, parentObject, ids, context)).length > 0) return 'allow';
  }
  return 'deny';
}

/** The records an attachments-scope file is attached to, by object. */
async function attachmentParentsOf(engine: IDataEngine, file: FileRecord): Promise<Map<string, string[]>> {
  const parents = (await findAttachmentParentsOfFiles(engine as any, [file.id], { limit: 500 })).get(String(file.id)) ?? [];
  const byObject = new Map<string, Set<string>>();
  for (const parent of parents) {
    if (parent.object === 'sys_attachment') continue;
    let ids = byObject.get(parent.object);
    if (!ids) byObject.set(parent.object, (ids = new Set()));
    ids.add(parent.id);
  }
  return new Map([...byObject].map(([object, ids]) => [object, [...ids]]));
}

/**
 * The record a downloaded file belongs to, for the ledger's `download` row, by
 * the arms of {@link judgeFileRead}: the record whose field holds the file, the
 * record that let it go, or a record it is attached to. Of several, the first
 * one the caller reads, since that is how they reached the file; `recordCount`
 * says that there are more. A file no record holds names none.
 */
async function recordHoldingFile(
  engine: IDataEngine,
  file: FileRecord,
  caller: ExecutionContext,
): Promise<{ record?: { object: string; id: string; field?: string }; recordCount?: number }> {
  if (file.ref_object && file.ref_id != null && file.ref_id !== '') {
    return {
      record: { object: String(file.ref_object), id: String(file.ref_id), ...(file.ref_field ? { field: String(file.ref_field) } : {}) },
    };
  }
  const releasing = releasingRecordOf(file);
  if (releasing) return { record: releasing };
  if (file.scope !== 'attachments') return {};
  // In one fixed order, so two downloads of a file name the same record.
  const parents = [...(await attachmentParentsOf(engine, file))]
    .map(([object, ids]) => [object, [...ids].sort()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const recordCount = parents.reduce((n, [, ids]) => n + ids.length, 0);
  if (recordCount > 1) {
    for (const [object, ids] of parents) {
      const read = new Set(await recordsReadOf(engine, object, ids, caller));
      const id = ids.find((one) => read.has(one));
      if (id !== undefined) return { record: { object, id }, recordCount };
    }
  }
  const first = parents[0];
  return first ? { record: { object: first[0], id: first[1][0]! }, recordCount } : {};
}

/**
 * Hand the ledger one download, through the `audit` slot's `recordFileDownload`
 * (`@objectstack/plugin-audit`), read per call: the plugin may register after
 * this one, and a kernel without it has no ledger. Never throws.
 */
async function recordFileDownload(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
  file: FileRecord,
  caller: ExecutionContext,
  how: { via: DownloadVia; rendition?: 'pdf' | 'watermarked' },
): Promise<void> {
  try {
    const audit = registry.getService<Partial<FileDownloadAuditSurface>>('audit');
    if (typeof audit?.recordFileDownload !== 'function' || !engine) return;
    // A record that cannot be looked up costs the row its record, not the row.
    const held = await recordHoldingFile(engine, file, caller).catch(() => ({}));
    await audit.recordFileDownload({
      context: caller,
      file: {
        id: String(file.id),
        name: file.name,
        mimeType: file.mime_type,
        size: file.size,
        organizationId: file.organization_id ?? undefined,
      },
      ...held,
      ...how,
    });
  } catch {
    // No `audit` service on this kernel, or a host's own that throws: the
    // download is answered either way, and plugin-audit reports its lost rows.
  }
}

/** Who the download gate resolved a request to, and whether an API key admitted them. */
interface DownloadCaller {
  context: ExecutionContext;
  byKey: boolean;
}

/**
 * The storage doors' half of the ledger's `download` row: who was handed which
 * file, when that was a download (`file-download-record.ts`). The caller is the
 * one the download gate resolved. A `public_read` file is served without that
 * gate, so its caller is the request's session; a request with none is
 * anonymous, on a file anyone may fetch, and leaves no row.
 */
function buildServedFileRecorder(
  registry: StorageGateRegistry,
  engine: IDataEngine | null,
  callerOf: (req: object) => DownloadCaller | undefined,
  resolveSession: StorageRoutesOptions['resolveSession'],
): ServedFileRecorder {
  return async (req, file, served) => {
    try {
      const resolved = callerOf(req);
      const byKey = resolved?.byKey === true;
      if (!byKey && served.door !== 'watermarked') {
        if (served.door === 'preview' || !isDownload(served.door, served.purpose, file)) return;
      }
      let caller = resolved?.context;
      if (!caller) {
        const session = await resolveSession?.(req);
        if (!session?.userId) return;
        caller = { userId: session.userId, tenantId: session.organizationId } as ExecutionContext;
      }
      await recordFileDownload(registry, engine, file, caller, {
        via: byKey ? 'api_key' : 'session',
        ...('rendition' in served ? { rendition: served.rendition } : {}),
      });
    } catch {
      // The answer is already on its way; a caller that cannot be named leaves no row.
    }
  };
}

/**
 * [#46319] Who makes the watermarked copy of `file` for the caller the download
 * gate resolved, or `undefined` when nobody does: no service offers it, the
 * organization has not turned it on or the setting cannot be read, or the
 * caller is not a person signed in, whom the mark could name.
 */
function buildWatermarkedCopySource(
  registry: StorageGateRegistry,
  callerOf: (req: object) => DownloadCaller | undefined,
  logger: StorageRoutesComposition['logger'],
): WatermarkedCopySource {
  return async (req, file) => {
    const caller = callerOf(req);
    if (!caller || caller.byKey || !caller.context.userId) return undefined;
    const provider = fileDownloadControlOf(registry)?.watermarkedCopy;
    if (!provider) return undefined;
    const organizationId = file.organization_id ?? caller.context.tenantId;
    const query = organizationId ? { organizationId } : {};
    try {
      if (!(await provider.isOffered(query))) return undefined;
    } catch (err) {
      logger?.warn(
        `[storage] whether watermarked copies are offered could not be read, so none is: ${(err as Error)?.message ?? err}`,
      );
      return undefined;
    }
    const { userId, impersonatedBy } = caller.context;
    return (source) =>
      provider.make({
        ...query,
        userId: String(userId),
        ...(impersonatedBy ? { impersonatedBy: String(impersonatedBy) } : {}),
        fileId: String(file.id),
        ...source,
      });
  };
}

/** Those of these records the caller reads. An unknown or failing object is read by nobody. */
async function recordsReadOf(
  engine: IDataEngine,
  object: string,
  ids: string[],
  context: ExecutionContext,
): Promise<string[]> {
  try {
    const visible = (await (engine as any).find(object, {
      where: { id: { $in: ids } },
      fields: ['id'],
      limit: ids.length,
      context,
    })) as Array<Record<string, unknown>>;
    return visible.map((row) => String(row.id));
  } catch {
    return [];
  }
}

/**
 * [#46121] {@link judgeFileRead}, and then whether the reader may also take a
 * copy: `'view'` when this deployment restricts downloads and they may not.
 *
 * Where nothing restricts downloads (no file-download-control service, or one
 * that answers `false`) this is `judgeFileRead`'s own answer and no further
 * question is asked: whoever may read a file may download it.
 */
async function judgeFileAccess(
  registry: StorageGateRegistry,
  engine: IDataEngine,
  file: FileRecord,
  context: ExecutionContext,
): Promise<'allow' | 'view' | 'deny'> {
  if ((await judgeFileRead(registry, engine, file, context)) !== 'allow') return 'deny';
  if (!(await downloadsAreRestricted(registry, file, context))) return 'allow';
  return (await mayDownloadReadableFile(registry, engine, file, context)) ? 'allow' : 'view';
}

/** The kernel's file-download-control service, read per call; `undefined` where none is registered. */
function fileDownloadControlOf(registry: StorageGateRegistry): IFileDownloadControlService | undefined {
  try {
    return registry.getService<IFileDownloadControlService>(FILE_DOWNLOAD_CONTROL_SERVICE) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * [#46121] Whether the organization `file` belongs to restricts downloads: the
 * file's own, since a caller may read files of several, else the caller's
 * active one. No service: never. A failed read throws, and no door falls open
 * on it.
 */
async function downloadsAreRestricted(
  registry: StorageGateRegistry,
  file: FileRecord,
  context: ExecutionContext,
): Promise<boolean> {
  const control = fileDownloadControlOf(registry);
  if (!control) return false; // this distribution does not offer the restriction
  const organizationId = file.organization_id ?? context.tenantId;
  return control.isRestricted(organizationId ? { organizationId } : {});
}

/**
 * [#46121] Whether a caller who may READ `file` may also download it, on a
 * deployment that restricts downloads. Any one of these admits:
 *
 *  - they uploaded it;
 *  - they are the platform administrator, who on an object nobody may edit (a
 *    read-only external one) would otherwise lock everyone out;
 *  - no record holds it (an upload in progress), so there is no record to ask
 *    about;
 *  - {@link mayDownloadFilesOf} the record that holds it: the owning record of
 *    a field file, the record that let a released file go, or any one record
 *    an attachment hangs off that they read it through.
 */
async function mayDownloadReadableFile(
  registry: StorageGateRegistry,
  engine: IDataEngine,
  file: FileRecord,
  context: ExecutionContext,
): Promise<boolean> {
  if (file.owner_id && String(file.owner_id) === String(context.userId)) return true;
  if (context.posture === 'PLATFORM_ADMIN') return true;
  if (file.ref_object && file.ref_id != null && file.ref_id !== '') {
    return mayDownloadFilesOf(registry, engine, String(file.ref_object), [String(file.ref_id)], context);
  }
  const releasing = releasingRecordOf(file);
  if (releasing) return mayDownloadFilesOf(registry, engine, releasing.object, [releasing.id], context);
  if (file.scope !== 'attachments') return true;

  for (const [object, ids] of await attachmentParentsOf(engine, file)) {
    const read = await recordsReadOf(engine, object, ids, context);
    if (read.length > 0 && (await mayDownloadFilesOf(registry, engine, object, read, context))) return true;
  }
  return false;
}

/**
 * [#46121] Whether the caller may download the files of these records of
 * `object`, all of which they read: they may edit what lets them read the
 * file, by the parent-EDIT verdict that lets them attach a file to a record
 * ({@link mayEditAttachmentParent}). What that is depends on the object:
 *
 *  - A business object: one of these records.
 *  - [#46397] A task or a note, which every reader of the record it names reads
 *    too (ADR-0139 D7): the row itself, or the record it names. Asking the row
 *    first keeps an assignee's own work theirs, and leaves nothing to gain by
 *    clearing the pointer. A row about no record, or about one that is gone or
 *    that they cannot read, is its editors' alone.
 *  - A platform object that names a service which knows what its rows are about
 *    (`IFileAccessDelegate.downloadBasis`): one of the records that service
 *    names, or nothing further where it says the row is the caller's own. A
 *    file filed with an approval decision is judged on the record under
 *    approval; a mail's on the records it is linked to and on its mailbox.
 *  - Any other platform object keeps the read rule: a profile picture belongs
 *    to no record that somebody edits.
 */
async function mayDownloadFilesOf(
  registry: StorageGateRegistry,
  engine: IDataEngine,
  object: string,
  recordIds: string[],
  context: ExecutionContext,
): Promise<boolean> {
  const service = <T>(name: string): T | undefined => {
    try {
      return registry.getService<T>(name) ?? undefined;
    } catch {
      return undefined;
    }
  };
  const mayEditOneOf = async (parent: string, ids: string[]): Promise<boolean> => {
    for (const id of ids) {
      const mayEdit = await mayEditAttachmentParent(
        { getSharing: () => service<ISharingService>('sharing'), getSecurity: () => service<ISecurityService>('security'), logger: {} },
        parent,
        id,
        context,
        'file download',
        async () => (await recordsReadOf(engine, parent, [id], context))[0],
      );
      if (mayEdit) return true;
    }
    return false;
  };
  /** One of the records a row is about, which the caller reads and may edit. */
  const mayEditOneNamed = async (records: ReadonlyArray<{ object: string; recordId: string }>): Promise<boolean> => {
    const idsByObject = new Map<string, Set<string>>();
    for (const named of records) {
      let ids = idsByObject.get(named.object);
      if (!ids) idsByObject.set(named.object, (ids = new Set()));
      ids.add(named.recordId);
    }
    for (const [parent, ids] of idsByObject) {
      if (await mayEditOneOf(parent, await recordsReadOf(engine, parent, [...ids], context))) return true;
    }
    return false;
  };

  if (!hasPlatformObjectPrefix(object)) return mayEditOneOf(object, recordIds);

  if (PRIMARY_RECORD_READ_OBJECTS.includes(object)) {
    return (await mayEditOneOf(object, recordIds)) || mayEditOneNamed(await primaryRecordsOf(engine, object, recordIds));
  }

  const delegateName = (engine as any).getObject?.(object)?.fileAccessDelegate;
  const delegate = delegateName ? service<IFileAccessDelegate>(String(delegateName)) : undefined;
  if (delegateName && !delegate) return false; // the service that knows is missing
  if (typeof delegate?.downloadBasis !== 'function') return true;
  for (const id of recordIds) {
    const basis = await delegate.downloadBasis(id, context);
    if (basis.own === true || (await mayEditOneNamed(basis.records))) return true;
  }
  return false;
}

/** [#46397] The record each of these tasks or notes names, read as the system. One about none names none. */
async function primaryRecordsOf(
  engine: IDataEngine,
  object: string,
  ids: string[],
): Promise<Array<{ object: string; recordId: string }>> {
  const rows = (await (engine as any).find(object, {
    where: { id: { $in: ids } },
    fields: ['object_name', 'record_id'],
    limit: ids.length,
    context: { isSystem: true },
  })) as Array<Record<string, unknown>>;
  return rows
    .filter((row) => row.object_name && row.record_id)
    .map((row) => ({ object: String(row.object_name), recordId: String(row.record_id) }));
}

/**
 * [#25692] The file-reference lifecycle's read verdict
 * (`FileReferenceReadAuthorizer`): "may the caller of this record write read
 * the file its field is about to reference?", answered by the download door's
 * own judgement ({@link judgeFileRead}) under the write's caller context.
 *
 * The door's arms before the judgement, in the door's order: a `public_read`
 * file is anyone's; a caller with no user (an anonymous write) reads no other
 * file. The door's wiring fact is read per write, as the door reads it: a
 * kernel with no `auth` service binds no download gate, every file is served
 * there, and so every file may be referenced — the reference rule is never
 * stronger or weaker than the door it mirrors.
 *
 * [#46121] Where downloads are restricted, a file the caller may only view may
 * not be referenced: the copy would be on a record they write, whose files
 * they may download, so taking it is the download they are refused.
 *
 * A throw is not a verdict. An authorization-store outage is re-raised so the
 * write fails as the outage it is, never as an answer about the file; every
 * other fault fails closed, as at the door.
 */
function buildFileReferenceReadAuthorizer(
  registry: StorageGateRegistry,
  engine: IDataEngine,
): FileReferenceReadAuthorizer {
  return async (file, context) => {
    if (!resolveGateAuthService(registry)) return true;
    if (file.acl === 'public_read') return true;
    if (!context?.userId) return false;
    try {
      // `'view'` is not enough: the writer of a record may download its files.
      return (await judgeFileAccess(registry, engine, file as unknown as FileRecord, context)) === 'allow';
    } catch (err) {
      if (isAuthzStoreUnavailableError(err)) throw err;
      return false; // fail closed
    }
  };
}

/**
 * [#25693] Is this unclaimed file within the caller's organization — the
 * download door's verdict for a file no record owns?
 *
 * The rule: such a file is served only within its organization, as every
 * other organization-scoped row is read. It is decided in the two places that
 * decide it for every other row, and in no third place:
 *
 *  - **the organization wall's verdict** (`computeTenantLayer0Verdict`,
 *    ADR-0131 D8), asked over the caller's resolved context for the posture in
 *    force. A `deny` — a walled posture whose caller carries no organization
 *    scope — is answered here, because a by-id system read cannot carry it:
 *    the engine projects that verdict onto the driver as no scope at all.
 *    The facts are the engine's own (no platform-admin exemption: neither
 *    the engine nor this door holds the permission sets that grant one);
 *  - **the driver's tenant term**: the file's row is read by id under the
 *    caller's active organization (`tenantId`), so the engine's
 *    `buildDriverOptions` scopes the read exactly as it scopes any other.
 *    The file is within reach when that read finds it.
 *
 * ⛔ No organization is compared here. Whether the posture walls at all
 * (`single` does not, so every signed-in caller is served as before), what a
 * row with no organization means (ADR-0131: out of every organization's
 * reach) are the platform's answers.
 *
 * The context's organization is the VETTED one: `resolveRequestExecutionContext`
 * drops a session's organization claim its user no longer holds a membership
 * for under a walled posture, so a claim that outlived its membership reaches
 * no organization here.
 *
 * Throws what the posture read throws (`AuthzStoreUnavailableError`, relayed
 * by the door as its `503`); a failed row read throws into the authorizer's
 * fail-closed `deny`.
 */
async function isWithinCallerOrganization(
  engine: IDataEngine,
  fileId: string,
  context: ExecutionContext,
  tenancy: TenancyServiceResolver | undefined,
): Promise<boolean> {
  const tenantId =
    typeof context.tenantId === 'string' && context.tenantId.length > 0 ? context.tenantId : undefined;
  const posture = tenancy ? await classifyAdmissionTenancyPosture(tenancy) : undefined;
  const wall = computeTenantLayer0Verdict({
    tenancyPosture: posture ?? 'single',
    organizationId: tenantId,
    objectHasOrgIdField: undefined,
    tenancyDisabled: false,
    posturePermitsCrossTenant: false,
    isPlatformAdmin: false,
  });
  if (wall.kind === 'deny') return false;
  const row = await engine.findOne(
    'sys_file',
    { where: { id: fileId }, fields: ['id'] },
    {
      context: {
        isSystem: true,
        ...(tenantId !== undefined ? { tenantId } : {}),
      },
    },
  );
  return row != null;
}

/**
 * The field-owned verdict of ADR-0104 D3 — "may this caller read the files
 * these `ownerObject` records' fields own?" — answered as the subset of
 * `ownerIds` that may (stringified). Module-private, and never on the
 * package's surface (see {@link composeStorageRoutes}): it has exactly two
 * callers, both bound in this file.
 *
 *  - The download door ({@link buildFileReadAuthorizer}) asks it for the ONE
 *    record that owns the file being fetched, under the authorization context
 *    it resolved from the request.
 *  - Record file-field hydration asks it, through the engine seam
 *    `registerFieldOwnedFileReadAuthorizer` wired in `start()`, when the
 *    caller's own `sys_file` read is refused (#22637, maintainer ruling B on
 *    #22624: "a file field's metadata follows the parent-derived verdict the
 *    download door already applies"). The engine passes the caller's own
 *    execution context, and only records whose field owns the file.
 *
 * One function so the bytes and the metadata of a field-owned file can never
 * be judged by two predicates. Its two arms are the door's, unchanged:
 *
 *  1. An object whose access is MEDIATED BY A SERVICE rather than by row
 *     permissions names that service in `fileAccessDelegate`. Asking the row
 *     directly would be asking the wrong authority: `sys_approval_action` is
 *     deliberately unreadable to ordinary approver positions, so a raw read
 *     denies the very approver the attachment is for. Fails closed — a
 *     declared delegate that is missing or incomplete denies rather than
 *     silently reverting to the raw read it was declared to replace; a
 *     delegate that throws denies that owner.
 *  2. Otherwise the caller's READ of the owner record decides. One owner is
 *     read exactly as the door always read it (`where: { id }`, `limit: 1`,
 *     any row allows); several are read in ONE `id $in […]` query, each
 *     returned row allowing its own id. Fails closed — an unknown or failing
 *     owner object denies them all.
 *
 * A context with no `userId` is no one's reader: the door refuses such a
 * caller before asking (its `'unauthenticated'` verdict), so this arm only
 * changes anything for the hydration caller, which must not serve an
 * anonymous read the metadata of a file the door would refuse it.
 */
async function readableFieldOwners(
  registry: StorageGateRegistry,
  engine: IDataEngine,
  ownerObject: string,
  ownerIds: readonly string[],
  authz: unknown,
): Promise<Set<string>> {
  const readable = new Set<string>();
  if (ownerIds.length === 0 || !(authz as { userId?: unknown } | null | undefined)?.userId) return readable;

  const delegateName = (engine as any).getObject?.(ownerObject)?.fileAccessDelegate;
  if (typeof delegateName === 'string' && delegateName) {
    let delegate: IFileAccessDelegate | undefined;
    try {
      delegate = registry.getService<IFileAccessDelegate>(delegateName);
    } catch {
      return readable;
    }
    if (!delegate || typeof delegate.authorizeFileRead !== 'function') return readable;
    for (const ownerId of ownerIds) {
      try {
        if (await delegate.authorizeFileRead(ownerId, authz)) readable.add(ownerId);
      } catch {
        // denied — fail closed for this owner
      }
    }
    return readable;
  }

  try {
    const single = ownerIds.length === 1;
    const visible = (await (engine as any).find(ownerObject, {
      where: { id: single ? ownerIds[0] : { $in: [...ownerIds] } },
      fields: ['id'],
      limit: ownerIds.length,
      context: authz,
    })) as Array<Record<string, unknown>>;
    if (single) {
      if (visible?.length) readable.add(ownerIds[0]);
    } else {
      const asked = new Set(ownerIds);
      for (const row of visible ?? []) {
        if (row?.id != null && asked.has(String(row.id))) readable.add(String(row.id));
      }
    }
  } catch {
    // unknown/failing owner object — fail closed
  }
  return readable;
}

function extractOverrides(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {};
  const p = payload as Record<string, unknown>;
  if (p.values && typeof p.values === 'object' && p.values !== null) {
    return p.values as Record<string, unknown>;
  }
  return p;
}

