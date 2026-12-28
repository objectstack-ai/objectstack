// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Upload new version": the caller's own pending upload becomes the next
 * version of an attachment. The `sys_attachment` row keeps its id, uploader,
 * time and parent and moves to the new file; a `sys_attachment_version` row
 * holds the file it named before.
 *
 * `FileAttachmentService.uploadNewVersionAs` judges the upload and the caller,
 * then calls {@link writeNewVersion}, which writes.
 *
 * ## The order of the writes is what keeps files, not a transaction
 *
 * A hosted database may have no transactions (ADR-0119 D1: the engine then runs
 * the unit without one), so each write leaves a state no file is lost from:
 *
 *  1. the row of the file the attachment names now, when it has none. It holds
 *     that file from here on. ⛔ Never taken back when a later write fails: a
 *     second upload may already count on it;
 *  2. the row of the new version, with the next number. The unique index on
 *     (attachment, number) refuses the second of two uploads that chose the same;
 *  3. the commit of the upload;
 *  4. the attachment moves, only while it still names the file AND the version
 *     number that were read. The number is asked too because an attachment can
 *     come back to a file it had before; it never comes back to a number.
 *
 * After a failure the attachment is read again first. If it names the new
 * version, step 4 landed and its answer was lost, so the call succeeded.
 * Otherwise the row of step 2 is removed and the upload is `pending` again, so
 * the same upload can be completed again.
 *
 * ## Numbers go up and are never reused, and one may be skipped
 *
 * A process that dies between steps 2 and 4 leaves a row numbered above the
 * attachment's own version. Such a row was never a version. An upload that finds
 * one cannot tell it from one still being written, so it takes the number after
 * it: whichever moves the attachment first wins, and the other is refused at
 * step 4. The winner removes the rows it passed.
 */

import { randomUUID } from 'node:crypto';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { RegisteredErrorCode } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { recordNotFoundError } from '@objectstack/core';
import { isUniqueViolationError } from '@objectstack/types';
import type { FileAttachmentEngine } from './file-attachment-service.js';
import { ATTACHMENT_VERSION_OBJECT, findAttachmentVersions } from './attachment-held-file.js';
import { clearTombstone, findFileHolder, tombstoneOrphanedFiles, type AttachmentLifecycleLogger } from './attachment-lifecycle.js';
import { deleteVersionRowsOf, pruneVersionRows } from './attachment-version-rows.js';
import type { FileRecord, StorageMetadataStore, StorageWriteContext } from './metadata-store.js';

/** Another change got ahead of this call: the attachment names another file by now, or another upload took the next number. */
export const ATTACHMENT_VERSION_CHANGED: RegisteredErrorCode = 'ATTACHMENT_VERSION_CHANGED';

/** What the caller asks: their upload, the attachment it is a version of, and the file they last saw there. */
export interface UploadNewVersionInput {
  /** The `sys_file` id the upload-start door returned to the caller. */
  fileId: string;
  /** The `sys_attachment` row the upload is the next version of. */
  attachmentId: string;
  /** What changed, in the caller's words. */
  note?: string;
  /** The file the caller last saw as the current one; another one by now is refused. */
  expectedFileId?: string;
  /** The ETag the client reports for the uploaded bytes, stored on the file as the commit door stores it. */
  eTag?: string;
}

/** The new version. */
export interface UploadedNewVersion {
  fileId: string;
  attachmentId: string;
  versionNumber: number;
}

/** Longest `note`, as `sys_attachment_version.note` and the completion request declare it. */
export const MAX_VERSION_NOTE_LENGTH = 1024;

/** An attachment as stored. */
type AttachmentRow = Record<string, unknown>;

/** What {@link writeNewVersion} writes through, and as whom. */
export interface NewVersionWrite {
  engine: FileAttachmentEngine;
  store: StorageMetadataStore;
  logger: AttachmentLifecycleLogger;
  caller: ExecutionContext;
  /** The attachment, read as the system after the caller was found to read it. */
  attachment: AttachmentRow;
  /** The caller's upload, found fit to attach. */
  file: FileRecord;
  /** The organization the upload is committed in. */
  fileContext: StorageWriteContext;
  note?: string;
  eTag?: string;
}

/** Thrown inside the unit when another upload got there first. Never leaves this module. */
class AttachmentMovedOn extends Error {}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The version an attachment is at. One with no number has a single version, the first. */
function currentNumberOf(attachment: AttachmentRow): number {
  return attachment.version_number == null ? 1 : Number(attachment.version_number);
}

