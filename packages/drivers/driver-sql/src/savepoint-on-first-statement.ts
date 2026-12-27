// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46095] The handle of a savepoint that is not open yet.
 *
 * A write that a hook wants in one transaction runs every hook body in a
 * savepoint, and most bodies send nothing. Opening one for each cost two
 * statements per body and row, and knex builds a whole client and a whole
 * `knex` function for each. So such a body runs with this handle instead, and
 * the savepoint is opened when the first statement comes through it
 * (`sql-driver-savepoint-turns.ts` says when, and in which order).
 *
 * It answers as the transaction's own handle does, because that is its
 * prototype: a builder, `raw`, `schema` and the rest are made from the client
 * they are asked on, and here that is one that opens the savepoint before it
 * sends. What ends or nests the savepoint is its own.
 */

import type { Knex } from 'knex';

/** A handle's nested form: run `body` in a savepoint, `config` is knex's own. */
export type Nest = (body: (nested: Knex.Transaction) => Promise<unknown>, config?: unknown) => Promise<unknown>;

/**
 * On the handle of an open transaction or savepoint: a function that puts a new
 * savepoint into the line without opening it. `@objectstack/objectql` calls it by
 * this registered name (`open-transaction.ts`), because the engine imports no
 * driver. It answers at once, for a hook body costs no more than a few
 * microseconds: a {@link LateSavepoint}, or a promise to wait for before it is
 * asked again when other code's savepoint is open, or `undefined` where the
 * savepoint can only be had through `transaction(body)`.
 */
export const SAVEPOINT_ON_FIRST_STATEMENT: unique symbol = Symbol.for('objectstack.driver.savepointOnFirstStatement');

/** A savepoint in the line. Its first statement opens it. */
export interface LateSavepoint {
  /** Made when it is first read: a body that sends nothing needs none. */
  readonly handle: Knex.Transaction;
  /** Call the body, so that what it calls counts as inside the savepoint under any handle. */
  run<T>(body: () => T): T;
  /**
   * The body is over, with `failed.error` when it threw. Answers how the savepoint
   * ends, or `undefined` when none was opened. ⛔ Every savepoint must be ended:
   * the next one waits for it.
   */
  end(failed: { readonly error: unknown } | undefined): Promise<unknown> | undefined;
}

type Sends = Record<'query' | 'stream', (...sent: unknown[]) => Promise<unknown>>;

interface KnexParts { client: Sends; context: { client: unknown; transaction: Nest } }

/**
 * A handle for the savepoint that `open` opens, once, on the transaction `trx`.
 * `nest` and `late` are the two ways to a savepoint inside it; `ended` says whether it is over.
 */
export function handleBeforeSavepoint(
  trx: Knex.Transaction,
  open: () => Promise<Knex.Transaction>,
  nest: Nest,
  late: () => LateSavepoint | Promise<void> | undefined,
  ended: () => boolean,
): Knex.Transaction {
  const outer = trx as unknown as KnexParts;
  const client = Object.create(outer.client) as Sends & { queryBuilder(): Knex.QueryBuilder };
  for (const method of ['query', 'stream'] as const) {
    client[method] = (...sent) => open().then((savepoint) => (savepoint.client as Sends)[method](...sent));
  }
  // knex's handle is a function, and so callable with a table.
  const handle = (table: string, options?: object) => client.queryBuilder().table(table, options as never);
  Object.setPrototypeOf(handle, trx);
  return Object.assign(handle, {
    context: Object.assign(Object.create(outer.context) as KnexParts['context'], { client, transaction: nest }),
    savepoint: nest,
    [SAVEPOINT_ON_FIRST_STATEMENT]: late,
    commit: (value?: unknown) => open().then((savepoint) => savepoint.commit(value)),
    rollback: (error?: unknown) => open().then((savepoint) => savepoint.rollback(error)),
    isCompleted: () => ended() || trx.isCompleted(),
  }) as unknown as Knex.Transaction;
}
