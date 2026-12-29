// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A database port is a whole number from 1 to 65535, and a failed connection
 * attempt is reported like any other: by the attempt, once, and by nothing
 * after it.
 *
 * Runs the real `pg` client through the real driver; no server is needed. The
 * connect timeout is shortened, and every case waits past it.
 */

import { createRequire } from 'node:module';
import net from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './sql-driver.js';

const pg = createRequire(import.meta.url)('pg');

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
  vi.unstubAllEnvs();
  process.removeListener('uncaughtException', probe);
  for (const listener of held) process.on('uncaughtException', listener);
});

/** The connect failure, read after the connect timeout has passed. */
async function connectFailure(client: string, connection: Record<string, unknown> | (() => Record<string, unknown>)): Promise<Error | undefined> {
  const driver = new SqlDriver({
    client,
    connection: typeof connection === 'function' ? connection : { connectionTimeoutMillis: TIMEOUT_MS, ...connection },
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

describe('the rules hold whatever the connection settings say', () => {
  it.each(['stream', 'connection'])('a `%s` that is not one: only the attempt reports it', async (name) => {
    const failure = await connectFailure('pg', { ...AT, port: 5432, [name]: 'x' });
    expect(unhandled).toEqual([]);
    expect(failure).toBeInstanceOf(TypeError);
  });

  describe('against a listener that answers', () => {
    // Agrees to TLS, and asks a plain start for its password.
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.once('data', (data) => {
        socket.write(data.length === 8 ? 'S' : Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 3]));
      });
    });
    let at: Record<string, unknown> = AT;
    beforeAll(async () => {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      at = { ...AT, port: (server.address() as net.AddressInfo).port };
    });
    afterAll(() => new Promise((resolve) => server.close(resolve)));

    it.each([
      ['ssl', 'false'], ['ssl', 'require'], ['ssl', 1], ['ssl', { highWaterMark: 'x' }],
      ['user', 7], ['database', 7], ['application_name', 7], ['fallback_application_name', 7], ['options', ['x']],
      ['password', { toString: 'x' }],
      ['replication', { toString: 'x' }], ['statement_timeout', { toString: 'x' }], ['lock_timeout', { toString: 'x' }],
      ['idle_in_transaction_session_timeout', { toString: 'x' }],
      ['replication', Symbol('x')], ['statement_timeout', Symbol('x')], ['keepAliveInitialDelayMillis', { toString: 'x' }],
    ])('`%s` as %s is refused by name before a connection opens, and only the attempt reports it', async (name, value) => {
      let opened = 0;
      const count = () => { opened += 1; };
      server.on('connection', count);
      const failure = await connectFailure('pg', { ...at, keepAlive: true, [name]: value });
      server.off('connection', count);
      expect(unhandled).toEqual([]);
      expect(failure?.message).toContain(`setting \`${name}\` must be`);
      expect(opened).toBe(0);
    });

    it('a text `ssl` in the URL is refused with what to write', async () => {
      const failure = await connectFailure('pg', { connectionString: `postgresql://app:hunter2@127.0.0.1:${at.port}/app?ssl=false` });
      expect(unhandled).toEqual([]);
      expect(failure?.message).toContain('`sslmode=disable`');
      expect(failure?.message).not.toContain('hunter2');
    });

    it('a password written as a number is sent as its text, whichever way the server asks', async () => {
      const answers: Buffer[] = [];
      const listen = (request: number[]) => net.createServer((socket) => {
        socket.on('error', () => {});
        socket.once('data', () => {
          socket.write(Buffer.from(request));
          socket.once('data', (data) => { answers.push(Buffer.from(data)); socket.destroy(); });
        });
      });
      for (const request of [[0x52, 0, 0, 0, 8, 0, 0, 0, 3], [0x52, 0, 0, 0, 12, 0, 0, 0, 5, 1, 2, 3, 4]]) {
        const asking = listen(request);
        await new Promise<void>((resolve) => asking.listen(0, '127.0.0.1', resolve));
        const { port } = asking.address() as net.AddressInfo;
        for (const password of [12345, '12345']) await connectFailure('pg', { ...AT, port, password });
        await new Promise((resolve) => asking.close(resolve));
      }
      expect(answers).toHaveLength(4);
      expect(answers[0].toString()).toContain('12345');
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[2]).toEqual(answers[3]);
      expect(unhandled).toEqual([]);
    });

    it('a second `connect()` of a client in use fails and leaves its connection open', async () => {
      const { driver, connectionSettings } = (new SqlDriver({ client: 'pg', connection: at } as never) as any).knex.client;
      const client = new driver.Client({ ...connectionSettings, connectionTimeoutMillis: TIMEOUT_MS });
      void client.connect(); // `pg` hands this attempt's outcome to the second call
      await expect(client.connect()).rejects.toThrow(/already been connected/);
      expect(client.connection.stream.destroyed).toBe(false);
      client.connection.stream.destroy();
    });

    it('CONTROL: a number where `pg` reads one, and a password function, start the attempt', async () => {
      const password = vi.fn(() => 'secret');
      const failure = await connectFailure('pg', { ...at, password, statement_timeout: 1000, query_timeout: 1000 });
      expect(password).toHaveBeenCalled();
      expect(failure?.message).toBe('timeout expired');
      expect(unhandled).toEqual([]);
    });
  });

  it('a failed attempt releases its socket', async () => {
    const stream = new net.Socket();
    await connectFailure('pg', { ...AT, host: 'db\0name', port: 5432, stream: () => stream });
    expect(stream.destroyed).toBe(true);
  });

  it('settings a host builds for each connection', async () => {
    const connection = () => ({ ...AT, port: 70000, connectionTimeoutMillis: TIMEOUT_MS });
    const failure = await connectFailure('pg', connection);
    expect(unhandled).toEqual([]);
    expect(failure?.message).toMatch(PORT_RULE);
  });

  it('a port from the environment, which the message names', async () => {
    vi.stubEnv('PGPORT', '70000');
    const failure = await connectFailure('pg', AT);
    expect(failure?.message).toMatch(PORT_RULE);
    expect(failure?.message).toContain('`PGPORT`');
  });

  it('a unix socket path is not judged by its port', async () => {
    const failure = await connectFailure('pg', { ...AT, host: '/nonexistent', port: 70000 });
    expect((failure as { code?: string } | undefined)?.code).toBe('ENOENT');
    expect(unhandled).toEqual([]);
  });

  it("CONTROL: a host's own `stream` is the one used, and the shared `pg` module is unchanged", () => {
    const stream = new net.Socket();
    const { driver, connectionSettings } = (new SqlDriver({ client: 'pg', connection: { ...AT, stream: () => stream } } as never) as any).knex.client;
    expect(new driver.Client(connectionSettings).connection.stream).toBe(stream);
    expect(new driver.Client(connectionSettings)).toBeInstanceOf(pg.Client);
    expect(driver.Client).not.toBe(pg.Client);
  });

  it.each(['pg', 'cockroachdb', 'redshift'])('%s: a setting given as `null` is none, and one left out is read as before', (client) => {
    const settings = { options: 'PGOPTIONS', application_name: 'PGAPPNAME', client_encoding: 'PGCLIENT_ENCODING', replication: 'PGREPLICATION', binary: 'PGBINARY' };
    for (const variable of Object.values(settings)) vi.stubEnv(variable, 'from-env');
    const parameters = (connection: Record<string, unknown>) => {
      const { driver, connectionSettings } = (new SqlDriver({ client, connection } as never) as any).knex.client;
      return new driver.Client(connectionSettings).connectionParameters;
    };
    const none = parameters({ ...AT, ...Object.fromEntries(Object.keys(settings).map((name) => [name, null])) });
    const absent = parameters(AT);
    for (const name of Object.keys(settings)) {
      expect(none[name], name).toBe(pg.defaults[name]);
      expect(absent[name], name).toBe('from-env');
    }
  });
});
