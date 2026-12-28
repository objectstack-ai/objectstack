// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The connection attempt of a PostgreSQL-family client, with two rules added:
 *
 *  - an attempt that fails is reported by the attempt and by nothing after it:
 *    the connect timer and the socket end with the attempt they serve;
 *  - an attempt starts only from settings `pg` can carry through: a port that
 *    is a whole number from 1 to 65535, and values of the kind each setting
 *    takes. They are judged where every spelling has been resolved: discrete
 *    settings, the URL and its parameters, `PG*` variables, and the defaults.
 *    A unix socket path carries no port to judge.
 *
 * Both rules sit on the client `knex` builds for each connection, so they hold
 * whatever the connection settings say. The socket, TLS and every other part of
 * the attempt are `pg`'s own.
 */

import type { Knex } from 'knex';

/** The parts of `pg`'s `Client` read here. The native client has no `connection`. */
interface PgClient {
  host?: unknown;
  port?: unknown;
  connection?: { stream?: { destroy?: unknown } };
  connectionParameters: Record<string, unknown>;
  connectionTimeoutHandle?: ReturnType<typeof setTimeout>;
  connect(callback?: (error?: Error) => void): Promise<unknown> | void;
}

/** Settings `pg` reads through a number, so a number says the same as its text. */
const NUMBER_OR_TEXT = new Set([
  'port', 'replication', 'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout', 'query_timeout',
  'connect_timeout', 'keepalives', 'keepalives_idle', 'binary', 'isDomainSocket',
]);

/** Why the client's resolved settings cannot be used, naming the setting and no value but the port's. */
function settingsRefusal({ host, port, connection, connectionParameters }: PgClient): Error | undefined {
  // The native client hands libpq one text it builds from these, so any value has a text there.
  for (const [name, value] of connection ? Object.entries({ ...connectionParameters, password: connectionParameters.password }) : []) {
    if (!value) continue; // read as unset
    if (name === 'ssl') {
      const { highWaterMark } = value as { highWaterMark?: unknown };
      if (value === true || (typeof value === 'object' && (highWaterMark == null || typeof highWaterMark === 'number'))) continue;
      return new TypeError(
        'The database connection setting `ssl` must be `true`, `false` or an object of TLS options. ' +
          'In a connection URL, write `sslmode=require` for TLS or `sslmode=disable` for none.',
      );
    }
    if (typeof value === 'string' || (name === 'password' && typeof value === 'function')) continue;
    if (NUMBER_OR_TEXT.has(name) && typeof value !== 'object') continue;
    return new TypeError(`The database connection setting \`${name}\` must be text, got ${typeof value}. Write it as text.`);
  }
  if (typeof host === 'string' && host.startsWith('/')) return undefined;
  if (Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65535) return undefined;
  return new RangeError(
    `The database port must be a whole number from 1 to 65535, got ${String(port)}. ` +
      'Correct `port` in the connection settings, the port in the connection URL, or `PGPORT`.',
  );
}

/** `db` with those rules on every connection it opens; `db` as it is for another client. */
export function withReportedConnectFailure(db: Knex, postgresFamily: boolean): Knex {
  const { client } = db;
  if (!postgresFamily || !client.driver?.Client) return db;

  const Base = client.driver.Client as new (...args: any[]) => PgClient;
  class Client extends Base {
    override async connect(): Promise<unknown> {
      const refusal = settingsRefusal(this);
      if (refusal) throw refusal;
      try {
        return await super.connect();
      } catch (error) {
        clearTimeout(this.connectionTimeoutHandle);
        const stream = this.connection?.stream;
        if (typeof stream?.destroy === 'function') stream.destroy();
        throw error;
      }
    }
  }
  // This `knex`'s own view of the `pg` module: the shared module is not changed.
  client.driver = Object.create(client.driver, { Client: { value: Client } });
  return db;
}
