// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncLocalStorage } from 'node:async_hooks';
import type { IStorageService } from '@objectstack/spec/contracts';
import { storedHookRow } from '@objectstack/core';
import type { FileRecord } from './metadata-store.js';
import { isFileUploader } from './upload-ownership.js';
import { preRecordBindingOf } from './pre-record-upload.js';
import { deleteFileBytes } from './file-byte-delete.js';
import { findAttachmentSurfaceHolder, findFilesNamedByAttachments, type AttachmentSurfaceHolder } from './attachment-held-file.js';
import { deleteVersionRowsOf } from './attachment-version-rows.js';

/**
 * sys_file orphan lifecycle (#2755, ADR-0057).
 *
 * The generic Attachments surface (#2727) separates file storage
 * (`sys_file`) from "where the file is attached" (`sys_attachment` join
 * rows, Salesforce ContentDocumentLink pattern). Deleting an attachment
 * deletes only the join row — one file can back many attachments, so no
 * naive cascade. This module closes the resulting orphan leak:
 *
 *  1. Tombstone hooks (this file, installed on `sys_attachment`): when the
 *     LAST join row referencing an attachments-scope file goes away, the
 *     `sys_file` row is marked `status='deleted'` + `deleted_at=now`. A join
 *     row goes away two ways, and both are covered: it is DELETED, or an
 *     UPDATE re-points its `file_id` at some other file (#10171). A file that
 *     never GAINED a join row because its attach was refused takes the same
 *     tombstone, from the attach gate ({@link createRefusedAttachTombstoner},
 *     #22466). Re-attaching before the grace window expires un-tombstones it.
 *     A file a version row (`sys_attachment_version`) names is held by it and
 *     is not an orphan; deleting the attachment deletes its version rows first.
 *  2. The `lifecycle` declaration on `sys_file` (system-file.object.ts):
 *     the platform LifecycleService reaps tombstones `30d` after
 *     `deleted_at`, and never-completed `pending` uploads after `7d`.
 *  3. The reap guard (this file, registered with the LifecycleService):
 *     re-verifies zero references at sweep time (hook races, direct-driver
 *     writes, future trash restore) and reclaims the storage bytes before
 *     confirming the row delete. Detection and scheduling stay inside the
 *     single platform sweep — ADR-0057 §3.3, no bespoke sweeper.
 *
 * The hooks in THIS file only ever tombstone `scope === 'attachments'` files:
 * `Field.file` / `Field.image` / avatar uploads use other scopes and reference
 * files from record columns the join-row count cannot see. Field-owned files
 * have their own tombstone seam — `releaseOwnership` in
 * `file-reference-lifecycle.ts`, active only on a deployment that has verified
 * its file-as-reference migration (#3617) — and the reap guard below
 * re-verifies their ownership columns, and re-reads that deployment flag, at
 * sweep time (#3459 PR-5b).
 */

/** Engine surface these installers need — duck-typed like the other
 * service-storage seams so tests can fake it. */
export interface AttachmentLifecycleEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: {
      object?: string;
      packageId?: string;
      /**
       * [#9719, both write verbs since #9974] Opt-in: the engine ALSO
       * dispatches this handler once with the whole-operation context when a
       * `multi: true` write carries no `where` at all — before any row is
       * resolved. The #4757 unscoped-multi-delete refusal in
       * `attachment-access-hooks.ts` declares it on its `beforeDelete`
       * registration; nothing else here does, and no attachment guard declares
       * it on update. `beforeUpdate` / `beforeDelete` registrations only.
       */
      dispatchUnscopedMultiWrite?: boolean;
    },
  ): void;
  /** Onion-model data middleware (runs for find/findOne/count/aggregate AND
   * writes) — the only seam that filters `count()` (→ list `total`)
   * identically to `find()`. Used for polymorphic parent-visibility on reads.
   * Optional: only the read-visibility installer needs it. */
  registerMiddleware?(
    fn: (ctx: AttachmentReadMiddlewareCtx, next: () => Promise<void>) => Promise<void>,
    options?: { object?: string },
  ): void;
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  findOne(object: string, options: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  /** An object's definition, when the engine can give it. Optional: only the
   * reap guard's bound-field backstop (#33125) reads it. */
  getObject?(object: string): unknown;
  update(object: string, data: Record<string, unknown>, options: Record<string, unknown>): Promise<unknown>;
  /** Optional: only the delete of an attachment's version rows needs it. */
  delete?(object: string, options: Record<string, unknown>): Promise<unknown>;
}

/** Minimal shape of the engine `OperationContext` the read middleware reads. */
export interface AttachmentReadMiddlewareCtx {
  object: string;
  operation: 'find' | 'findOne' | 'insert' | 'update' | 'delete' | 'count' | 'aggregate';
  ast?: { object?: string; where?: unknown } & Record<string, unknown>;
  context?: { userId?: string; tenantId?: string; positions?: string[]; permissions?: string[]; isSystem?: boolean } & Record<string, unknown>;
}

export interface AttachmentLifecycleLogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  debug?(msg: string, meta?: unknown): void;
}

const PACKAGE_ID = 'com.objectstack.service.storage';
const SYSTEM_CTX = { isSystem: true } as const;

/**
 * May this module tombstone this `sys_file` row at all? Only a live
 * (`committed`) file of the `attachments` scope — the one answer every trigger
 * asks, whatever made it look orphaned. Field-file scopes have their own seam
 * (see the module header), and a row that is `pending` or already `deleted`
 * has nothing to move.
 */
function isLiveAttachmentsFile(file: Record<string, unknown> | null | undefined): file is Record<string, unknown> {
  return !!file && file.scope === 'attachments' && file.status === 'committed';
}

/**
 * [#33125] Does this row carry the reclaim stamp of an upload made before its
 * record: `committed`, with `deleted_at` set?
 *
 * A file uploaded through an upload link that names no record lands this way
 * (`record-file-access.ts`): the stamp is what makes it a candidate of the
 * `sys_file` lifecycle's one `ttl`, so no sweeper is added (ADR-0057 §3.3).
 * It is not a tombstone: the file stays `committed`, so its uploader still
 * downloads it and the write it was uploaded for still takes it. That write
 * clears the stamp (`file-reference-lifecycle.ts`), and the reap guard below
 * reclaims only a bound file no record ever held, after its claim window
 * (ruling A, record 6868819455).
 *
 * Nothing else writes `deleted_at` on a `committed` row: a tombstone writes it
 * with `status: 'deleted'`, and an un-tombstone clears both together.
 */
