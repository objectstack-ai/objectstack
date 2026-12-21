// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';

/**
 * Persisted file metadata record (matches `sys_file` object schema).
 */
export interface FileRecord {
  id: string;
  key: string;
  name: string;
  mime_type?: string;
  size?: number;
  scope?: string;
  bucket?: string;
  acl?: string;
  status: 'pending' | 'committed' | 'deleted';
  etag?: string;
  owner_id?: string;
  metadata?: string;
  created_at?: string;
  updated_at?: string;
  /** Orphan tombstone (#2755) — set when the last sys_attachment reference
   * is removed; the sys_file lifecycle TTL reaps after the grace window. */
  deleted_at?: string | null;
  /** Exclusive field-reference owner (ADR-0104 D3 wave 2) — the single
   * (object, record, field) slot whose value is this file's id. NULL while
   * unclaimed and for every attachments-surface file. */
  ref_object?: string | null;
  ref_id?: string | null;
  ref_field?: string | null;
  /** [#26046] The record whose field last owned this file, kept when it let
   * the file go; the file is read by that record's rule until claimed again.
   * NULL on every file no record has let go. */
  released_ref_object?: string | null;
  released_ref_id?: string | null;
  /** The Office preview outcome, a JSON text written by the preview door
   * alone (`preview-door.ts` `PreviewState`). NULL until a preview is asked. */
  preview_state?: string | null;
  /**
   * The registry-injected tenant column (#12745).
   *
   * `sys_file` declares no `tenancy` key, so `isTenancyDisabled()` reads
   * `false` and `applySystemFields` provisions `organization_id` on every
   * install — the column's existence is decoupled from the multi-tenant flag,
   * so it is there whether or not the deployment is walled.
   *
   * ⛔ The store does NOT put this in the engine payload. Whether this object
   * carries a tenant column, and whether an explicit value wins, is the
   * DRIVER's decision (`injectTenantOnInsert` → `resolveTenantField`), reached
   * by threading the acting organization as an execution context on the insert
   * — see {@link StorageWriteContext}. It is declared here because the column
   * is real: a caller may read it back off a row, and an admin
   * cross-organization write may set it explicitly (the driver never
   * overwrites an explicit value).
   */
  organization_id?: string | null;
}

/**
 * [#26046] The record that let this file go, when one did and none has
 * claimed the file since, or `null`. Such a file is governed by that record's
 * read rule: the download verdict judges it so, and its signed link gets the
 * record-governed lifetime. Read by both, so they cannot disagree about which
 * files a record still governs.
 */
export function releasingRecordOf(
  file: Pick<FileRecord, 'released_ref_object' | 'released_ref_id'>,
): { object: string; id: string } | null {
  const object = file.released_ref_object;
  const id = file.released_ref_id;
  if (!object || id == null || id === '') return null;
  return { object: String(object), id: String(id) };
}

/**
 * The acting session's organization, threaded into a `sys_file` write (#12745)
 * or a `sys_upload_session` write (#12928).
 *
 * ## Why a context and not a column on the payload
 *
 * `sys_file` is a tenancy-ENABLED object whose `organization_id` was never
 * written: `createFile` inserted with no context at all, so the driver's
 * `injectTenantOnInsert` had no `tenantId` to stamp from and every row landed
 * NULL. The repair is the channel that was missing, not a second stamping
 * rule — the store hands the engine the organization it is acting in and the
 * platform's existing insert-side chokepoint decides the rest:
 *
 *   `context.tenantId` → `ObjectQLEngine.buildDriverOptions` →
 *   `DriverOptions.tenantId` → `SqlDriver.injectTenantOnInsert`
 *
 * That chokepoint already answers the two questions a metadata store must not
 * answer for itself: whether this object has a tenant column at all
 * (`resolveTenantField` → `null` ⇒ nothing is stamped, which is what keeps a
 * `systemFields: false` / `tenancy.enabled: false` install from being written
 * a column it does not have) and whether an explicit value on the row wins (it
 * does). Stamping the payload here would re-decide both, one package away from
 * the schema.
 *
 * It also silences the `[tenant-audit]` warning this insert door raises on
 * every walled deployment — a warning naming exactly this defect ("writes will
 * not be tenant-isolated").
 *
 * ## What the SAME context does on update / delete (commit f087c376f)
 *
 * ⚠️ Not the same thing, and the difference is the whole reason the
 * `update`/`delete` doors are not a copy-paste of the insert ones. Write-side
 * tenancy in the SQL driver is two mechanisms, not one:
 *
 *  - **insert** — `injectTenantOnInsert` STAMPS `options.tenantId` onto the
 *    row when the column is unset. The context supplies a VALUE.
 *  - **update / delete** — `applyTenantScope` SCOPES the statement: the
 *    predicate becomes `organization_id = :tenantId` (ADR-0131 D8 — no NULL
 *    arm). The context supplies a REACH.
 *
 * So threading it here buys two distinct things. A row stamped for ANOTHER
 * organization stops being reachable through these doors — the isolation the
 * insert-side repair could not give a door it does not run through. An
 * org-less row is out of that reach too: ADR-0131 D8 retired the driver's
 * `OR … IS NULL` arm, so a `sys_upload_session` row written before #12928 or
 * a `sys_file` row #12745's backfill did not reach is no tenant-scoped write's
 * to update or delete — under ADR-0131 such a row is invalid state on a
 * walled deployment, and the 18.x upgrade ceremony (D10) gives it its fate
 * before boot. ⛔ This file does not restate that read semantics as a rule,
 * still less change it — it is `applyTenantScope`'s.
 *
 * Third, and the reason this card exists: it silences the `[tenant-audit]`
 * warning on the `update` and `delete` verbs, which raise it from the same
 * `auditMissingTenant` call the `create` verb does.
 */
