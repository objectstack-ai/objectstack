// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { AttachmentLifecycleEngine, AttachmentLifecycleLogger } from './attachment-lifecycle.js';
import { ATTACHMENT_VERSION_OBJECT, findAttachmentVersions } from './attachment-held-file.js';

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
    const organizationId = attachment.organization_id;
    await engine.delete(ATTACHMENT_VERSION_OBJECT, {
      where: { attachment_id: attachmentId },
      multi: true,
      context: typeof organizationId === 'string' && organizationId !== ''
        ? { isSystem: true, tenantId: organizationId }
        : { isSystem: true },
    });
  } catch (err) {
    logger.warn(
      `[storage] attachment lifecycle: could not delete the version rows of the deleted attachment ${attachmentId} ` +
        `(${(err as Error)?.message ?? err}). Each row left keeps its file in storage; \`os storage orphans\` counts them.`,
    );
  }
  return [...fileIds];
}
