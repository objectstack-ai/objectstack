// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45662] A long transaction on SQLite lets the rest of the process run.
 *
 * SQLite answers inside the process, before the event loop turns. A save of
 * 500 lines was therefore one block of work: for its whole length the server
 * read no request, answered no health check and closed connections it had left
 * silent. Now a statement of an open transaction waits for one turn of the
 * event loop when the process has worked for {@link TURN_BUDGET_MS} without
 * one. A short request never waits.
 *
 * The transaction stays one: it keeps its connection, and SQLite has only one
 * here, so a request that needs the database still waits for the save to end.
 *
 * Only statements inside a transaction wait. Outside one the connection goes
 * back to the pool after each statement, and what runs there is short.
 *
 * ⛔ What runs in a transaction must not wait for a database read that a caller
 * outside it started: that read waits for the connection the transaction
 * holds. `openTransactionKind` (`@objectstack/objectql`) tells a shared read
 * which of the two it is asked by.
 */

import type { Knex } from 'knex';

/** How long the process may work through the statements of a transaction before the event loop gets a turn. */
export const TURN_BUDGET_MS = 25;

type Send = (connection: unknown, query: unknown, ...rest: unknown[]) => Promise<unknown>;

/** What the handles of one transaction share: the turn its next statements wait for. */
export interface EventLoopTurn { waits?: Promise<void> }

const turns = new WeakMap<object, EventLoopTurn>();

/** When the work without a turn began; `undefined` when the event loop has turned since. */
let workingSince: number | undefined;

function overBudget(): boolean {
  if (workingSince !== undefined) return performance.now() - workingSince >= TURN_BUDGET_MS;
  workingSince = performance.now();
  setImmediate(() => { workingSince = undefined; });
  return false;
}

/** Make the statements of `trx` leave the event loop its turns. A savepoint shares the `turn` of its transaction. */
export function leaveEventLoopTurns(trx: Knex.Transaction, turn: EventLoopTurn): void {
  const client = trx.client as Record<'query' | 'stream', Send> & { dialect?: unknown };
  // The dialect of `better-sqlite3` and of the wasm driver too.
  if (client.dialect !== 'sqlite3') return;
  turns.set(trx, turn);
  for (const method of ['query', 'stream'] as const) {
    const send = client[method];
    client[method] = (connection, query, ...rest) => {
      // knex sends its own steps as a bare string, and calls the transaction over as soon as it has sent COMMIT.
      if (typeof query === 'string') return send(connection, query, ...rest);
      if (turn.waits === undefined) {
        if (!overBudget()) return send(connection, query, ...rest);
        turn.waits = new Promise<void>((resolve) => { setImmediate(resolve); }).then(() => { turn.waits = undefined; });
      }
      // One promise for all of them, so they go out in the order they were made.
      return turn.waits.then(() => send(connection, query, ...rest));
    };
  }
}

/**
 * Given when the statements already made on `trx` have gone out; `undefined`
 * when none waits. A COMMIT, a ROLLBACK and both ends of a savepoint wait for
 * it: a statement made before one of them must not come after it.
 */
export function statementsGone(trx: unknown): Promise<void> | undefined {
  return turns.get(trx as object)?.waits;
}
