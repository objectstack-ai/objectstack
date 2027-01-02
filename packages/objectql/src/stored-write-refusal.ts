// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusal of a write that is stored, held back until the write is complete.
 *
 * A hook body's change to `ctx.result` that cannot be carried back fails the
 * hook's operation (`packages/runtime/src/sandbox/body-runner.ts`), and so does
 * an answer of the wrong shape that the `after*` hooks of an update or a delete
 * left (`verb-hook-result-shape.ts`, {@link refuseUnanswerableWrite}). Where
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
 * The one that carries the mark: `sayStoredWrite` says "stored" in the error
 * exactly when no transaction is open, and the raiser marks it then
 * (`stored-write-said.ts`). One reading for both raisers, so what the caller is
 * told and what the engine does cannot disagree. Every other error, and the
 * refusal of a write that can still roll back, leaves the hook chain at once.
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
import { messagesFor, objectLabelOf } from './closed-state-lock.js';
import type { OperationContext } from './engine-top-level.js';
import { sayStoredWrite } from './stored-write-said.js';

/**
 * The mark on such a refusal, holding the hook context it was raised on. Set
 * here for the engine's own and by `packages/runtime/src/sandbox/stored-write-mark.ts`
 * for the sandbox's, and read again by `storedWriteOf` (`@objectstack/types`)
 * for the actions door and the import. Each spells the same registered symbol.
 */
const STORED_WRITE_REFUSAL = Symbol.for('objectstack.storedWriteRefusal');

/**
 * The write event each operation dispatches once its rows are stored, if any.
 * Every operation the engine runs is named, so a new one does not compile until
 * it is. A permanent delete by id runs as `purge` (`recycle-bin/purge.ts`) and
 * dispatches what any delete does; purging or emptying the recycle bin, the
 * other two acts of that name, dispatch no hook of their own. `restore` names
 * none here: a throw from its `afterRestore` undoes the restore, over two
 * datasources too, so no refusal of it is about a stored write.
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

/** The write in flight was rolled back after all: a refusal it had put down says "stored", so it is not thrown. */
export function withdrawStoredWriteRefusal(): void {
  const write = inFlight.getStore();
  if (write) write.refusal = undefined;
}

/** The engine members {@link refuseUnanswerableWrite} reads: the engine itself, and what an end user's sentence is worded from. */
type AnsweringHost = Parameters<typeof objectLabelOf>[0] & Parameters<typeof messagesFor>[0] & { readonly facade: unknown };

/**
 * Refuse, with `err`, the answer that the `after*` hooks left on `context`,
 * because the operation cannot give it.
 *
 * A write that can still roll back is refused here and now, and its rows go with
 * it. One that is stored is told so and is finished first, like every refusal of
 * a stored write: this returns, with `answer.engine` (what the engine had put on
 * `context.result` before the hooks) back in its place for whatever still reads
 * it, and the error leaves at the outermost exit.
 *
 * `answer.stored` is the caller's word that the write happened: `false` where
 * the driver's own answer was already off its contract or says that no row was
 * written, of which nobody can say that it is stored.
 */
export function refuseUnanswerableWrite(
  host: AnsweringHost,
  err: Error,
  context: HookContext,
  answer: { readonly engine: unknown; readonly stored: boolean },
  caller: Parameters<typeof messagesFor>[2],
): void {
  const said = answer.stored && sayStoredWrite(err, host.facade, context as { transaction?: unknown }, () => {
    const messages = messagesFor(host, context.object, caller);
    return { locale: messages?.locale, translate: messages?.translate, label: objectLabelOf(host, context.object, messages) };
  });
  if (said) Object.defineProperty(err, STORED_WRITE_REFUSAL, { value: context, configurable: true });
  if (!putDownStoredWriteRefusal(err, context.event, context)) throw err;
  context.result = answer.engine;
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
