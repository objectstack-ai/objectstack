// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The connection attempt of a PostgreSQL-family client, with two rules added:
 *
 *  - an attempt that fails is reported by the attempt and by nothing after it:
 *    the client's connect timer ends with the attempt it bounds;
 *  - it connects only to a port that is a whole number from 1 to 65535. The
 *    port is judged where every spelling of it has been resolved: the discrete
 *    `port`, a port in the URL, a `?port=` parameter, `PGPORT`, and the
 *    default. A unix socket path carries no port to judge.
 *
 * Both rules sit on the client `knex` builds for each connection, so they hold
 * whatever the connection settings say. The socket, TLS and every other part of
 * the attempt are `pg`'s own.
 */

import type { Knex } from 'knex';

/** The parts of `pg`'s `Client` read here. */
interface PgClient {
  host?: string;
  port?: number;
  connectionTimeoutHandle?: ReturnType<typeof setTimeout>;
  connect(callback?: (error?: Error) => void): Promise<unknown> | void;
}

function portRefusal({ host, port }: PgClient): RangeError | undefined {
  if (host?.startsWith('/') || (Number.isInteger(port) && port! >= 1 && port! <= 65535)) return undefined;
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
      const refusal = portRefusal(this);
      if (refusal) throw refusal;
      try {
        return await super.connect();
      } catch (error) {
        clearTimeout(this.connectionTimeoutHandle);
        throw error;
      }
    }
  }
  // This `knex`'s own view of the `pg` module: the shared module is not changed.
  client.driver = Object.create(client.driver, { Client: { value: Client } });
  return db;
}
