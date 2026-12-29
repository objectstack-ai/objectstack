// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46597] `connect()` speaks to the server on every dialect that has one.
 *
 * knex opens a connection for the first statement only. SQL Server and Oracle
 * were asked nothing, so their `connect()` resolved for a server that is not
 * there. No live SQL Server or Oracle runs here: the real clients meet a closed
 * port and a listener that drops the connection, and a login error is played by
 * a client whose connection attempt rejects.
 */

import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './sql-driver.js';

const connectionFor = (client: string, port: number) =>
  client === 'mssql'
    ? { server: '127.0.0.1', port, user: 'reader', password: 's3cret-46597', database: 'erp', options: { encrypt: false } }
    : { user: 'reader', password: 's3cret-46597', connectString: `127.0.0.1:${port}/ERP` };

const failureOf = async (driver: SqlDriver): Promise<Error> => {
  try {
    await driver.connect();
  } catch (error) {
    return error as Error;
  } finally {
    await driver.disconnect();
  }
  throw new Error('connect() resolved');
};

describe.each(['mssql', 'oracledb'])('[#46597] connect() on %s', (client) => {
  let dropping: Server;
  beforeAll(async () => {
    dropping = createServer((socket) => {
      socket.on('error', () => {});
      socket.destroy();
    });
    await new Promise<void>((resolve) => dropping.listen(0, '127.0.0.1', resolve));
  });
  afterAll(() => void dropping.close());

  it('rejects for a closed port and for a server that drops the connection, without the password', async () => {
    for (const port of [1, (dropping.address() as AddressInfo).port]) {
      const error = await failureOf(new SqlDriver({ client, connection: connectionFor(client, port) }));
      expect(error.message).not.toBe('connect() resolved');
      expect(error.message).not.toContain('s3cret-46597');
    }
  });

  it('rejects with the login error the server answers', async () => {
    const driver = new SqlDriver({ client, connection: connectionFor(client, 1) });
    const login = new Error("Login failed for user 'reader'.");
    vi.spyOn((driver as any).knex.client, 'acquireRawConnection').mockRejectedValue(login);
    expect((await failureOf(driver)).message).toBe(login.message);
  });

  it('asks one question the dialect can answer, at connect and at a health check', async () => {
    const driver = new SqlDriver({ client, connection: connectionFor(client, 1) });
    const raw = vi.spyOn((driver as any).knex, 'raw').mockResolvedValue([]);
    await driver.connect();
    await driver.checkHealth();
    const question = client === 'mssql' ? 'SELECT 1' : 'SELECT 1 FROM DUAL';
    expect(raw.mock.calls).toEqual([[question], [question]]);
    await driver.disconnect();
  });
});
