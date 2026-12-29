// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#46597] A remote `connect()` asks the database, so one that is not there is not "connected". */

import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { TursoDriver } from './turso-driver.js';

/** A port that was free a moment ago: `fetch` refuses the low ones without trying. */
const closedPort = async (): Promise<number> => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
};

describe('[#46597] remote connect() speaks to the database', () => {
  it('rejects for a closed port, naming no token', async () => {
    const driver = new TursoDriver({ url: `http://127.0.0.1:${await closedPort()}`, authToken: 's3cret-46597' });
    const error = await driver.connect().then(() => undefined, (e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).toContain('ECONNREFUSED');
    expect(error!.message).not.toContain('s3cret-46597');
  });

  it('rejects with what the database answers', async () => {
    const refusal = new Error('SERVER_ERROR: Server returned HTTP status 401');
    const client = { execute: async () => { throw refusal; }, close: () => {} };
    const driver = new TursoDriver({ url: 'libsql://erp.example.test', client: client as never });
    await expect(driver.connect()).rejects.toThrow('HTTP status 401');
  });

  it('gives up on a database that never answers, with no `timeout` set', async () => {
    vi.useFakeTimers();
    try {
      const client = { execute: () => new Promise(() => {}), close: () => {} };
      const driver = new TursoDriver({ url: 'libsql://erp.example.test', client: client as never });
      const refused = expect(driver.connect()).rejects.toMatchObject({ code: 'TIMEOUT', status: 504 });
      await vi.advanceTimersByTimeAsync(10_000);
      await refused;
    } finally {
      vi.useRealTimers();
    }
  });
});
