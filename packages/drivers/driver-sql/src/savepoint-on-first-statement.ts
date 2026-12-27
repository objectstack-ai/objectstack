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

/** A handle's nested form: run `body` in a savepoint, `config` is knex's own plus {@link LateSavepoint}. */
export type Nest = (body: (nested: Knex.Transaction) => Promise<unknown>, config?: unknown) => Promise<unknown>;

/**
 * What a caller of a handle's `transaction(body, config)` passes to have the
 * savepoint opened by the body's first statement. knex, and a driver that does
 * not know it, open the savepoint at once. `runInSavepoint` of
 * `@objectstack/objectql` passes it.
 */
export interface LateSavepoint { readonly onFirstStatement?: boolean }

type Sends = Record<'query' | 'stream', (...sent: unknown[]) => Promise<unknown>>;

interface KnexParts { client: Sends; context: { client: unknown; transaction: Nest } }

/**
 * A handle for the savepoint that `open` opens, once, on the transaction `trx`.
 * `nest` is what a savepoint inside it goes through; `ended` says whether it is over.
 */
export function handleBeforeSavepoint(
  trx: Knex.Transaction,
  open: () => Promise<Knex.Transaction>,
  nest: Nest,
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
    commit: (value?: unknown) => open().then((savepoint) => savepoint.commit(value)),
    rollback: (error?: unknown) => open().then((savepoint) => savepoint.rollback(error)),
    isCompleted: () => ended() || trx.isCompleted(),
  }) as unknown as Knex.Transaction;
}
