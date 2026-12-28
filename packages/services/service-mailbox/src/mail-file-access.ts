// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may take a copy of a message's files: the `IFileAccessDelegate` answers
 * of the kernel service `mailbox`, which `sys_mail_message` names in
 * `fileAccessDelegate`.
 *
 * Reading them follows the message ({@link mayReadMailFiles}). Where an
 * organization keeps people who only view a record from downloading its files,
 * the storage service also asks {@link mailDownloadBasis}: a mail is about the
 * records it is linked to, so whoever may edit one of those downloads, and it
 * is their own to its mailbox's owner and to a mailbox administrator, who hold
 * the original. A mail no record matched has only those two.
 */

import {
  MAILBOX_ADMIN_CAPABILITY,
  MAILBOX_OBJECT,
  MAIL_ASSOCIATION_OBJECT,
  MAIL_GATE_SCAN_LIMIT,
  MAIL_MESSAGE_OBJECT,
  callerHolds,
  idOf,
  parseAssociatedRecord,
  type MailGateEngine,
  type MailReadMiddlewareCtx,
} from './mail-read-visibility.js';

const SYSTEM_CTX = { isSystem: true } as const;

/** Whether the caller reads this message: their own read of it, behind the message read gate. */
export async function mayReadMailFiles(
  engine: Pick<MailGateEngine, 'find'>,
  messageId: string,
  context: unknown,
): Promise<boolean> {
  if (!messageId || !context) return false;
  try {
    const rows = await engine.find(MAIL_MESSAGE_OBJECT, { where: { id: messageId }, fields: ['id'], limit: 1, context });
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** The records a message is linked to, and whether it is the caller's own. A failed read throws. */
export async function mailDownloadBasis(
  engine: Pick<MailGateEngine, 'find'>,
  messageId: string,
  context: unknown,
): Promise<{ own: boolean; records: Array<{ object: string; recordId: string }> }> {
  const caller = (context ?? undefined) as MailReadMiddlewareCtx['context'];
  if (callerHolds(caller, MAILBOX_ADMIN_CAPABILITY)) return { own: true, records: [] };
  const userId = idOf(caller?.userId);
  if (userId !== null) {
    const [message] = await engine.find(MAIL_MESSAGE_OBJECT, {
      where: { id: messageId },
      fields: ['mailbox_id'],
      limit: 1,
      context: { ...SYSTEM_CTX },
    });
    const mailboxId = idOf(message?.mailbox_id);
    if (mailboxId !== null) {
      const owned = await engine.find(MAILBOX_OBJECT, {
        where: { id: mailboxId, owner_user_id: userId },
        fields: ['id'],
        limit: 1,
        context: { ...SYSTEM_CTX },
      });
      if (owned.length > 0) return { own: true, records: [] };
    }
  }
  const links = await engine.find(MAIL_ASSOCIATION_OBJECT, {
    where: { mail_message_id: messageId },
    fields: ['object_name', 'record_id'],
    limit: MAIL_GATE_SCAN_LIMIT,
    context: { ...SYSTEM_CTX },
  });
  return { own: false, records: links.map(parseAssociatedRecord).filter((record) => record !== null) };
}
