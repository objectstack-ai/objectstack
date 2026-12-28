// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createContext } from 'react';
import { RECORD_ATTACHMENT_PARAM, RECORD_COMMENT_PARAM, RECORD_COMMENTS_PARAM } from '../urlParams.js';

/** The attachments tab, by its `?tab=` value on an authored strip and its `?related=` one on the default page. */
export const ATTACHMENTS_TAB = 'attachments';

/**
 * The file a record page's address names (`?attachment=`, objectstack#46129):
 * a comment notice's link. The record page reads it; the record's attachments
 * panel, wherever the page draws it, opens the file with its comments at the
 * thread and comment the link names.
 */
export interface AttachmentLink {
  attachmentId: string;
  /** The thread, by its top-level comment's id. */
  threadId: string | null;
  /** The comment in it to scroll to. */
  commentId: string | null;
  /** The reader closed the file: the address stops naming it. */
  onClosed: () => void;
}

export const AttachmentLinkContext = createContext<AttachmentLink | null>(null);

/** One record, as {@link RecordNotEditableContext} names it. */
export const recordRef = (objectName: string, recordId: string): string => JSON.stringify([objectName, recordId]);

/**
 * The record the page knows its reader may not edit, from the answer its own
 * Edit button waits for; `null` while there is none. The attachments panel
 * offers no upload there. The page's answer only: the panel asks for none.
 */
export const RecordNotEditableContext = createContext<string | null>(null);

/** Take the named file, and the thread of it, out of an address; whether there was one. */
export function dropAttachmentLinkParams(params: URLSearchParams): boolean {
  if (!params.has(RECORD_ATTACHMENT_PARAM)) return false;
  for (const name of [RECORD_ATTACHMENT_PARAM, RECORD_COMMENTS_PARAM, RECORD_COMMENT_PARAM]) params.delete(name);
  return true;
}