export interface StorageWriteContext {
  /**
   * The organization the write is acting in — the session's active
   * organization at the call site. Absent / empty means "no organization scope
   * resolved", and the write proceeds unstamped exactly as it did before.
   */
  organizationId?: string | null;
}

/**
 * The engine options carrying a {@link StorageWriteContext}, or `undefined`
 * when there is no organization to thread.
 *
 * `undefined` rather than `{ context: {} }` on purpose: an empty context is
 * still a context, and handing one to the engine changes what every other
 * option resolver on that call sees for a caller that has nothing to say.
 */
function writeOptionsFor(
  context?: StorageWriteContext,
): { context: { tenantId: string } } | undefined {
  const organizationId = context?.organizationId;
  if (typeof organizationId !== 'string' || organizationId.length === 0) return undefined;
  return { context: { tenantId: organizationId } };
}

/**
 * [#21908] The engine options the two INSERT doors of this store —
 * {@link StorageMetadataStore.createFile} (`sys_file`) and
 * {@link StorageMetadataStore.createSession} (`sys_upload_session`) — run
 * under: the explicit system opt-in, taken inside this store (maintainer
 * ruling Q1), with the acting organization's `tenantId` beside it when there
 * is one.
 *
 * Before this each insert reached the data engine with a tenant-only context
 * (or none), no principal and no opt-in, and passed the security middleware
 * only through its principal-less hand-off (ADR-0096 E1), which D5 closes.
 * Carrying the caller's principal instead is not open: no member grant exists
 * on `sys_file` / `sys_upload_session`, so uploads would break.
 *
 * What it keeps is the door-derived scope, unchanged. The `sys_file` row is
 * stamped `owner_id` with the uploading user the door resolved from the
 * session; the `sys_upload_session` row carries no user column and is bound to
 * that file by `file_id`. `tenantId` still reaches `DriverOptions.tenantId`,
 * where the driver's `injectTenantOnInsert` stamps the organization exactly as
 * before ({@link StorageWriteContext}). ⛔ Never drop the `tenantId` here:
 * under the opt-in no other layer stamps the organization.
 */
function systemInsertOptionsFor(
  context?: StorageWriteContext,
): { context: { isSystem: true; tenantId?: string } } {
  const tenant = writeOptionsFor(context)?.context;
  return { context: { ...(tenant ?? {}), isSystem: true } };
}

/**
 * [#21908] The engine options the four by-id WRITE doors of this store run
 * under — {@link StorageMetadataStore.updateFile},
 * {@link StorageMetadataStore.deleteFile},
 * {@link StorageMetadataStore.updateSession} and
 * {@link StorageMetadataStore.deleteSession}: the same explicit system opt-in
 * the inserts take ({@link systemInsertOptionsFor}), taken inside this store,
 * with the acting organization's `tenantId` beside it when there is one.
 *
 * The posture is the inserts', and so is the reason: each of these reached the
 * data engine with a tenant-only context (or none), no principal and no
 * opt-in, and passed the security middleware only through its principal-less
 * hand-off (ADR-0096 E1), which D5 closes. Carrying the caller's principal is
 * not open — no member grant exists on `sys_file` / `sys_upload_session` — and
 * the doors keep the authorization they already run (session authentication,
 * the download door's `authorizeDownload`, the chunk door's resume token).
 *
 * What the `tenantId` buys differs by verb ({@link StorageWriteContext}): here
 * it is the REACH, not a stamp. The driver's `applyTenantScope` still composes
 * `(organization_id = :tenantId OR organization_id IS NULL)` into the
 * statement, so a row stamped for another organization stays out of reach of
 * these doors exactly as before. ⛔ Never drop the `tenantId` here: under the
 * opt-in the security middleware composes no tenant wall of its own, so the
 * driver-level scope is the only one these writes have.
 */
const systemByIdWriteOptionsFor = systemInsertOptionsFor;

/**
 * [#21908] The engine options the two by-id READS of this store run under —
 * {@link StorageMetadataStore.getFile} and
 * {@link StorageMetadataStore.getSession}: the explicit system opt-in and
 * nothing else.
 *
 * The read's reach is unchanged by it. Before, the read carried no context at
 * all: no `tenantId` reached the driver, and the security middleware handed it
 * through before any row or tenant filter (the principal-less hand-off,
 * ADR-0096 E1). Under the opt-in the middleware short-circuits before the same
 * filters, and still no `tenantId` reaches the driver. Access is by id, and the
 * door decides what the caller is shown: the download doors run
 * `authorizeDownload` on the row this read returns before they disclose
 * anything, and the chunk door checks the row's resume token before it writes.
 * ⛔ No `tenantId` is added here: scoping these reads would change which rows
 * the doors find, and that is a door decision, not this store's.
 */
