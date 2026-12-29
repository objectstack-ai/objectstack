// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46621] The runs that the rows of one write leave for its end, and the rule
 * by which they take turns.
 *
 * A record-change flow that waits for an outside service held every row behind
 * it: 55 rows and a call of one second took a minute. The runs of one object
 * and one event now take turns (`runInTurns`, `@objectstack/core`): one works,
 * and the next goes on while it waits outside.
 *
 * With a unit of work open they already wait in one list for its commit
 * (`unit-detach.ts`). With none, each ran inside the hook dispatch of its row,
 * where no two can meet. So the write door gathers them here, by the context
 * its row was dispatched with, and runs them after the last row's handlers.
 * The context is the key because it cannot leak: a write that a handler makes
 * has contexts of its own, and its runs end before it answers, as before.
 */

import { AsyncResource } from 'node:async_hooks';
import { runInTurns, storedHookRow, type TurnRun } from '@objectstack/core';

/** The hook context a run was dispatched from, as far as its place among other runs depends on it. */
export interface RunDispatch {
  object?: string;
  event?: string;
  input?: { id?: unknown };
  result?: unknown;
  previous?: unknown;
}

/**
 * How many runs of one group may be begun and not ended. While they wait they
 * hold no database connection, so the pool does not set this number: it is what
 * one bulk write may ask of an outside service at once.
 */
const RUNS_BEGUN_AT_ONCE = 10;

/** `run`, placed by the object, the event and the record `dispatch` names. Without a dispatch it runs alone. */
export function turnRunOf(dispatch: RunDispatch | undefined, run: TurnRun['run']): TurnRun {
  if (!dispatch?.object || !dispatch.event) return { run };
  const { result, previous } = storedHookRow(dispatch as Parameters<typeof storedHookRow>[0]) as { result?: { id?: unknown }; previous?: { id?: unknown } };
  return { group: `${dispatch.event} ${dispatch.object}`, lane: result?.id ?? previous?.id ?? dispatch.input?.id, run };
}

/** Run what a write's rows left, and wait for it. */
export function drainRuns(runs: readonly TurnRun[]): Promise<void> {
  return runInTurns(runs, RUNS_BEGUN_AT_ONCE);
}

const rowsOpen = new WeakMap<object, TurnRun[]>();

/** Leave `body` for after the last row, if the write that dispatched `dispatch` gathers. */
export function leaveForLastRow(dispatch: RunDispatch | undefined, body: () => Promise<void>): boolean {
  const runs = dispatch && rowsOpen.get(dispatch);
  if (!runs) return false;
  // Bound to the dispatch's async context, as the runs a unit's commit releases are.
  runs.push(turnRunOf(dispatch, AsyncResource.bind((inTurn: Parameters<TurnRun['run']>[0]) => inTurn(body))));
  return true;
}

/**
 * Dispatch the `after*` handlers of a write's rows, then run what they left.
 * Inside a transaction (`openTransactionKind`) nothing is gathered:
 * a unit this engine opened has its own list, and one opened on the driver has
 * an end the engine is never told, so its runs stay where the event fires.
 *
 * A handler that throws ends the write, not the runs of the rows before it:
 * those rows are stored.
 */
export async function withRowRuns(contexts: readonly object[], inTransaction: boolean, dispatchRows: () => Promise<void>): Promise<void> {
  if (contexts.length < 2 || inTransaction) return dispatchRows();
  const runs: TurnRun[] = [];
  for (const context of contexts) rowsOpen.set(context, runs);
  try {
    await dispatchRows();
  } finally {
    for (const context of contexts) rowsOpen.delete(context);
    await drainRuns(runs);
  }
}