export function isReclaimStampedUpload(row: Record<string, unknown> | null | undefined): boolean {
  return !!row && row.status === 'committed' && row.deleted_at != null && row.deleted_at !== '';
}

/** What the reap guard makes of a stamped upload-link file (#33125). */
type StampedUploadVerdict =
  | { kind: 'clear'; reason: string }
  | { kind: 'wait' }
  | { kind: 'reclaim'; binding: { object: string; field: string } };

/**
 * [#33125] The judgment over one stamped row, made on whatever copy of the row
 * the caller holds (the sweep's page, then a fresh read before the byte
 * delete). Held, released, or not a readable binding → `clear` (the stamp goes,
 * the file is an ordinary one). Claim window open → `wait`. Otherwise
 * `reclaim`.
 */
async function judgeStampedUpload(
  engine: Pick<AttachmentLifecycleEngine, 'find'>,
  id: string | number,
  row: Record<string, unknown>,
): Promise<StampedUploadVerdict> {
  // The one hold question first, as for every candidate: a record or an
  // attachment that names the file keeps it, whatever else holds.
  const holder = await findFileHolder(engine, id, row);
  if (holder) return { kind: 'clear', reason: `is held by ${describeHolder(holder, row)}` };
  const binding = preRecordBindingOf(row);
  const claimUntil = binding ? Date.parse(binding.claim_until) : Number.NaN;
  if (!binding || !binding.object || !binding.field || wasReleased(row) || !Number.isFinite(claimUntil)) {
    return { kind: 'clear', reason: 'is not an unclaimed upload-link file' };
  }
  if (Date.now() < claimUntil) return { kind: 'wait' };
  return { kind: 'reclaim', binding: { object: binding.object, field: binding.field } };
}

/** Drop the reclaim stamp: the row is an ordinary committed file again. */
async function clearReclaimStamp(
  engine: Pick<AttachmentLifecycleEngine, 'update'>,
  id: string | number,
  logger: AttachmentLifecycleLogger,
  reason: string,
): Promise<void> {
  await engine.update('sys_file', { id, deleted_at: null }, { context: { ...SYSTEM_CTX } });
  logger.info(`[storage] reap guard: sys_file ${id} ${reason} — its upload reclaim stamp cleared, not reaped`);
}

/**
 * [#33125] The id of a record of the bound object whose bound field holds the
 * file, or null. A single-value field is asked by equality; a `multiple` one by
 * `$contains`, which the SQL driver answers as a substring of the stored JSON
 * array (a false hit only keeps a file). When the engine can say the object no
 * longer declares the field, nothing can name the file through it: null. When
 * the driver refuses the filter (see below), `onUnanswerable` is told: null.
 */
async function boundRecordNaming(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'getObject'>,
  id: string | number,
  binding: { object: string; field: string },
  onUnanswerable?: () => void,
): Promise<string | null> {
  let multiple = false;
  if (typeof engine.getObject === 'function') {
    const def = (engine.getObject(binding.object) as { fields?: Record<string, { multiple?: unknown }> } | undefined)
      ?.fields?.[binding.field];
    if (!def) return null;
    multiple = def.multiple === true;
  }
  let rows: Array<Record<string, unknown>>;
  try {
    rows = await engine.find(binding.object, {
      where: { [binding.field]: multiple ? { $contains: String(id) } : String(id) },
      limit: 1,
      context: { ...SYSTEM_CTX },
    });
  } catch (err) {
    // A single-value file field still stored as JSON (a deployment inside the
    // ADR-0104 column-move window) answers no operator with its id: the SQL
    // driver refuses the filter as INVALID_FILTER. The backstop cannot be
    // asked there, and `ref_*` alone decides, as before it existed. Any other
    // failure vetoes, to be retried next sweep.
    if ((err as { code?: unknown })?.code === 'INVALID_FILTER') {
      onUnanswerable?.();
      return null;
    }
    throw err;
  }
  const hit = rows?.[0];
  return hit ? String(hit.id ?? '?') : null;
}

/** Whether a record held the file and let it go (#26046: `released_ref_*`). */
function wasReleased(row: Record<string, unknown>): boolean {
  return (row.released_ref_id != null && row.released_ref_id !== '')
    || (row.released_ref_object != null && row.released_ref_object !== '');
}

/**
 * THE tombstone — `status='deleted'` + `deleted_at=now`, written under system
 * context. One shape for every trigger, because the declared lifecycle reads
 * exactly these two columns: `ttl { field: 'deleted_at' }` nominates the row
 * and the reap guard below confirms it on `status === 'deleted'`. A second
 * spelling of it would be a second thing for the sweep to miss.
 *
 * Only while the file is still `committed`, as its reader found it: an upload
 * put back to `pending` in between stays `pending`. Answers whether it was.
 */
async function writeTombstone(engine: Pick<AttachmentLifecycleEngine, 'update'>, fileId: string): Promise<boolean> {
  const written = await engine.update(
    'sys_file',
    { status: 'deleted', deleted_at: new Date().toISOString() },
    { where: { id: fileId, status: 'committed' }, multi: true, context: { ...SYSTEM_CTX } },
  );
  return written !== 0;
}

/** The other way: a file that something names again is an ordinary committed file. Any other file is left as it is. */
export async function clearTombstone(engine: Pick<AttachmentLifecycleEngine, 'update'>, fileId: string): Promise<void> {
  await engine.update(
    'sys_file',
    { status: 'committed', deleted_at: null },
    { where: { id: fileId, status: 'deleted' }, multi: true, context: { ...SYSTEM_CTX } },
  );
}

