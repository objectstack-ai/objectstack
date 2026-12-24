// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusal of a write that is stored, held back until the write is complete.
 *
 * A hook body's change to `ctx.result` that cannot be carried back fails the
 * hook's operation (`packages/runtime/src/sandbox/body-runner.ts`). Where
 * nothing rolls the write back, its rows are stored, and a stored write owes
 * what follows it: the later hooks on the event, the other rows of the batch,
 * the roll-up recompute, the realtime event, the release of secret handles, and
 * what the middleware does after the write. So `triggerHooks` puts such a
 * refusal down ({@link putDownStoredWriteRefusal}) and goes on, and the error
 * leaves at the outermost exit of the operation, when all of that has run
 * ({@link settlingStoredWrite}, around the middleware chain). That is one place
 * for insert, update and delete, by id, for good, in a batch and by predicate.
 * `SummaryRecomputeError` is thrown late for the same reason.
 *
 * ## Which refusal
 *
 * The one the sandbox marked: it says "stored" in the error exactly when no
 * transaction is open (`hook-result-stored.ts`), and puts the mark on it then.
 * One reading, so what the caller is told and what the engine does cannot
 * disagree. Every other error, and the refusal of a write that can still roll
 * back, leaves the hook chain at once.
 *
 * ## Which error wins
 *
 * The first refusal put down. It says that the write is stored, and the caller
 * has an answer without the hook's change under any other: a later refusal in
 * the same write says the same, a later hook's own error does not say it, and a
 * `SummaryRecomputeError` is answered as a success by the doors. What it
 * displaces is logged.
 *
 * ## Whose refusal
 *
 * Its mark holds the context of the hook that raised it, so only that hook's
 * own operation puts it down. A write a hook makes through `ctx.api` is an
 * operation of its own, and throws to the hook. If the hook lets it leave, it
 * stops the outer operation as any error does, and there the sentence for the
 * end user goes ({@link nestedRefusal}): it speaks of the inner write, and the
 * outer caller would read it as an answer about their own.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { HookContext } from '@objectstack/spec/data';
import type { Logger } from '@objectstack/spec/contracts';
import type { OperationContext } from './engine-top-level.js';

/**
 * The mark on such a refusal, holding the hook context it was raised on. Set by
 * `packages/runtime/src/sandbox/stored-write-mark.ts` and read again by the
 * actions door (`actions-door-answer.ts`, `@objectstack/types`), which spell the
 * same registered symbol.
 */
const STORED_WRITE_REFUSAL = Symbol.for('objectstack.storedWriteRefusal');

/**
 * The write event each operation dispatches once its rows are stored, if any.
 * Every operation the engine runs is named, so a new one does not compile until
 * it is. A permanent delete by id runs as `purge` (`recycle-bin/purge.ts`) and
 * dispatches what any delete does; purging or emptying the recycle bin, the
 * other two acts of that name, and `restore` dispatch no hook of their own.
 */
const AFTER_EVENT: Readonly<Record<OperationContext['operation'], string | undefined>> = {
  insert: 'afterInsert',
  update: 'afterUpdate',
  delete: 'afterDelete',
  purge: 'afterDelete',
  restore: undefined,
  find: undefined,
  findOne: undefined,
  count: undefined,
  aggregate: undefined,
};

interface StoredWrite {
  readonly object: string;
  readonly event: string;
  /** The first refusal put down: what the caller is answered with. */
  refusal?: unknown;
}

/** The write in flight. A nested write runs under its own, so neither sees the other's. */
const inFlight = new AsyncLocalStorage<StoredWrite>();

function markedContext(err: unknown): unknown {
  return typeof err === 'object' && err !== null ? (err as Record<symbol, unknown>)[STORED_WRITE_REFUSAL] : undefined;
}

/** Put `err` down until the write in flight is complete, when it is that write's own refusal. `false`: throw it now. */
export function putDownStoredWriteRefusal(err: unknown, event: string, context: HookContext): boolean {
  const write = inFlight.getStore();
  if (!write || markedContext(err) !== context || write.event !== event || write.object !== context.object) return false;
  write.refusal ??= err;
  return true;
}

/** Run `operation` to its end, then throw what a hook of it had put down. */
export async function settlingStoredWrite(
  operation: Pick<OperationContext, 'object' | 'operation'>,
  run: () => Promise<void>,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  const event = AFTER_EVENT[operation.operation];
  const write: StoredWrite | undefined = event ? { object: operation.object, event } : undefined;
  try {
    await (write ? inFlight.run(write, run) : run());
  } catch (err) {
    if (!write?.refusal) throw nestedRefusal(err);
    logger.warn('[hook] a stored write failed again after a hook\'s change to its result was refused; the caller is told of the refusal', {
      object: operation.object,
      operation: operation.operation,
      error: (err as Error | undefined)?.message ?? String(err),
    });
  }
  if (write?.refusal) throw write.refusal;
}

/** `err` as it leaves an operation it is not about: a write's refusal keeps its message, and loses the sentence addressed to that write's own caller. */
function nestedRefusal(err: unknown): unknown {
  if (markedContext(err) === undefined) return err;
  Reflect.deleteProperty(err as object, STORED_WRITE_REFUSAL);
  Reflect.deleteProperty(err as object, 'userMessage');
  return err;
}
