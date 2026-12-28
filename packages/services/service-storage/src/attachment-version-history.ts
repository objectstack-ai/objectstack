// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The versions of one attachment, as its readers see them, and the contract of
 * the two verbs behind the version doors (`attachment-version-routes.ts`).
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { FileAttachmentEngine } from './file-attachment-service.js';
import { findAttachmentVersions } from './attachment-held-file.js';
import { currentNumberOf, currentRowOf, type UploadedNewVersion } from './attachment-new-version.js';

/** One version of an attachment. */
export interface AttachmentVersionEntry {
  versionNumber: number;
  /** The version the attachment is at. Exactly one entry is. */
  current: boolean;
  /** The file doors serve it, by the attachment's own read rule. */
  fileId: string;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  uploadedBy: string | null;
  /** The uploader's name, when the caller may read it. */
  uploadedByName?: string;
  uploadedAt: string | null;
  note: string | null;
}

/** Which version to bring back. */
export interface RestoreAttachmentVersionInput {
  attachmentId: string;
  versionNumber: number;
  /** What to say about it. Without one the new version says which it was restored from. */
  note?: string;
  /** The file the caller last saw as the current one; another one by now is refused. */
  expectedFileId?: string;
}

/** The history of an attachment for a signed-in user, on the `file-attachments` service. */
export interface ICallerAttachmentVersionService {
  /**
   * The versions, newest first. An attachment the caller cannot read answers as
   * an id that names none (`RECORD_NOT_FOUND` / `404`).
   */
  listAttachmentVersionsAs(attachmentId: string, context: ExecutionContext): Promise<AttachmentVersionEntry[]>;
  /**
   * Make an old version the current one again, as a new version that names the
   * same file: no file is copied and no version is removed for it, the limit on
   * their number aside. Whoever may upload a new version may restore one, with
   * the same refusals.
   *
   * A number the list does not show answers `RECORD_NOT_FOUND` / `404`, the
   * current version `RESOURCE_CONFLICT` / `409`, and an attachment that is at
   * another file than `expectedFileId`, or that another change moved first,
   * `ATTACHMENT_VERSION_CHANGED` / `409`.
   */
  restoreAttachmentVersionAs(input: RestoreAttachmentVersionInput, context: ExecutionContext): Promise<UploadedNewVersion>;
}

const text = (value: unknown): string | null => (value == null || value === '' ? null : String(value));

/** A version row, or an attachment that is its own only version, as an entry. */
function entryOf(row: Record<string, unknown>, versionNumber: number, current: boolean): AttachmentVersionEntry {
  return {
    versionNumber,
    current,
    fileId: String(row.file_id),
    fileName: text(row.file_name),
    mimeType: text(row.mime_type),
    size: row.size == null ? null : Number(row.size),
    uploadedBy: text(row.uploaded_by),
    uploadedAt: row.created_at instanceof Date ? row.created_at.toISOString() : text(row.created_at),
    note: text(row.note),
  };
}

/**
 * The versions of `attachment` (as stored, and found readable by `caller`),
 * newest first.
 *
 * An attachment with no version number is its own only version. A row 1 beside
 * it was left by a first upload that failed, and says nothing more. Rows above
 * the attachment's number are uploads that never finished, so they are no
 * versions. An old version whose file is not `committed` cannot be opened and is
 * left out.
 */
export async function readAttachmentVersions(
  engine: FileAttachmentEngine,
  attachment: Record<string, unknown>,
  caller: ExecutionContext,
): Promise<AttachmentVersionEntry[]> {
  const number = currentNumberOf(attachment);
  const rows = attachment.version_number == null
    ? []
    : (await findAttachmentVersions(engine, { where: { attachment_id: String(attachment.id) } }))
        .filter((row) => Number(row.version_number) <= number);
  const own = currentRowOf(attachment, rows);
  const old = rows.filter((row) => row !== own);
  const open = await committedFiles(engine, old.map((row) => String(row.file_id)));
  const entries = old
    .filter((row) => open.has(String(row.file_id)))
    .map((row) => entryOf(row, Number(row.version_number), false));
  if (own) {
    // A rename is written to the attachment alone.
    entries.push({ ...entryOf(own, Number(own.version_number), true), fileName: text(attachment.file_name) });
  } else {
    // No row names the current file: the attachment was pointed at it by hand.
    // It has the attachment's number, or the one after when a row has that.
    const taken = rows.some((row) => Number(row.version_number) === number);
    entries.push(entryOf(attachment, taken ? number + 1 : number, true));
  }
  entries.sort((a, b) => b.versionNumber - a.versionNumber);
  await addUploaderNames(engine, entries, caller);
  return entries;
}

async function committedFiles(engine: FileAttachmentEngine, fileIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(fileIds)];
  if (ids.length === 0) return new Set();
  const files = await engine.find('sys_file', {
    where: { id: { $in: ids }, status: 'committed' },
    fields: ['id'],
    limit: ids.length,
    context: { isSystem: true },
  });
  return new Set((files ?? []).map((file: Record<string, unknown>) => String(file.id)));
}

/** Names read as the caller, so a reader without a right to users gets the ids alone. */
async function addUploaderNames(engine: FileAttachmentEngine, entries: AttachmentVersionEntry[], caller: ExecutionContext): Promise<void> {
  const ids = [...new Set(entries.flatMap((entry) => entry.uploadedBy ?? []))];
  if (ids.length === 0) return;
  let users: Array<Record<string, unknown>>;
  try {
    users = await engine.find('sys_user', { where: { id: { $in: ids } }, fields: ['id', 'name'], limit: ids.length }, { context: caller });
  } catch {
    return; // refused, or no user object here: the history is complete without names
  }
  const names = new Map((users ?? []).map((user) => [String(user.id), text(user.name)]));
  for (const entry of entries) {
    const name = entry.uploadedBy ? names.get(entry.uploadedBy) : null;
    if (name) entry.uploadedByName = name;
  }
}