/**
 * Tombstone every id in `fileIds` that no attachment names any more, as its
 * current file or as a version ({@link findAttachmentSurfaceHolder}) — the orphan
 * rule, in ONE place because two write verbs now ask it (`afterDelete`, and
 * `afterUpdate` for a `file_id` re-point). Two copies of "is this file an
 * orphan, and may I tombstone it" is exactly the drift #10171 was filed
 * against; the verbs differ only in how they name the departed file id. The
 * removal of an attachment's oldest versions asks it too.
 *
 * It asks again after the write: a row that came to name the file in between
 * takes the tombstone back. An insert of such a row clears a tombstone that was
 * there before it. A direct write of `file_id` onto a tombstoned file does not:
 * the reap guard takes that one back.
 *
 * Best-effort throughout: a failure here must never fail the user's write.
 */
export async function tombstoneOrphanedFiles(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'findOne' | 'getObject' | 'update'>,
  logger: AttachmentLifecycleLogger,
  fileIds: readonly string[],
): Promise<void> {
  for (const fileId of fileIds) {
    try {
      if ((await findAttachmentSurfaceHolder(engine, fileId)) !== null) continue;
      const file = await engine.findOne('sys_file', { where: { id: fileId }, context: { ...SYSTEM_CTX } });
      if (!isLiveAttachmentsFile(file)) continue;
      if (!(await writeTombstone(engine, fileId))) continue;
      if ((await findAttachmentSurfaceHolder(engine, fileId)) !== null) {
        await clearTombstone(engine, fileId);
        continue;
      }
      logger.debug?.(`[storage] attachment lifecycle: tombstoned orphan sys_file ${fileId}`);
    } catch (err) {
      logger.warn(
        `[storage] attachment lifecycle: failed to tombstone sys_file ${fileId} (${(err as Error)?.message ?? err})`,
      );
    }
  }
}

/**
 * Install the tombstone hooks on `sys_attachment`. Lifecycle bookkeeping
 * must never block or fail a user's delete/insert/update — every handler is
 * best-effort and only logs on failure.
 */
