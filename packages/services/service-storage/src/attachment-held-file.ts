// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Which attachments name this file?" — the ONE definition, for every rule that
 * asks whether a file is still in use or who may read it.
 *
 * Two kinds of row name a file on the attachments surface:
 *
 *  - a `sys_attachment` row, whose `file_id` is the attachment's current file;
 *  - a `sys_attachment_version` row, whose `file_id` is the file of one version,
 *    old versions included.
 *
 * ⛔ No other module of this package queries either object by `file_id`: a rule
 * that asks one kind and forgets the other deletes a file somebody can still
 * open, or refuses one they may read. `attachment-held-file.pin.test.ts` fails
 * on a new query of that shape.
 *
 * ADR-0104 D3: one file, one owning record, one access rule. Beside the rows
 * above, a record field can hold a file (the `ref_*` ownership columns on
 * `sys_file`); `findFileHolder` in `attachment-lifecycle.ts` is the union of
 * both surfaces. {@link isHeldByAttachment} is the attachments half alone, asked
 * by the doors that hand a file to a field, before they do:
 *
 *  - a record write naming the file in a file field
 *    (`file-reference-lifecycle.ts`) gives the field its own copy, as it does
 *    for a file another field owns, and its claim never takes the attached
 *    file itself;
 *  - the claim verb, `IFieldFileService.claimFiles` (`field-file-service.ts`),
 *    and the seed verb that claims through it, refuse with the envelope they
 *    answer for a file another field owns.
 *
 * So at those doors a file an attachment holds, as its current file or as an
 * old version, keeps the attachment's read rule, and a field that names it owns
 * bytes of its own.
 *
 * A failed read is not an answer: every function here throws, and the caller's
 * door fails the way a failed read fails there, never as "not held". The one
 * exception is a version table that is not there ({@link findAttachmentVersions}).
 */

import { isMissingTableError } from '@objectstack/types';

/** The object whose rows name the files an attachment has had. */
export const ATTACHMENT_VERSION_OBJECT = 'sys_attachment_version';

/** The slice of the data engine the definition reads through. */
export interface AttachmentHoldersEngine {
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>> | null | undefined>;
  /** An object's definition, when the engine can give it. */
  getObject?(name: string): unknown;
}

/** The slice {@link isHeldByAttachment} reads through. */
export interface AttachmentHeldFileEngine extends AttachmentHoldersEngine {
  getObject(name: string): unknown;
}

/** Which kind of row on the attachments surface names a file. */
export type AttachmentSurfaceHolder = 'attachment' | 'attachment-version';

/** A record an attachment is on. */
export interface AttachmentParent {
  object: string;
  id: string;
}

/** Bookkeeping read: every row, whoever's, in whichever organization. */
const SYSTEM_READ_CTX = { isSystem: true } as const;

/** Attachment ids per read when version rows are followed to their attachments. */
const ATTACHMENT_ID_BATCH = 200;

/**
 * Read version rows. Where the object is not registered, or its table was not
 * created yet (a deployment that upgraded and has not synced its schema), no
 * version was ever written, so the answer is no rows and every rule answers
 * what it answered before versions existed. Any other failure throws.
 */
export async function findAttachmentVersions(
  engine: AttachmentHoldersEngine,
  query: Record<string, unknown>,
): Promise<Array<Record<string, unknown>>> {
  if (typeof engine.getObject === 'function' && !engine.getObject(ATTACHMENT_VERSION_OBJECT)) return [];
  try {
    const rows = await engine.find(ATTACHMENT_VERSION_OBJECT, { context: { ...SYSTEM_READ_CTX }, ...query });
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (isMissingTableError(err, ATTACHMENT_VERSION_OBJECT)) return [];
    throw err;
  }
}

/** One id by equality, several by `$in`. */
function fileIdFilter(fileIds: readonly string[]): unknown {
  return fileIds.length === 1 ? fileIds[0] : { $in: [...fileIds] };
}

/** The kind of row that names `fileId`, or `null`. Asks version rows only when no attachment row does. */
export async function findAttachmentSurfaceHolder(
  engine: AttachmentHoldersEngine,
  fileId: string,
): Promise<AttachmentSurfaceHolder | null> {
  const attached = await engine.find('sys_attachment', {
    where: { file_id: fileId },
    fields: ['id'],
    limit: 1,
    context: { ...SYSTEM_READ_CTX },
  });
  if (attached?.length) return 'attachment';
  const versions = await findAttachmentVersions(engine, { where: { file_id: fileId }, fields: ['id'], limit: 1 });
  return versions.length > 0 ? 'attachment-version' : null;
}

