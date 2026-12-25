// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45653] A request that is under way gets a connection before one that came
 * later, for as long as `PLACE_KEPT_MS` of connection time.
 *
 * The pool is knex's own, of two connections. The first cell stands in for the
 * server with connections that answer nothing, so it runs everywhere; the live
 * cells need `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL`. The clock moves only
 * when a test moves it.
 */

import { AsyncResource } from 'node:async_hooks';
import { withRequestGrantRows } from '@objectstack/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLACE_KEPT_MS } from './connection-line.js';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell } from './live-dialect-matrix.testkit.js';

interface Client {
  acquireRawConnection(): Promise<unknown>;
  destroyRawConnection(connection: unknown): Promise<void>;
  acquireConnection(): Promise<object>;
  releaseConnection(connection: object): Promise<void>;
  pool: { acquire(): { promise: Promise<object>; abort(): void }; pendingAcquires: unknown[]; numPendingAcquires(): number; numUsed(): number };
}
const clientOf = (driver: SqlDriver): Client => driver.getKnex().client as Client;

/** A driver over connections that no server is behind. */
const withoutServer = (config: Partial<SqlDriverConfig> = {}): SqlDriver => {
  const driver = new SqlDriver({ client: 'pg', connection: 'postgres://nobody@127.0.0.1:1/none', pool: { min: 0, max: 2 }, ...config } as SqlDriverConfig);
  const client = clientOf(driver);
  client.acquireRawConnection = async () => ({ query: () => undefined, on: () => undefined });
  client.destroyRawConnection = async () => undefined;
  return driver;
};

let now = 0;
let driver: SqlDriver;
const opened: SqlDriver[] = [];
beforeEach(() => {
  now = 1_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(opened.splice(0).map((d) => d.disconnect()));
});
const open = (d: SqlDriver): SqlDriver => {
  opened.push(d);
  return (driver = d);
};

/** A request of its own, one millisecond after the last thing that happened, open until `end` is called. */
const request = () => {
  now += 1;
  let end!: () => void;
  let scope!: AsyncResource;
  void withRequestGrantRows(() => {
    scope = new AsyncResource('request');
    return new Promise<void>((resolve) => (end = resolve));
  });
  return { end, within: <T>(work: () => T): T => scope.runInAsyncScope(work) };
};

/** Take both connections, so whoever asks next waits. */
const takeBoth = async () => [await clientOf(driver).acquireConnection(), await clientOf(driver).acquireConnection()];

/** Let turns ask one after another, and answer the order they are served in on one connection. */
const line = () => {
  const order: string[] = [];
  const turns: Promise<unknown>[] = [];
  const ask = (name: string) => {
    now += 1;
    turns.push(clientOf(driver).acquireConnection().then(async (connection) => {
      order.push(name);
      await clientOf(driver).releaseConnection(connection);
    }));
  };
  return { ask, order, turns };
};

const cases = (label: string, make: (config?: Partial<SqlDriverConfig>) => SqlDriver, timeout?: number) => {
  describe(`the line for a connection on ${label} (#45653)`, { timeout }, () => {
    it('a request under way goes before one that came later, and one request keeps the order it asked in', async () => {
      open(make());
      const held = await takeBoth();
      const [first, second] = [request(), request()];
      const { ask, order, turns } = line();
      second.within(() => ask('second'));
      first.within(() => ask('first'));
      second.within(() => ask('second again'));
      first.within(() => ask('first again'));
      await clientOf(driver).releaseConnection(held[0]!);
      await Promise.all(turns);
      expect(order).toEqual(['first', 'first again', 'second', 'second again']);
      await clientOf(driver).releaseConnection(held[1]!);
      [first, second].forEach((r) => r.end());
    });

    it('a request that has had its connection time counts from the moment it asks', async () => {
      open(make());
      const [long, short] = [request(), request()];
      const spend = async (ms: number) => {
        const connection = await long.within(() => clientOf(driver).acquireConnection());
        now += ms;
        await clientOf(driver).releaseConnection(connection);
      };
      const orderNow = async () => {
        const held = await takeBoth();
        const { ask, order, turns } = line();
        short.within(() => ask('short'));
        long.within(() => ask('long'));
        await clientOf(driver).releaseConnection(held[0]!);
        await Promise.all(turns);
        await clientOf(driver).releaseConnection(held[1]!);
        return order;
      };
      await spend(PLACE_KEPT_MS - 1);
      expect(await orderNow()).toEqual(['long', 'short']);
      await spend(1);
      expect(await orderNow()).toEqual(['short', 'long']);
      [long, short].forEach((r) => r.end());
    });

    it('work without a request, and what a request leaves behind, neither overtake nor lose their place', async () => {
      open(make());
      const held = await takeBoth();
      const [before, answered] = [request(), request()];
      const { ask, order, turns } = line();
      answered.end();
      await new Promise((resolve) => setTimeout(resolve, 0));
      answered.within(() => ask('left behind'));
      ask('job');
      const after = request();
      after.within(() => ask('later request'));
      before.within(() => ask('earlier request'));
      await clientOf(driver).releaseConnection(held[0]!);
      await Promise.all(turns);
      expect(order).toEqual(['earlier request', 'left behind', 'job', 'later request']);
      await clientOf(driver).releaseConnection(held[1]!);
      [before, after].forEach((r) => r.end());
    });
  });
};

cases('connections without a server', withoutServer);
for (const cell of DIALECT_CELLS.filter((c) => c.live)) {
  declareDialectCell(cell, 'the line for a connection (#45653)', (c) => {
    cases(c.label, () => new SqlDriver({ ...c.config(), pool: { min: 0, max: 2 } } as SqlDriverConfig), LIVE_CELL_TIMEOUT_MS);
  });
}

describe('what stays the pool\'s (#45653)', () => {
  it('a waiting turn that is cancelled or runs out of time leaves no hole', async () => {
    open(withoutServer({ acquireConnectionTimeout: 60 } as Partial<SqlDriverConfig>));
    const { pool } = clientOf(driver);
    const held = await takeBoth();
    const [first, second] = [request(), request()];
    const cancelled = first.within(() => pool.acquire());
    cancelled.abort();
    await expect(cancelled.promise).rejects.toThrow();
    const late = second.within(() => clientOf(driver).acquireConnection());
    await expect(late).rejects.toThrow(/Timeout acquiring a connection/);
    expect([pool.numUsed(), pool.numPendingAcquires()]).toEqual([2, 0]);

    const { ask, order, turns } = line();
    second.within(() => ask('second'));
    first.within(() => ask('first'));
    expect(pool.numPendingAcquires()).toBe(2);
    await Promise.all(held.map((connection) => clientOf(driver).releaseConnection(connection)));
    await Promise.all(turns);
    expect(order).toEqual(['first', 'second']);
    expect([pool.numUsed(), pool.numPendingAcquires()]).toEqual([0, 0]);
    [first, second].forEach((r) => r.end());
  });

  it('⭐ the pool knex builds still has the list this orders', () => {
    open(withoutServer());
    expect(Array.isArray(clientOf(driver).pool.pendingAcquires)).toBe(true);
    expect(Object.keys(clientOf(driver).pool)).toContain('acquire');
  });

  it('a pool of one connection and SQLite keep the pool\'s own order', () => {
    for (const d of [
      withoutServer({ pool: { min: 0, max: 1 } } as Partial<SqlDriverConfig>),
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 0, max: 2 } }),
    ]) {
      open(d);
      expect(Object.keys(clientOf(d).pool)).not.toContain('acquire');
    }
  });
});