export function installAttachmentLifecycleHooks(
  engine: AttachmentLifecycleEngine,
  logger: AttachmentLifecycleLogger,
): void {
  // afterDelete: the join row is gone, so the file it pointed at may now be an
  // orphan — tombstone it if (and only if) it is an attachments-scope
  // committed file with no remaining references.
  //
  // ── Why the departed id comes from `ctx.previous`, and NOT from a
  //    `beforeDelete` stash (#10240) ─────────────────────────────────────────
  // This pair used to hand its ids over on the hook context itself
  // (`ctx['__attachmentFileIds']`, written in a `beforeDelete` that resolved
  // the doomed rows), on the premise — stated in its own comment — that "the
  // engine passes the SAME HookContext object to both events". That was true
  // of the pre-#5574 batch dispatch and is FALSE for a predicate write: since
  // #5574 (ADR-0058 Addendum II, D1/D2) a `multi: true` write dispatches ONE
  // CONTEXT PER MATCHED ROW, and those row contexts are fresh objects spread
  // from the batch context in each phase independently
  // (`dispatchPerRowBeforeHooks` / `buildPerRowAfterContexts` in objectql's
  // `engine.ts`, which says so outright: "a per-row context is a fresh object,
  // so a stash written on the context itself dies with the row that held it").
  //
  // So on a PREDICATE delete the stash never arrived, `fileIds` was `[]`, and
  // NO TOMBSTONE WAS EVER WRITTEN. That is not the module's "fail toward
  // retention" bias, which buys a second look later: `sys_file`'s declared
  // lifecycle nominates a sweep candidate only via `ttl { field: 'deleted_at' }`
  // or `retention { onlyWhen: { status: 'pending' } }`, and an untombstoned
  // orphan matches NEITHER — so it is never a candidate, the reap guard is
  // never asked about it, and the bytes are stranded PERMANENTLY. Measured on
  // the wired engine for #10240, both verbs in one run:
  //
  //   DELETE by-id      (dispatch record) : f1    -> status "deleted"   OK
  //   DELETE predicate  (dispatch per-row): f1    -> status "committed" LEAK
  //   UPDATE by-id      (dispatch record) : f_old -> status "deleted"   OK
  //   UPDATE predicate  (dispatch per-row): f_old -> status "deleted"   OK
  //
  // The two UPDATE rows are green because #10171 had already reached this
  // conclusion for its verb; this handler now reads the id the same way, so
  // the file carries ONE mechanism for "what file did this join row point at
  // before?" rather than two that drift apart.
  //
  // `previous` has neither problem: the engine binds it to the row's PRE-IMAGE
  // on BOTH phases and BOTH paths — by-id unconditionally since #7867 (the
  // read that also produces the 404, so it is never skipped), per-row from the
  // batch's single doomed-row read (#5038/#5574 D7). It costs no extra round
  // trip on either path for the same reason. The three handlers read it, and the
  // stored row, through `storedHookRow`: the join row as stored, whatever an
  // app's hook did to the write's answer or to the pre-image.
  //
  // ── The `MULTI_DELETE_RESOLVE_LIMIT` limb that went with the stash ────────
  // The old `beforeDelete` had a second branch — `else if
  // (ctx.input.options.where)`, resolving the doomed set itself under a
  // 1_000-row cap — for a batch-shaped context that binds no `input.id`. It is
  // removed here as a producer that never existed (the shape #5906 removed
  // from `afterInsert` in this same file), and unreachability was MEASURED
  // rather than assumed, with the sibling branch as the positive control.
  // Both limbs of the live handler were counted while every delete shape the
  // engine offers was driven through the wired engine:
  //
  //   shape                             id-limb  where-limb
  //   by-id                                1         0
  //   predicate multi (1 row)              1         0
  //   predicate multi (3 rows)             3         0
  //   multi, where { id: { $in: [..] } }   2         0
  //   multi, where {} (match-all)          2         0
  //   multi, NO where (unscoped)           2         0
  //   non-multi, non-id where           engine refuses: "Delete requires an ID
  //                                     or options.multi=true"
  //
  // Zero hits on the branch under test, while the control branch fires on the
  // very predicate path the removed branch was written for. The mechanism
  // agrees: all three sites that dispatch `beforeDelete` bind `input.id` to a
  // scalar — by-id from `resolveEngineDeleteDispatch`, per-row to `row.id`,
  // and the unscoped-multi dispatch (#9719) reaches only registrations that
  // declared `dispatchUnscopedMultiWrite`, which this file never did, and by
  // definition carries no `where` at all.
  engine.registerHook(
    'afterDelete',
    async (ctx: any) => {
      // No pre-image (an engine that does not bind it) means the departed id
      // is unknowable — tombstone nothing and KEEP the file. Retention-biased
      // on purpose and identically to the `afterUpdate` leg below: a missed
      // tombstone leaves an orphan lingering, while a tombstone written off a
      // guess puts real bytes on the reap path.
      const previous = storedHookRow(ctx).previous as Record<string, unknown> | null | undefined;
      const fileId = previous?.file_id;
      const departed = new Set<string>();
      if (fileId !== undefined && fileId !== null && fileId !== '') departed.add(String(fileId));
      // The version rows go before the question is asked: each of them holds
      // its file, so asking first would keep every old version for good.
      for (const id of await deleteVersionRowsOf(engine, logger, previous)) departed.add(id);
      await tombstoneOrphanedFiles(engine, logger, [...departed]);
    },
    { object: 'sys_attachment', packageId: PACKAGE_ID },
  );

  // afterInsert: re-attaching a tombstoned file (grace window not yet
  // expired) brings it back to life.
  engine.registerHook(
    'afterInsert',
    async (ctx: any) => {
      try {
        // An after-insert dispatch has the stored row on its `result` side, and the
        // written payload under `input.data` — `data` is the ONLY spelling any
        // engine path produces, measured and pinned by objectql's
        // `hook-input-shape-contract.test.ts` ("insert carries `data` — never
        // `doc`", #5273). An `input.doc` alias limb used to sit between these two
        // for a producer that never existed; removed in #5906 (same family as
        // #5671) rather than left as a second de-facto contract (PD #12).
        const row: any = storedHookRow(ctx).result ?? ctx?.input?.data;
        const fileId = row?.file_id;
        if (!fileId) return;
        const file = await engine.findOne('sys_file', { where: { id: String(fileId) }, context: { ...SYSTEM_CTX } });
        if (!file || file.status !== 'deleted') return;
        await engine.update(
          'sys_file',
          { id: String(fileId), status: 'committed', deleted_at: null },
          { context: { ...SYSTEM_CTX } },
        );
        logger.debug?.(`[storage] attachment lifecycle: un-tombstoned re-attached sys_file ${fileId}`);
      } catch (err) {
        logger.warn(
          `[storage] attachment lifecycle: failed to un-tombstone on re-attach (${(err as Error)?.message ?? err})`,
        );
      }
    },
    { object: 'sys_attachment', packageId: PACKAGE_ID },
  );

  // afterUpdate: an UPDATE that re-points a join row's `file_id` detaches the
  // PRIOR file exactly the way a delete of that row would — and until #10171
  // nothing said so, leaving a file with zero join rows sitting at
  // `status='committed'`. That is not the module's "fail toward retention"
  // bias, which buys a second look later: `sys_file`'s declared lifecycle
  // makes a row a sweep candidate only via `ttl { field: 'deleted_at' }` or
  // `retention { onlyWhen: { status: 'pending' } }`, and an untombstoned
  // orphan matches NEITHER — so it is never a candidate, the reap guard is
  // never asked about it, and the bytes are stranded permanently.
  //
  // ── Why the departed id comes from `ctx.previous`, and NOT from a
  //    beforeUpdate stash ────────────────────────────────────────────────────
  // Since #5574 (ADR-0058 Addendum II D1/D2) a PREDICATE write dispatches ONE
  // CONTEXT PER MATCHED ROW, and those row contexts are fresh objects spread
  // from the batch context in both phases (`dispatchPerRowBeforeHooks` /
  // `buildPerRowAfterContexts` in objectql's `engine.ts`) — so a property a
  // `before*` handler writes onto its own row context dies with that row and
  // never reaches the `after*` phase. Measured on the wired engine for #10171:
  // a stash set in `beforeUpdate` arrives in `afterUpdate` on the by-id path
  // (`dispatch.mode === 'record'`) and is LOST on the predicate path
  // (`dispatch.mode === 'per-row'`). A stash-based shape would therefore have
  // been silently half-dead on exactly the multi-row updates that orphan the
  // most files. The delete pair above WAS that shape and was exactly that
  // half-dead until #10240; both verbs now read the same slot.
  //
  // `previous` has neither problem: the engine binds it to the row's PRE-IMAGE
  // on BOTH phases and BOTH paths (by-id since #7867 unconditionally, per-row
  // from the batch's prior-row read). It also costs no extra round trip — the
  // prior-row read is memoized per operation and already demanded, because
  // `attachment-access-hooks.ts` registers a `beforeUpdate` on this same
  // object and the engine asks that demand PER OBJECT, not per handler.
  //
  // ── Why there is no revival leg here (deliberate, measured) ──────────────
  // #10171 also asked for an `afterInsert`-style revival when an update points
  // a row AT a tombstoned file. There is none, because the reap guard below
  // already owns that question: it re-verifies references at sweep time and,
  // finding the re-pointed join row, un-tombstones the file and vetoes the
  // reap instead of reclaiming the bytes (`createSysFileReapGuard`, pinned by
  // "vetoes and un-tombstones a row that regained references"). Measured for
  // #10171: after a re-point onto a tombstoned file the guard confirms nothing
  // and deletes no bytes. A second revival mechanism here would be a duplicate
  // answer to a question that already has one — the failure mode being two
  // implementations that drift apart, not a missing feature.
  engine.registerHook(
    'afterUpdate',
    async (ctx: any) => {
      // Only a write that actually re-points `file_id` can detach anything: the
      // stored row says where it points now, and the payload where the answer
      // has no such column (or there is none).
      const { result, previous } = storedHookRow(ctx) as { result: any; previous: any };
      const written = [result, ctx?.input?.data].find((row) => row && typeof row === 'object' && 'file_id' in row);
      if (!written) return;
      // No pre-image (an engine that does not bind it, a row that was not
      // there) means the prior id is unknowable — tombstone nothing and keep
      // the file, which is the retention-biased side of the trade.
      const priorFileId = previous?.file_id;
      if (priorFileId === undefined || priorFileId === null || priorFileId === '') return;
      // A write that re-states the same id detaches nothing.
      if (String(priorFileId) === String(written.file_id)) return;
      await tombstoneOrphanedFiles(engine, logger, [String(priorFileId)]);
    },
    { object: 'sys_attachment', packageId: PACKAGE_ID },
  );
}

