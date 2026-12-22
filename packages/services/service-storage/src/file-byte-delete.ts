// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one place a `sys_file`'s bytes are deleted.
 *
 * A file can have a second object in storage besides its own key: the PDF copy
 * the preview door makes of an Office file ({@link previewDerivedKey}). That
 * copy has no `sys_file` row, so nothing that walks rows (the retention sweep,
 * the stranded-orphan inventory, `verifyFileReferences`) can ever find it. It
 * lives exactly as long as its source only because every site that deletes a
 * source's bytes deletes the copy too, here. A bare `storage.delete(row.key)`
 * anywhere else in this package leaves the copy behind for good, and
 * `file-byte-delete.pin.test.ts` fails on one.
 *
 * ## Order and failure
 *
 * The source first. A failed source delete is thrown, exactly as the bare call
 * threw it, so each caller keeps its own answer to that (the reap guard vetoes
 * the row and retries next sweep; a refused upload keeps its pending row for
 * the pending-upload retention). The copy is not touched then, so the retry
 * that deletes the source deletes the copy with it.
 *
 * Then the copy. Most files were never previewed and have none; both shipped
 * adapters answer a delete of a missing key as done. A failed copy delete is
 * logged and swallowed: it never keeps the source alive, and it never keeps
 * the row. Keeping a tombstoned row whose source bytes are already gone, only
 * to retry the copy, would let a holder that appears before the next sweep
 * un-tombstone a file with no bytes. The copy left behind has no source row,
 * and {@link reconcilePreviewCopies} lists it for an operator.
 */

import type { IStorageService } from '@objectstack/spec/contracts';
import { previewDerivedKey } from './preview-door.js';

/** The file whose bytes go: its id (the copy's key is derived from it) and its storage key. */
export interface FileBytesToDelete {
  id: string | number;
  key: string;
}

/** Where the warning for a copy that could not be deleted goes. */
export interface FileByteDeleteLogger {
  warn(message: string): void;
}

/**
 * Delete a file's bytes and its derived preview PDF.
 *
 * @throws whatever the source delete throws; the copy's failure is logged, never thrown.
 */
export async function deleteFileBytes(
  storage: Pick<IStorageService, 'delete'>,
  file: FileBytesToDelete,
  logger: FileByteDeleteLogger,
): Promise<void> {
  await storage.delete(file.key);
  await deletePreviewCopy(storage, file.id, logger);
}

/**
 * Delete the preview PDF copy of a file whose bytes are gone: after the source
 * above, and by a conversion that stored its copy once the source had been
 * deleted (objectstack#42570). Never throws: a failure is logged.
 */
export async function deletePreviewCopy(
  storage: Pick<IStorageService, 'delete'>,
  fileId: string | number,
  logger: FileByteDeleteLogger,
): Promise<void> {
  const derived = previewDerivedKey(String(fileId));
  try {
    await storage.delete(derived);
  } catch (err) {
    logger.warn(
      `[storage] the bytes of sys_file ${fileId} were deleted, but its preview PDF copy ${derived} could not be ` +
        `(${(err as Error)?.message ?? err}). The copy has no row of its own and nothing retries it; ` +
        'reconcilePreviewCopies lists it, and it is deleted by hand.',
    );
  }
}
