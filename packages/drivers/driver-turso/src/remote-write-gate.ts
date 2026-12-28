// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] A bound on how many plain writes of one process wait at the remote
 * database at once.
 *
 * `@libsql/client` sends at most `concurrency` requests at a time (20 unless
 * configured). While a short transaction holds the write lock, every other
 * write waits for it on the server and keeps its place in that limit. Twenty of
 * them leave none for a read, which would not have waited for the lock at all.
 * Measured with 40 waiting writes: a read took 1.55 s without this bound, and
 * 9 to 18 ms with it.
 *
 * Writes over the bound wait here, first come, first served. A write holds a
 * place for one request and never across two, so writes cannot block each other
 * in a circle. There is no limit on the queue and no wait limit, as in the
 * client itself.
 */
export class RemoteWriteGate {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`A bound on waiting writes is a whole number from 1, not ${limit}.`);
  }

  async run<T>(send: () => Promise<T>): Promise<T> {
    // The place is handed over by the write that ends, so no later one can take it first.
    if (this.running < this.limit) this.running += 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await send();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}

/** The client's own default (`@libsql/client` 0.18). */
const CLIENT_CONCURRENCY = 20;

/** Three quarters of the client's calls, at least one: 15 of the default 20. The client reads `0` as "not set". */
export function waitingWriteLimit(concurrency: number | undefined): number {
  return Math.max(1, Math.floor(((concurrency || CLIENT_CONCURRENCY) * 3) / 4));
}
