// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A database port is a whole number from 1 to 65535, and a failed connection
 * attempt is reported like any other: by the attempt, once, and by nothing
 * after it.
 *
 * Runs the real `pg` client through the real driver; no server is needed. The
 * connect timeout is shortened, and every case waits past it.
 */

import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';

const TIMEOUT_MS = 100;

let unhandled: string[] = [];
let held: NodeJS.UncaughtExceptionListener[] = [];
const probe = (error: Error) => { unhandled.push(error.message); };

beforeEach(() => {
  unhandled = [];
  held = process.listeners('uncaughtException');
  process.removeAllListeners('uncaughtException');
  process.on('uncaughtException', probe);
});

afterEach(() => {
  process.removeListener('uncaughtException', probe);
  for (const listener of held) process.on('uncaughtException', listener);
});

/** The connect failure, read after the connect timeout has passed. */
async function connectFailure(client: string, connection: Record<string, unknown>): Promise<Error | undefined> {
  const driver = new SqlDriver({
    client,
    connection: { connectionTimeoutMillis: TIMEOUT_MS, ...connection },
    pool: { min: 0, max: 1 },
  } as never);
  try {
    // A client whose `connect()` opens nothing connects at its first statement.
    const failure = await driver.connect().then(() => (driver as any).knex.raw('select 1'))
      .then(() => undefined, (error: Error) => error);
    await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS * 3));
    return failure;
  } finally {
    await driver.disconnect();
  }
}

const AT = { host: '127.0.0.1', user: 'app', database: 'app' };
const PORT_RULE = /port must be a whole number from 1 to 65535/;

describe('a PostgreSQL-family connection attempt that fails', () => {
  it.each([
    ['pg', 'the port setting', { ...AT, port: 70000 }],
    ['pg', 'a negative port setting', { ...AT, port: -1 }],
    ['pg', 'a port parameter of the URL', { connectionString: 'postgresql://app@127.0.0.1/app?port=70000' }],
    ['pg', 'a port parameter that is no number', { connectionString: 'postgresql://app@127.0.0.1/app?port=abc' }],
    ['cockroachdb', 'the port setting', { ...AT, port: 70000 }],
    ['redshift', 'the port setting', { ...AT, port: 70000 }],
  ])('%s: %s is judged by the range, and only the attempt reports it', async (client, _what, connection) => {
    const failure = await connectFailure(client, connection);
    expect(unhandled).toEqual([]);
    expect(failure?.message).toMatch(PORT_RULE);
  });

  it('names the setting and no credential', async () => {
    const failure = await connectFailure('pg', {
      connectionString: 'postgresql://app:hunter2@127.0.0.1/app?port=70000',
    });
    expect(failure?.message).toMatch(PORT_RULE);
    expect(failure?.message).not.toContain('hunter2');
  });

  it('is reported only by the attempt when the cause is not the port', async () => {
    const failure = await connectFailure('pg', { ...AT, host: 'db\0name', port: 5432 });
    expect((failure as { code?: string } | undefined)?.code).toBe('ERR_INVALID_ARG_VALUE');
    expect(unhandled).toEqual([]);
  });

  it('CONTROL: a server that refuses the connection still answers its own error', async () => {
    const failure = await connectFailure('pg', { ...AT, port: 1 });
    expect((failure as { code?: string } | undefined)?.code).toBe('ECONNREFUSED');
    expect(unhandled).toEqual([]);
  });
});

describe('the socket a PostgreSQL-family connection runs on', () => {
  const connectionOf = (connection: unknown) =>
    (new SqlDriver({ client: 'pg', connection } as never) as any).knex.client.connectionSettings;

  it('is given to every connection, also beside a connect timeout the host chose', () => {
    expect(connectionOf('postgresql://app@db/app').stream()).toBeInstanceOf(net.Socket);
    expect(connectionOf({ ...AT, connectionTimeoutMillis: 60_000 }).stream()).toBeInstanceOf(net.Socket);
  });

  it('is a new socket for each connection', () => {
    const { stream } = connectionOf(AT);
    expect(stream()).not.toBe(stream());
  });

  it("leaves a host's own stream alone", () => {
    const stream = () => new net.Socket();
    expect(connectionOf({ ...AT, stream }).stream).toBe(stream);
  });
});
