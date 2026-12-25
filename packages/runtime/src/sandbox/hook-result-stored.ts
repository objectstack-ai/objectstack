// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the caller of a write is told when an `after*` hook's change to
 * `ctx.result` cannot be carried back: whether the write is stored.
 *
 * The caller gets an error either way. Where the write's unit rolls back, that
 * is the whole story. Where nothing can take the write back, the record is there
 * and a caller who sends the write again makes it twice, so the error says so:
 * in its `message` for a caller in process and for the log, and in its
 * `userMessage`, the one text of an unexpected error the HTTP doors answer with
 * (`mapDataError`, `@objectstack/types`). Code and status stay as they are.
 *
 * Whether the write is stored is read off the transaction, not off the hooks.
 * The write door opens a unit for every hook that can abort
 * (`opensAfterAbortUnit`, `@objectstack/objectql`), joins the one a caller
 * holds, and dispatches `after*` hooks inside it, so an open one is what
 * `openTransactionKind` finds here. None open means the row is already
 * committed. One open means that whoever opened it decides, so nothing is said.
 *
 * An error that says so is marked as well (`stored-write-mark.ts`), so that the
 * engine finishes the stored write before the error leaves.
 */

import { openTransactionKind } from '@objectstack/objectql';
import { readItemTranslation, renderOperationMessage } from '@objectstack/spec/system';
import { negotiatedLocale, type HookRefusalI18nService, type HookRefusalI18nSource } from './hook-refusal-catalogue.js';
import { markStoredWriteRefusal } from './stored-write-mark.js';

/** The write events: how each is named, and the sentence its caller reads. A read stores nothing. */
const WRITES: Readonly<Record<string, { stored: string; messageKey: string }>> = {
  afterInsert: { stored: 'insert of OBJECT is stored', messageKey: 'record_saved_unanswered' },
  afterUpdate: { stored: 'update of OBJECT is stored', messageKey: 'record_saved_unanswered' },
  afterDelete: { stored: 'delete of OBJECT is done', messageKey: 'record_deleted_unanswered' },
};

interface StoredWriteContext {
  event?: unknown;
  object?: unknown;
  transaction?: unknown;
  session?: { locale?: unknown };
}

/** Say on `err` that the write `engineCtx` belongs to is stored, where that is so. */
export function sayWriteIsStored(
  err: Error,
  engineCtx: StoredWriteContext,
  opts: { ql: unknown; i18n?: HookRefusalI18nSource },
): void {
  const event = String(engineCtx.event);
  const write = Object.prototype.hasOwnProperty.call(WRITES, event) ? WRITES[event] : undefined;
  if (!write || openTransactionKind(opts.ql, engineCtx.transaction) !== 'none') return;
  markStoredWriteRefusal(err, engineCtx);
  const object = String(engineCtx.object);
  // Double quotes: a quoted 'object' beside a "not" reads as an unknown object
  // to the data door's message heuristic, which answers it 404.
  err.message += ` The ${write.stored.replace('OBJECT', () => `"${object}"`)}: do not send it again.`;

  const locale = typeof engineCtx.session?.locale === 'string' ? engineCtx.session.locale : undefined;
  let service: HookRefusalI18nService | undefined;
  try {
    service = opts.i18n?.();
  } catch {
    service = undefined;
  }
  const label = objectLabel(opts.ql, object, locale, service);
  const translate = service && ((key: string, l: string) => service.t(key, l));
  (err as { userMessage?: string }).userMessage = renderOperationMessage(
    label === undefined ? { messageKey: `${write.messageKey}_opaque` } : { messageKey: write.messageKey, params: { object: label } },
    { locale, translate },
  );
}

/** The object's label in `locale`, else the one it declares. Never its API name, which no user knows. */
function objectLabel(ql: unknown, object: string, locale: string | undefined, service: HookRefusalI18nService | undefined): string | undefined {
  try {
    const translated = locale && service
      ? readItemTranslation(service, `objects.${object}.label`, negotiatedLocale(service, locale), undefined)
      : undefined;
    const label = translated ?? (ql as { getSchema?: (name: string) => { label?: unknown } | undefined } | undefined)?.getSchema?.(object)?.label;
    return typeof label === 'string' && label.trim() !== '' ? label.trim() : undefined;
  } catch {
    return undefined;
  }
}
