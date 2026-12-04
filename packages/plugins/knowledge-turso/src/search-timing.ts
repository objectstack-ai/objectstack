// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What one `search` call of this store spent waiting and on the database,
 * for the knowledge service's per-search timing line
 * (`@objectstack/service-knowledge`, `knowledge-search-timing.ts`): the
 * queue wait (from the moment the call enqueues its work on the client's
 * queue to the moment that work starts, summed over its queue entries) and
 * its database requests (count and summed time).
 *
 * Published once per `search` call, when it ends, as `{ queueWaitMs,
 * statements, statementMs }` — numbers only, never a statement, an argument
 * or a row — on the Node diagnostics channel {@link SEARCH_TIMING_CHANNEL}.
 * The service subscribes; it credits the message to the search it awaits
 * from its own async context, so no id crosses `AdapterSearchOptions` and the
 * adapter contract gains no field. While nobody subscribes, a search records
 * and publishes nothing, and a request passes straight through.
 *
 * A call is told apart from the store's other work by an
 * `AsyncLocalStorage` scope around `search` alone: a write, a build, a
 * record sync or `indexStatus` runs outside it and is never counted, even
 * when it is queued behind or between a search's entries. The queue itself
 * (`reader-writer-queue.ts`) knows nothing of timing; only the work a search
 * hands it is wrapped, so the wait counts until the section is admitted.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import type { Client, Transaction } from '@libsql/client';

/**
 * The channel name, spelled as the knowledge service spells its
 * `ADAPTER_SEARCH_TIMING_CHANNEL`; this package's tests pin the two together
 * through the real service.
 */
export const SEARCH_TIMING_CHANNEL = 'objectstack:knowledge-adapter:search-timing';

const published = channel(SEARCH_TIMING_CHANNEL);

/** What one `search` call has spent so far. */
interface SearchSpend {
  queueWaitMs: number;
  statements: number;
  statementMs: number;
}

const searches = new AsyncLocalStorage<SearchSpend>();

const now = (): number => performance.now();

/** Run one `search` call, publishing what it spent when it ends, answered or thrown. */
export async function timedSearch<T>(work: () => Promise<T>): Promise<T> {
  if (!published.hasSubscribers) return work();
  const spend: SearchSpend = { queueWaitMs: 0, statements: 0, statementMs: 0 };
  try {
    return await searches.run(spend, work);
  } finally {
    published.publish({ ...spend });
  }
}

/**
 * `work` as the queue should run it: inside a search, the time from now (the
 * enqueue) to the moment the queue starts it is added to that search's wait.
 */
export function timedQueueEntry<T>(work: () => Promise<T>): () => Promise<T> {
  const spend = searches.getStore();
  if (spend === undefined) return work;
  const enqueued = now();
  return () => {
    spend.queueWaitMs += now() - enqueued;
    return work();
  };
}

/**
 * A view of `client` whose every request — `execute`, `batch`, opening a
 * transaction, and a transaction's `execute`, `batch`, `commit` and
 * `rollback` (the requests `boundedClient` bounds) — made inside a search is
 * counted and timed for it. Outside a search a request is the client's own
 * call, unwrapped (a transaction opened outside one is the client's own
 * too). Everything else is the client's.
 */
export function timedClient(client: Client): Client {
  const timed = <T extends object>(target: T, methods: readonly string[], wrap?: (answered: unknown) => unknown): T =>
    new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(t);
        if (typeof key !== 'string' || !methods.includes(key)) return fn;
        return (...args: unknown[]) => {
          const spend = searches.getStore();
          if (spend === undefined) return fn(...args);
          const started = now();
          const settle = (): void => {
            spend.statements += 1;
            spend.statementMs += now() - started;
          };
          return (fn(...args) as Promise<unknown>).then(
            (value) => {
              settle();
              return wrap !== undefined && key === 'transaction' ? wrap(value) : value;
            },
            (err: unknown) => {
              settle();
              throw err;
            },
          );
        };
      },
    });
  return timed(client, ['execute', 'batch', 'transaction'], (tx) =>
    timed(tx as Transaction, ['execute', 'batch', 'commit', 'rollback']),
  );
}
