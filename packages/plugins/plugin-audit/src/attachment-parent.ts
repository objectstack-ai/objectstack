// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46129] The record a file is on. A comment thread may hang off a
 * `sys_attachment` row; who moderates it, whether the object allows comments,
 * and where its notice leads are all the RECORD's to answer.
 */

/** A file on a record. */
export const ATTACHMENT_OBJECT = 'sys_attachment';

/**
 * The record the attachment `attachmentId` is on, read as the system, or `null`
 * when the attachment is gone or names no record. A failed read throws.
 */
export async function attachmentParentOf(
  engine: { findOne(object: string, options?: any): Promise<any> },
  attachmentId: string,
): Promise<{ object: string; recordId: string } | null> {
  const row = await engine.findOne(ATTACHMENT_OBJECT, {
    where: { id: attachmentId },
    fields: ['parent_object', 'parent_id'],
    context: { isSystem: true },
  });
  const object = row?.parent_object;
  const recordId = row?.parent_id;
  if (typeof object !== 'string' || !object || recordId == null || recordId === '') return null;
  return { object, recordId: String(recordId) };
}