/** The attachment as stored, whoever asks; `null` when it is gone. */
export async function readStoredAttachment(engine: FileAttachmentEngine, id: string): Promise<AttachmentRow | null> {
  return ((await engine.findOne('sys_attachment', { where: { id }, context: { isSystem: true } })) as AttachmentRow | null) ?? null;
}

/** `409`: the attachment is at another file than the caller, or this call, saw, or another upload took the next number first. */
export function attachmentChangedError(attachment: AttachmentRow): Error & { code: string; status: number } {
  return Object.assign(
    new Error(
      'Another change to this attachment got ahead of your upload. ' +
        `It is at version ${currentNumberOf(attachment)}, and yours did not replace it. Your upload is kept. ` +
        'Look at the current version, then complete the upload again.',
    ),
    { code: ATTACHMENT_VERSION_CHANGED, status: 409 },
  );
}

/**
 * Run `work` in one engine transaction when the engine offers one, telling it
 * whether this call owns that transaction (`false` when it joined a caller's,
 * and on an engine with none).
 */
export async function runInOneUnit(
  engine: FileAttachmentEngine & Partial<Pick<IObjectQLEngine, 'transaction'>>,
  context: Record<string, unknown>,
  work: (context: Record<string, unknown>, owned: boolean) => Promise<void>,
): Promise<void> {
  if (typeof engine.transaction !== 'function') {
    await work(context, false);
    return;
  }
  await engine.transaction((trxCtx, info) => work(trxCtx as Record<string, unknown>, info?.owned === true), context);
}

/** What the version rows of an attachment say about the next write. */
interface NumberingPlan {
  /** The number for the row of the current file, or `null` when a row names it already. */
  currentRow: number | null;
  next: number;
  /** Rows above the attachment's version: uploads that never finished, or have not yet. */
  unfinished: string[];
}

function planNumbers(attachment: AttachmentRow, rows: ReadonlyArray<Record<string, unknown>>): NumberingPlan {
  const current = currentNumberOf(attachment);
  const top = Math.max(0, ...rows.map((row) => Number(row.version_number)));
  // The row of the attachment's own number, or, where the attachment was
  // pointed at another file by hand, whichever row names that file.
  const naming = rows.filter((row) => String(row.file_id) === String(attachment.file_id));
  const own = naming.find((row) => Number(row.version_number) === current) ?? naming[0];
  const taken = rows.some((row) => Number(row.version_number) === current);
  const currentRow = own ? null : taken ? top + 1 : current;
  return {
    currentRow,
    next: Math.max(top, currentRow ?? 0, current) + 1,
    unfinished: rows.filter((row) => row !== own && Number(row.version_number) > current).map((row) => String(row.id)),
  };
}

/**
 * Write the new version (see the module header for the order), then remove the
 * rows past the limit. Refuses `409` when another upload got there first and
 * `404` when the attachment is gone; either way the upload stays `pending`.
 */
