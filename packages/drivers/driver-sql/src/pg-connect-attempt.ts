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
 * A setting given as `null` is one the caller answers with "none"
 * ({@link NONE_AS_NULL}).
 *
 * All of it sits on the client `knex` builds for each connection, so it holds
 * whatever the connection settings say. The socket, TLS and every other part of
 * the attempt are `pg`'s own.
 */

import type { Knex } from 'knex';

/**
 * Settings `pg` reads from the environment when they are absent or empty.
 * Given as `null` there is none: `pg`'s own (empty) default stands.
 */
const NONE_AS_NULL = ['options', 'application_name', 'client_encoding', 'replication', 'binary'] as const;

/** The parts of `pg`'s `Client` read here. The native client has no `connection`. */
interface PgClient {
  host?: unknown;
  port?: unknown;
  password?: unknown;
  connection?: { stream?: { destroy?: unknown }; _keepAliveInitialDelayMillis?: unknown };
  _connecting?: boolean;
  _connected?: boolean;
  connectionParameters: Record<string, unknown>;
  connectionTimeoutHandle?: ReturnType<typeof setTimeout>;
  connect(callback?: (error?: Error) => void): Promise<unknown> | void;
}

/** Settings `pg` reads as a number or through one, so any value it can read that way will do. */
const NUMERIC = new Set([
  'port', 'replication', 'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout', 'query_timeout',
  'connect_timeout', 'keepAliveInitialDelayMillis', 'keepalives', 'keepalives_idle', 'binary', 'isDomainSocket',
]);

/** Whether `read` gets through; it throws for a value that has no text or number. */
function reads(read: () => unknown): boolean {
  try {
    read();
    return true;
  } catch {
    return false;
  }
}

/**
 * A password that is neither text nor a function is read as its text, which is
 * what `pg`'s md5 answer does with it: every way to log in then reads the same.
 */
function passwordAsText(client: PgClient): void {
  const { password } = client;
  if (!password || typeof password === 'string' || typeof password === 'function') return;
  if (!reads(() => '' + (password as string))) return;
  client.password = client.connectionParameters.password = '' + (password as string);
}

/** Why the client's resolved settings cannot be used, naming the setting and no value but the port's. */
function settingsRefusal({ host, port, connection, connectionParameters }: PgClient): Error | undefined {
  // The native client hands libpq one text it builds from these, so any value has a text there.
  const settings = connection && {
    ...connectionParameters,
    password: connectionParameters.password,
    keepAliveInitialDelayMillis: connection._keepAliveInitialDelayMillis,
  };
  for (const [name, value] of Object.entries(settings ?? {})) {
    if (!value) continue; // read as unset
    if (name === 'ssl') {
      const { highWaterMark } = value as { highWaterMark?: unknown };
      if (value === true || (typeof value === 'object' && (highWaterMark == null || typeof highWaterMark === 'number'))) continue;
      return new TypeError(
        'The database connection setting `ssl` must be `true`, `false` or an object of TLS options. ' +
          'In a connection URL, write `sslmode=verify-full` for TLS or `sslmode=disable` for none.',
      );
    }
    if (typeof value === 'string' || (name === 'password' && typeof value === 'function')) continue;
    const numeric = NUMERIC.has(name);
    if (numeric && reads(() => (name === 'keepAliveInitialDelayMillis' ? (value as number) / 1 : '' + (value as string)))) continue;
    return new TypeError(`The database connection setting \`${name}\` must be ${numeric ? 'a number' : 'text'}, got ${typeof value}.`);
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

  const { defaults } = client.driver as { defaults: Record<string, unknown> };
  const Base = client.driver.Client as new (...args: any[]) => PgClient;
  class Client extends Base {
    constructor(config?: Record<string, unknown>) {
      super(config);
      for (const name of NONE_AS_NULL) {
        if (config?.[name] === null && !config.connectionString) this.connectionParameters[name] = defaults[name];
      }
    }

    override async connect(): Promise<unknown> {
      // A client already in use: `pg` refuses the call, and what is open stays open.
      if (this._connecting || this._connected) return super.connect();
      passwordAsText(this);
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
