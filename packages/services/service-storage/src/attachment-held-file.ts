// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Does an attachment hold this file?" — asked before a record FIELD is made
 * the owner of a file, by the doors that hand a file to a field.
 *
 * ADR-0104 D3: one file, one owning record, one access rule. A file has two
 * kinds of holder — an attachment (`sys_attachment` join rows) and a record
 * field (the `ref_*` ownership columns on `sys_file`) — and at the doors
 * below a file an attachment holds keeps that holder; a field never takes it:
 *
 *  - a record write naming the file in a file field
 *    (`file-reference-lifecycle.ts`) gives the field its own copy, as it does
 *    for a file another field owns, and its claim never takes the attached
 *    file itself;
 *  - the claim verb, `IFieldFileService.claimFiles` (`field-file-service.ts`),
 *    and the seed verb that claims through it, refuse with the envelope they
 *    answer for a file another field owns.
 *
 * So at those doors a file an attachment holds keeps the attachment's read
 * rule, and a field that names it owns bytes of its own.
 *
 * Kept apart from `attachment-lifecycle.ts`, which owns the reap guard and the
 * union `findFileHolder` asks: this is the one-limb question, asked before a
 * claim, by callers that have already read the ownership columns themselves.
 */

/** The slice of the data engine the predicate reads through. */
export interface AttachmentHeldFileEngine {
  getObject(name: string): unknown;
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>> | null | undefined>;
}

/** Bookkeeping read: every join row, whoever's, in whichever organization. */
const SYSTEM_READ_CTX = { isSystem: true } as const;

/**
 * True when at least one `sys_attachment` row names `fileId`.
 *
 * A kernel that never registered `sys_attachment` has no attachment to hold
 * anything, so it answers false. A failed read is not an answer: it throws,
 * and the caller's door fails the way a failed read fails there — a write
 * refused, or a claim not made — never as "not held".
 */
export async function isHeldByAttachment(engine: AttachmentHeldFileEngine, fileId: string): Promise<boolean> {
  if (!engine.getObject('sys_attachment')) return false;
  const rows = await engine.find('sys_attachment', {
    where: { file_id: String(fileId) },
    fields: ['id'],
    limit: 1,
    context: { ...SYSTEM_READ_CTX },
  });
  return Array.isArray(rows) && rows.length > 0;
}