const SYSTEM_BY_ID_READ_OPTIONS = { context: { isSystem: true } } as const;

/**
 * [#21908] The columns a by-id UPDATE sends to the engine: the caller's patch,
 * minus the address.
 *
 * Until the opt-in, `updateFile` / `updateSession` sent the whole read-back
 * row merged with the patch, and the engine's update-side `readonly` strip took
 * the platform-provisioned columns out of it — `organization_id` and the four
 * audit columns (`created_at`, `updated_at`, `created_by`, `updated_by`). That
 * strip does not run for an `isSystem` write, so the full row would now be
 * written back, `organization_id` included, from a read that is not
 * tenant-scoped. The store sends only what it means to change instead: the
 * stored row ends up as it did before, those five columns stay the platform's
 * ({@link FileRecord.organization_id} — the store never puts the tenant column
 * in the engine payload), and a column another writer changed between the read
 * and this write is no longer reverted by it.
 */
function changedColumns<T extends { id?: string }>(patch: Partial<T>): Partial<T> {
  const { id: _address, ...changes } = patch;
  return changes as Partial<T>;
}

/**
 * Persisted upload-session record (matches `sys_upload_session` object schema).
 */
export interface UploadSessionRecord {
  id: string;
  file_id: string;
  key: string;
  filename: string;
  mime_type?: string;
  total_size: number;
  chunk_size: number;
  total_chunks: number;
  uploaded_chunks?: number;
  uploaded_size?: number;
  parts?: string;
  resume_token?: string;
  backend_upload_id?: string;
  scope?: string;
  bucket?: string;
  metadata?: string;
  status: 'in_progress' | 'completing' | 'completed' | 'failed' | 'expired';
  started_at?: string;
  expires_at?: string;
  updated_at?: string;
  /**
   * The registry-injected tenant column (#12928) — the `sys_upload_session`
   * sibling of the `sys_file` declaration above.
   *
   * `sys_upload_session` declares no `tenancy` key either, so
   * `isTenancyDisabled()` reads `false` and `applySystemFields` provisions
   * `organization_id` on every install, walled deployment or not.
   *
   * Same division of labour as {@link FileRecord.organization_id}: the store
   * does NOT put this in the engine payload (see {@link StorageWriteContext}),
   * and it is declared here because the column is real — a caller may read it
   * back off a row, an admin cross-organization write may set it explicitly,
   * and the engine-absent stand-in records it.
   */
  organization_id?: string | null;
}

/** The `IDataEngine` operations this store issues. */
export type StorageMetadataOperation = 'insert' | 'update' | 'delete' | 'findOne';

/**
 * A `sys_file` / `sys_upload_session` operation failed against a data engine
 * that IS wired (#5216).
 *
 * This is deliberately NOT the same condition as "no data engine" — that one
 * is served by the process-local Map and is not an error at all. An engine
 * that is present and failing is a constraint violation, a connection blip, an
 * RLS refusal or a missing table, and every one of those means the row the
 * caller was told about does not exist. Swallowing it (what this store did
 * until #5216) turns a diagnosable error into lost business truth: the bytes
 * land in the backend, `sys_file` never records them, and the API answers 200.
 *
 * `message` carries the two things AGENTS.md → "Degradation log levels" makes
 * a durability failure owe — the CONSEQUENCE (what is not persisted) and the
 * FIX — because that string is what reaches the operator. On the storage
 * routes it reaches the operator through the server-fault log, where the
 * routes' catch-all hands the caught error (`sendServerFault`,
 * `@objectstack/types`); the caller gets the route's generic text, because the
 * `Cause:` tail carries the engine's own message (#23174).
 */
export class StorageMetadataStoreError extends Error {
  override readonly name = 'StorageMetadataStoreError';
  /** The object the failed operation targeted (`sys_file` / `sys_upload_session`). */
  readonly objectName: string;
  /** The `IDataEngine` method that threw. */
  readonly operation: StorageMetadataOperation;
  /**
   * The engine failure this wraps.
   *
   * Declared here rather than inherited: this package compiles against
   * `lib: ES2020`, which predates `Error.cause` — so the field, and the
   * assignment in the constructor, are the whole of it.
   */
  readonly cause: unknown;

  constructor(
    objectName: string,
    operation: StorageMetadataOperation,
    consequence: string,
    cause: unknown,
  ) {
    super(
      `StorageMetadataStore: ${objectName} ${operation} failed against the data engine — ${consequence} ` +
        'Restore the data engine (connectivity / permissions / `' +
        objectName +
        '` schema migration); the process-local Map fallback serves only ' +
        'deployments with NO engine wired (tests, dev), so it cannot stand in here. ' +
        `Cause: ${describeCause(cause)}`,
    );
    this.objectName = objectName;
    this.operation = operation;
    this.cause = cause;
  }
}