/**
 * Which surface still holds a file — `null` when nothing does.
 *
 * Two surfaces can hold one `sys_file`, and they are not interchangeable:
 * the Attachments surface (#2727), through a `sys_attachment` join row or a
 * `sys_attachment_version` row, and the `ref_*` ownership columns (field-file
 * lineage, ADR-0104 / #3459 PR-5b). A file with ZERO join rows may still be an
 * old version of an attachment, or owned through the columns.
 */
export type FileHolder = AttachmentSurfaceHolder | 'field-owner' | null;

/**
 * The ownership half of the hold question: do the `ref_*` columns name an
 * owner? Exactly the predicate the reap guard has always applied — `ref_field`
 * is deliberately NOT consulted, because a slot is identified by (object,
 * record) and a missing field name must not read as "unowned".
 */
export function hasFieldReferenceOwner(row: Record<string, unknown>): boolean {
  return row.ref_object != null && row.ref_id != null && row.ref_id !== '';
}

/**
 * "Is anything still holding this file?" — asked in ONE place because a second
 * asker now exists (the stranded-orphan inventory, #10950).
 *
 * The reap guard asks it at sweep time before reclaiming bytes; the inventory
 * asks it to decide whether a file with no join rows is genuinely stranded.
 * The maintainer's ruling on #10950 requires the inventory to apply "the same
 * `ref_*` ownership re-verification the reap guard uses — never a weaker
 * question", and the only way to make "the same" a property of the code rather
 * than a claim in a comment is for both callers to run this function. Two
 * copies of an ownership test that authorises byte deletion is the drift
 * #10171 was filed against, one seam over.
 *
 * ⚠️ Weakening this — dropping the `ref_*` limb, or asking only for a join-row
 * count — makes live, field-owned files read as orphans. That is why the check
 * is a union and not a choice.
 */
export async function findFileHolder(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'getObject'>,
  fileId: string | number,
  row: Record<string, unknown>,
): Promise<FileHolder> {
  return (await findAttachmentSurfaceHolder(engine, String(fileId))) ?? (hasFieldReferenceOwner(row) ? 'field-owner' : null);
}

/** Who {@link findFileHolder} found, in words an operator can look up. */
function describeHolder(holder: Exclude<FileHolder, null>, row: Record<string, unknown>): string {
  if (holder === 'attachment') return 'an attachment (a sys_attachment row)';
  if (holder === 'attachment-version') return 'a version of an attachment (a sys_attachment_version row)';
  const field = row.ref_field != null && row.ref_field !== '' ? `.${String(row.ref_field)}` : '';
  return `the record ${String(row.ref_object)}/${String(row.ref_id)}${field}`;
}

/**
 * The BATCHED form of {@link findFileHolder} — "which of these files is still
 * held?" — for callers holding many rows at once (commit c3c72a4bc).
 *
 * Record file-field hydration is such a caller: it must reach the same verdict
 * the download path reaches (#10246) or one `sys_file` row gets two answers,
 * but it runs over many rows per read, so asking {@link findFileHolder} per
 * file would be N queries per read. This asks the SAME union in at most one
 * extra query for the whole batch.
 *
 * ⚠️ Same union, same limbs, deliberately in the cheaper order. {@link
 * findFileHolder} asks the join-row limb first because it must NAME the
 * surface; this one only needs "held or not", so it takes the free limb first:
 * {@link hasFieldReferenceOwner} is a pure column test on rows the caller has
 * already read, and every id it settles is an id the join-row query never has
 * to carry. `||` commutes, so the verdict is identical either way — pinned as
 * an equivalence in `tombstone-hydration-download-agreement.test.ts` rather
 * than asserted here.
 *
 * Cost, stated rather than assumed:
 *   - no rows, or every row settled by the columns → ZERO queries;
 *   - otherwise → ONE `$in` read of `sys_attachment`, and one of
 *     `sys_attachment_version` when that settles not every file, whatever the
 *     number of files or records involved.
 */
export async function findHeldFiles(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'getObject'>,
  rows: Array<Record<string, unknown>>,
): Promise<Set<string>> {
  const held = new Set<string>();
  const needJoinCheck: string[] = [];
  for (const row of rows) {
    if (row?.id == null) continue;
    const id = String(row.id);
    // The free limb first — a pure test on a row already in hand.
    if (hasFieldReferenceOwner(row)) held.add(id);
    else needJoinCheck.push(id);
  }
  for (const id of await findFilesNamedByAttachments(engine, needJoinCheck)) held.add(id);
  return held;
}

/**
 * Why a refused attach did nothing about its file, or that it tombstoned it —
 * the one debug line each scheduled run ends on, whichever way it went.
 */
type RefusedAttachOutcome =
  | 'tombstoned'
  | 'kept: no such file'
  | 'kept: not a committed attachments-scope file'
  | 'kept: the refused caller is not its uploader'
  | `kept: still held (${Exclude<FileHolder, null>})`;

