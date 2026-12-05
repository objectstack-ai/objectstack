// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The in-process queue of one libSQL client, shared by every adapter on it: a
 * reader–writer discipline.
 *
 * - `exclusive` work — anything that writes, opens a transaction or runs DDL:
 *   a record sync, a build step, a generation switch, a drop, the store's
 *   readiness, a table's one-time keyword index — runs alone. It waits for the
 *   work in flight to end, and nothing else starts until it ends.
 * - `shared` work — pure reads in autocommit statements, none of which holds a
 *   connection across an await: a search's statement block, the generation
 *   and legacy-table reads, `indexStatus`, a document listing — runs beside
 *   other shared work, at most {@link MAX_SHARED_PER_CLIENT} at a time, so a
 *   burst of searches never opens unbounded requests to a remote database.
 *
 * Work is admitted in the order it arrives: shared work that arrives after
 * waiting exclusive work starts after it, so a writer is never starved by a
 * stream of reads, and a read is never overtaken by a later write.
 *
 * Why the exclusive side exists (the guarantee the single queue kept, and
 * this one keeps): a transaction holds its connection across awaits, and a
 * second writer on another connection of the same process would wait in
 * SQLite's busy handler — synchronously, on the thread the holder needs to
 * commit — and a single-connection client (`:memory:`) refuses any call while
 * a transaction holds its connection. So no in-process read or write overlaps
 * an in-process write transaction. Other processes are kept apart by SQLite's
 * own lock and the busy timeout.
 *
 * Reads beside reads need no such care, on any URL. On a local `file:` or
 * `:memory:` client each statement is one synchronous call on a pooled
 * connection, returned before the caller sees it again, and a shared section
 * opens no transaction, so two shared sections only interleave between whole
 * statements; a file store is in WAL, where readers never take the write
 * lock. On a remote database each statement is its own request. The bound and
 * the order are the same everywhere; only remote stores gain time from it.
 */

/** How many shared sections run at once on one client. */
export const MAX_SHARED_PER_CLIENT = 4;

/** The side of the queue a section takes. */
export type QueueSide = 'shared' | 'exclusive';

interface Waiting {
  side: QueueSide;
  start: () => void;
}

interface ClientQueue {
  /** Shared sections running. */
  shared: number;
  /** Whether an exclusive section is running. */
  exclusive: boolean;
  /** Sections not yet admitted, in arrival order. */
  waiting: Waiting[];
}

const queues = new WeakMap<object, ClientQueue>();

/** Admits the waiting sections at the head of the line that may run now, in order; stops at the first that may not. */
function admit(queue: ClientQueue): void {
  while (queue.waiting.length > 0) {
    const next = queue.waiting[0];
    if (next.side === 'exclusive') {
      if (queue.exclusive || queue.shared > 0) return;
      queue.exclusive = true;
    } else {
      if (queue.exclusive || queue.shared >= MAX_SHARED_PER_CLIENT) return;
      queue.shared += 1;
    }
    queue.waiting.shift();
    next.start();
  }
}

/**
 * Runs `work` on the queue of `key` (the client as given) on `side`, once
 * every section it must wait for has ended; answers what `work` answers. A
 * section that throws ends like one that answers.
 */
export function onClientQueue<T>(key: object, side: QueueSide, work: () => Promise<T>): Promise<T> {
  let queue = queues.get(key);
  if (queue === undefined) {
    queue = { shared: 0, exclusive: false, waiting: [] };
    queues.set(key, queue);
  }
  const q = queue;
  return new Promise<T>((resolve, reject) => {
    const end = (): void => {
      if (side === 'exclusive') q.exclusive = false;
      else q.shared -= 1;
      admit(q);
    };
    q.waiting.push({
      side,
      start: () => {
        Promise.resolve()
          .then(work)
          .then(
            (value) => {
              end();
              resolve(value);
            },
            (err: unknown) => {
              end();
              reject(err);
            },
          );
      },
    });
    admit(q);
  });
}