/**
 * True when an attachment holds `fileId`, as its current file or as a version.
 *
 * A kernel that never registered `sys_attachment` has no attachment to hold
 * anything, so it answers false.
 */
export async function isHeldByAttachment(engine: AttachmentHeldFileEngine, fileId: string): Promise<boolean> {
  if (!engine.getObject('sys_attachment')) return false;
  return (await findAttachmentSurfaceHolder(engine, String(fileId))) !== null;
}

/**
 * {@link findAttachmentSurfaceHolder} for many files: the ones some attachment
 * names. At most one read of each object, and none for an empty list.
 */
export async function findFilesNamedByAttachments(
  engine: AttachmentHoldersEngine,
  fileIds: readonly string[],
): Promise<Set<string>> {
  const named = new Set<string>();
  if (fileIds.length === 0) return named;
  const collect = (rows: Array<Record<string, unknown>> | null | undefined) => {
    for (const row of rows ?? []) if (row?.file_id != null) named.add(String(row.file_id));
  };
  collect(await engine.find('sys_attachment', {
    where: { file_id: { $in: [...fileIds] } },
    context: { ...SYSTEM_READ_CTX },
  }));
  const rest = fileIds.filter((id) => !named.has(id));
  if (rest.length > 0) collect(await findAttachmentVersions(engine, { where: { file_id: { $in: rest } }, fields: ['file_id'] }));
  return named;
}

/**
 * The records each file is attached to: the parents of the attachments that
 * name it, and of the attachments one of whose versions names it. Each parent
 * once per file; a file with none is absent from the map.
 *
 * `limit` bounds each read by `file_id`. A version row whose attachment is gone
 * names no parent.
 *
 * The version rows are joined to their attachments here and not by the engine:
 * `attachment_id` is a plain id, not a lookup, so there is no relation to expand.
 */
export async function findAttachmentParentsOfFiles(
  engine: AttachmentHoldersEngine,
  fileIds: readonly string[],
  options: { limit?: number; context?: unknown } = {},
): Promise<Map<string, AttachmentParent[]>> {
  const parents = new Map<string, AttachmentParent[]>();
  if (fileIds.length === 0) return parents;
  const context = options.context ?? { ...SYSTEM_READ_CTX };
  const bound = options.limit === undefined ? {} : { limit: options.limit };
  const add = (fileId: unknown, attachment: Record<string, unknown> | undefined) => {
    const object = attachment?.parent_object;
    const id = attachment?.parent_id;
    if (fileId == null || fileId === '' || typeof object !== 'string' || !object) return;
    if (id === undefined || id === null || id === '') return;
    const key = String(fileId);
    const list = parents.get(key) ?? [];
    if (!list.some((p) => p.object === object && p.id === String(id))) list.push({ object, id: String(id) });
    parents.set(key, list);
  };

  const attached = await engine.find('sys_attachment', {
    where: { file_id: fileIdFilter(fileIds) },
    fields: ['file_id', 'parent_object', 'parent_id'],
    ...bound,
    context,
  });
  // One file asked by equality: the rows are that file's, whatever they carry.
  for (const row of attached ?? []) add(fileIds.length === 1 ? fileIds[0] : row?.file_id, row);

  const versions = await findAttachmentVersions(engine, {
    where: { file_id: fileIdFilter(fileIds) },
    fields: ['file_id', 'attachment_id'],
    ...bound,
    context,
  });
  const attachmentIds = [...new Set(versions.map((v) => v.attachment_id).filter((id) => id != null && id !== '').map(String))];
  const byId = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < attachmentIds.length; i += ATTACHMENT_ID_BATCH) {
    const batch = attachmentIds.slice(i, i + ATTACHMENT_ID_BATCH);
    const rows = await engine.find('sys_attachment', {
      where: { id: { $in: batch } },
      fields: ['id', 'parent_object', 'parent_id'],
      limit: batch.length,
      context,
    });
    for (const row of rows ?? []) byId.set(String(row.id), row);
  }
  for (const version of versions) add(version.file_id, byId.get(String(version.attachment_id)));
  return parents;
}