/**
 * [#22466] A REFUSED attach tombstones the caller's own never-attached file.
 *
 * The console's upload is two writes: the presigned upload commits a
 * `sys_file` (scope `attachments`, `owner_id` = the uploader), and only then
 * does a `sys_attachment` insert attach it. When the attach gate refuses that
 * insert, the file is left `committed` with zero join rows, and nothing above
 * ever reaches it: the hooks tombstone only a file that LOSES its last join
 * row, and the declared lifecycle nominates only `deleted_at` (ttl) or
 * `pending` (retention) rows. Measured on `main` before this change, on every
 * refusal leg of the gate: refused 403, file `committed`, `deleted_at` null,
 * zero join rows — kept forever.
 *
 * So the gate hands the refused `file_id` here, and the file takes the SAME
 * tombstone a last-join-row removal writes ({@link writeTombstone}). From
 * there it follows the existing path and nothing new: `deleted_at` → the 30d
 * `ttl` → {@link createSysFileReapGuard}, which re-checks {@link
 * findFileHolder} at sweep time. A retry that attaches the same `file_id`
 * inside the window is admitted or refused exactly as any attach is; an
 * admitted one is revived by the `afterInsert` leg above, as a re-attach of a
 * detached file always was.
 *
 * Tombstoned only when ALL of these hold, read AFTER the refusal:
 *  - the file is `attachments`-scope and `committed` ({@link isLiveAttachmentsFile});
 *  - nothing holds it — {@link findFileHolder}, the ONE definition: zero join
 *    rows AND no `ref_*` owner, so a file in field-file lineage is never
 *    tombstoned by this path, whatever its scope says;
 *  - the refused caller is its uploader — {@link isFileUploader}, the upload
 *    ownership rule, which reads `sys_file.owner_id` (the uploader the upload
 *    doors stamp; the file row carries no `uploaded_by`). A caller who names
 *    someone else's file id in a refused attach moves nothing.
 *
 * ## Outside the refused write's unit of work — and why that needs a snapshot
 *
 * Measured on a real engine over sqlite: `engine.insert` opens NO transaction
 * of its own (the refusal throws from `beforeInsert` with none open), and the
 * generic `/data` create door calls it without one (`createData` in the
 * protocol), so on that door a system write made while the refusal unwinds
 * lands and survives. But a caller may wrap the attach in a transaction of its
 * own — an `atomic` batch, an explicit `transaction()` — and every engine call
 * issued inside it, hook and middleware writes included, joins that
 * transaction through the engine's ambient store (ADR-0034) and is rolled back
 * with it: measured, the same write did not survive. A tombstone written from
 * the gate in-line would therefore vanish exactly when the refusal aborts the
 * caller's unit of work.
 *
 * The run is therefore DETACHED from the refusal's async context: it starts
 * on a later turn of the event loop, inside a snapshot of the context this
 * tombstoner was CREATED in — the hook installation, outside every engine
 * operation — where the engine's ambient transaction store holds nothing. It
 * reads and writes on its own connection, after the refusal has left the
 * operation, and outlives a rollback. Two properties make detaching safe:
 *  - it is never awaited by the refused write. Awaiting an out-of-transaction
 *    query from inside an open transaction is the single-connection deadlock
 *    ADR-0034 was written about; a detached one simply queues for the
 *    connection until the transaction lets go of it;
 *  - the tombstone is reconcilable by design. If something attaches the file
 *    between the refusal and this run, the sweep's `findFileHolder` re-check
 *    un-tombstones it instead of reaping it, and the download and hydration
 *    paths already ask the same question of a tombstone (#10246, c3c72a4bc).
 *
 * Best-effort, like every leg here: a failure is logged and never reaches the
 * refused caller, whose refusal is byte-identical whether this ran or not.
 * Nothing it reads is returned to the caller, and the refusal does not wait on
 * it, so the refusal discloses nothing about the file — not even through its
 * timing.
 *
 * ⚠️ Create it where the gate is INSTALLED (outside any engine operation).
 * Created inside a transaction, the snapshot would capture that transaction
 * and every later run would ride a closed handle.
 */
export function createRefusedAttachTombstoner(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'findOne' | 'update'>,
  logger: AttachmentLifecycleLogger,
): (fileId: unknown, callerUserId: string | undefined) => void {
  const outsideAnyOperation = AsyncLocalStorage.snapshot();
  return (fileId, callerUserId) => {
    // No file named, or no caller to be its uploader: nothing could pass the
    // conditions below, so nothing is scheduled.
    if (!((typeof fileId === 'string' && fileId !== '') || typeof fileId === 'number')) return;
    if (typeof callerUserId !== 'string' || callerUserId === '') return;
    const id = String(fileId);
    outsideAnyOperation(() => {
      setImmediate(() => {
        void tombstoneRefusedAttachFile(engine, logger, id, callerUserId);
      });
    });
  };
}

async function tombstoneRefusedAttachFile(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'findOne' | 'update'>,
  logger: AttachmentLifecycleLogger,
  fileId: string,
  callerUserId: string,
): Promise<void> {
  let outcome: RefusedAttachOutcome;
  try {
    const file = await engine.findOne('sys_file', { where: { id: fileId }, context: { ...SYSTEM_CTX } });
    if (!file) {
      outcome = 'kept: no such file';
    } else if (!isLiveAttachmentsFile(file)) {
      outcome = 'kept: not a committed attachments-scope file';
    } else if (!isFileUploader(callerUserId, file as Pick<FileRecord, 'owner_id'>)) {
      outcome = 'kept: the refused caller is not its uploader';
    } else {
      const holder = await findFileHolder(engine, fileId, file);
      if (holder) {
        outcome = `kept: still held (${holder})`;
      } else {
        await writeTombstone(engine, fileId);
        outcome = 'tombstoned';
      }
    }
  } catch (err) {
    logger.warn(
      `[storage] attachment lifecycle: failed to tombstone sys_file ${fileId} after a refused attach (${(err as Error)?.message ?? err})`,
    );
    return;
  }
  logger.debug?.(`[storage] attachment lifecycle: refused attach of sys_file ${fileId} — ${outcome}`);
}