function describeCause(cause: unknown): string {
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`;
  return String(cause);
}

// ---------------------------------------------------------------------------
// Consequence lines — one per (object, operation), stated as what is NOT true
// anymore if this call is allowed to fail quietly.
// ---------------------------------------------------------------------------

const FILE_INSERT_CONSEQUENCE =
  'the sys_file row was NOT written, so the uploaded bytes have no durable record and are unaddressable after this process exits.';
const FILE_UPDATE_CONSEQUENCE =
  'the sys_file row still holds its pre-update contents, so a commit / status / key change the caller is about to be told succeeded did not land.';
const FILE_DELETE_CONSEQUENCE =
  'the sys_file row is still present, so a file reported as deleted remains addressable.';
const FILE_READ_CONSEQUENCE =
  'the row could not be read at all, which is NOT the same as it being absent — answering "not found" here would report durable business truth as missing.';

const SESSION_INSERT_CONSEQUENCE =
  'the sys_upload_session row was NOT written, so subsequent chunk requests — which may land on any worker — cannot find this upload.';
const SESSION_UPDATE_CONSEQUENCE =
  'the persisted upload progress is stale, so resuming or completing this upload will read the wrong part list.';
const SESSION_DELETE_CONSEQUENCE =
  'the sys_upload_session row is still present, so an upload reported as cleaned up is still resumable.';
const SESSION_READ_CONSEQUENCE =
  'the row could not be read at all, which is NOT the same as it being absent — answering "upload session not found" here would abort a live upload.';

/**
 * [#22175] Every store constructed over a wired data engine — the stores whose
 * by-id writes are SCOPED by the acting organization ({@link StorageWriteContext}).
 * The engine-absent stand-in is never in it: it does not scope (see the stand-in
 * branch of {@link StorageMetadataStore.updateFile}).
 *
 * A module-private set rather than a class member, so the one fact the upload
 * doors need — "does this store's write have a reach to miss?" — is answered by
 * {@link organizationOutOfWriteReach} without widening the class's public face.
 */
const ENGINE_BACKED_STORES = new WeakSet<object>();

/**
 * [#22332] The progress a `sys_upload_session` row records: every chunk the
 * upload holds (`parts`) and the two counts derived from it. The chunk door
 * reads these, merges its chunk in, and writes all three back together.
 */
export type UploadSessionProgress = Required<
  Pick<UploadSessionRecord, 'parts' | 'uploaded_chunks' | 'uploaded_size'>
>;

/** A store's conditional progress write — see {@link updateSessionProgressIfUnchanged}. */
type ConditionalProgressWrite = (
  id: string,
  seen: UploadSessionRecord,
  progress: UploadSessionProgress,
  context?: StorageWriteContext,
) => Promise<boolean>;

/**
 * [#22332] Each store's conditional progress write, keyed by store — the
 * {@link ENGINE_BACKED_STORES} pattern: module-private, so the chunk door can
 * reach it through {@link updateSessionProgressIfUnchanged} without the
 * class's public face growing a method.
 */
const CONDITIONAL_PROGRESS_WRITES = new WeakMap<object, ConditionalProgressWrite>();

/**
 * [#30892] What a conditional `sys_file` write compares: the row's `status`
 * and its `name`, exactly as last read. See {@link updateFileIfUnchanged}.
 *
 * Two short columns, never the `metadata` text: the engine reads a string
 * filter value shaped `{…}` as a filter placeholder (`{current_user_id}`), so
 * a JSON `metadata` value cannot be compared in a `where` at all.
 */
export interface FileWriteGuard {
  status: FileRecord['status'];
  name: string;
}

/** A store's conditional file write — see {@link updateFileIfUnchanged}. */
type ConditionalFileWrite = (
  id: string,
  seen: FileWriteGuard,
  patch: Partial<FileRecord>,
  context?: StorageWriteContext,
) => Promise<boolean>;

/**
 * [#30892] Each store's conditional file write, keyed by store — the
 * {@link CONDITIONAL_PROGRESS_WRITES} pattern, for the same reason: the
 * upload-link door reaches it through {@link updateFileIfUnchanged} without
 * the class's public face growing a method.
 */
const CONDITIONAL_FILE_WRITES = new WeakMap<object, ConditionalFileWrite>();

/**
 * [#22332] The progress columns `seen` held, as the guard a conditional write
 * compares against. A column the row did not carry is `null` in the guard —
 * never `undefined`, which a `where` would drop, silently removing that term
 * from the comparison.
 */
function progressGuard(seen: UploadSessionRecord): { [K in keyof UploadSessionProgress]: UploadSessionProgress[K] | null } {
  return {
    parts: seen.parts ?? null,
    uploaded_chunks: seen.uploaded_chunks ?? null,
    uploaded_size: seen.uploaded_size ?? null,
  };
}

/**
 * Storage metadata persistence.
 *
 * Backed by `IDataEngine` (objectql). The process-local `Map` is the
 * **engine-absent stand-in** — what `new StorageMetadataStore(null)` gets in
 * tests and in dev environments where the data engine isn't wired up. It is
 * not a runtime fallback: when an engine IS present every read and write goes
 * to it and nothing is mirrored into the Map, so no in-process shadow can make
 * a write that never landed look like it did (#5216).
 *
 * **A wired engine that fails is not an absent engine**, and this store no
 * longer conflates the two. Every engine call propagates its failure as a
 * {@link StorageMetadataStoreError}; the REST layer turns that into a 500
 * instead of the 200 it used to answer over a `sys_file` row that was never
 * written. `sys_file` is mostly-permanent business truth with compliance value
 * (#5202), and a durability failure that still looks normal from the outside
 * is precisely what AGENTS.md → "Degradation log levels" forbids.
 *
 * **A miss is still a miss.** `findOne` returning nothing means the row is not
 * there, and the reader gets `null` (the REST layer answers 404). Only a
 * thrown engine error — an outage — propagates. Silently substituting this
 * process's Map for an unreachable engine would be worse than either: under
 * multiple workers the Map holds only this process's shadow, so the "read"
 * would dress a stale or empty local guess up as the persisted answer.
 */
export class StorageMetadataStore {
  private readonly files = new Map<string, FileRecord>();
  private readonly sessions = new Map<string, UploadSessionRecord>();

  constructor(private readonly engine: IDataEngine | null) {
    if (engine) ENGINE_BACKED_STORES.add(this);
    CONDITIONAL_PROGRESS_WRITES.set(this, (id, seen, progress, context) =>
      this.updateSessionProgressIfUnchanged(id, seen, progress, context),
    );
    CONDITIONAL_FILE_WRITES.set(this, (id, seen, patch, context) =>
      this.updateFileIfUnchanged(id, seen, patch, context),
    );
  }

  /**
   * Run one engine call, converting any failure into a
   * {@link StorageMetadataStoreError} that names the consequence and the fix.
   */
  private async engineOp<T>(
    objectName: string,
    operation: StorageMetadataOperation,
    consequence: string,
    run: (engine: IDataEngine) => Promise<T>,
  ): Promise<T> {
    try {
      return await run(this.engine!);
    } catch (cause) {
      throw new StorageMetadataStoreError(objectName, operation, consequence, cause);
    }
  }

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------

  /**
   * Insert one `sys_file` row.
   *
   * `context` carries the acting organization (#12745). With it the insert
   * reaches the engine as `{ context: { tenantId } }`, which is how
   * `sys_file.organization_id` gets written at all — see
   * {@link StorageWriteContext} for the chain and for why the column is not
   * stamped onto the payload here. Without it the call behaves exactly as it
   * did before: the row lands unstamped.
   */
  async createFile(rec: FileRecord, context?: StorageWriteContext): Promise<FileRecord> {
    const now = new Date().toISOString();
    const full: FileRecord = { created_at: now, updated_at: now, ...rec };
    const options = writeOptionsFor(context);
    if (!this.engine) {
      // The engine-absent stand-in has no schema to ask, so it records what it
      // was told rather than deriving a column: a no-engine deployment has no
      // wall to be on the wrong side of, and a test driving this path still
      // observes the organization the caller threaded. An explicit value on
      // the record wins, mirroring `injectTenantOnInsert`'s rule.
      const stamped: FileRecord =
        options && full.organization_id == null
          ? { ...full, organization_id: options.context.tenantId }
          : full;
      this.files.set(stamped.id, stamped);
      return stamped;
    }
    // [#21908] The explicit system opt-in, the organization kept beside it —
    // see systemInsertOptionsFor.
    await this.engineOp('sys_file', 'insert', FILE_INSERT_CONSEQUENCE, (engine) =>
      engine.insert('sys_file', full, systemInsertOptionsFor(context)),
    );
    return full;
  }

  async getFile(id: string): Promise<FileRecord | null> {
    if (!this.engine) return this.files.get(id) ?? null;
    // [#21908] The explicit system opt-in; access stays by id — see
    // SYSTEM_BY_ID_READ_OPTIONS.
    const found = await this.engineOp('sys_file', 'findOne', FILE_READ_CONSEQUENCE, (engine) =>
      engine.findOne('sys_file', { where: { id } }, SYSTEM_BY_ID_READ_OPTIONS),
    );
    return (found as FileRecord | null | undefined) ?? null;
  }

  /**
   * Update one `sys_file` row.
   *
   * `context` carries the acting organization (commit f087c376f). It is the SAME channel
   * {@link createFile} opened in #12745 — `{ context: { tenantId } }` on the
   * engine options bag — and this door is the `update` half of that insert
   * that #12745 did not repair. What the value MEANS differs by verb, and
   * {@link StorageWriteContext} spells out the difference: the insert stamps
   * from it, this scopes by it. Without it the call behaves exactly as it did
   * before — an unscoped statement that raises `[tenant-audit]` on a walled
   * deployment.
   *
   * ⛔ The `where` stays `{ id }` alone. The tenant term is the DRIVER's to
   * add (`applyTenantScope`), for the same reason the insert does not stamp
   * the column onto the payload: a predicate composed here would re-decide
   * whether this object has a tenant column and what NULL means on it, one
   * package away from the schema that answers both.
   */
  async updateFile(
    id: string,
    patch: Partial<FileRecord>,
    context?: StorageWriteContext,
  ): Promise<FileRecord | null> {
    const existing = await this.getFile(id);
    if (!existing) return null;
    const merged: FileRecord = { ...existing, ...patch, id, updated_at: new Date().toISOString() };
    if (!this.engine) {
      // ⛔ The engine-absent stand-in deliberately does NOT scope. Unlike
      // `createFile`'s stand-in — which RECORDS a value so a later `getFile`
      // can read it back — there is no value to record here, only a reach to
      // enforce, and enforcing a tenant wall over a process-local Map would
      // stand up a second isolation mechanism outside the driver that owns
      // the one real one. A no-engine deployment has no wall to be on the
      // wrong side of (the same sentence `createFile`'s stand-in already
      // makes), so this branch is unchanged by commit f087c376f.
      this.files.set(id, merged);
      return merged;
    }
    // [#21908] The explicit system opt-in with the organization kept beside it
    // as the statement's scope (systemByIdWriteOptionsFor), carrying the patch
    // alone (changedColumns).
    await this.engineOp('sys_file', 'update', FILE_UPDATE_CONSEQUENCE, (engine) =>
      engine.update('sys_file', changedColumns<FileRecord>(patch), {
        where: { id },
        ...systemByIdWriteOptionsFor(context),
      }),
    );
    return merged;
  }

  /**
   * [#30892] Update one `sys_file` row only while it still holds `seen` — one
   * compare-and-set, answering whether THIS call's write landed. Scoped like
   * {@link updateFile}: a row out of the acting organization's reach matches
   * nothing. On the engine-absent stand-in it is one synchronous
   * compare-and-set on the Map, which no other call can interleave with.
   */
  private async updateFileIfUnchanged(
    id: string,
    seen: FileWriteGuard,
    patch: Partial<FileRecord>,
    context?: StorageWriteContext,
  ): Promise<boolean> {
    if (!this.engine) {
      // Same reasoning as `updateFile`'s stand-in branch: no reach to enforce.
      const row = this.files.get(id);
      if (!row || row.status !== seen.status || row.name !== seen.name) return false;
      this.files.set(id, { ...row, ...patch, id, updated_at: new Date().toISOString() });
      return true;
    }
    const matched = await this.engineOp('sys_file', 'update', FILE_UPDATE_CONSEQUENCE, async (engine) => {
      const answer = await engine.update('sys_file', changedColumns<FileRecord>(patch), {
        where: { id, status: seen.status, name: seen.name },
        multi: true,
        ...systemByIdWriteOptionsFor(context),
      });
      // A predicate update answers the matched-row count (`IDataEngine.update`);
      // anything else leaves the write's outcome unknown, so it is not read as
      // either one.
      if (typeof answer !== 'number') {
        throw new Error(
          `the conditional update answered ${answer === null ? 'null' : `a value of type ${typeof answer}`} where a matched-row count was due, ` +
            'so whether the write landed is unknown',
        );
      }
      return answer;
    });
    return matched > 0;
  }

  /**
   * Delete one `sys_file` row.
   *
   * `context` carries the acting organization (commit f087c376f) — the `delete` half of
   * #12745's insert, repaired for the same reason and through the same
   * channel as {@link updateFile}. See {@link StorageWriteContext} for what
   * the value does on this verb (it scopes the statement; it stamps nothing).
   */
  async deleteFile(id: string, context?: StorageWriteContext): Promise<void> {
    if (!this.engine) {
      // Same reasoning as `updateFile`'s stand-in branch above.
      this.files.delete(id);
      return;
    }
    // [#21908] The explicit system opt-in, the organization kept beside it as
    // the statement's scope — see systemByIdWriteOptionsFor.
    await this.engineOp('sys_file', 'delete', FILE_DELETE_CONSEQUENCE, (engine) =>
      engine.delete('sys_file', { where: { id }, ...systemByIdWriteOptionsFor(context) }),
    );
  }

  // ---------------------------------------------------------------------------
  // Upload sessions
  // ---------------------------------------------------------------------------

  /**
   * Insert one `sys_upload_session` row.
   *
   * `context` carries the acting organization (#12928). It is the same channel,
   * the same chokepoint and the same reasoning as {@link createFile} (#12745):
   * with it the insert reaches the engine as `{ context: { tenantId } }`, which
   * is how `sys_upload_session.organization_id` gets written at all — see
   * {@link StorageWriteContext} for the chain and for why the column is not
   * stamped onto the payload here. Without it the call behaves exactly as it
   * did before: the row lands unstamped.
   *
   * ⚠️ Ruled scope (maintainer, 2026-08-29, verbatim and untranslated: 「同意」):
   * FORWARD STAMP ONLY. Rows that are already NULL are deliberately not
   * repaired — they age out through this object's own ADR-0057 TTL sweep
   * (`lifecycle.ttl`, keyed on `expires_at`). That premise is not assumed here:
   * `sys-upload-session-ttl-sweep.test.ts` drives the real declaration through
   * the real Reaper against live SQL, because if the sweep were dead the
   * no-backfill half of the ruling would fall with it.
   */
  async createSession(
    rec: UploadSessionRecord,
    context?: StorageWriteContext,
  ): Promise<UploadSessionRecord> {
    const now = new Date().toISOString();
    const full: UploadSessionRecord = {
      uploaded_chunks: 0,
      uploaded_size: 0,
      parts: '[]',
      started_at: now,
      updated_at: now,
      ...rec,
    };
    const options = writeOptionsFor(context);
    if (!this.engine) {
      // Mirrors `createFile`'s stand-in exactly: no schema to ask, so it
      // records what it was told, and an explicit value on the record wins
      // just as `injectTenantOnInsert` lets it.
      const stamped: UploadSessionRecord =
        options && full.organization_id == null
          ? { ...full, organization_id: options.context.tenantId }
          : full;
      this.sessions.set(stamped.id, stamped);
      return stamped;
    }
    // [#21908] The explicit system opt-in, the organization kept beside it —
    // see systemInsertOptionsFor.
    await this.engineOp('sys_upload_session', 'insert', SESSION_INSERT_CONSEQUENCE, (engine) =>
      engine.insert('sys_upload_session', full, systemInsertOptionsFor(context)),
    );
    return full;
  }

  async getSession(id: string): Promise<UploadSessionRecord | null> {
    if (!this.engine) return this.sessions.get(id) ?? null;
    const found = await this.engineOp(
      'sys_upload_session',
      'findOne',
      SESSION_READ_CONSEQUENCE,
      // [#21908] The explicit system opt-in; access stays by id — see
      // SYSTEM_BY_ID_READ_OPTIONS.
      (engine) => engine.findOne('sys_upload_session', { where: { id } }, SYSTEM_BY_ID_READ_OPTIONS),
    );
    return (found as UploadSessionRecord | null | undefined) ?? null;
  }

  /**
   * Update one `sys_upload_session` row.
   *
   * `context` carries the acting organization (commit f087c376f) — the `update` half of
   * the insert #12928 repaired, the `sys_upload_session` sibling of
   * {@link updateFile}. Same channel, same chokepoint, and the same split
   * between stamping and scoping that {@link StorageWriteContext} records.
   *
   * ⚠️ This object is the one where the driver's old `OR … IS NULL` arm was
   * load-bearing rather than incidental: #12928 was ruled FORWARD STAMP ONLY,
   * so every session row written before it carried `organization_id` NULL by
   * decision, and that arm kept those rows in reach of this statement
   * mid-upload. ADR-0131 D8 retired the arm — the tenant term is strict
   * equality now — and under ADR-0131 such a row is invalid state on a walled
   * deployment, given its fate by the 18.x upgrade ceremony (D10) before
   * boot.
   */
  async updateSession(
    id: string,
    patch: Partial<UploadSessionRecord>,
    context?: StorageWriteContext,
  ): Promise<UploadSessionRecord | null> {
    const existing = await this.getSession(id);
    if (!existing) return null;
    const merged: UploadSessionRecord = {
      ...existing,
      ...patch,
      id,
      updated_at: new Date().toISOString(),
    };
    if (!this.engine) {
      // Same reasoning as `updateFile`'s stand-in branch: nothing to record,
      // and a reach is not this Map's to enforce.
      this.sessions.set(id, merged);
      return merged;
    }
    // [#21908] Same opt-in, same scope and same payload as updateFile.
    await this.engineOp('sys_upload_session', 'update', SESSION_UPDATE_CONSEQUENCE, (engine) =>
      engine.update('sys_upload_session', changedColumns<UploadSessionRecord>(patch), {
        where: { id },
        ...systemByIdWriteOptionsFor(context),
      }),
    );
    return merged;
  }

  /**
   * [#22332] Write `progress` to one `sys_upload_session` row only while the
   * row's progress columns still hold what `seen` held — a compare-and-set.
   * `true` when the write landed; `false` when it did not, because another
   * write moved the progress first or the row is no longer there.
   *
   * {@link updateSession} cannot serve the chunk door: it writes whatever it
   * is handed, so two chunk PUTs that read the same record each wrote their
   * own merge of it back and the later write erased the earlier chunk.
   *
   * On a wired engine this is the engine's own conditional update: the guard
   * rides the `where` beside the id and `multi: true` declares the predicate
   * (the compare-and-set spelling of `resolveEngineUpdateDispatch`), so the
   * driver evaluates it in the same statement that writes, and the call
   * answers the matched-row count. Same opt-in and same scope as
   * {@link updateSession}: a row out of the acting organization's reach
   * matches nothing. On the engine-absent stand-in it is one synchronous
   * compare-and-set on the Map, which no other call can interleave with.
   */
  private async updateSessionProgressIfUnchanged(
    id: string,
    seen: UploadSessionRecord,
    progress: UploadSessionProgress,
    context?: StorageWriteContext,
  ): Promise<boolean> {
    const guard = progressGuard(seen);
    if (!this.engine) {
      // Same reasoning as `updateSession`'s stand-in branch: no reach to enforce.
      const row = this.sessions.get(id);
      if (!row) return false;
      const held = progressGuard(row);
      if (held.parts !== guard.parts || held.uploaded_chunks !== guard.uploaded_chunks || held.uploaded_size !== guard.uploaded_size) {
        return false;
      }
      this.sessions.set(id, { ...row, ...progress, id, updated_at: new Date().toISOString() });
      return true;
    }
    const matched = await this.engineOp('sys_upload_session', 'update', SESSION_UPDATE_CONSEQUENCE, async (engine) => {
      const answer = await engine.update(
        'sys_upload_session',
        { ...progress },
        { where: { ...guard, id }, multi: true, ...systemByIdWriteOptionsFor(context) },
      );
      // A predicate update answers the matched-row count (`IDataEngine.update`);
      // anything else leaves the write's outcome unknown, so it is not read
      // as either one.
      if (typeof answer !== 'number') {
        throw new Error(
          `the conditional update answered ${answer === null ? 'null' : `a value of type ${typeof answer}`} where a matched-row count was due, ` +
            'so whether the progress landed is unknown',
        );
      }
      return answer;
    });
    return matched > 0;
  }

  /**
   * Delete one `sys_upload_session` row.
   *
   * `context` carries the acting organization (commit f087c376f) — the `delete` half of
   * #12928's insert. See {@link StorageWriteContext} for what the value does
   * on this verb.
   */
  async deleteSession(id: string, context?: StorageWriteContext): Promise<void> {
    if (!this.engine) {
      // Same reasoning as `updateFile`'s stand-in branch above.
      this.sessions.delete(id);
      return;
    }
    // [#21908] The explicit system opt-in, the organization kept beside it as
    // the statement's scope — see systemByIdWriteOptionsFor.
    await this.engineOp('sys_upload_session', 'delete', SESSION_DELETE_CONSEQUENCE, (engine) =>
      engine.delete('sys_upload_session', { where: { id }, ...systemByIdWriteOptionsFor(context) }),
    );
  }
}

/**
 * [#22175] The organization `row` was started in, when the by-id write `store`
 * would issue under `context` cannot reach it — `null` when it can.
 *
 * The commit and chunked-completion doors ask this BEFORE they write. An
 * uploader whose active organization changed after starting an upload names a
 * row the scoped write cannot reach, and the engine raises that miss as an
 * error {@link StorageMetadataStore}'s `engineOp` can only wrap as a
 * {@link StorageMetadataStoreError} — an outage, by its text. Asked first, the
 * door can answer what actually happened instead.
 *
 * It reads only what decides the reach of the write this store issues:
 *  - the engine-absent stand-in does not scope → `null`, always;
 *  - no organization threaded (`writeOptionsFor` → `undefined`) → the write is
 *    unscoped → `null`;
 *  - a row stamped with no organization → `null`. This branch predates
 *    ADR-0131 D8: the driver's scope no longer keeps org-less rows in reach
 *    (the v17 NULL arm is retired), so for such a row the answer is the
 *    pre-D8 one; under ADR-0131 the row is invalid state on a walled
 *    deployment, which the 18.x upgrade ceremony (D10) clears before boot;
 *  - otherwise the row is in reach exactly when its organization is the acting
 *    one.
 *
 * ⛔ It composes no predicate and decides no tenancy rule — the statement's
 * tenant term stays the driver's (`applyTenantScope`); this reads, in advance,
 * the reach {@link StorageWriteContext} already documents. ⛔ Not re-exported
 * from the package entry: it is the doors' question, not API.
 */
export function organizationOutOfWriteReach(
  store: StorageMetadataStore,
  row: { organization_id?: string | null } | null | undefined,
  context?: StorageWriteContext,
): string | null {
  if (!ENGINE_BACKED_STORES.has(store)) return null;
  const acting = writeOptionsFor(context)?.context.tenantId;
  if (acting === undefined) return null;
  const started = row?.organization_id;
  if (typeof started !== 'string' || started.length === 0) return null;
  return started === acting ? null : started;
}

/**
 * [#22332] Write `progress` to the `sys_upload_session` row `id` only while
 * its progress columns (`parts`, `uploaded_chunks`, `uploaded_size`) still
 * hold what `seen` — the row as the caller read it — held. `true` when the
 * write landed; `false` when another write moved the progress first or the
 * row is gone, and the caller re-reads and merges again.
 *
 * The chunk door's progress write: it merges its chunk into the record it
 * read, so a write that does not check the record is unchanged erases every
 * chunk a concurrent PUT recorded in between. See the store's
 * `updateSessionProgressIfUnchanged` for how each store makes the comparison
 * and the write one step.
 *
 * ⛔ Not re-exported from the package entry, like
 * {@link organizationOutOfWriteReach}: it is the chunk door's write, not API.
 */
export function updateSessionProgressIfUnchanged(
  store: StorageMetadataStore,
  id: string,
  seen: UploadSessionRecord,
  progress: UploadSessionProgress,
  context?: StorageWriteContext,
): Promise<boolean> {
  const write = CONDITIONAL_PROGRESS_WRITES.get(store);
  if (!write) {
    throw new TypeError(
      'updateSessionProgressIfUnchanged: the store was not constructed by StorageMetadataStore, so it has no conditional progress write',
    );
  }
  return write(id, seen, progress, context);
}

/**
 * [#30892] Write `patch` onto one `sys_file` row only while the row still
 * holds `seen` (its `status` and `name`, as last read), and answer whether
 * this call's write landed. Of two concurrent calls that read the same row,
 * exactly one lands; the other answers `false` and has written nothing.
 *
 * The upload-link door's consumption: the link is spent by the one write that
 * turns its row from open to used, so a second use of the same link — however
 * close behind — finds the row changed and is refused.
 *
 * ⛔ Not re-exported from the package entry, like
 * {@link updateSessionProgressIfUnchanged}: it is the door's write, not API.
 */
export function updateFileIfUnchanged(
  store: StorageMetadataStore,
  id: string,
  seen: FileWriteGuard,
  patch: Partial<FileRecord>,
  context?: StorageWriteContext,
): Promise<boolean> {
  const write = CONDITIONAL_FILE_WRITES.get(store);
  if (!write) {
    throw new TypeError(
      'updateFileIfUnchanged: the store was not constructed by StorageMetadataStore, so it has no conditional file write',
    );
  }
  return write(id, seen, patch, context);
}
