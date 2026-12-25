// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An error about a write says that the write is stored, where that is so.
 *
 * Two raisers ask, and both ask here, so they cannot come to say two things:
 * the sandbox, whose body changed `ctx.result` in a way that cannot be carried
 * back (`packages/runtime/src/sandbox/hook-result-stored.ts`), and the engine,
 * whose `after*` hooks left an answer the operation cannot give
 * (`refuseUnanswerableWrite`, `stored-write-refusal.ts`).
 *
 * Whether the write is stored is read off the transaction, not off the hooks.
 * The write door opens a unit for every hook that can abort
 * (`opensAfterAbortUnit`), joins the one a caller holds, and dispatches `after*`
 * hooks inside it, so an open one is what `openTransactionKind` finds here. None
 * open means the row is already committed. One open means that whoever opened it
 * decides, so nothing is said.
 *
 * Nothing is said either where the engine's own answer names no written row: an
 * update by id that the driver answers with `null`, a delete with `false`. The
 * row went away between the engine's read and its statement. A `null` can also
 * mean that the update moved the row out of the caller's reach. The answer does
 * not tell the two apart, and a caller told of a write that did not happen
 * would lose it.
 *
 * Where it is stored the error says so twice: in its `message`, for a caller in
 * process and for the log, and in its `userMessage`, the one text of an
 * unexpected error the HTTP doors answer with (`mapDataError`,
 * `@objectstack/types`). Code and status stay as they are. The raiser marks it
 * as well, so that the engine finishes the stored write before the error leaves
 * (`stored-write-refusal.ts`).
 */

import { renderOperationMessage, type RenderOperationMessageOptions } from '@objectstack/spec/system';
import type { HookContext } from '@objectstack/spec/data';
import { storedHookRow } from './hook-stored-row.js';
import { openTransactionKind } from './open-transaction.js';

/** The write events: how each is named, the sentence its caller reads, and the engine's answer that names no written row. A read stores nothing. */
const WRITES: Readonly<Record<string, { stored: string; messageKey: string; none?: null | false }>> = {
  afterInsert: { stored: 'insert of OBJECT is stored', messageKey: 'record_saved_unanswered' },
  afterUpdate: { stored: 'update of OBJECT is stored', messageKey: 'record_saved_unanswered', none: null },
  afterDelete: { stored: 'delete of OBJECT is done', messageKey: 'record_deleted_unanswered', none: false },
};

/** What the sentence for the end user is written with. `label` never is the object's API name, which no user knows. */
export interface StoredWriteWords extends RenderOperationMessageOptions {
  label?: string;
}

/**
 * Say on `err` that the write `context` belongs to is stored, where that is so.
 * `words` is asked only then. Answers whether it said it, and the raiser then
 * marks `err`.
 */
export function sayStoredWrite(
  err: Error,
  engine: unknown,
  context: { readonly event?: unknown; readonly object?: unknown; readonly transaction?: unknown },
  words: () => StoredWriteWords,
): boolean {
  const event = String(context.event);
  const write = Object.prototype.hasOwnProperty.call(WRITES, event) ? WRITES[event] : undefined;
  if (!write || openTransactionKind(engine, context.transaction) !== 'none') return false;
  if (write.none !== undefined && storedHookRow(context as HookContext).result === write.none) return false;
  // Double quotes: a quoted 'object' beside a "not" reads as an unknown object
  // to the data door's message heuristic, which answers it 404.
  err.message += ` The ${write.stored.replace('OBJECT', () => `"${String(context.object)}"`)}: do not send it again.`;
  const { label, ...render } = words();
  (err as { userMessage?: string }).userMessage = renderOperationMessage(
    label === undefined ? { messageKey: `${write.messageKey}_opaque` } : { messageKey: write.messageKey, params: { object: label } },
    render,
  );
  return true;
}
