// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A change that ends access withdraws again after its commit.
 *
 * ## The invariant
 *
 * The hooks that follow a change to a rule, its people or its records withdraw
 * the grants the change ends in the write that makes it, inside its
 * transaction, so the two commit together. The state everybody else reads, and
 * writes grants from, is the committed one, so the same hook runs once more
 * after the commit, outside every transaction, on that state.
 *
 * A write with no unit of work around it has committed before its `after*`
 * hook runs, so its one run is already the run after the commit and nothing is
 * repeated.
 *
 * Where a grant to a business unit is one row (`unit-row-storage.ts`), a write
 * of a rule always has a transaction, and then its pass runs after the commit
 * alone (`SharingRuleService.passFollowsCommit`). Only the rows that name a unit
 * go in the write itself; a rule for people withdraws after it, as a rule write
 * with no transaction does.
 *
 * The one exception is the engine's own (`runAwaitedAfterOpenUnitsCommit` in
 * objectql's `unit-detach.ts`): a transaction opened on the driver directly,
 * whose end the engine is never told of, and one the engine opened whose
 * handle was passed on from another async context. Neither gives a commit to
 * wait for here: either nothing is repeated, or the repeat runs where it is,
 * before that commit.
 * An update with a savepoint of its own in such a transaction repeats when the
 * savepoint ends, and is not kept waiting for it: the transaction around it is
 * still open, and on SQLite it holds the only connection.
 *
 * The repeat is awaited by whoever opened the transaction, and dropped when it
 * rolls back. It cannot fail the write any more, so what it cannot do it
 * reports itself, at `error` ({@link reportError}).
 */

import { inSeparateTransaction, openTransactionKind } from '@objectstack/objectql';
import type { OptionalSharingLogger } from './logger-shapes.js';

/** The engine face that runs work after the open unit of work commits (`ObjectQL.runAwaitedAfterOpenUnitsCommit`). */
export interface AfterCommitEngine {
  runAwaitedAfterOpenUnitsCommit(body: () => Promise<void>): Promise<void>;
  runOutsideOpenUnits?<T>(body: () => T): T;
}

/** The hook context fields read here: the engine's scratch object of one caller write. */
interface DispatchedHookContext {
  dispatch?: { scope?: unknown };
}

/** A sink that has an `error` channel beside the guaranteed `warn` one. */
interface ErrorSink {
  warn: (msg: string, meta?: Record<string, any>) => void;
  error?: (msg: string, meta?: Record<string, any>) => void;
}

/** Report at `error`, or at `warn` where the host's logger has no such channel. */
export function reportError(logger: OptionalSharingLogger | undefined, message: string, meta: Record<string, unknown>): void {
  const sink = logger as ErrorSink | undefined;
  if (typeof sink?.error === 'function') sink.error(message, meta);
  else sink?.warn?.(message, meta);
}

/** Does a write running now on `engine` belong to a unit of work whose commit the engine reports? */
export function awaitsCommit(engine: unknown): boolean {
  return typeof (engine as Partial<AfterCommitEngine> | undefined)?.runAwaitedAfterOpenUnitsCommit === 'function'
    && openTransactionKind(engine) !== 'none';
}

/**
 * `runAwaitedAfterOpenUnitsCommit`, except in the savepoint of an update in a transaction
 * the engine did not open: there `body` starts when the savepoint ends, and ⛔ nobody waits
 * for it. What `body` cannot do it reports itself.
 */
export async function runAfterCommit(engine: AfterCommitEngine, body: () => Promise<void>): Promise<void> {
  if (!inSeparateTransaction(engine)) { await engine.runAwaitedAfterOpenUnitsCommit(body); return; }
  // It has reported what failed, and nobody is left to hear of it here.
  const beside = (): Promise<void> => body().catch(() => undefined);
  await engine.runAwaitedAfterOpenUnitsCommit(async () => {
    void (typeof engine.runOutsideOpenUnits === 'function' ? engine.runOutsideOpenUnits(beside) : beside());
  });
}

/** The repeats one caller write has waiting, by key, on the engine's scratch object of that write. */
const waitingRepeats = new WeakMap<object, Map<string, Set<string>>>();

/**
 * Run `repeat` once the unit of work open now commits; nothing when none is
 * open ({@link awaitsCommit}).
 *
 * A predicate write dispatches its hooks once per row, all in its one unit of
 * work, sharing one `ctx.dispatch.scope`. The rows that ask for the same
 * repeat (`key`) share it, their `subjects` (users, record ids) gathered into
 * the one set it is handed. Two writes never share one, so two transactions
 * never do. A context with no scope repeats by itself.
 */
export async function repeatAfterCommit(
  engine: unknown,
  hookCtx: unknown,
  key: string,
  subjects: Iterable<string>,
  repeat: (subjects: ReadonlySet<string>) => Promise<void>,
): Promise<void> {
  if (!awaitsCommit(engine)) return;
  const scope = (hookCtx as DispatchedHookContext | undefined)?.dispatch?.scope;
  const waiting: Map<string, Set<string>> | null =
    scope !== null && typeof scope === 'object' ? waitingRepeats.get(scope) ?? new Map() : null;
  if (waiting) waitingRepeats.set(scope as object, waiting);
  const joined = waiting?.get(key);
  if (joined) {
    for (const subject of subjects) joined.add(subject);
    return;
  }
  const gathered = new Set(subjects);
  waiting?.set(key, gathered);
  await runAfterCommit(engine as AfterCommitEngine, async () => {
    // Off the list before it runs: a row dispatched from here on asks for its own.
    if (waiting?.get(key) === gathered) waiting.delete(key);
    await repeat(gathered);
  });
}
