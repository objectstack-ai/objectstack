// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { tombstoneOrphanedFiles, type AttachmentLifecycleEngine, type AttachmentLifecycleLogger } from './attachment-lifecycle.js';
import { ATTACHMENT_VERSION_OBJECT, findAttachmentVersions } from './attachment-held-file.js';

/** How many versions an attachment keeps, the current one included. The one place that says so. */
export const MAX_ATTACHMENT_VERSIONS = 100;

/** As the system, in the attachment's organization. */
function systemContextOf(attachment: Record<string, unknown>): Record<string, unknown> {
  const organizationId = attachment.organization_id;
  return typeof organizationId === 'string' && organizationId !== ''
    ? { isSystem: true, tenantId: organizationId }
    : { isSystem: true };
}

/**
 * The version rows of one attachment that was deleted go with it, as the
 * system, in the attachment's organization.
 *
 * Returns the ids of the files those rows named, each once. The caller asks of
 * each whether anything still holds it, so a file is never tombstoned on this
 * answer alone: a row that could not be deleted still holds its file.
 *
 * Best-effort, like every leg of the attachment lifecycle: the attachment is
 * already gone, and a failure here must not fail the user's delete. A version
 * row left behind keeps its file, and `os storage orphans` counts it. Running it
 * again finds no rows and does nothing.
 */
export async function deleteVersionRowsOf(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'getObject' | 'delete'>,
  logger: AttachmentLifecycleLogger,
  attachment: Record<string, unknown> | null | undefined,
): Promise<string[]> {
  if (attachment?.id === undefined || attachment.id === null || attachment.id === '') return [];
  const attachmentId = String(attachment.id);
  const fileIds = new Set<string>();
  try {
    const rows = await findAttachmentVersions(engine, {
      where: { attachment_id: attachmentId },
      fields: ['id', 'file_id'],
    });
    if (rows.length === 0) return [];
    for (const row of rows) if (row.file_id != null && row.file_id !== '') fileIds.add(String(row.file_id));
    if (typeof engine.delete !== 'function') throw new Error('the engine cannot delete rows');
    await engine.delete(ATTACHMENT_VERSION_OBJECT, {
      where: { attachment_id: attachmentId },
      multi: true,
      context: systemContextOf(attachment),
    });
  } catch (err) {
    logger.warn(
      `[storage] attachment lifecycle: could not delete the version rows of the deleted attachment ${attachmentId} ` +
        `(${(err as Error)?.message ?? err}). Each row left keeps its file in storage; \`os storage orphans\` counts them.`,
    );
  }
  return [...fileIds];
}

/**
 * After a new version stands: remove the rows an unfinished upload left
 * (`unfinished`), then the oldest versions past {@link MAX_ATTACHMENT_VERSIONS},
 * never the `current` one, and tombstone every file nothing else holds.
 *
 * Best-effort: the new version is stored, so a failure here must not fail the
 * upload. The next new version asks again.
 */
export async function pruneVersionRows(
  engine: Pick<AttachmentLifecycleEngine, 'find' | 'findOne' | 'getObject' | 'update' | 'delete'>,
  logger: AttachmentLifecycleLogger,
  attachment: Record<string, unknown>,
  keep: { current: number; unfinished: readonly string[] },
): Promise<void> {
  const attachmentId = String(attachment.id);
  try {
    const rows = await findAttachmentVersions(engine, {
      where: { attachment_id: attachmentId },
      fields: ['id', 'version_number', 'file_id'],
    });
    const unfinished = new Set(keep.unfinished);
    const versions = rows
      .filter((row) => !unfinished.has(String(row.id)))
      .sort((a, b) => Number(a.version_number) - Number(b.version_number));
    const oldest = versions
      .slice(0, Math.max(0, versions.length - MAX_ATTACHMENT_VERSIONS))
      .filter((row) => Number(row.version_number) !== keep.current);
    const doomed = [...rows.filter((row) => unfinished.has(String(row.id))), ...oldest];
    if (doomed.length === 0) return;
    if (typeof engine.delete !== 'function') throw new Error('the engine cannot delete rows');
    await engine.delete(ATTACHMENT_VERSION_OBJECT, {
      where: { id: { $in: doomed.map((row) => String(row.id)) } },
      multi: true,
      context: systemContextOf(attachment),
    });
    await tombstoneOrphanedFiles(engine, logger, [...new Set(doomed.map((row) => String(row.file_id)))]);
  } catch (err) {
    logger.warn(
      `[storage] attachment lifecycle: could not remove the oldest versions of the attachment ${attachmentId} ` +
        `(${(err as Error)?.message ?? err}). They are kept; the next new version removes them.`,
    );
  }
}