/**
 * The `sys_file` reap guard ({@link LifecycleReapGuard} shape from
 * `@objectstack/objectql`, duck-typed here to avoid the dependency).
 * Candidates arrive from the two declared policies — tombstones past the
 * TTL and `pending` uploads past retention — and each is either confirmed
 * (bytes reclaimed first) or vetoed (kept this sweep):
 *
 *  - `pending`: the upload was never completed; bytes may or may not exist.
 *    The same hold question first ({@link findFileHolder}): a record write
 *    could once claim a pending file, and a system write still does (the seed
 *    loader writes the record before `claimFiles` commits the row), so a held
 *    pending row is the only pointer to bytes a record names. Held → veto and
 *    warn, leaving it `pending`: committing it here would skip the byte check
 *    `/upload/complete` makes. Unheld → best-effort byte delete, then confirm.
 *  - `deleted`: re-verify at sweep time that nothing holds the file on
 *    EITHER surface — zero `sys_attachment` join rows, zero
 *    `sys_attachment_version` rows AND empty ownership
 *    columns (`ref_*`). Either found (hook bypass, restore, re-claim) →
 *    un-tombstone and veto. A tombstone outside the `attachments` scope is
 *    field-file lineage (#3459 PR-5b) and additionally requires this
 *    deployment's `adr-0104-file-references` flag to authorise an
 *    IRREVERSIBLE action — re-read fresh each sweep via `isCollectionOpen`,
 *    so anything recorded since stops already-written tombstones from
 *    becoming byte deletes, without a restart. Two things close it: a later
 *    failing migration run clearing `verified_at`, and a deviation observed
 *    on a still-verified deployment — a value an `OS_ALLOW_LAX_*` escape
 *    hatch admitted against the very contract the certificate asserts
 *    (#4797). The second is why the caller supplies `mayActIrreversibly`
 *    rather than `isDataMigrationVerified`: the recoverable consumers of the
 *    same flag keep running on the certificate, and only the byte delete
 *    stops. A closed gate vetoes but does NOT un-tombstone: the observed
 *    release stands; only the permission to delete is withheld.
 *    Clear on both counts → delete bytes; a byte-delete failure vetoes so
 *    the row is retried next sweep (the row is the only pointer to the
 *    bytes — dropping it first would leak the bytes forever).
 *  - `committed` with `deleted_at` set ({@link isReclaimStampedUpload},
 *    #33125): a file uploaded through a link that named no record, nominated
 *    by the ttl from its upload. The same hold question first: held → clear
 *    the stamp and veto. Not a bound file a record never held (no binding, a
 *    damaged one, or a record that let it go) → clear the stamp and veto: it
 *    is an ordinary committed file again. Its claim window still open (a ttl
 *    shortened below it) → veto, stamp kept. Otherwise it is a file no write
 *    can name any more, and it goes behind the same `isCollectionOpen` gate
 *    as a field-file tombstone: closed → kept. Open → the row is read again by
 *    id and judged over (the page it came from may predate a claim), then a
 *    record of the bound object whose bound field holds the id keeps it too
 *    (a backstop for a write no claim recorded); only then delete bytes,
 *    confirm.
 *  - anything else: veto (shouldn't be a candidate; fail toward retention).
 *
 * `isCollectionOpen` absent (an older caller, a test fake) reads as "gate
 * closed": field-file tombstones are kept, attachments behave as always.
 */
export function createSysFileReapGuard(
  engine: AttachmentLifecycleEngine,
  getStorage: () => IStorageService | null | undefined,
  logger: AttachmentLifecycleLogger,
  isCollectionOpen?: () => Promise<boolean>,
): (object: string, rows: Array<Record<string, unknown>>) => Promise<Array<string | number>> {
  return async (_object, rows) => {
    const confirmed: Array<string | number> = [];
    const storage = getStorage();
    // One fresh flag read per sweep batch, taken lazily so a batch with no
    // field-file tombstone costs nothing.
    let gate: Promise<boolean> | undefined;
    const collectionOpen = () =>
      (gate ??= (async () => {
        if (typeof isCollectionOpen !== 'function') return false;
        try {
          return (await isCollectionOpen()) === true;
        } catch {
          return false; // unreadable evidence → the gate is closed
        }
      })());
    let keptGateClosed = 0;
    let unanswerable = 0;
    for (const row of rows) {
      const id = row?.id as string | number | undefined;
      if (id === undefined || id === null) continue;

      if (row.status === 'pending') {
        try {
          const holder = await findFileHolder(engine, id, row);
          if (holder) {
            logger.warn(
              `[storage] reap guard: kept pending sys_file ${id} past the pending-upload retention — ` +
                `${describeHolder(holder, row)} still holds it, but its upload was never completed, so the ` +
                `bytes were never checked against what the upload declared and downloads refuse it. Its ` +
                `uploader completes it with POST /api/v1/storage/upload/complete; a record that lets go of ` +
                `it hands it back to this sweep. Repeated each sweep until one of the two happens.`,
            );
            continue;
          }
          if (storage && typeof row.key === 'string' && row.key) await deleteFileBytes(storage, { id, key: row.key }, logger);
          confirmed.push(id);
        } catch (err) {
          logger.warn(
            `[storage] reap guard: reclaim failed for pending sys_file ${id} (${(err as Error)?.message ?? err}); retrying next sweep`,
          );
        }
        continue;
      }

      if (isReclaimStampedUpload(row)) {
        try {
          const first = await judgeStampedUpload(engine, id, row);
          if (first.kind === 'clear') {
            await clearReclaimStamp(engine, id, logger, first.reason);
            continue;
          }
          // Its claim window is still open: only a ttl shortened below it gets
          // here. Kept, still stamped, for a later sweep.
          if (first.kind === 'wait') continue;
          if (!(await collectionOpen())) {
            keptGateClosed += 1;
            continue;
          }
          // [#33125] The row above is the sweep's page, read before any guard
          // ran, so its `ref_*` can be stale: a write may have taken the file
          // since. The bytes are about to go, so the row is read again here and
          // the whole judgment is made over on what it says now.
          const fresh = await engine.findOne('sys_file', { where: { id }, context: { ...SYSTEM_CTX } });
          if (!isReclaimStampedUpload(fresh)) {
            logger.info(
              `[storage] reap guard: sys_file ${id} changed since the sweep read it ` +
                '(taken, unstamped or gone) — not reaped',
            );
            continue;
          }
          const now = await judgeStampedUpload(engine, id, fresh!);
          if (now.kind === 'clear') {
            await clearReclaimStamp(engine, id, logger, now.reason);
            continue;
          }
          if (now.kind === 'wait') continue;
          // [#33125] A backstop under `ref_*`: a record of the bound object
          // whose bound field holds the id keeps the file, even when no claim
          // recorded it (a driver-level write, a claim that failed after the
          // field was written).
          const naming = await boundRecordNaming(engine, id, now.binding, () => {
            unanswerable += 1;
          });
          if (naming) {
            await clearReclaimStamp(
              engine,
              id,
              logger,
              `is named by the record ${now.binding.object}/${naming}.${now.binding.field}, which no claim recorded`,
            );
            continue;
          }
          if (storage && typeof fresh!.key === 'string' && fresh!.key) await deleteFileBytes(storage, { id, key: fresh!.key }, logger);
          confirmed.push(id);
        } catch (err) {
          logger.warn(
            `[storage] reap guard: reclaim failed for unclaimed upload sys_file ${id} (${(err as Error)?.message ?? err}); retrying next sweep`,
          );
        }
        continue;
      }

      if (row.status === 'deleted') {
        try {
          const holder = await findFileHolder(engine, id, row);
          if (holder) {
            await engine.update(
              'sys_file',
              { id, status: 'committed', deleted_at: null },
              { context: { ...SYSTEM_CTX } },
            );
            logger.info(
              `[storage] reap guard: sys_file ${id} regained ${holder === 'field-owner' ? 'an owner' : 'references'} since tombstoning — un-tombstoned, not reaped`,
            );
            continue;
          }
          if (row.scope !== 'attachments' && !(await collectionOpen())) {
            keptGateClosed += 1;
            continue;
          }
          if (storage && typeof row.key === 'string' && row.key) await deleteFileBytes(storage, { id, key: row.key }, logger);
          confirmed.push(id);
        } catch (err) {
          logger.warn(
            `[storage] reap guard: reclaim failed for sys_file ${id} (${(err as Error)?.message ?? err}); retrying next sweep`,
          );
        }
        continue;
      }
      // Not a state this guard reaps — veto (fail toward retention).
    }
    if (keptGateClosed > 0) {
      // The guard is handed a boolean, so it cannot name WHICH of the two
      // closed the gate — and naming only the first was wrong once #4797
      // added the second: a deployment whose `verified_at` is plainly set
      // would be told its migration "is not verified" and sent hunting. Both
      // causes are stated, and they share one remedy, so the instruction is
      // unambiguous either way. `sys_migration` has the answer.
      logger.info(
        `[storage] reap guard: kept ${keptGateClosed} field file(s) — released, or uploaded through a link no record took — this deployment's ` +
          `file-as-reference migration is not verified, or a deviation has been observed since it ` +
          `was (a value an OS_ALLOW_LAX_* escape hatch admitted against the migration's own ` +
          `contract). Either way: fix the data, then run \`os migrate files-to-references --apply\`. ` +
          `See sys_migration.verified_at / deviation_observed_at (ADR-0104): deleting bytes cannot be undone, so ` +
          `it waits for a verified migration with no deviation on record, while reversible work carries on.`,
      );
    }
    if (unanswerable > 0) {
      logger.info(
        `[storage] reap guard: could not ask the bound file field of ${unanswerable} upload-link ` +
          'file(s) no record took: the driver refused the filter (on SQL, a single-value file field still ' +
          'stored as JSON because the ADR-0104 column move has not run), so `ref_*` and attachments alone ' +
          'decided them. Finishing `os migrate files-to-references --apply` lets the sweep ask the field too.',
      );
    }
    return confirmed;
  };
}