export async function writeNewVersion(write: NewVersionWrite): Promise<UploadedNewVersion> {
  const { engine, store, logger, caller, attachment, file, fileContext } = write;
  const attachmentId = String(attachment.id);
  // As the system, credited to the caller, in the attachment's organization:
  // the caller needs no edit grant, as the uploader needs none to rename.
  const systemContext = {
    isSystem: true,
    attributedUserId: caller.userId,
    ...(nonEmpty(attachment.organization_id) ? { tenantId: attachment.organization_id } : {}),
  };
  const plan = planNumbers(
    attachment,
    await findAttachmentVersions(engine, {
      where: { attachment_id: attachmentId },
      fields: ['id', 'version_number', 'file_id'],
    }),
  );
  const versionNumber = plan.next;
  const rowId = randomUUID();

  const insertRow = async (row: Record<string, unknown>, context: Record<string, unknown>) => {
    try {
      await engine.insert(ATTACHMENT_VERSION_OBJECT, { attachment_id: attachmentId, ...row }, { context: context as ExecutionContext });
    } catch (err) {
      if (isUniqueViolationError(err)) throw new AttachmentMovedOn();
      throw err;
    }
  };

  let owned = false;
  let commitTried = false;
  try {
    await runInOneUnit(engine, systemContext, async (context, ownsUnit) => {
      owned = ownsUnit;
      if (plan.currentRow !== null) {
        await insertRow(
          {
            id: randomUUID(),
            version_number: plan.currentRow,
            file_id: attachment.file_id,
            file_name: attachment.file_name,
            mime_type: attachment.mime_type,
            size: attachment.size,
            uploaded_by: attachment.uploaded_by,
            created_at: attachment.created_at,
          },
          context,
        );
        // A direct write of `file_id` may have moved the attachment off this
        // file before the row was there to hold it, and released it. The row
        // holds it now and is never taken back, so the file is kept.
        await clearTombstone({ update: (object, data, options) => engine.update(object, data, { ...options, context }) }, String(attachment.file_id));
      }
      await insertRow(
        {
          id: rowId,
          version_number: versionNumber,
          file_id: file.id,
          file_name: file.name,
          mime_type: file.mime_type,
          size: file.size,
          uploaded_by: caller.userId,
          ...(nonEmpty(write.note) ? { note: write.note } : {}),
        },
        context,
      );
      commitTried = true;
      const committed = await store.updateFile(
        file.id,
        { status: 'committed', ...(write.eTag !== undefined ? { etag: write.eTag } : {}) },
        fileContext,
      );
      if (!committed) throw new Error(`uploadNewVersionAs: the sys_file row ${file.id} was gone before it could be committed`);
      const moved: unknown = await engine.update(
        'sys_attachment',
        {
          file_id: file.id,
          file_name: file.name,
          mime_type: file.mime_type,
          size: file.size,
          version_number: versionNumber,
        },
        {
          where: { id: attachmentId, file_id: attachment.file_id, version_number: attachment.version_number ?? null },
          multi: true,
          context: context as ExecutionContext,
        },
      );
      // A predicate update answers the matched-row count (`IDataEngine.update`).
      if (typeof moved !== 'number') {
        throw new Error('uploadNewVersionAs: the conditional update of the attachment did not answer a row count');
      }
      if (moved === 0) throw new AttachmentMovedOn();
    });
  } catch (err) {
    let landed = false;
    if (!owned) landed = await undoUnfinished(write, { rowId, versionNumber, commitTried });
    if (!landed) {
      if (!(err instanceof AttachmentMovedOn)) throw err;
      const now = await readStoredAttachment(engine, attachmentId);
      throw now ? attachmentChangedError(now) : recordNotFoundError('sys_attachment', attachmentId, caller);
    }
  }

  await pruneVersionRows(engine, logger, attachment, { current: versionNumber, unfinished: plan.unfinished });
  return { fileId: file.id, attachmentId, versionNumber };
}

/**
 * Take back what a failed call wrote outside a transaction it owns, and answer
 * whether the new version stands after all.
 *
 * It removes only what it read to be unused. When a read or a write of it fails
 * it stops: a row left behind keeps its file, and the next upload passes it.
 */
async function undoUnfinished(
  { engine, store, logger, attachment, file, fileContext }: NewVersionWrite,
  call: { rowId: string; versionNumber: number; commitTried: boolean },
): Promise<boolean> {
  const attachmentId = String(attachment.id);
  try {
    const now = await readStoredAttachment(engine, attachmentId);
    if (now && now.file_id === file.id && currentNumberOf(now) === call.versionNumber) return true;
    if (now) {
      await engine.delete(ATTACHMENT_VERSION_OBJECT, {
        // A predicate, not a by-id delete: a winner may have removed the row, and
        // a by-id delete of a row that is gone throws.
        where: { id: { $in: [call.rowId] } },
        multi: true,
        context: { isSystem: true, ...(nonEmpty(attachment.organization_id) ? { tenantId: attachment.organization_id } : {}) },
      });
    } else {
      // Deleted meanwhile: rows written after that delete go too.
      await tombstoneOrphanedFiles(
        engine,
        logger,
        (await deleteVersionRowsOf(engine, logger, attachment)).filter((id) => id !== file.id),
      );
    }
    // `pending` again, unless a second completion of the same upload holds it.
    if (call.commitTried && (await findFileHolder(engine, file.id, file as unknown as Record<string, unknown>)) === null) {
      await store.updateFile(file.id, { status: 'pending', deleted_at: null }, fileContext);
    }
  } catch (err) {
    logger.warn(
      `[storage] new attachment version: a refused upload to ${attachmentId} was not taken back completely ` +
        `(${(err as Error)?.message ?? err}). The attachment is unchanged. The version row ${call.rowId}, if it is still ` +
        `there, keeps the file ${file.id} until the next new version or the delete of the attachment.`,
    );
  }
  return false;
}