/**
 * The `sys_upload_session` reap guard (#2970 sub-follow-up). The
 * LifecycleService reaps abandoned/terminal chunked-upload session ROWS by the
 * declared TTL (`expires_at`) / retention (terminal statuses); this guard
 * aborts the underlying BACKEND multipart upload before the row is deleted, so
 * a session's already-uploaded parts don't leak. On S3 an initiated-but-not-
 * completed multipart keeps its parts billable and invisible to normal listing
 * until an explicit AbortMultipartUpload — reaping only the row would strand
 * them, with `backend_upload_id` (the sole pointer) gone.
 *
 *  - `completed`: the multipart was already finalized into a real object.
 *    Confirm the row, always. A backend that is handed the upload's key
 *    (`setUploadKey`, S3) ended its multipart with the completion, so it is not
 *    called. One that keeps the chunks itself (local) may still hold some it
 *    could not remove: it is asked to, and a refusal is no veto.
 *  - no `backend_upload_id`, or an adapter without `abortChunkedUpload`:
 *    nothing to abort. Confirm.
 *  - otherwise (in_progress / failed / expired with a backend upload): abort
 *    the backend multipart, re-seeding the S3 `uploadId → key` map from the row
 *    first (a cold sweep lacks the live in-process map; a no-op for adapters
 *    that don't track keys, e.g. local). Confirm on success; VETO on failure
 *    so the row — the only pointer to the leaked multipart — is retried.
 */
export function createUploadSessionReapGuard(
  getStorage: () => IStorageService | null | undefined,
  logger: AttachmentLifecycleLogger,
): (object: string, rows: Array<Record<string, unknown>>) => Promise<Array<string | number>> {
  return async (_object, rows) => {
    const confirmed: Array<string | number> = [];
    const storage = getStorage();
    for (const row of rows) {
      const id = row?.id as string | number | undefined;
      if (id === undefined || id === null) continue;

      const backendId = typeof row.backend_upload_id === 'string' ? row.backend_upload_id : '';
      // Nothing to abort → just reap the row: no backend multipart, or an
      // adapter that can't abort.
      if (!backendId || !storage || typeof storage.abortChunkedUpload !== 'function') {
        confirmed.push(id);
        continue;
      }
      const inner: any = typeof (storage as any).getInner === 'function' ? (storage as any).getInner() : storage;
      if (row.status === 'completed') {
        confirmed.push(id);
        if (typeof inner?.setUploadKey === 'function') continue;
        try {
          await storage.abortChunkedUpload(backendId);
        } catch (err) {
          logger.warn(
            `[storage] reap guard: the leftover chunks of completed sys_upload_session ${id} could not be removed ` +
              `(${(err as Error)?.message ?? err}); its row is reaped, so remove them by hand`,
          );
        }
        continue;
      }

      try {
        // A cold sweep runs long after the live session, so the S3 adapter's
        // in-process `uploadId → key` map (populated by `setUploadKey` during
        // upload) is empty — re-seed it from the row so the abort can resolve
        // the S3 key. `setUploadKey` is S3-specific and off the IStorageService
        // contract; the inner adapter is reached directly (the swappable proxy
        // forwards it too); a no-op for `local`.
        if (typeof row.key === 'string' && row.key && typeof inner?.setUploadKey === 'function') {
          inner.setUploadKey(backendId, row.key);
        }
        await storage.abortChunkedUpload(backendId);
        confirmed.push(id);
      } catch (err) {
        logger.warn(
          `[storage] reap guard: multipart abort failed for sys_upload_session ${id} (${(err as Error)?.message ?? err}); retrying next sweep`,
        );
        // veto — keep the row so `backend_upload_id` survives for the retry.
      }
    }
    return confirmed;
  };
}
